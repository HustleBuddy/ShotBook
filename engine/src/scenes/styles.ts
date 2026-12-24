import type { BrandDesign } from '@shotbook/shared'
import { estimateTextWidthPx, resolveCaptionLayout } from '../captions.ts'
import { SHORTS_SAFE_AREA, safeTextInsetPx } from '../safe-area.ts'

export function computeCaptionBottomClearancePx(
  brand: BrandDesign,
  width: number,
  height: number,
): number {
  if (!brand.captions.enabled) return 0
  const layout = resolveCaptionLayout(brand, width, height)
  // The narrow safe-area column wraps most cues onto a second line, so leave room for it.
  const extraLinePx = layout.insideAppSafeArea ? Math.round(layout.fontSizePx * 1.24) : 0
  return Math.max(0, height - layout.maxBottomY + Math.round(layout.fontSizePx * 1.9) + extraLinePx)
}

export function buildSceneCss(
  width: number,
  height: number,
  captionClearancePx = 0,
  topClearancePx = 0,
): string {
  const shortEdge = Math.min(width, height)
  const isPortrait = height > width
  const pad = Math.round(shortEdge * 0.055)
  const bottomPad = Math.max(pad, captionClearancePx)
  const topPad = Math.max(pad, topClearancePx)
  const centerMax = Math.round(width * 0.86)
  const headlineSize = Math.round(shortEdge * (isPortrait ? 0.072 : 0.096))
  const titleSize = Math.round(shortEdge * (isPortrait ? 0.052 : 0.066))
  const h2Size = Math.round(shortEdge * 0.044)
  const subSize = Math.round(shortEdge * 0.026)
  const metricSize = Math.round(shortEdge * 0.088)
  const splitCols = isPortrait ? '1fr' : '1fr 1fr'
  const compCols = isPortrait ? '1fr' : '1fr auto 1fr'
  const splitHeight = isPortrait ? '74%' : captionClearancePx > pad ? '88%' : '76%'
  const flowDir = isPortrait ? 'column' : 'row'
  const codeSize = Math.max(28, Math.round(shortEdge * (isPortrait ? 0.026 : 0.028)))

  return `
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: var(--sb-bg); color: var(--sb-text); font-family: var(--sb-font-body); }
#root { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; background: var(--sb-bg); }
.sb-stage { position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; padding: ${topPad}px ${pad}px ${bottomPad}px ${pad}px; }
.sb-center { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 20px; max-width: ${centerMax}px; }
.sb-headline .sb-line { font-family: var(--sb-font-display); font-size: ${headlineSize}px; font-weight: 800; line-height: 1.06; letter-spacing: -0.02em; }
.sb-accent { color: var(--sb-accent); }
.sb-eyebrow { font-family: var(--sb-font-mono); font-size: 20px; text-transform: uppercase; letter-spacing: 0.14em; color: var(--sb-accent-2); }
.sb-title { font-family: var(--sb-font-display); font-size: ${titleSize}px; font-weight: 800; line-height: 1.1; }
.sb-h2 { font-family: var(--sb-font-display); font-size: ${h2Size}px; font-weight: 700; }
.sb-sub { font-size: ${subSize}px; color: var(--sb-muted); max-width: ${Math.round(width * 0.72)}px; }
.sb-card { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 20px; padding: 48px 56px; max-width: 100%; }
.sb-stack { gap: 28px; width: 100%; }
.sb-callout-grid { display: flex; flex-wrap: wrap; gap: 18px; justify-content: center; }
.sb-callout-card { display: flex; align-items: center; gap: 14px; background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 999px; padding: 18px 34px; font-size: 28px; font-weight: 600; }
.sb-callout-dot { width: 12px; height: 12px; border-radius: 50%; background: var(--sb-accent); flex-shrink: 0; }
.sb-ordered-list { display: flex; flex-direction: column; gap: 16px; width: min(760px, 88%); text-align: left; }
.sb-list-row { display: flex; align-items: center; gap: 20px; background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 16px; padding: 20px 28px; font-size: 28px; font-weight: 600; }
.sb-list-num { font-family: var(--sb-font-mono); color: var(--sb-accent-2); font-size: 24px; font-weight: 700; }
.sb-split { display: grid; grid-template-columns: ${splitCols}; gap: 28px; width: 100%; height: ${splitHeight}; align-items: stretch; }
.sb-comparison { grid-template-columns: ${compCols}; }
.sb-vs-badge { align-self: center; justify-self: center; font-family: var(--sb-font-mono); font-size: 20px; font-weight: 800; color: var(--sb-accent); border: 1px solid var(--sb-border); background: var(--sb-surface); border-radius: 999px; padding: 10px 18px; }
.sb-panel { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 20px; padding: 32px; display: flex; flex-direction: column; gap: 16px; overflow: hidden; }
.sb-panel-text-only { justify-content: center; padding: 48px 56px; gap: 22px; }
.sb-panel-text-only .sb-panel-body { font-size: 38px; line-height: 1.3; }
.sb-panel-accent { border-color: var(--sb-accent); }
.sb-tag { font-family: var(--sb-font-mono); font-size: 20px; color: var(--sb-muted); text-transform: uppercase; }
.sb-panel-body { font-size: 30px; font-weight: 600; }
.sb-panel-media { width: 100%; flex: 1; min-height: 0; object-fit: contain; border-radius: 12px; }
.sb-metric { font-family: var(--sb-font-display); font-size: ${metricSize}px; font-weight: 800; color: var(--sb-accent); }
.sb-chart-card, .sb-progress-card, .sb-gauge-card { width: min(820px, 90%); }
.sb-barchart-rows { display: flex; flex-direction: column; gap: 20px; width: 100%; text-align: left; }
.sb-bar-row { display: flex; flex-direction: column; gap: 8px; }
.sb-bar-row-meta { display: flex; justify-content: space-between; font-size: 26px; font-weight: 600; }
.sb-bar-track { width: 100%; height: 24px; border-radius: 999px; background: rgba(128,128,128,0.22); overflow: hidden; }
.sb-bar-fill { height: 100%; background: var(--sb-accent); border-radius: 999px; }
.sb-scale-ticks { width: 100%; display: flex; justify-content: space-between; font-family: var(--sb-font-mono); font-size: 18px; color: var(--sb-muted); }
.sb-gauge-wrap { position: relative; width: 320px; height: 185px; display: flex; align-items: flex-end; justify-content: center; }
.sb-gauge-svg { width: 100%; height: 100%; }
.sb-gauge-bg { fill: none; stroke: rgba(128,128,128,0.25); stroke-width: 18; stroke-linecap: round; }
.sb-gauge-arc { fill: none; stroke: var(--sb-accent); stroke-width: 18; stroke-linecap: round; }
.sb-gauge-readout { position: absolute; bottom: 10px; font-family: var(--sb-font-display); font-size: ${Math.round(metricSize * 0.78)}px; font-weight: 800; color: var(--sb-text); }
.sb-progress-head { width: 100%; display: flex; justify-content: space-between; align-items: baseline; }
.sb-progress-val { font-family: var(--sb-font-display); font-size: ${h2Size}px; color: var(--sb-accent); }
.sb-progress-steps { width: 100%; display: flex; justify-content: space-between; font-size: 20px; color: var(--sb-muted); }
.sb-flow { display: flex; flex-direction: ${flowDir}; align-items: center; gap: 20px; flex-wrap: wrap; justify-content: center; }
.sb-node { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 14px; padding: 22px 32px; font-size: 28px; font-weight: 600; }
.sb-arrow { font-family: var(--sb-font-mono); font-size: 28px; color: var(--sb-accent-2); }
.sb-graph-grid { display: flex; flex-wrap: wrap; gap: 20px; justify-content: center; }
.sb-graph-node { background: var(--sb-surface); border: 2px solid var(--sb-accent); border-radius: 16px; padding: 22px 30px; min-width: 210px; text-align: left; }
.sb-graph-idx { font-family: var(--sb-font-mono); font-size: 16px; color: var(--sb-accent-2); margin-bottom: 6px; }
.sb-graph-label { font-size: 26px; font-weight: 700; }
.sb-full { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.sb-punch { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
.sb-window { width: 100%; height: 100%; background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; }
.sb-clip-frame { width: 100%; height: 100%; background: var(--sb-bg); border: 1px solid var(--sb-border); border-radius: 18px; display: flex; overflow: hidden; }
.sb-chrome { height: 48px; padding: 0 18px; display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--sb-border); flex-shrink: 0; }
.sb-chrome span { width: 11px; height: 11px; border-radius: 50%; background: rgba(128,128,128,0.35); }
.sb-chrome em { margin-left: 12px; font-style: normal; font-family: var(--sb-font-mono); font-size: 16px; color: var(--sb-muted); }
.sb-url-pill { margin-left: 14px; padding: 4px 16px; border-radius: 999px; background: rgba(128,128,128,0.14); font-family: var(--sb-font-mono); font-size: 16px; color: var(--sb-muted); }
.sb-lang-badge { margin-left: auto; font-family: var(--sb-font-mono); font-size: 14px; color: var(--sb-accent-2); text-transform: uppercase; }
.sb-viewport { position: relative; flex: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; }
.sb-viewport img, .sb-viewport video { width: 100%; height: 100%; object-fit: contain; }
.sb-placeholder-msg { font-size: 30px; color: var(--sb-muted); padding: 32px; text-align: center; }
.sb-focus-box { position: absolute; border: 3px solid var(--sb-accent); border-radius: 8px; box-shadow: 0 0 0 9999px rgba(0,0,0,0.35); }
.sb-code { padding: 32px; font-family: var(--sb-font-mono); font-size: ${codeSize}px; line-height: 1.6; overflow: hidden; white-space: pre-wrap; word-break: break-word; }
.sb-code-row { display: flex; gap: 18px; align-items: baseline; }
.sb-ln { color: var(--sb-muted); opacity: 0.6; user-select: none; min-width: 2ch; }
.sb-code-hl { background: color-mix(in srgb, var(--sb-accent) 16%, transparent); border-left: 4px solid var(--sb-accent); padding-left: 12px; }
.sb-chat { padding: 28px; display: flex; flex-direction: column; gap: 16px; }
.sb-msg { display: flex; gap: 16px; font-size: 26px; padding: 14px 18px; border-radius: 12px; background: rgba(128,128,128,0.1); }
.sb-msg strong { font-family: var(--sb-font-mono); color: var(--sb-accent); min-width: 96px; }
.sb-endcard { gap: 24px; }
.sb-endcard-logo { max-width: ${Math.round(width * 0.36)}px; max-height: ${Math.round(height * 0.16)}px; object-fit: contain; }
.sb-endcard-cta { display: inline-flex; align-items: center; justify-content: center; padding: 16px 36px; border-radius: 999px; background: var(--sb-accent); color: var(--sb-on-accent); font-family: var(--sb-font-display); font-size: 28px; font-weight: 800; }
`
}

