import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import {
  buildAssetsReadmeMarkdown,
  evaluateBrandDesign,
  renderBrandPreviewHtml,
  scanProjectAssets,
} from '@shotbook/engine'
import {
  type AssetScanReport,
  type BrandDesign,
  type BrandLogos,
  type BrandTheme,
  DEFAULT_BRAND,
} from '@shotbook/shared'
import { CliError, c, info, ok, printSuccess, table, warn } from '../output.ts'
import {
  aspectToDimensions,
  loadBrandDesign,
  loadProjectConfig,
  resolveProjectDir,
} from '../project.ts'

function writeIfAllowed(filePath: string, content: string, force: boolean): boolean {
  if (existsSync(filePath) && !force) return false
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, content, 'utf8')
  return true
}

function buildLightDefaults(name: string): BrandDesign {
  return {
    ...DEFAULT_BRAND,
    name,
    theme: 'light',
    colors: {
      background: '#F8FAFC',
      surface: '#FFFFFF',
      border: 'rgba(15, 23, 42, 0.14)',
      text: '#0F172A',
      muted: '#475569',
      accent: '#009E75',
      secondaryAccent: '#0284C7',
      positive: '#059669',
      danger: '#DC2626',
      onAccent: '#FFFFFF',
    },
    captions: {
      enabled: true,
      fontSizePx: 54,
      maxBottomY: 960,
      byAspect: {
        '16:9': { fontSizePx: 54, maxBottomY: 960 },
        '9:16': { fontSizePx: 60, maxBottomY: 1480 },
        '1:1': { fontSizePx: 52, maxBottomY: 920 },
      },
    },
  }
}

function buildDarkDefaults(name: string): BrandDesign {
  return {
    ...DEFAULT_BRAND,
    name,
    theme: 'dark',
    captions: {
      enabled: true,
      fontSizePx: 54,
      maxBottomY: 960,
      byAspect: {
        '16:9': { fontSizePx: 54, maxBottomY: 960 },
        '9:16': { fontSizePx: 60, maxBottomY: 1480 },
        '1:1': { fontSizePx: 52, maxBottomY: 920 },
      },
    },
  }
}

function inferLogosFromAssets(scan: AssetScanReport): BrandLogos | undefined {
  if (!scan.exists || scan.assets.length === 0) return undefined
  const darkLogo = scan.assets.find((a) => a.kind === 'logo-dark')?.path
  const lightLogo = scan.assets.find((a) => a.kind === 'logo-light')?.path
  const icon = scan.assets.find((a) => a.kind === 'icon')?.path
  const logos: BrandLogos = {
    ...(darkLogo ? { dark: darkLogo } : {}),
    ...(lightLogo ? { light: lightLogo } : {}),
    ...(icon ? { icon } : {}),
  }
  return Object.keys(logos).length > 0 ? logos : undefined
}

function buildStarterBrandMd(brand: BrandDesign): string {
  return `# ${brand.name} Video Brand

## Brand summary

Update this summary with product positioning and core audience after confirming tokens in \`brand/preview.html\`.

## Sources

| Source | Reference |
| --- | --- |
| Website | ${brand.sources?.website ?? 'Not supplied'} |
| Local references | ${brand.sources?.localRefs?.join(', ') ?? '`assets/`'} |
| YouTube | ${brand.sources?.youtube ?? 'Not supplied'} |
| Instagram | ${brand.sources?.instagram ?? 'Not supplied'} |

## Palette

| Token | Hex | Use |
| --- | --- | --- |
| Background | \`${brand.colors.background}\` | Main canvas |
| Surface | \`${brand.colors.surface}\` | Cards and windows |
| Text | \`${brand.colors.text}\` | Headlines and body copy |
| Muted | \`${brand.colors.muted}\` | Secondary labels |
| Accent | \`${brand.colors.accent}\` | Primary highlight and CTAs |
| Secondary accent | \`${brand.colors.secondaryAccent}\` | Eyebrows, badges, code accents |

## Changed

No creator-requested refinements yet.
`
}

