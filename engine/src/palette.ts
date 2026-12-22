import type { BrandDesign, SectionTheme } from '@shotbook/shared'
import {
  computeContrastRatio,
  inferBrandTheme,
  parseCssColor,
  pickOnAccentColor,
  type RgbaColor,
  relativeLuminance,
} from './brand.ts'

const INK = '#111318'
const PAPER = '#F7F7F4'
/** WCAG AA for body text, and for large text and graphics. */
const TEXT_CONTRAST = 4.5
const ACCENT_CONTRAST = 3

/** Recolour a brand for one section. Brand colours are reused wherever they stay readable. */
export function themeBrand(brand: BrandDesign, theme: SectionTheme | undefined): BrandDesign {
  if (!theme || theme === inferBrandTheme(brand)) return brand
  return theme === 'accent' ? onAccentGround(brand) : onOppositeGround(brand, theme)
}

function onOppositeGround(brand: BrandDesign, theme: 'light' | 'dark'): BrandDesign {
  const c = brand.colors
  // Swapping the brand's own text and background keeps both themes recognisably one brand
  const background =
    theme === 'light'
      ? pickIf(c.text, (lum) => lum > 0.75, PAPER)
      : pickIf(c.text, (lum) => lum < 0.06, INK)
  const text =
    theme === 'light'
      ? pickIf(c.background, (lum) => lum < 0.06, INK)
      : pickIf(c.background, (lum) => lum > 0.75, PAPER)
  const accent = readable(c.accent, background, text, ACCENT_CONTRAST)
  return {
    ...brand,
    theme,
    colors: {
      ...c,
      background,
      text,
      surface: theme === 'light' ? '#FFFFFF' : mix(background, text, 0.06),
      border: withAlpha(text, 0.16),
      muted: readable(mix(text, background, 0.4), background, text, TEXT_CONTRAST),
      accent,
      // Labels use this colour at small sizes, so it has to pass as text
      secondaryAccent: readable(c.secondaryAccent, background, text, TEXT_CONTRAST),
      onAccent: betterContrast(accent, [background, text]),
    },
  }
}

function onAccentGround(brand: BrandDesign): BrandDesign {
  const background = brand.colors.accent
  const wanted = pickOnAccentColor(brand)
  // The brand's button text can be fine at button size and still too faint for a whole section
  const text =
    (computeContrastRatio(wanted, background) ?? 0) >= TEXT_CONTRAST
      ? wanted
      : betterContrast(background, ['#FFFFFF', '#000000'])
  return {
    ...brand,
    theme: luminanceOf(background) > 0.35 ? 'light' : 'dark',
    colors: {
      ...brand.colors,
      background,
      text,
      surface: mix(background, text, 0.1),
      border: withAlpha(text, 0.28),
      muted: readable(mix(text, background, 0.25), background, text, TEXT_CONTRAST),
      accent: text,
      secondaryAccent: text,
      onAccent: background,
    },
  }
}

/** Move `color` toward `ink` only as far as it takes to reach `min` contrast on `ground`. */
function readable(color: string, ground: string, ink: string, min: number): string {
  for (let step = 0; step <= 10; step++) {
    const candidate = step === 0 ? color : mix(color, ink, step / 10)
    if ((computeContrastRatio(candidate, ground) ?? 0) >= min) return candidate
  }
  return ink
}

function betterContrast(ground: string, options: [string, string]): string {
  const [a, b] = options
  return (computeContrastRatio(a, ground) ?? 0) >= (computeContrastRatio(b, ground) ?? 0) ? a : b
}

function pickIf(color: string, ok: (luminance: number) => boolean, fallback: string): string {
  return ok(luminanceOf(color)) ? color : fallback
}

function luminanceOf(color: string): number {
  return relativeLuminance(rgb(color))
}

function rgb(color: string): RgbaColor {
  return parseCssColor(color) ?? { r: 128, g: 128, b: 128, a: 1 }
}

function mix(from: string, to: string, amount: number): string {
  const a = rgb(from)
  const b = rgb(to)
  const channel = (x: number, y: number) =>
    Math.round(x + (y - x) * amount)
      .toString(16)
      .padStart(2, '0')
  return `#${channel(a.r, b.r)}${channel(a.g, b.g)}${channel(a.b, b.b)}`.toUpperCase()
}

function withAlpha(color: string, alpha: number): string {
  const { r, g, b } = rgb(color)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
