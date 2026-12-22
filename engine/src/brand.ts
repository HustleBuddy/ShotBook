import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
} from 'node:fs'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import {
  type AspectRatio,
  type AssetEntryReport,
  type AssetKind,
  type AssetScanReport,
  type BrandCheckReport,
  type BrandDesign,
  type BrandTheme,
  type ContrastPairReport,
  DEFAULT_BRAND,
} from '@shotbook/shared'
import { sanitizeFont } from './html.ts'
import { shortsSafeBottomPx } from './safe-area.ts'

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov'])
const SYSTEM_FONT_FAMILIES = new Set([
  'system-ui',
  '-apple-system',
  'blinkmacsystemfont',
  'segoe ui',
  'sans-serif',
  'serif',
  'monospace',
  'ui-monospace',
  'ui-sans-serif',
  'ui-serif',
  'sfmono-regular',
  'menlo',
  'monaco',
  'consolas',
  'liberation mono',
  'arial',
  'helvetica',
  'helvetica neue',
  'times new roman',
  'courier new',
  'inherit',
  'sans',
])
const SAFE_FONT_FAMILY_RE = /^[a-zA-Z0-9\s-]+$/
const LEGACY_README_PATTERNS: Array<{ token: string; re: RegExp }> = [
  { token: 'edit_kit', re: /\bedit_kit\b/i },
  { token: 'shots.py', re: /\bshots\.py\b/i },
  { token: 'still=True', re: /\bstill\s*=\s*True\b/i },
  { token: 'mark=', re: /\bmark\s*=/i },
]

export interface RgbaColor {
  r: number
  g: number
  b: number
  a: number
}

function escapeHtmlBasic(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** Parse `#RGB`, `#RRGGBB`, `#RRGGBBAA`, `rgb(...)`, or `rgba(...)` into RGBA 0..255/0..1. */
export function parseCssColor(raw: string | undefined): RgbaColor | null {
  if (!raw) return null
  const trimmed = raw.trim()
  const hex3 = /^#([0-9a-fA-F]{3})$/.exec(trimmed)
  if (hex3?.[1]) {
    const h = hex3[1]
    return {
      r: Number.parseInt((h[0] ?? '0') + (h[0] ?? '0'), 16),
      g: Number.parseInt((h[1] ?? '0') + (h[1] ?? '0'), 16),
      b: Number.parseInt((h[2] ?? '0') + (h[2] ?? '0'), 16),
      a: 1,
    }
  }
  const hex6 = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(trimmed)
  if (hex6?.[1]) {
    const rgb = hex6[1]
    const alpha = hex6[2] ? Number.parseInt(hex6[2], 16) / 255 : 1
    return {
      r: Number.parseInt(rgb.slice(0, 2), 16),
      g: Number.parseInt(rgb.slice(2, 4), 16),
      b: Number.parseInt(rgb.slice(4, 6), 16),
      a: alpha,
    }
  }
  const rgbMatch =
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0|1|0?\.\d+))?\s*\)$/i.exec(
      trimmed,
    )
  if (rgbMatch) {
    const r = Math.min(255, Number.parseInt(rgbMatch[1] ?? '0', 10))
    const g = Math.min(255, Number.parseInt(rgbMatch[2] ?? '0', 10))
    const b = Math.min(255, Number.parseInt(rgbMatch[3] ?? '0', 10))
    const a =
      rgbMatch[4] !== undefined ? Math.max(0, Math.min(1, Number.parseFloat(rgbMatch[4]))) : 1
    return { r, g, b, a }
  }
  return null
}

function compositeOver(fg: RgbaColor, bg: RgbaColor): RgbaColor {
  const a = fg.a
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  }
}

