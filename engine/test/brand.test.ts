import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_BRAND } from '@shotbook/shared'
import {
  buildAssetsReadmeMarkdown,
  buildGoogleFontsLinks,
  computeContrastRatio,
  evaluateBrandDesign,
  extractWebFontFamilies,
  inferBrandTheme,
  inspectImageHeader,
  pickOnAccentColor,
  renderBrandPreviewHtml,
  scanProjectAssets,
} from '../src/brand.ts'
import { brandCssVars } from '../src/theme.ts'

function makeTinyPng(width: number, height: number, colorType = 6): Uint8Array {
  const buf = new Uint8Array(26)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  buf.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8)
  const view = new DataView(buf.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  buf[24] = 8
  buf[25] = colorType
  return buf
}

function makeTinyJpeg(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03,
  ])
}

describe('brand contrast, fonts, and asset verification', () => {
  test('computes deterministic WCAG 2.1 contrast ratios and accessible onAccent colors', () => {
    expect(computeContrastRatio('#F8FAFC', '#0F1015')).toBeCloseTo(18.16, 1)
    expect(computeContrastRatio('#0B2D5B', '#00C896')).toBeCloseTo(6.3, 1)
    expect(computeContrastRatio('#FFFFFF', '#00C896')).toBeCloseTo(2.16, 1)

    const lightBrand = {
      ...DEFAULT_BRAND,
      theme: undefined,
      colors: {
        ...DEFAULT_BRAND.colors,
        background: '#F8FAFC',
        accent: '#00C896',
        onAccent: undefined,
      },
    }
    expect(inferBrandTheme(lightBrand)).toBe('light')
    expect(pickOnAccentColor(lightBrand)).toBe('#0F1015')
  })

  test('extracts non-system Google Fonts safely', () => {
    const brand = {
      ...DEFAULT_BRAND,
      fonts: {
        display: 'Poppins, Inter, system-ui, sans-serif',
        body: 'Poppins, sans-serif',
        mono: 'JetBrains Mono, ui-monospace, monospace',
      },
    }
    expect(extractWebFontFamilies(brand)).toEqual(['Poppins', 'Inter', 'JetBrains Mono'])
    const links = buildGoogleFontsLinks(brand)
    expect(links).toContain('fonts.googleapis.com/css2?family=Poppins:wght@')
    expect(links).toContain('family=JetBrains+Mono:wght@')
  })

  test('quotes font names CSS would reject, and leaves the rest alone', () => {
    const fonts = {
      display: "Baloo 2, 'Exo 2', system-ui",
      body: 'Inter, sans-serif',
      mono: 'Fira Code',
    }
    const css = brandCssVars({ ...DEFAULT_BRAND, fonts })
    expect(css).toContain("--sb-font-display: 'Baloo 2', 'Exo 2', system-ui;")
    expect(css).toContain('--sb-font-body: Inter, sans-serif;')
    expect(css).toContain('--sb-font-mono: Fira Code;')
  })

  test('inspects PNG/JPEG headers, flags legacy README tools, and generates deterministic preview', () => {
    expect(inspectImageHeader(makeTinyPng(128, 128, 6), '.png')).toEqual({
      width: 128,
      height: 128,
      hasAlpha: true,
    })
    expect(inspectImageHeader(makeTinyJpeg(1376, 768), '.jpg')).toEqual({
      width: 1376,
      height: 768,
      hasAlpha: false,
    })

    const tmp = mkdtempSync(join(tmpdir(), 'shotbook-brand-eng-'))
    try {
      mkdirSync(join(tmp, 'assets'), { recursive: true })
      mkdirSync(join(tmp, 'brand'), { recursive: true })
      writeFileSync(join(tmp, 'assets', 'logo-horizontal-dark.png'), makeTinyPng(888, 222, 6))
      writeFileSync(join(tmp, 'assets', 'icon-128.png'), makeTinyPng(128, 128, 6))
      writeFileSync(join(tmp, 'assets', 'buddy_app_screen.png'), makeTinyPng(1228, 871, 6))
      writeFileSync(join(tmp, 'assets', 'hero.jpg'), makeTinyJpeg(1376, 768))
      writeFileSync(
        join(tmp, 'assets', 'README.md'),
        'Use `edit_kit` in `shots.py` with `still=True`.',
      )

      const scan = scanProjectAssets(tmp)
      expect(scan.exists).toBe(true)
      expect(scan.assets).toHaveLength(4)
      expect(scan.assets.find((a) => a.name === 'buddy_app_screen.png')?.kind).toBe('screenshot')
      expect(scan.legacyReadmeTools).toEqual(['edit_kit', 'shots.py', 'still=True'])
      expect(scan.warnings.some((w) => w.includes('non-Shotbook'))).toBe(true)

      const brand = {
        ...DEFAULT_BRAND,
        name: 'CrackWithBuddy',
        logos: { dark: 'assets/logo-horizontal-dark.png', icon: 'assets/icon-128.png' },
        colors: {
          ...DEFAULT_BRAND.colors,
          background: '#0F1015',
          surface: '#171923',
          text: '#F8FAFC',
          muted: '#A7AFBD',
          accent: '#00C896',
          secondaryAccent: '#00B4D8',
          onAccent: '#0B2D5B',
        },
        captions: { enabled: true, fontSizePx: 52, maxBottomY: 780 },
      }

      const report = evaluateBrandDesign(brand, {
        brandFound: true,
        projectDir: tmp,
        aspectRatio: '16:9',
        width: 1920,
        height: 1080,
      })
      expect(report.passed).toBe(true)
      expect(report.warnings.some((w) => w.includes('940-980px'))).toBe(true)

      const readme = buildAssetsReadmeMarkdown(scan, brand.name)
      expect(readme).toContain('`assets/logo-horizontal-dark.png`')
      expect(readme).toContain('`endcard`')

      const html = renderBrandPreviewHtml({
        brand,
        report,
        scan,
        projectDir: tmp,
        outDir: join(tmp, 'brand'),
      })
      expect(html).toContain('18.16:1 · AAA')
      expect(html).toContain('6.30:1 · AA')
      expect(html).toContain('../assets/logo-horizontal-dark.png')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