/** Camera moves can enlarge a scene by about this much, so 9:16 text leaves room for it. */
const CAMERA_ROOM = 1.05
/** Windows leave room above and below, so a camera push doesn't slide them under the label. */
const MEDIA_HEIGHT = '91%'

/**
 * Where text sits in a live scene. On 9:16 it's the column left of the app button rail, lined up
 * with the section label and captions. Other shapes center it.
 */
function liveTextColumn(width: number, height: number): { leftPx: number; widthPx: number } {
  if (height <= width) {
    const widthPx = Math.round(width * 0.86)
    return { leftPx: Math.round((width - widthPx) / 2), widthPx }
  }
  const inset = safeTextInsetPx(width)
  const leftPx = Math.round(width * SHORTS_SAFE_AREA.left) + inset
  const rightPx = Math.round(width * SHORTS_SAFE_AREA.railRight) - inset
  return { leftPx, widthPx: Math.floor((rightPx - leftPx) / CAMERA_ROOM) }
}

/** Pick the largest headline size whose longest line still fits. */
export function fitHeadlineFontPx(lines: string[], width: number, height: number): number {
  const wanted = Math.round(Math.min(width, height) * 0.17)
  // Heavy display weights run wider than the estimate
  const widest = Math.max(1, ...lines.map((line) => estimateTextWidthPx(line, wanted) * 1.12))
  return Math.max(
    40,
    Math.floor(wanted * Math.min(1, liveTextColumn(width, height).widthPx / widest)),
  )
}