export function relativeLuminance(color: RgbaColor): number {
  const channel = (v: number): number => {
    const s = Math.max(0, Math.min(1, v / 255))
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
}

/** Compute deterministic WCAG 2.1 contrast ratio between two CSS colors (alpha-composited over bg). */
export function computeContrastRatio(foreground: string, background: string): number | null {
  const rawBg = parseCssColor(background)
  const rawFg = parseCssColor(foreground)
  if (!rawBg || !rawFg) return null
  const bg = rawBg.a < 1 ? compositeOver(rawBg, { r: 0, g: 0, b: 0, a: 1 }) : rawBg
  const fg = rawFg.a < 1 ? compositeOver(rawFg, bg) : rawFg
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100
}

/** Infer `'dark' | 'light'` theme from `brand.theme` or `colors.background` luminance. */
export function inferBrandTheme(brand: BrandDesign): BrandTheme {
  if (brand.theme === 'dark' || brand.theme === 'light') return brand.theme
  const bg = parseCssColor(brand.colors.background)
  if (!bg) return 'dark'
  return relativeLuminance(bg) > 0.35 ? 'light' : 'dark'
}

/** Pick a crisp foreground color (`brand.colors.onAccent`, `#0F1015`, or `#FFFFFF`) for accent fills. */
export function pickOnAccentColor(brand: BrandDesign): string {
  if (brand.colors.onAccent && parseCssColor(brand.colors.onAccent)) {
    return brand.colors.onAccent
  }
  const darkCandidate = '#0F1015'
  const lightCandidate = '#FFFFFF'
  const darkRatio = computeContrastRatio(darkCandidate, brand.colors.accent) ?? 0
  const lightRatio = computeContrastRatio(lightCandidate, brand.colors.accent) ?? 0
  return darkRatio >= lightRatio ? darkCandidate : lightCandidate
}

/** Extract external Google Font family names from `brand.fonts`, ignoring system stacks. */
export function extractWebFontFamilies(brand: BrandDesign): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const stacks = [brand.fonts.display, brand.fonts.body, brand.fonts.mono, brand.fonts.accent ?? '']
  for (const stack of stacks) {
    for (const part of stack.split(',')) {
      const cleaned = part.trim().replace(/^['"]|['"]$/g, '')
      const lower = cleaned.toLowerCase()
      if (
        !cleaned ||
        SYSTEM_FONT_FAMILIES.has(lower) ||
        !SAFE_FONT_FAMILY_RE.test(cleaned) ||
        seen.has(lower)
      ) {
        continue
      }
      seen.add(lower)
      out.push(cleaned)
      if (out.length >= 4) return out
    }
  }
  return out
}

/** Build Google Fonts stylesheet `<link>` tags for non-system brand fonts, or empty string. */
export function buildGoogleFontsLinks(brand: BrandDesign): string {
  const families = extractWebFontFamilies(brand)
  if (families.length === 0) return ''
  const query = families
    .map((f) => `family=${encodeURIComponent(f).replaceAll('%20', '+')}:wght@400;500;600;700;800`)
    .join('&')
  const href = `https://fonts.googleapis.com/css2?${query}&display=swap`
  return `<link rel="preconnect" href="https://fonts.googleapis.com" />\n  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />\n  <link rel="stylesheet" href="${escapeHtmlBasic(href)}" />`
}

function classifyContrastLevel(ratio: number | null): ContrastPairReport['level'] {
  if (ratio === null) return 'UNKNOWN'
  if (ratio >= 7.0) return 'AAA'
  if (ratio >= 4.5) return 'AA'
  if (ratio >= 3.0) return 'LARGE'
  return 'FAIL'
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a)
  let y = Math.abs(b)
  while (y !== 0) {
    const t = x % y
    x = y
    y = t
  }
  return x || 1
}

function formatAspect(width: number, height: number): string {
  const d = gcd(width, height)
  return `${Math.round(width / d)}:${Math.round(height / d)}`
}

/** Parse dimensions and alpha support directly from PNG, JPEG, or WebP headers. */
export function inspectImageHeader(
  bytes: Uint8Array,
  ext: string,
): { width: number; height: number; hasAlpha: boolean } | null {
  const lowerExt = ext.toLowerCase()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  if (
    lowerExt === '.png' &&
    bytes.byteLength >= 26 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const ihdr =
      bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52
    if (!ihdr) return null
    const width = view.getUint32(16, false)
    const height = view.getUint32(20, false)
    const colorType = bytes[25] ?? 2
    return { width, height, hasAlpha: colorType === 4 || colorType === 6 }
  }

  if (
    (lowerExt === '.jpg' || lowerExt === '.jpeg') &&
    bytes.byteLength >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8
  ) {
    let offset = 2
    while (offset + 4 < bytes.byteLength) {
      if (bytes[offset] !== 0xff) break
      while (offset < bytes.byteLength && bytes[offset] === 0xff) offset++
      if (offset >= bytes.byteLength) break
      const marker = bytes[offset] ?? 0
      offset++
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd9)) continue
      if (offset + 2 > bytes.byteLength) break
      const segLen = view.getUint16(offset, false)
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      if (isSof && offset + 7 <= bytes.byteLength) {
        const height = view.getUint16(offset + 3, false)
        const width = view.getUint16(offset + 5, false)
        return { width, height, hasAlpha: false }
      }
      offset += segLen
    }
    return null
  }

  if (
    lowerExt === '.webp' &&
    bytes.byteLength >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(
      bytes[12] ?? 0,
      bytes[13] ?? 0,
      bytes[14] ?? 0,
      bytes[15] ?? 0,
    )
    if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = view.getUint16(26, true) & 0x3fff
      const height = view.getUint16(28, true) & 0x3fff
      return { width, height, hasAlpha: false }
    }
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const b0 = bytes[21] ?? 0
      const b1 = bytes[22] ?? 0
      const b2 = bytes[23] ?? 0
      const b3 = bytes[24] ?? 0
      const width = 1 + (((b1 & 0x3f) << 8) | b0)
      const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6))
      return { width, height, hasAlpha: Boolean(b3 & 0x10) }
    }
    if (chunk === 'VP8X') {
      const flags = bytes[20] ?? 0
      const width = 1 + ((bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16))
      const height = 1 + ((bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16))
      return { width, height, hasAlpha: Boolean(flags & 0x10) }
    }
  }
  return null
}

