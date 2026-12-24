import type { BrandDesign, CaptionCue, ResolvedScene, TranscriptWord } from '@shotbook/shared'
import { normalizeToken } from '../align.ts'
import {
  buildCaptionGroups,
  estimateTextWidthPx,
  fitFontToLongestWord,
  resolveCaptionLayout,
} from '../captions.ts'
import { escapeHtml, roundMs } from '../html.ts'
import type { MotionStep } from '../motion.ts'
import { SHORTS_SAFE_AREA, safeTextInsetPx } from '../safe-area.ts'
import { headlineLines } from '../scenes/words.ts'
import type { ResolvedSection } from '../sections.ts'
import { type LayerPage, renderLayerDocument, sectionPaletteCss } from './document.ts'

const LINE_HEIGHT = 1.12
const WORD_LEAD_SEC = 0.04
/** Hold a finished phrase through short pauses, so the screen doesn't blink between cues. */
const CUE_HOLD_SEC = 0.5
const PAUSE_BREAK_SEC = 0.45
/** Taller captions would squeeze the scene behind them, so the type shrinks instead. */
const MAX_LINES = 3

export interface KineticCaptionPlan {
  cues: CaptionCue[]
  leftPx: number
  widthPx: number
  fontSizePx: number
  align: 'left' | 'center'
  /** Exactly one of these is set, depending on `captions.position`. */
  topPx?: number
  bottomPx?: number
  /** Tallest cue, so scenes can stay out of the way. */
  blockHeightPx: number
}

/** Tell whether a headline already shows every word spoken over it, so captions would repeat it. */
export function isSpokenOnScreen(scene: ResolvedScene): boolean {
  if (scene.kind !== 'headline') return false
  const shown = headlineLines(scene).join(' ').split(/\s+/).map(normalizeToken).filter(Boolean)
  const spoken = scene.words.map((w) => normalizeToken(w.word)).filter(Boolean)
  return spoken.length > 0 && spoken.join(' ') === shown.join(' ')
}

/** Decide where word-by-word captions sit and how large they can be before anything is drawn. */
export function planKineticCaptions(
  words: TranscriptWord[],
  scenes: ResolvedScene[],
  brand: BrandDesign,
  frame: { width: number; height: number; topOffsetPx: number },
  sections: ResolvedSection[],
  totalDurationSec: number,
): KineticCaptionPlan | null {
  const portrait = frame.height > frame.width
  const repeated = scenes.filter(isSpokenOnScreen)
  const captioned = words.filter(
    (w) => !repeated.some((s) => w.startSec >= s.startSec - 0.02 && w.startSec < s.endSec - 0.02),
  )
  const sceneStarts = scenes.slice(1).map((s) => s.startSec)
  const cues = joinOrphanWords(
    buildCaptionGroups(captioned, {
      maxWordsPerCue: portrait ? 5 : 7,
      pauseBreakSec: PAUSE_BREAK_SEC,
      breakAtSec: sceneStarts,
    }).filter((cue) => cue.startSec < totalDurationSec),
    sceneStarts,
  )
  if (cues.length === 0) return null

  cues.forEach((cue, i) => {
    const next = sections.find((s) => s.startSec > cue.startSec + 0.02)
    // Clear the words as soon as they're said when a wipe is about to change the colour behind them
    const wipeSec = next ? Math.max(cue.endSec, next.startSec - next.wipeSec) : totalDurationSec
    const headline = repeated.find((s) => s.startSec > cue.startSec)?.startSec ?? totalDurationSec
    const limit = Math.min(
      cues[i + 1]?.startSec ?? totalDurationSec,
      next?.startSec ?? totalDurationSec,
      wipeSec,
      headline,
    )
    cue.endSec = roundMs(Math.max(cue.startSec + 0.05, Math.min(limit, cue.endSec + CUE_HOLD_SEC)))
  })

  const layout = resolveCaptionLayout(brand, frame.width, frame.height)
  const atTop = brand.captions.position === 'top'
  const inset = portrait ? safeTextInsetPx(frame.width) : 0
  const leftPx = Math.round(frame.width * (portrait ? SHORTS_SAFE_AREA.left : 0.1)) + inset
  const rightEdge = portrait
    ? frame.width * (atTop ? SHORTS_SAFE_AREA.right : SHORTS_SAFE_AREA.railRight)
    : frame.width * 0.9
  const widthPx = Math.floor(rightEdge - inset - leftPx)
  const wanted = Math.round(layout.fontSizePx * (portrait ? 1.35 : 1.2))
  let fontSizePx = Math.min(
    ...cues.map((cue) => fitFontToLongestWord(cue.text, wanted, widthPx * 0.94)),
  )
  const tallest = () => Math.max(...cues.map((cue) => countLines(cue.text, fontSizePx, widthPx)))
  while (tallest() > MAX_LINES && fontSizePx > wanted * 0.6) fontSizePx -= 2
  return {
    cues,
    leftPx,
    widthPx,
    fontSizePx,
    align: portrait ? 'left' : 'center',
    ...(atTop ? { topPx: frame.topOffsetPx } : { bottomPx: layout.marginBottomPx + inset }),
    blockHeightPx: Math.ceil(tallest() * fontSizePx * LINE_HEIGHT),
  }
}