/** Pick the largest code size whose longest line fits on one row, down to a readable floor. */
export function fitCodeFontPx(lines: string[], width: number, height: number): number {
  const longest = Math.max(1, ...lines.map((line) => line.length))
  // Monospace glyphs are about 0.6em wide, plus room for line numbers and padding
  const fit = Math.floor((liveTextColumn(width, height).widthPx - 90) / ((longest + 4) * 0.6))
  return Math.max(28, Math.min(Math.round(Math.min(width, height) * 0.046), fit))
}

/** Extra rules for scenes with a motion plan: transparent pages, camera wrappers, larger type. */
export function buildLiveSceneCss(
  width: number,
  height: number,
  clearance: { topPx: number; bottomPx: number; mediaBottomPx: number },
  scrim: { topPx: number; bottomPx: number },
): string {
  const portrait = height > width
  const short = Math.min(width, height)
  const pad = Math.round(short * 0.055)
  const { leftPx, widthPx: textWidth } = liveTextColumn(width, height)
  const topPx = Math.max(pad, clearance.topPx)
  const bottomPx = Math.max(pad, clearance.bottomPx)
  const size = (share: number, floor = 28) => Math.max(floor, Math.round(short * share))
  const label = size(0.028)
  const body = size(0.044)
  const cardWidth = portrait ? textWidth : Math.round(width * 0.66)
  const tint = 'color-mix(in srgb, var(--sb-bg) 86%, transparent)'
  const scrimCss = (side: 'top' | 'bottom', px: number) =>
    px > 0
      ? `\n.sb-full-wrap::${side === 'top' ? 'before' : 'after'} { content: ''; position: absolute; z-index: 1; left: 0; right: 0; ${side}: 0; height: ${Math.round(px * 1.3)}px; background: linear-gradient(to ${side === 'top' ? 'bottom' : 'top'}, ${tint} 68%, transparent); }`
      : ''
  return `
html, body, #root { background: transparent; }
.sb-live { --sb-column: ${textWidth}px; display: block; padding: 0; }
.sb-exit, .sb-cam, .sb-drift { position: absolute; inset: 0; }
.sb-drift { display: flex; align-items: safe center; justify-content: center; padding: ${topPx}px ${pad}px ${bottomPx}px; }
.sb-cam, .sb-drift { transform-origin: 50% ${freeCenterPx(height, topPx, bottomPx)}px; }${portrait ? portraitColumnCss(width, height, leftPx, pad, { ...clearance, topPx, bottomPx }) : ''}
.sb-live .sb-center { max-width: ${textWidth}px; }
.sb-live:is([data-scene-kind="screen"], [data-scene-kind="browser"]) .sb-window, .sb-live .sb-clip-frame { height: ${MEDIA_HEIGHT}; }
.sb-live .sb-headline { gap: 0.06em; }
.sb-live .sb-headline .sb-line { font-size: inherit; white-space: nowrap; }
.sb-live .sb-title { font-size: ${size(portrait ? 0.074 : 0.09)}px; }
.sb-live .sb-h2 { font-size: ${size(0.058)}px; }
.sb-live .sb-metric { font-size: ${size(0.2)}px; line-height: 1; }
.sb-live .sb-eyebrow, .sb-live .sb-tag, .sb-live .sb-scale-ticks, .sb-live .sb-progress-steps, .sb-live .sb-graph-idx, .sb-live .sb-vs-badge { font-size: ${label}px; }
.sb-live .sb-callout-card, .sb-live .sb-list-row, .sb-live .sb-list-num, .sb-live .sb-node, .sb-live .sb-graph-label, .sb-live .sb-bar-row-meta, .sb-live .sb-msg, .sb-live .sb-sub, .sb-live .sb-endcard-cta { font-size: ${body}px; line-height: 1.25; }
.sb-live .sb-panel-body, .sb-live .sb-panel-text-only .sb-panel-body { font-size: ${size(portrait ? 0.05 : 0.056)}px; line-height: 1.2; }
.sb-live .sb-comparison:not(:has(.sb-panel-media)) { height: auto; }
.sb-live .sb-comparison .sb-panel-text-only { min-height: ${portrait ? 0 : Math.round(height * 0.34)}px; }
.sb-live .sb-callout-grid { gap: ${size(0.022, 18)}px;${portrait ? ' flex-direction: column; align-items: stretch; width: 100%;' : ''} }
.sb-live .sb-callout-card { padding: 0.62em 1em; border-radius: 0.6em; }
.sb-live .sb-ordered-list { width: ${cardWidth}px; }
.sb-live .sb-chart-card, .sb-live .sb-progress-card, .sb-live .sb-gauge-card { width: ${cardWidth}px; }
.sb-live .sb-card { padding: ${portrait ? '52px 44px' : '64px 76px'}; }
.sb-live .sb-bar-track { height: ${size(0.038)}px; }
.sb-live .sb-progress-val { font-size: ${size(0.09)}px; }
.sb-live .sb-gauge-wrap { width: ${size(0.52)}px; height: ${size(0.3)}px; }
.sb-live .sb-node { padding: 0.8em 1.1em; }
.sb-live .sb-arrow { font-size: ${body}px; line-height: 1; }
.sb-live .sb-graph-node { padding: 0.9em 1.2em; }
.sb-live .sb-mono-win, .sb-live .sb-chat-win { width: ${portrait ? textWidth : Math.round(width * 0.86)}px; height: auto; max-height: 100%; }
.sb-live .sb-chat { gap: 24px; padding: 36px; }
.sb-live .sb-code code { font: inherit; }
.sb-w { position: relative; display: inline-block; }
.sb-w-in { display: inline-block; }
.sb-ghost { position: absolute; left: 0; top: 0; font-style: normal; opacity: 0; }
.sb-ghost::before { content: attr(data-text); }
.sb-underline { position: absolute; left: 0; right: 0; bottom: -0.04em; height: 0.08em; border-radius: 0.04em; background: var(--sb-accent); }
.sb-strike { position: absolute; left: -0.06em; right: -0.06em; top: 48%; height: 0.1em; border-radius: 0.05em; background: var(--sb-danger); }
.sb-num { display: inline-flex; line-height: 1.1; }
.sb-roll { display: inline-block; height: 1.1em; overflow: hidden; }
.sb-roll-strip { display: flex; flex-direction: column; }
.sb-roll-strip b { height: 1.1em; font: inherit; line-height: 1.1; font-variant-numeric: tabular-nums; }
.sb-full-wrap, .sb-media-cam { position: absolute; inset: 0; overflow: hidden; }
.sb-media-cam { display: flex; align-items: center; justify-content: center; }${scrimCss('top', scrim.topPx)}${scrimCss('bottom', scrim.bottomPx)}
`
}