function classifyAssetKind(name: string, ext: string, width?: number, height?: number): AssetKind {
  const lower = name.toLowerCase()
  if (VIDEO_EXTS.has(ext)) return 'video'
  if (!IMAGE_EXTS.has(ext)) return 'other'
  if (lower.includes('logo') && lower.includes('dark')) return 'logo-dark'
  if (lower.includes('logo') && (width ?? 0) <= 160 && (height ?? 0) <= 160) return 'icon'
  if (lower.includes('logo')) return 'logo-light'
  if (lower.includes('icon') || lower.includes('favicon') || lower.includes('badge')) return 'icon'
  if (/\bvs\b/i.test(lower) || lower.includes('comparison')) return 'comparison'
  if (
    lower.includes('screen') ||
    lower.includes('desktop') ||
    lower.includes('app') ||
    lower.includes('ui') ||
    lower.includes('dashboard') ||
    lower.includes('mode')
  ) {
    return 'screenshot'
  }
  if (lower.includes('mascot') || lower.includes('robot') || lower.includes('avatar')) {
    return 'mascot'
  }
  return 'photo'
}

function collectAssetFiles(dir: string, rootDir: string, out: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      collectAssetFiles(full, rootDir, out)
      continue
    }
    const ext = extname(entry.name).toLowerCase()
    if (IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext)) {
      out.push(relative(rootDir, full).replaceAll('\\', '/'))
    }
  }
}

function inspectImageHeaderFromFile(
  absPath: string,
  ext: string,
  sizeBytes: number,
): { width: number; height: number; hasAlpha: boolean } | null {
  const headSize = Math.min(sizeBytes, 65_536)
  if (headSize > 0) {
    const buf = Buffer.allocUnsafe(headSize)
    const fd = openSync(absPath, 'r')
    try {
      const bytesRead = readSync(fd, buf, 0, headSize, 0)
      const parsed = inspectImageHeader(new Uint8Array(buf.buffer, buf.byteOffset, bytesRead), ext)
      if (parsed || sizeBytes <= headSize) return parsed
    } finally {
      closeSync(fd)
    }
  }
  return inspectImageHeader(new Uint8Array(readFileSync(absPath)), ext)
}

/** Scan `assets/` (or parent `../assets/`) for media files, dimensions, alpha, and catalog issues. */
export function scanProjectAssets(projectDir: string): AssetScanReport {
  const resolvedProject = resolve(projectDir)
  const localAssets = join(resolvedProject, 'assets')
  const parentAssets = join(dirname(resolvedProject), 'assets')
  const assetsDir = existsSync(localAssets)
    ? localAssets
    : existsSync(parentAssets)
      ? parentAssets
      : localAssets

  if (!existsSync(assetsDir)) {
    return {
      assetsDir,
      exists: false,
      legacyReadmeTools: [],
      assets: [],
      warnings: [`No assets directory found at ${assetsDir}.`],
    }
  }

  const relPrefix = assetsDir === parentAssets ? '../assets' : 'assets'
  const files: string[] = []
  collectAssetFiles(assetsDir, assetsDir, files)

  const assets: AssetEntryReport[] = []
  const warnings: string[] = []
  for (const relFile of files) {
    const abs = join(assetsDir, relFile)
    const st = statSync(abs)
    const ext = extname(relFile).toLowerCase()
    const name = basename(relFile)
    const entryWarnings: string[] = []
    let width: number | undefined
    let height: number | undefined
    let hasAlpha: boolean | undefined

    if (IMAGE_EXTS.has(ext)) {
      const header = inspectImageHeaderFromFile(abs, ext, st.size)
      if (header) {
        width = header.width
        height = header.height
        hasAlpha = header.hasAlpha
        if (Math.max(width, height) <= 160) {
          entryWarnings.push(
            `Small raster (${width}x${height}); keep <= 160px wide (icons/badges only) to avoid blur.`,
          )
        }
      } else {
        entryWarnings.push(`Could not parse ${ext} image dimensions.`)
      }
    }
    if (relFile.includes(' ')) {
      entryWarnings.push('Filename contains spaces; keep exact quoted path in shots.json.')
    }

    const kind = classifyAssetKind(name, ext, width, height)
    const assetPath = `${relPrefix}/${relFile}`
    assets.push({
      path: assetPath,
      name,
      ext,
      sizeBytes: st.size,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(width && height ? { aspectRatio: formatAspect(width, height) } : {}),
      ...(hasAlpha !== undefined ? { hasAlpha } : {}),
      kind,
      warnings: entryWarnings,
    })
  }

  const readmeAbs = join(assetsDir, 'README.md')
  const hasReadme = existsSync(readmeAbs)
  const legacyReadmeTools: string[] = []
  if (hasReadme) {
    const text = readFileSync(readmeAbs, 'utf8')
    for (const pat of LEGACY_README_PATTERNS) {
      if (pat.re.test(text)) legacyReadmeTools.push(pat.token)
    }
    if (legacyReadmeTools.length > 0) {
      warnings.push(
        `assets/README.md still references non-Shotbook conventions (${legacyReadmeTools.join(', ')}); update it with \`shotbook assets --update-readme\`.`,
      )
    }
  } else if (assets.length > 0) {
    warnings.push(
      'assets/ contains media files without assets/README.md; run `shotbook assets --update-readme` to catalog them.',
    )
  }

  return {
    assetsDir,
    exists: true,
    ...(hasReadme ? { readmePath: readmeAbs } : {}),
    legacyReadmeTools,
    assets,
    warnings,
  }
}

