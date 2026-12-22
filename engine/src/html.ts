/** HTML, CSS, and number sanitizers shared by every generated composition. */

const SAFE_CSS_COLOR =
  /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\([^;{}<>()'"\\]+\)|[a-zA-Z]{3,24})$/
const SAFE_CSS_FONT = /^[a-zA-Z0-9\s,'"_-]+$/
export const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/
export const VIDEO_EXT_RE = /\.(mp4|webm|mov)$/i

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function sanitizeColor(value: string | undefined, fallback: string): string {
  if (!value) return fallback
  const trimmed = value.trim()
  return SAFE_CSS_COLOR.test(trimmed) ? trimmed : fallback
}

export function sanitizeFont(value: string | undefined, fallback: string): string {
  if (!value) return fallback
  const trimmed = value.trim()
  if (
    !SAFE_CSS_FONT.test(trimmed) ||
    trimmed.toLowerCase().includes('url(') ||
    trimmed.includes('</style')
  ) {
    return fallback
  }
  return trimmed.split(',').map(quoteFamily).join(', ')
}

/** CSS drops the whole rule when part of an unquoted name starts with a digit, such as "Baloo 2". */
function quoteFamily(family: string): string {
  const name = family.trim()
  return /^['"]/.test(name) || !/(?:^|\s)-?\d/.test(name) ? name : `'${name}'`
}

export function finiteNumber(value: unknown, fallback: number, min = -10000, max = 10000): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback
}

export function roundMs(sec: number): number {
  return Math.round(sec * 1000) / 1000
}