export function brandCommand(opts: {
  action?: string
  projectDir?: string
  outPath?: string
  name?: string
  theme?: string
  website?: string
  instagram?: string
  youtube?: string
  force?: boolean
  json: boolean
}): void {
  const action = (opts.action ?? 'check').toLowerCase()
  if (action !== 'check' && action !== 'preview' && action !== 'init') {
    throw new CliError(
      'UNKNOWN_BRAND_ACTION',
      `Unknown brand action "${opts.action ?? ''}".`,
      'Use `shotbook brand check`, `shotbook brand preview`, or `shotbook brand init`.',
    )
  }

  const projectDir = resolveProjectDir(opts.projectDir)

  if (action === 'init') {
    const cfg = loadProjectConfig(projectDir)
    const existing = loadBrandDesign(projectDir)
    const resolvedTheme: BrandTheme =
      opts.theme === 'light' || opts.theme === 'dark'
        ? opts.theme
        : (existing.brand.theme ?? 'dark')
    const brandName = opts.name?.trim() || (existing.found ? existing.brand.name : cfg.name)
    const baseBrand =
      resolvedTheme === 'light' ? buildLightDefaults(brandName) : buildDarkDefaults(brandName)
    const scan = scanProjectAssets(projectDir)
    const logos = existing.brand.logos ?? inferLogosFromAssets(scan)

    const mergedBrand: BrandDesign = {
      ...(existing.found && !opts.force ? existing.brand : baseBrand),
      name: brandName,
      theme: resolvedTheme,
      sources: {
        ...existing.brand.sources,
        ...(opts.website ? { website: opts.website } : {}),
        ...(opts.instagram ? { instagram: opts.instagram } : {}),
        ...(opts.youtube ? { youtube: opts.youtube } : {}),
        ...(scan.exists ? { localRefs: existing.brand.sources?.localRefs ?? ['./assets'] } : {}),
      },
      ...(logos ? { logos } : {}),
      ...(scan.readmePath ? { assetsCatalog: 'assets/README.md' } : {}),
    }

    const brandDir = join(projectDir, 'brand')
    const aboutDir = join(brandDir, 'about_me')
    mkdirSync(aboutDir, { recursive: true })

    const wroteFiles: string[] = []
    const designJsonPath = join(brandDir, 'design.json')
    if (writeIfAllowed(designJsonPath, JSON.stringify(mergedBrand, null, 2), Boolean(opts.force))) {
      wroteFiles.push(designJsonPath)
    }
    const designMdPath = join(brandDir, 'design.md')
    if (writeIfAllowed(designMdPath, buildStarterBrandMd(mergedBrand), Boolean(opts.force))) {
      wroteFiles.push(designMdPath)
    }

    const aboutTemplates: Array<[string, string]> = [
      [
        'who_i_am.md',
        `# About ${brandName}\n\n- **Project:** ${brandName}\n- **Website:** ${mergedBrand.sources?.website ?? 'Not provided'}\n- **Instagram:** ${mergedBrand.sources?.instagram ?? 'Not provided'}\n- **YouTube:** ${mergedBrand.sources?.youtube ?? 'Not provided'}\n`,
      ],
      [
        'voice.md',
        '# Voice guide\n\n- **Tone:** Direct, clear, and practical.\n- **Exact wording:** Match spoken lines verbatim; avoid hype and filler.\n',
      ],
      [
        'how_you_work.md',
        `# Working preferences\n\n- **Default format:** ${cfg.aspectRatio} at ${cfg.fps} fps.\n- **Narration:** Creator voiceover preferred; Edge TTS fallback configured in shotbook.json.\n`,
      ],
      [
        'competitors.md',
        `# Reference channels and competitors\n\n- **Website reference:** ${mergedBrand.sources?.website ?? 'Not provided'}\n`,
      ],
    ]
    for (const [fileName, content] of aboutTemplates) {
      const p = join(aboutDir, fileName)
      if (writeIfAllowed(p, content, Boolean(opts.force))) wroteFiles.push(p)
    }

    const finalLoaded = loadBrandDesign(projectDir)
    const dims = aspectToDimensions(cfg.aspectRatio)
    const report = evaluateBrandDesign(finalLoaded.brand, {
      brandFound: finalLoaded.found,
      projectDir,
      aspectRatio: cfg.aspectRatio,
      width: dims.width,
      height: dims.height,
      scan,
    })
    const previewPath = join(brandDir, 'preview.html')
    const html = renderBrandPreviewHtml({
      brand: finalLoaded.brand,
      report,
      scan,
      projectDir,
      outDir: brandDir,
    })
    writeFileSync(previewPath, html, 'utf8')
    wroteFiles.push(previewPath)

    const payload = {
      projectDir,
      brandDir,
      previewHtml: previewPath,
      written: wroteFiles,
      report,
    }
    if (opts.json) {
      printSuccess(payload, true)
      return
    }
    ok(`Initialized brand files for ${finalLoaded.brand.name} -> ${brandDir}`)
    info(`\n  Preview: ${previewPath}`)
    info('  Next: inspect brand/preview.html and run `shotbook brand check`')
    return
  }

  const cfg = loadProjectConfig(projectDir)
  const { brand, found: brandFound } = loadBrandDesign(projectDir)
  const dims = aspectToDimensions(cfg.aspectRatio)
  const scan = scanProjectAssets(projectDir)
  const report = evaluateBrandDesign(brand, {
    brandFound,
    projectDir,
    aspectRatio: cfg.aspectRatio,
    width: dims.width,
    height: dims.height,
    scan,
  })

  if (action === 'preview') {
    const outFile = opts.outPath
      ? resolve(projectDir, opts.outPath)
      : join(projectDir, 'brand', 'preview.html')
    const outDir = dirname(outFile)
    mkdirSync(outDir, { recursive: true })
    const html = renderBrandPreviewHtml({ brand, report, scan, projectDir, outDir })
    writeFileSync(outFile, html, 'utf8')

    if (opts.json) {
      printSuccess(
        {
          projectDir,
          previewHtml: outFile,
          brandFound,
          brandName: brand.name,
          passed: report.passed,
          contrast: report.contrast,
          assetCount: scan.assets.length,
          warnings: [...report.warnings, ...report.assetWarnings],
        },
        true,
      )
      return
    }

    ok(`Generated brand preview -> ${outFile}`)
    for (const w of [...report.warnings, ...report.assetWarnings]) {
      warn(w)
    }
    return
  }

  if (!report.passed) process.exitCode = 1

  if (opts.json) {
    printSuccess(
      {
        projectDir,
        ...report,
        assetCount: scan.assets.length,
      },
      true,
    )
    return
  }

  const rows = report.contrast.map((item) => [
    item.passed ? c.green('✓') : c.red('✗'),
    item.label,
    `${item.foreground} on ${item.background}`,
    item.ratio !== null ? `${item.ratio.toFixed(2)}:1` : 'n/a',
    item.level,
  ])
  info(`${c.bold(report.brandName)} (${report.theme} theme)\n`)
  info(table([['', 'Pair', 'Colors', 'Ratio', 'WCAG'], ...rows]))
  info('')

  const allWarnings = [...report.warnings, ...report.assetWarnings]
  if (report.passed && allWarnings.length === 0) {
    ok(`All brand contrast and asset checks passed (${scan.assets.length} assets scanned)`)
    return
  }

  for (const w of allWarnings) warn(w)
  if (!report.passed) {
    info('\n  Fix contrast or bounds in brand/design.json, then re-run `shotbook brand check`')
  }
}

