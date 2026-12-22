import { type BrandDesign, DEFAULT_BRAND } from '@shotbook/shared'
import { pickOnAccentColor } from './brand.ts'
import { sanitizeColor, sanitizeFont } from './html.ts'

/** List sanitized colour variables, so a layer can switch palettes partway through a video. */
export function paletteCssVars(brand: BrandDesign): string {
  const c = brand.colors
  const d = DEFAULT_BRAND.colors
  const onAccent = pickOnAccentColor(brand)
  return `  --sb-bg: ${sanitizeColor(c.background, d.background)};
  --sb-surface: ${sanitizeColor(c.surface, d.surface)};
  --sb-border: ${sanitizeColor(c.border, d.border)};
  --sb-text: ${sanitizeColor(c.text, d.text)};
  --sb-muted: ${sanitizeColor(c.muted, d.muted)};
  --sb-accent: ${sanitizeColor(c.accent, d.accent)};
  --sb-accent-2: ${sanitizeColor(c.secondaryAccent, d.secondaryAccent)};
  --sb-on-accent: ${sanitizeColor(onAccent, '#0B1118')};
  --sb-positive: ${sanitizeColor(c.positive, d.positive)};
  --sb-danger: ${sanitizeColor(c.danger, d.danger)};`
}

/** Generate sanitized CSS custom properties from a Shotbook brand design object. */
export function brandCssVars(brand: BrandDesign): string {
  const f = brand.fonts
  const df = DEFAULT_BRAND.fonts
  const accentFont = f.accent ? `\n  --sb-font-accent: ${sanitizeFont(f.accent, df.display)};` : ''
  return `:root {
${paletteCssVars(brand)}
  --sb-font-display: ${sanitizeFont(f.display, df.display)};
  --sb-font-body: ${sanitizeFont(f.body, df.body)};
  --sb-font-mono: ${sanitizeFont(f.mono, df.mono)};${accentFont}
}`
}
