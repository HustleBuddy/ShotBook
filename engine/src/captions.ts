import {
  type AspectRatio,
  type BrandDesign,
  type CaptionCue,
  DEFAULT_BRAND,
  type TranscriptDocument,
  type TranscriptWord,
} from '@shotbook/shared'
import { flattenWords } from './align.ts'
import { SHORTS_CENTERED_WIDTH, shortsSafeBottomPx } from './safe-area.ts'

export interface CaptionLayoutMetrics {
  aspectRatio: AspectRatio
  fontSizePx: number
  maxBottomY: number
  marginBottomPx: number
  /** Widest a centered caption can be. */
  maxWidthPx: number
  /** True when a 9:16 caption clears the TikTok, Reels, and Shorts buttons. */
  insideAppSafeArea: boolean
}

/** Resolve caption size and safe bottom margin across 16:9, 9:16, and 1:1 canvases. */
export function resolveCaptionLayout(
  brand: BrandDesign,
  width: number,
  height: number,
): CaptionLayoutMetrics {
  const safeW = Math.max(128, Math.round(width))
  const safeH = Math.max(128, Math.round(height))
  const aspectRatio: AspectRatio = safeH > safeW ? '9:16' : safeW === safeH ? '1:1' : '16:9'
  const override = brand.captions.byAspect?.[aspectRatio]
  const rawFont = override?.fontSizePx ?? brand.captions.fontSizePx
  const fontSizePx = Math.max(24, Math.min(120, Math.round(rawFont)))

  let rawMaxBottom = override?.maxBottomY ?? brand.captions.maxBottomY
  // A landscape maxBottomY means nothing on a 9:16 canvas. Without an explicit 9:16 value,
  // sit just above the app buttons.
  if (override?.maxBottomY === undefined && aspectRatio === '9:16' && rawMaxBottom <= 1080) {
    rawMaxBottom = shortsSafeBottomPx(safeH)
  }

  const maxBottomY = Math.min(safeH - 24, Math.max(120, Math.round(rawMaxBottom)))
  const marginBottomPx = Math.max(24, Math.round(safeH - maxBottomY))
  // An explicit 9:16 value below the safe area is the creator's own layout, so it keeps full width.
  const insideAppSafeArea = aspectRatio === '9:16' && maxBottomY <= shortsSafeBottomPx(safeH)
  const maxWidthPx = Math.floor(safeW * (insideAppSafeArea ? SHORTS_CENTERED_WIDTH : 0.8))
  return { aspectRatio, fontSizePx, maxBottomY, marginBottomPx, maxWidthPx, insideAppSafeArea }
}

