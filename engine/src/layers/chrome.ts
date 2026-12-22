import type { BrandDesign, CounterInput } from '@shotbook/shared'
import { escapeHtml, roundMs } from '../html.ts'
import { type MotionFeel, type MotionStep, stamp, type } from '../motion.ts'
import { SHORTS_SAFE_AREA, safeTextInsetPx } from '../safe-area.ts'
import { renderLetters } from '../scenes/words.ts'
import type { ResolvedSection } from '../sections.ts'
import { type LayerPage, renderLayerDocument, sectionPaletteCss } from './document.ts'

export interface ChromeLayout {
  topPx: number
  leftPx: number
  rightPx: number
  fontSizePx: number
  /** Space scenes and top captions leave free, measured from the top of the frame. */
  clearancePx: number
}

export function resolveChromeLayout(width: number, height: number): ChromeLayout {
  const portrait = height > width
  const short = Math.min(width, height)
  const pad = Math.round(short * 0.055)
  const inset = safeTextInsetPx(width)
  const topPx = portrait ? Math.round(height * SHORTS_SAFE_AREA.top) + inset : pad
  const fontSizePx = Math.max(28, Math.round(short * 0.028))
  return {
    topPx,
    leftPx: portrait ? Math.round(width * SHORTS_SAFE_AREA.left) + inset : pad,
    rightPx: portrait ? Math.round(width * (1 - SHORTS_SAFE_AREA.right)) + inset : pad,
    fontSizePx,
    clearancePx: topPx + Math.round(fontSizePx * 2.1),
  }
}

export function hasChrome(sections: ResolvedSection[], counter: CounterInput | undefined): boolean {
  return sections.some((s) => s.label || (counter && s.count !== undefined))
}

/** Render the section label and counter that stay put while scenes change underneath. */
export function renderChromeHtml(
  page: LayerPage,
  brand: BrandDesign,
  sections: ResolvedSection[],
  counter: CounterInput | undefined,
  feel: MotionFeel,
): string {
  const layout = resolveChromeLayout(page.width, page.height)
  const steps: MotionStep[] = []
  let shownCount: number | undefined
  const slots = sections.map((section, i) => {
    const id = `chrome-${i + 1}`
    const label = section.label
      ? `<span class="sb-chrome-label">${renderLetters(section.label)}</span>`
      : ''
    if (section.label) {
      steps.push(
        type(`#${id} .sb-ch`, section.startSec + 0.05, feel.enterSec, section.label.length),
      )
    }
    const countChanged = section.count !== undefined && section.count !== shownCount
    shownCount = section.count ?? shownCount
    let tally = ''
    if (counter && shownCount !== undefined) {
      tally = `<span class="sb-chrome-count">${escapeHtml(counter.label)} <b>${shownCount}</b>/${counter.total}</span>`
      if (countChanged) steps.push(stamp(`#${id} .sb-chrome-count b`, section.startSec + 0.12, 0))
    }
    return `<div id="${id}" class="clip sb-chrome-slot sb-sec-${i}" data-start="${section.startSec}" data-duration="${roundMs(section.endSec - section.startSec)}" data-layout-allow-overlap><div class="sb-chrome-row">${label}${tally}</div></div>`
  })

  const css = `${sectionPaletteCss(sections)}
.sb-chrome-slot { position: absolute; inset: 0; width: 100%; height: 100%; }
.sb-chrome-row { position: absolute; top: ${layout.topPx}px; left: ${layout.leftPx}px; right: ${layout.rightPx}px; display: flex; justify-content: space-between; align-items: baseline; gap: 24px; font-family: var(--sb-font-mono); font-size: ${layout.fontSizePx}px; font-weight: 700; line-height: 1.2; color: var(--sb-text); }
.sb-chrome-count { margin-left: auto; white-space: nowrap; }
.sb-chrome-count b { display: inline-block; color: var(--sb-accent); }`

  return renderLayerDocument(
    page,
    { id: 'sb-chrome', title: 'Section label', brand, css, body: slots.join('\n    ') },
    steps,
  )
}