/** Suggest Shotbook scene kind and placement note for an asset scan entry. */
export function suggestShotbookUsage(asset: AssetEntryReport): {
  sceneKind: string
  usage: string
} {
  switch (asset.kind) {
    case 'logo-dark':
      return {
        sceneKind: '`endcard` (`theme: "dark"`) / dark watermark',
        usage: 'Use on dark `#0F1015` / `#111318` endcards and dark title cards.',
      }
    case 'logo-light':
      return {
        sceneKind: '`endcard` (`theme: "light"`) / light browser card',
        usage: 'Use on light backgrounds (`#F8FAFC` / `#FFFFFF`) or inside a light header pill.',
      }
    case 'icon':
      return {
        sceneKind: 'Small badge (`<= 160px`) / `brand.logos.icon`',
        usage: 'Keep near native icon size; avoid full-frame scaling.',
      }
    case 'mascot':
      return {
        sceneKind: '`split` / `endcard` / `screen` card',
        usage: asset.hasAlpha
          ? 'Transparent cutout composites cleanly on dark or light surfaces.'
          : 'Square mascot visual; use in `split` or `screen` (`object-fit: contain`) to avoid cropping.',
      }
    case 'comparison':
      return {
        sceneKind: '`screen` / `clip`',
        usage:
          'Full-frame side-by-side comparison visual; avoid overlapping badges or captions over labels.',
      }
    case 'screenshot':
      return {
        sceneKind: '`screen` / `browser` / `split` (with optional `highlight`)',
        usage: 'Real product UI frame; keep key UI text clear of captions and badges.',
      }
    case 'video':
      return {
        sceneKind: '`clip` / `broll`',
        usage:
          'Motion capture (`clip` preserves full frame; `broll` crops full-bleed with zero text overlay).',
      }
    default:
      return {
        sceneKind: '`broll` / `split`',
        usage:
          'Atmospheric or supporting imagery; add a dark scrim before placing captions over bright areas.',
      }
  }
}

/** Generate a Shotbook-native `assets/README.md` catalog from scanned media files. */
export function buildAssetsReadmeMarkdown(scan: AssetScanReport, brandName = 'Project'): string {
  const rows = scan.assets.map((asset) => {
    const dims = asset.width && asset.height ? `${asset.width}x${asset.height}` : 'video'
    const alpha = asset.hasAlpha ? 'alpha' : 'opaque'
    const hint = suggestShotbookUsage(asset)
    return `| \`${asset.path}\` | ${asset.kind} | ${dims} (${alpha}) | ${hint.sceneKind} | ${hint.usage} |`
  })
  return `# ${brandName} Brand & Product Assets (\`assets/\`)

Cataloged for Shotbook scenes (\`shots.json\`). Reference these relative paths inside \`screen\`, \`browser\`, \`clip\`, \`split\`, \`comparison\`, \`broll\`, or \`endcard\`.

| Asset path | Role | Dimensions | Recommended Shotbook scene | Notes |
| --- | --- | --- | --- | --- |
${rows.length > 0 ? rows.join('\n') : '| *(none yet)* | — | — | — | Drop PNG/JPG/WebP/MP4 assets here and run `shotbook assets --update-readme`. |'}
`
}