export function assetsCommand(opts: {
  updateReadme?: boolean
  projectDir?: string
  json: boolean
}): void {
  const projectDir = resolveProjectDir(opts.projectDir)
  const cfg = loadProjectConfig(projectDir)
  const { brand, found } = loadBrandDesign(projectDir)
  const scan = scanProjectAssets(projectDir)

  let readmeUpdated = false
  let readmePath = scan.readmePath
  if (opts.updateReadme) {
    mkdirSync(scan.assetsDir, { recursive: true })
    const targetReadme = join(scan.assetsDir, 'README.md')
    const brandName = found ? brand.name : cfg.name || basename(projectDir)
    writeFileSync(targetReadme, buildAssetsReadmeMarkdown(scan, brandName), 'utf8')
    readmeUpdated = true
    readmePath = targetReadme
  }

  if (opts.json) {
    printSuccess(
      {
        projectDir,
        ...scan,
        ...(readmePath ? { readmePath } : {}),
        readmeUpdated,
      },
      true,
    )
    return
  }

  if (!scan.exists || scan.assets.length === 0) {
    warn(`No media assets found in ${scan.assetsDir}`)
    info(
      '\n  Place logos, screenshots, or clips in assets/ and run `shotbook assets --update-readme`',
    )
    return
  }

  const rows = scan.assets.map((a) => [
    a.kind,
    a.path,
    a.width && a.height ? `${a.width}x${a.height}` : 'video',
    a.hasAlpha ? 'alpha' : 'opaque',
    `${Math.round(a.sizeBytes / 1024)} KB`,
  ])
  info(table([['Role', 'Path', 'Dimensions', 'Alpha', 'Size'], ...rows]))
  info('')
  if (readmeUpdated) {
    ok(`Updated Shotbook asset catalog -> ${readmePath}`)
  } else {
    ok(`Scanned ${scan.assets.length} assets in ${scan.assetsDir}`)
    for (const w of scan.warnings) warn(w)
  }
}