/** Estimate rendered text width for a bold sans font, without needing a browser. */
export function estimateTextWidthPx(text: string, fontSizePx: number): number {
  let em = 0
  for (const ch of text) {
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(ch)) em += 1
    else if (/[ilj.,:;!'|()]/.test(ch)) em += 0.33
    else if (/[mwMW@%]/.test(ch)) em += 0.92
    else if (/[A-Z0-9&$#]/.test(ch)) em += 0.69
    else if (/\s/.test(ch)) em += 0.28
    else em += 0.61
  }
  return em * fontSizePx
}

/** Shrink a font just enough that the longest single word fits inside `maxWidthPx`. */
export function fitFontToLongestWord(text: string, fontSizePx: number, maxWidthPx: number): number {
  const widest = Math.max(
    0,
    ...text.split(/\s+/).map((word) => estimateTextWidthPx(word, fontSizePx)),
  )
  if (widest <= maxWidthPx) return fontSizePx
  return Math.max(24, Math.floor((fontSizePx * maxWidthPx) / widest))
}

export interface CaptionGroupOptions {
  maxWordsPerCue?: number
  pauseBreakSec?: number
  /** Start a new cue at these times, so no caption spans two sections. */
  breakAtSec?: number[]
}

export interface AssFormatOptions extends CaptionGroupOptions {
  width?: number
  height?: number
  brand?: BrandDesign
  title?: string
}

const SENTENCE_END_RE = /[.!?]["')\]]*$/
const CLAUSE_END_RE = /[,;:]["')\]]*$/

function roundMs(sec: number): number {
  return Math.round(sec * 1000) / 1000
}

function extractWords(input: TranscriptDocument | TranscriptWord[]): TranscriptWord[] {
  if (!Array.isArray(input)) return flattenWords(input)
  return input.filter((w) => w.word.trim().length > 0)
}

/** Group timed transcript words cleanly into short, non-overlapping caption cues. */
export function buildCaptionGroups(
  input: TranscriptDocument | TranscriptWord[],
  opts: CaptionGroupOptions = {},
): CaptionCue[] {
  const words = extractWords(input).filter((w) => !w.hidden)
  if (words.length === 0) return []

  const maxWords = Math.max(1, Math.min(14, Math.round(opts.maxWordsPerCue ?? 6)))
  const pauseBreakSec = Math.max(0.05, opts.pauseBreakSec ?? 0.25)
  const clauseThreshold = Math.max(2, Math.floor(maxWords / 2))

  const rawGroups: TranscriptWord[][] = []
  let current: TranscriptWord[] = []

  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    if (!word) continue

    const prev = current.at(-1)
    if (prev) {
      const gap = word.startSec - prev.endSec
      const prevText = prev.word.trim()
      const hitLimit = current.length >= maxWords
      const hitSentence = SENTENCE_END_RE.test(prevText)
      const hitClause = current.length >= clauseThreshold && CLAUSE_END_RE.test(prevText)
      const hitPause = gap >= pauseBreakSec
      const hitBreak = opts.breakAtSec?.some(
        (sec) => prev.startSec < sec - 0.02 && word.startSec >= sec - 0.02,
      )

      const hitLine = prev.line !== word.line

      if (hitLimit || hitSentence || hitClause || hitPause || hitBreak || hitLine) {
        rawGroups.push(current)
        current = []
      }
    }

    current.push({
      ...word,
      word: word.word.trim(),
      startSec: roundMs(Math.max(0, word.startSec)),
      endSec: roundMs(Math.max(word.startSec + 0.05, word.endSec)),
    })
  }
  if (current.length > 0) rawGroups.push(current)

  const cues: CaptionCue[] = rawGroups.map((group, idx) => {
    const first = group[0] as TranscriptWord
    const last = group.at(-1) as TranscriptWord
    return {
      index: idx + 1,
      startSec: first.startSec,
      endSec: roundMs(Math.max(first.startSec + 0.08, last.endSec)),
      text: group.map((w) => w.word).join(' '),
      words: group,
    }
  })

  for (let i = 0; i < cues.length - 1; i++) {
    const curr = cues[i]
    const next = cues[i + 1]
    if (curr && next && curr.endSec > next.startSec) {
      curr.endSec = roundMs(Math.max(curr.startSec + 0.05, next.startSec - 0.01))
    }
  }

  return cues
}

/** Format seconds into standard SubRip timestamp (`HH:MM:SS,mmm`). */
export function formatSrtTimestamp(sec: number): string {
  const totalMs = Math.max(0, Math.round(sec * 1000))
  const hours = Math.floor(totalMs / 3_600_000)
  const mins = Math.floor((totalMs % 3_600_000) / 60_000)
  const secs = Math.floor((totalMs % 60_000) / 1000)
  const ms = totalMs % 1000
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

/** Render pre-grouped CaptionCue[] into a `.srt` subtitle string. */
export function formatSrtFromCues(cues: CaptionCue[]): string {
  return cues
    .map(
      (cue) =>
        `${cue.index}\n${formatSrtTimestamp(cue.startSec)} --> ${formatSrtTimestamp(cue.endSec)}\n${cue.text}\n`,
    )
    .join('\n')
}

/** Render a TranscriptDocument or word array into a `.srt` subtitle file. */
export function formatSrt(
  input: TranscriptDocument | TranscriptWord[],
  opts: CaptionGroupOptions = {},
): string {
  return formatSrtFromCues(buildCaptionGroups(input, opts))
}

/** Format seconds into SubStation Alpha timestamp (`H:MM:SS.cc`). */
export function formatAssTimestamp(sec: number): string {
  const totalCs = Math.max(0, Math.round(sec * 100))
  const hours = Math.floor(totalCs / 360_000)
  const mins = Math.floor((totalCs % 360_000) / 6_000)
  const secs = Math.floor((totalCs % 6_000) / 100)
  const cs = totalCs % 100
  return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

function cssColorToAss(raw: string | undefined, fallbackAss = '&H00FAFAFA'): string {
  if (!raw) return fallbackAss
  const hex = raw.trim()
  const match6 = /^#([0-9a-fA-F]{6})$/.exec(hex)
  if (match6?.[1]) {
    const v = match6[1]
    return `&H00${v.slice(4, 6).toUpperCase()}${v.slice(2, 4).toUpperCase()}${v.slice(0, 2).toUpperCase()}`
  }
  const match3 = /^#([0-9a-fA-F]{3})$/.exec(hex)
  if (match3?.[1]) {
    const c = match3[1]
    const r = (c[0] ?? 'F') + (c[0] ?? 'F')
    const g = (c[1] ?? 'F') + (c[1] ?? 'F')
    const b = (c[2] ?? 'F') + (c[2] ?? 'F')
    return `&H00${b.toUpperCase()}${g.toUpperCase()}${r.toUpperCase()}`
  }
  return fallbackAss
}

function escapeAssText(raw: string): string {
  return raw
    .replaceAll('\\', '\\\\')
    .replaceAll('{', '(')
    .replaceAll('}', ')')
    .replace(/\r?\n/g, '\\N')
}

/** Render pre-grouped CaptionCue[] as styled `.ass` subtitles synced to `BrandDesign.captions`. */
export function formatAssFromCues(cues: CaptionCue[], opts: AssFormatOptions = {}): string {
  const width = Math.max(128, Math.round(opts.width ?? 1920))
  const height = Math.max(128, Math.round(opts.height ?? 1080))
  const brand = opts.brand ?? DEFAULT_BRAND
  const fontFamily = brand.fonts.body.split(',')[0]?.trim().replace(/['"]/g, '') || 'Inter'
  const layout = resolveCaptionLayout(brand, width, height)
  const fontSize = layout.fontSizePx
  const marginV = layout.marginBottomPx
  const marginSide = layout.insideAppSafeArea
    ? Math.round((width - layout.maxWidthPx) / 2)
    : Math.max(40, Math.round(width * 0.08))
  const primaryColor = cssColorToAss(brand.colors.text, '&H00FAFAFA')
  const secondaryColor = cssColorToAss(brand.colors.accent, '&H005EC522')

  const dialogueLines = cues.map(
    (cue) =>
      `Dialogue: 0,${formatAssTimestamp(cue.startSec)},${formatAssTimestamp(cue.endSec)},Default,,0,0,0,,${escapeAssText(cue.text)}`,
  )

  return `[Script Info]
Title: ${opts.title ?? 'Shotbook Captions'}
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${fontFamily},${fontSize},${primaryColor},${secondaryColor},&H000C0E14,&H400C0E14,-1,0,0,0,100,100,0,0,3,12,0,2,${marginSide},${marginSide},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${dialogueLines.join('\n')}
`
}

/** Render styled `.ass` subtitles synced to `BrandDesign.captions` safe margins. */
export function formatAss(
  input: TranscriptDocument | TranscriptWord[],
  opts: AssFormatOptions = {},
): string {
  return formatAssFromCues(buildCaptionGroups(input, opts), opts)
}