function resolveProjectAssetRelPath(projectDir: string, relPath: string): string | null {
  const trimmed = relPath.trim()
  if (!trimmed) return null
  const candidate = resolve(projectDir, trimmed)
  if (existsSync(candidate)) return candidate
  const parentAsset = resolve(dirname(projectDir), trimmed.replace(/^\.\.\//, ''))
  if (existsSync(parentAsset)) return parentAsset
  return null
}

/** Compute deterministic WCAG contrast checks and validate brand/asset consistency. */
export function evaluateBrandDesign(
  brand: BrandDesign,
  opts: {
    brandFound: boolean
    projectDir: string
    aspectRatio?: AspectRatio
    width?: number
    height?: number
    scan?: AssetScanReport
  },
): BrandCheckReport {
  const theme = inferBrandTheme(brand)
  const onAccent = pickOnAccentColor(brand)
  const pairs: Array<{ label: string; fg: string; bg: string; min: number }> = [
    { label: 'Text on background', fg: brand.colors.text, bg: brand.colors.background, min: 4.5 },
    { label: 'Text on surface', fg: brand.colors.text, bg: brand.colors.surface, min: 4.5 },
    { label: 'Muted on background', fg: brand.colors.muted, bg: brand.colors.background, min: 4.5 },
    { label: 'Muted on surface', fg: brand.colors.muted, bg: brand.colors.surface, min: 3.0 },
    {
      label: 'Accent on background',
      fg: brand.colors.accent,
      bg: brand.colors.background,
      min: 3.0,
    },
    {
      label: 'Secondary accent on background',
      fg: brand.colors.secondaryAccent,
      bg: brand.colors.background,
      min: 3.0,
    },
    { label: 'On-accent text on accent', fg: onAccent, bg: brand.colors.accent, min: 4.5 },
  ]

  const contrast: ContrastPairReport[] = pairs.map((p) => {
    const ratio = computeContrastRatio(p.fg, p.bg)
    const level = classifyContrastLevel(ratio)
    const passed = ratio !== null && ratio >= p.min
    return {
      label: p.label,
      foreground: p.fg,
      background: p.bg,
      ratio,
      requiredRatio: p.min,
      level,
      passed,
    }
  })

  const warnings: string[] = []
  if (!opts.brandFound) {
    warnings.push('No brand/design.json found; evaluated Neutral Default tokens.')
  }
  for (const c of contrast) {
    if (!c.passed) {
      warnings.push(
        `${c.label} contrast is ${c.ratio !== null ? `${c.ratio.toFixed(2)}:1` : 'unparseable'} (${c.foreground} on ${c.background}; need >= ${c.requiredRatio}:1).`,
      )
    }
  }

  const aspect = opts.aspectRatio ?? '16:9'
  const height = opts.height ?? (aspect === '9:16' ? 1920 : 1080)
  if (brand.captions.enabled) {
    const activeBottom = brand.captions.byAspect?.[aspect]?.maxBottomY ?? brand.captions.maxBottomY
    if (activeBottom > height) {
      warnings.push(
        `captions.maxBottomY (${activeBottom}px) exceeds ${aspect} canvas height (${height}px).`,
      )
    } else if (aspect === '16:9' && activeBottom < height - 260) {
      warnings.push(
        `captions.maxBottomY (${activeBottom}px) sits ${height - activeBottom}px above the 16:9 bottom edge; ~940-980px keeps captions cleanly in the lower safe area.`,
      )
    } else if (aspect === '9:16' && activeBottom > shortsSafeBottomPx(height)) {
      warnings.push(
        `captions.maxBottomY (${activeBottom}px) puts 9:16 captions under the TikTok, Reels, and Shorts buttons; set captions.byAspect["9:16"].maxBottomY to ${shortsSafeBottomPx(height)} or less.`,
      )
    }
  }

  if (brand.logos) {
    for (const [slot, rel] of Object.entries(brand.logos)) {
      if (!rel) continue
      if (!resolveProjectAssetRelPath(opts.projectDir, rel)) {
        warnings.push(`Configured brand.logos.${slot} file not found: ${rel}`)
      }
    }
  }

  const scan = opts.scan ?? scanProjectAssets(opts.projectDir)
  const assetWarnings = [...scan.warnings]
  for (const a of scan.assets) {
    for (const w of a.warnings) assetWarnings.push(`${a.path}: ${w}`)
  }

  const passed = contrast.every((c) => c.passed) && !warnings.some((w) => w.includes('exceeds'))

  return {
    passed,
    brandFound: opts.brandFound,
    brandName: brand.name,
    theme,
    contrast,
    warnings,
    assetWarnings,
  }
}

/** Generate a deterministic, self-contained `brand/preview.html` with computed WCAG ratios and clean asset frames. */
export function renderBrandPreviewHtml(opts: {
  brand: BrandDesign
  report: BrandCheckReport
  scan: AssetScanReport
  projectDir: string
  outDir: string
}): string {
  const { brand, report, scan } = opts
  const onAccent = pickOnAccentColor(brand)
  const fontLinks = buildGoogleFontsLinks(brand)
  const isLight = report.theme === 'light'

  const resolvePreviewSrc = (relPath: string | undefined): string | null => {
    if (!relPath) return null
    const abs = resolveProjectAssetRelPath(opts.projectDir, relPath)
    if (!abs) return null
    return relative(opts.outDir, abs).replaceAll('\\', '/')
  }

  const preferredLogo =
    (isLight ? resolvePreviewSrc(brand.logos?.light) : resolvePreviewSrc(brand.logos?.dark)) ??
    resolvePreviewSrc(
      scan.assets.find((a) => a.kind === (isLight ? 'logo-light' : 'logo-dark'))?.path,
    ) ??
    resolvePreviewSrc(
      scan.assets.find((a) => a.kind === 'logo-dark' || a.kind === 'logo-light')?.path,
    )

  const darkLogo =
    resolvePreviewSrc(brand.logos?.dark) ??
    resolvePreviewSrc(scan.assets.find((a) => a.kind === 'logo-dark')?.path)
  const lightLogo =
    resolvePreviewSrc(brand.logos?.light) ??
    resolvePreviewSrc(scan.assets.find((a) => a.kind === 'logo-light')?.path)

  const swatches: Array<{ label: string; hex: string; fg: string }> = [
    { label: 'Background', hex: brand.colors.background, fg: brand.colors.text },
    { label: 'Surface', hex: brand.colors.surface, fg: brand.colors.text },
    { label: 'Border', hex: brand.colors.border, fg: brand.colors.text },
    { label: 'Text', hex: brand.colors.text, fg: brand.colors.background },
    { label: 'Muted', hex: brand.colors.muted, fg: brand.colors.background },
    { label: 'Accent', hex: brand.colors.accent, fg: onAccent },
    {
      label: 'Secondary',
      hex: brand.colors.secondaryAccent,
      fg:
        (computeContrastRatio('#0F1015', brand.colors.secondaryAccent) ?? 0) >= 4.5
          ? '#0F1015'
          : '#FFFFFF',
    },
    { label: 'Positive', hex: brand.colors.positive, fg: onAccent },
    { label: 'Danger', hex: brand.colors.danger, fg: '#FFFFFF' },
    { label: 'On Accent', hex: onAccent, fg: brand.colors.accent },
  ]

  const contrastRows = report.contrast
    .map((c) => {
      const ratioText = c.ratio !== null ? `${c.ratio.toFixed(2)}:1` : 'n/a'
      const badgeCls = c.passed ? 'badge-pass' : 'badge-warn'
      return `<div class="contrast-row"><span>${escapeHtmlBasic(c.label)}</span><code>${escapeHtmlBasic(c.foreground)} / ${escapeHtmlBasic(c.background)}</code><span class="badge ${badgeCls}">${ratioText} · ${c.level}</span></div>`
    })
    .join('\n      ')

  const mediaCards = scan.assets
    .filter((a) => IMAGE_EXTS.has(a.ext))
    .slice(0, 8)
    .map((asset) => {
      const rel = resolvePreviewSrc(asset.path)
      if (!rel) return ''
      const dims = asset.width && asset.height ? `${asset.width}×${asset.height}` : ''
      const surfaceCls = asset.kind === 'logo-light' ? 'media-box-light' : 'media-box-dark'
      return `<div class="asset-card">
        <div class="media-box ${surfaceCls}"><img src="${escapeHtmlBasic(rel)}" alt="${escapeHtmlBasic(asset.name)}" /></div>
        <div class="asset-meta"><strong>${escapeHtmlBasic(asset.name)}</strong><span>${escapeHtmlBasic(asset.kind)}${dims ? ` · ${dims}` : ''}</span></div>
      </div>`
    })
    .filter(Boolean)
    .join('\n      ')

  const cap16x9 = brand.captions.byAspect?.['16:9']?.maxBottomY ?? brand.captions.maxBottomY
  const cap16x9Pct = Math.round(((1080 - Math.min(1040, cap16x9)) / 1080) * 100)
  const cap9x16 =
    brand.captions.byAspect?.['9:16']?.maxBottomY ??
    (brand.captions.maxBottomY <= 1080 ? shortsSafeBottomPx(1920) : brand.captions.maxBottomY)
  const cap9x16Pct = Math.round(((1920 - Math.min(1860, cap9x16)) / 1920) * 100)

  const sourcesSummary = [
    brand.sources?.website ? `Website: ${brand.sources.website}` : null,
    brand.sources?.instagram ? `Instagram: ${brand.sources.instagram}` : null,
    brand.sources?.youtube ? `YouTube: ${brand.sources.youtube}` : null,
  ]
    .filter((v): v is string => Boolean(v))
    .join(' · ')

  const rulesHtml = (brand.rules ?? [])
    .map((r) => `<li>${escapeHtmlBasic(r)}</li>`)
    .join('\n        ')

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtmlBasic(brand.name)} — Shotbook Brand Preview</title>
  ${fontLinks}
  <style>
    :root {
      --bg: ${escapeHtmlBasic(brand.colors.background)};
      --surface: ${escapeHtmlBasic(brand.colors.surface)};
      --border: ${escapeHtmlBasic(brand.colors.border)};
      --text: ${escapeHtmlBasic(brand.colors.text)};
      --muted: ${escapeHtmlBasic(brand.colors.muted)};
      --accent: ${escapeHtmlBasic(brand.colors.accent)};
      --accent-2: ${escapeHtmlBasic(brand.colors.secondaryAccent)};
      --on-accent: ${escapeHtmlBasic(onAccent)};
      --positive: ${escapeHtmlBasic(brand.colors.positive)};
      --danger: ${escapeHtmlBasic(brand.colors.danger)};
      --font-display: ${sanitizeFont(brand.fonts.display, DEFAULT_BRAND.fonts.display)};
      --font-body: ${sanitizeFont(brand.fonts.body, DEFAULT_BRAND.fonts.body)};
      --font-mono: ${sanitizeFont(brand.fonts.mono, DEFAULT_BRAND.fonts.mono)};
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.55 var(--font-body); }
    main { max-width: 1160px; margin: 0 auto; padding: 40px 24px 64px; }
    h1, h2, h3, p { margin-top: 0; }
    .topbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 28px; }
    .brand-id { display: flex; align-items: center; gap: 16px; }
    .brand-id img { max-height: 44px; max-width: 240px; width: auto; object-fit: contain; }
    .pill { display: inline-flex; align-items: center; gap: 8px; padding: 5px 12px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface); color: var(--muted); font: 12px/1.2 var(--font-mono); }
    .hero-title { font-family: var(--font-display); font-size: clamp(30px, 4.4vw, 52px); font-weight: 800; line-height: 1.08; letter-spacing: -0.025em; margin-bottom: 10px; }
    .hero-title span { color: var(--accent); }
    .muted { color: var(--muted); }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; margin-top: 24px; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 18px; padding: 22px; }
    .card h2 { font-family: var(--font-display); font-size: 17px; margin-bottom: 14px; }
    .swatches { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; }
    .swatch { min-height: 82px; border-radius: 12px; padding: 9px; border: 1px solid var(--border); display: flex; flex-direction: column; justify-content: flex-end; font-size: 11px; overflow: hidden; }
    .swatch strong { font-size: 11px; }
    .contrast-row { display: grid; grid-template-columns: 1.2fr 1.1fr auto; gap: 10px; align-items: center; padding: 7px 0; border-bottom: 1px solid var(--border); font-size: 12px; }
    .contrast-row code { font-family: var(--font-mono); color: var(--muted); font-size: 11px; }
    .badge { padding: 3px 8px; border-radius: 999px; font: 600 11px/1.2 var(--font-mono); }
    .badge-pass { background: color-mix(in srgb, var(--positive) 18%, transparent); color: var(--positive); }
    .badge-warn { background: color-mix(in srgb, var(--danger) 18%, transparent); color: var(--danger); }
    .type-sample { display: flex; flex-direction: column; gap: 6px; padding-bottom: 14px; margin-bottom: 12px; border-bottom: 1px solid var(--border); }
    .type-display { font-family: var(--font-display); font-size: 22px; font-weight: 800; }
    .type-mono { font-family: var(--font-mono); color: var(--accent-2); font-size: 13px; }
    .logo-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 12px; }
    .logo-slot { border-radius: 12px; padding: 16px; min-height: 86px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; border: 1px solid var(--border); }
    .logo-slot-dark { background: #0F1015; color: #F8FAFC; }
    .logo-slot-light { background: #F8FAFC; color: #0F172A; }
    .logo-slot img { max-height: 40px; max-width: 100%; object-fit: contain; }
    .logo-slot small { font: 11px/1 var(--font-mono); opacity: 0.75; }
    .safe-pair { display: grid; grid-template-columns: 1.4fr 0.8fr; gap: 14px; align-items: stretch; }
    .safe-frame { position: relative; background: var(--bg); border: 1px dashed var(--border); border-radius: 12px; min-height: 220px; padding: 22px 16px 88px; display: flex; align-items: flex-start; justify-content: center; text-align: center; overflow: hidden; }
    .safe-cap { position: absolute; left: 50%; transform: translateX(-50%); background: rgba(12, 14, 20, 0.9); color: #F9FAFB; border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 8px; padding: 6px 12px; font-size: 12px; font-weight: 700; white-space: nowrap; }
    .cta-pill { display: inline-block; margin-top: 10px; padding: 7px 14px; border-radius: 999px; background: var(--accent); color: var(--on-accent); font-weight: 700; font-size: 13px; }
    .assets-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: 12px; }
    .asset-card { border: 1px solid var(--border); border-radius: 12px; overflow: hidden; background: var(--bg); }
    .media-box { height: 130px; display: flex; align-items: center; justify-content: center; padding: 10px; }
    .media-box-dark { background: #0F1015; }
    .media-box-light { background: #F8FAFC; }
    .media-box img { max-width: 100%; max-height: 100%; object-fit: contain; }
    .asset-meta { padding: 8px 10px; display: flex; flex-direction: column; gap: 2px; font-size: 11px; border-top: 1px solid var(--border); }
    .asset-meta strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .asset-meta span { color: var(--muted); font-family: var(--font-mono); font-size: 10px; }
    ul.rules { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--muted); }
    @media (max-width: 820px) { .grid, .safe-pair, .logo-pair { grid-template-columns: 1fr; } .swatches { grid-template-columns: repeat(2, 1fr); } .assets-grid { grid-template-columns: repeat(2, 1fr); } }
  </style>
</head>
<body>
  <main>
    <div class="topbar">
      <div class="brand-id">
        ${preferredLogo ? `<img src="${escapeHtmlBasic(preferredLogo)}" alt="${escapeHtmlBasic(brand.name)}" />` : `<strong>${escapeHtmlBasic(brand.name)}</strong>`}
        <span class="pill">THEME: ${report.theme.toUpperCase()} · ${brand.audio.targetLufs} LUFS</span>
      </div>
      ${sourcesSummary ? `<span class="pill">${escapeHtmlBasic(sourcesSummary)}</span>` : ''}
    </div>
    <h1 class="hero-title">${escapeHtmlBasic(brand.name)}.<br /><span>Verified brand tokens.</span></h1>
    <p class="muted">Generated by Shotbook from <code>brand/design.json</code> and <code>assets/</code> with deterministic WCAG 2.1 contrast math.</p>

    <div class="grid">
      <section class="card" style="grid-column: 1 / -1;">
        <h2>Palette (${swatches.length} tokens)</h2>
        <div class="swatches">
          ${swatches
            .map(
              (s) =>
                `<div class="swatch" style="background:${escapeHtmlBasic(s.hex)};color:${escapeHtmlBasic(s.fg)}"><strong>${escapeHtmlBasic(s.label)}</strong><span>${escapeHtmlBasic(s.hex)}</span></div>`,
            )
            .join('\n          ')}
        </div>
      </section>

      <section class="card">
        <h2>Typography &amp; computed WCAG contrast</h2>
        <div class="type-sample">
          <div class="type-display">Display — ${escapeHtmlBasic(brand.fonts.display.split(',')[0] ?? brand.fonts.display)}</div>
          <div>Body — ${escapeHtmlBasic(brand.fonts.body.split(',')[0] ?? brand.fonts.body)}</div>
          <div class="type-mono">Mono — ${escapeHtmlBasic(brand.fonts.mono.split(',')[0] ?? brand.fonts.mono)}</div>
        </div>
        ${contrastRows}
      </section>

      <section class="card">
        <h2>Captions &amp; logo contrast slots</h2>
        <div class="safe-pair">
          <div class="safe-frame">
            <div>
              <div style="font-family:var(--font-display);font-weight:800;font-size:20px">16:9 Scene<br /><span style="color:var(--accent)">Headline accent</span></div>
              <span class="cta-pill">On-accent CTA</span>
            </div>
            <span class="safe-cap" style="bottom:${Math.max(8, Math.min(45, cap16x9Pct))}%">16:9 captions · y≤${cap16x9}</span>
          </div>
          <div class="safe-frame">
            <div style="font-size:12px;color:var(--muted)">9:16 Reel / Short</div>
            <span class="safe-cap" style="bottom:${Math.max(8, Math.min(48, cap9x16Pct))}%">9:16 · y≤${cap9x16}</span>
          </div>
        </div>
        <div class="logo-pair">
          <div class="logo-slot logo-slot-dark">
            ${darkLogo ? `<img src="${escapeHtmlBasic(darkLogo)}" alt="Dark-surface logo" />` : '<span>No dark-bg logo</span>'}
            <small>Dark surface (#0F1015)</small>
          </div>
          <div class="logo-slot logo-slot-light">
            ${lightLogo ? `<img src="${escapeHtmlBasic(lightLogo)}" alt="Light-surface logo" />` : '<span>No light-bg logo</span>'}
            <small>Light surface (#F8FAFC)</small>
          </div>
        </div>
      </section>

      ${
        mediaCards
          ? `<section class="card" style="grid-column: 1 / -1;">
        <h2>Discovered product &amp; brand assets (${scan.assets.length})</h2>
        <div class="assets-grid">
          ${mediaCards}
        </div>
      </section>`
          : ''
      }

      ${
        rulesHtml
          ? `<section class="card" style="grid-column: 1 / -1;">
        <h2>Brand rules</h2>
        <ul class="rules">
          ${rulesHtml}
        </ul>
      </section>`
          : ''
      }
    </div>
  </main>
</body>
</html>
`
}