/** Render captions whose words land one by one, coloured for the section they play in. */
export function renderKineticCaptionsHtml(
  page: LayerPage,
  brand: BrandDesign,
  plan: KineticCaptionPlan,
  sections: ResolvedSection[],
  scenes: ResolvedScene[],
  opts: { mediaHasScrim: boolean },
): string {
  const steps: MotionStep[] = []
  const rise = Math.round(plan.fontSizePx * 0.4)
  const cueHtml = plan.cues.map((cue) => {
    const sectionIndex = Math.max(
      0,
      sections.findLastIndex((s) => cue.startSec >= s.startSec - 0.02),
    )
    const overMedia =
      !opts.mediaHasScrim &&
      scenes.some((s) => s.kind === 'broll' && s.startSec < cue.endSec && s.endSec > cue.startSec)
    const spans = cue.words.map((word, i) => {
      const id = `cap-${cue.index}-w${i + 1}`
      const at = roundMs(Math.max(cue.startSec, word.startSec - WORD_LEAD_SEC))
      steps.push({
        verb: 'enter',
        target: `#${id}`,
        from: { y: rise, scale: 0.86, opacity: 0 },
        to: { y: 0, scale: 1, opacity: 1 },
        at,
        dur: 0.18,
        ease: 'back.out(1.8)',
      })
      const accent = isAccentWord(word, scenes) ? ' class="sb-kin-accent"' : ''
      return `<span id="${id}"${accent} data-at="${at}">${escapeHtml(word.word)}</span>`
    })
    const classes = `clip sb-cap-clip sb-sec-${sectionIndex}${overMedia ? ' sb-kin-media' : ''}`
    return `<div id="cap-${cue.index}" class="${classes}" data-start="${cue.startSec}" data-duration="${roundMs(cue.endSec - cue.startSec)}" data-layout-allow-overlap><div class="sb-kin-block">${spans.join(' ')}</div></div>`
  })

  const vertical =
    plan.topPx !== undefined ? `top: ${plan.topPx}px;` : `bottom: ${plan.bottomPx ?? 0}px;`
  const css = `${sectionPaletteCss(sections)}
html, body, #root { pointer-events: none; }
.sb-cap-clip { position: absolute; inset: 0; width: 100%; height: 100%; }
.sb-kin-block { position: absolute; left: ${plan.leftPx}px; width: ${plan.widthPx}px; ${vertical} text-align: ${plan.align}; font-family: var(--sb-font-display); font-size: ${plan.fontSizePx}px; font-weight: 800; line-height: ${LINE_HEIGHT}; letter-spacing: -0.015em; color: var(--sb-text); }
.sb-kin-block span { display: inline-block; }
.sb-kin-block .sb-kin-accent { font-family: var(--sb-font-accent, var(--sb-font-display)); ${brand.fonts.accent ? 'font-style: italic; ' : ''}color: var(--sb-accent); }
.sb-kin-media .sb-kin-block { color: #FFFFFF; text-shadow: 0 2px 6px rgba(0,0,0,0.6), 0 4px 28px rgba(0,0,0,0.55); }
.sb-kin-media .sb-kin-accent { color: #FFFFFF; }`

  return renderLayerDocument(
    page,
    { id: 'captions', title: 'Captions', brand, css, body: cueHtml.join('\n    ') },
    steps,
  )
}

/** Give a leftover single word back to the phrase it belongs to. */
function joinOrphanWords(cues: CaptionCue[], sceneStarts: number[]): CaptionCue[] {
  const out: CaptionCue[] = []
  for (const cue of cues) {
    const before = out.at(-1)
    const joins =
      before !== undefined &&
      cue.words.length === 1 &&
      before.words.at(-1)?.line === cue.words[0]?.line &&
      !/[.!?]$/.test(before.text) &&
      cue.startSec - before.endSec < PAUSE_BREAK_SEC &&
      !sceneStarts.some((sec) => before.startSec < sec - 0.02 && cue.startSec >= sec - 0.02)
    if (before && joins) {
      before.words.push(...cue.words)
      before.text = `${before.text} ${cue.text}`
      before.endSec = cue.endSec
    } else {
      out.push(cue)
    }
  }
  return out
}

function isAccentWord(word: TranscriptWord, scenes: ResolvedScene[]): boolean {
  if (word.accent) return true
  const scene = scenes.find((s) => word.startSec >= s.startSec - 0.02 && word.startSec < s.endSec)
  const spoken = normalizeToken(word.word)
  return (scene?.input.accentWords ?? []).some((accent) => normalizeToken(accent) === spoken)
}

/** Wrap greedily with estimated widths, matching how the browser breaks lines. */
function countLines(text: string, fontSizePx: number, widthPx: number): number {
  const space = estimateTextWidthPx(' ', fontSizePx)
  let lines = 1
  let used = 0
  for (const word of text.split(/\s+/)) {
    const wordPx = estimateTextWidthPx(word, fontSizePx)
    if (used > 0 && used + space + wordPx > widthPx) {
      lines++
      used = wordPx
    } else {
      used += (used > 0 ? space : 0) + wordPx
    }
  }
  return lines
}