/** Line every text scene up on the left edge of the app-safe column. Media uses the full width. */
function portraitColumnCss(
  width: number,
  height: number,
  leftPx: number,
  padPx: number,
  clearance: { topPx: number; bottomPx: number; mediaBottomPx: number },
): string {
  const { topPx, bottomPx, mediaBottomPx } = clearance
  const media = `.sb-live:is([data-scene-kind="screen"], [data-scene-kind="browser"], [data-scene-kind="clip"], :has(.sb-panel-media))`
  // Two stacked pictures need a tall space. In a short one they're larger side by side
  const sideBySide = height - topPx - mediaBottomPx < width * 0.7
  return `
.sb-live .sb-drift { justify-content: flex-start; padding: ${topPx}px ${padPx}px ${bottomPx}px ${leftPx}px; }
.sb-live :is(.sb-cam, .sb-drift) { transform-origin: ${leftPx}px ${freeCenterPx(height, topPx, bottomPx)}px; }
${media} .sb-drift { justify-content: center; padding: ${topPx}px ${padPx}px ${mediaBottomPx}px; }
${media} :is(.sb-cam, .sb-drift) { transform-origin: 50% ${freeCenterPx(height, topPx, mediaBottomPx)}px; }
.sb-live .sb-center:not(.sb-card) { align-items: flex-start; text-align: left; }
.sb-live .sb-graph-grid { justify-content: flex-start; }
.sb-live .sb-split:not(:has(.sb-panel-media)), .sb-live .sb-flow { width: var(--sb-column); }
.sb-live .sb-split:has(.sb-panel-media) { gap: 20px; ${sideBySide ? `height: auto; max-height: ${MEDIA_HEIGHT}; grid-template: minmax(0, 1fr) / repeat(2, minmax(0, 1fr));` : `height: ${MEDIA_HEIGHT};`} }${sideBySide ? '\n.sb-live .sb-comparison:has(.sb-panel-media) { grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); }' : ''}
.sb-live .sb-panel:has(.sb-panel-media) { padding: 20px 20px 20px ${sideBySide ? 20 : leftPx - padPx}px; gap: 10px; }
.sb-live .sb-flow { gap: 14px; flex-wrap: nowrap; }
.sb-live .sb-node { width: 100%; text-align: center; }
.sb-live .sb-msg { flex-direction: column; gap: 4px; }
.sb-live .sb-arrow span { display: inline-block; transform: rotate(90deg); }`
}

/** Middle of the space left for a scene, so camera moves grow it evenly toward the label and captions. */
function freeCenterPx(height: number, topPx: number, bottomPx: number): number {
  return Math.round((topPx + height - bottomPx) / 2)
}
