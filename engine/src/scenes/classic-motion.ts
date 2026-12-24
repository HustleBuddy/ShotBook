import type { ResolvedScene } from '@shotbook/shared'
import { findCueWordSec } from '../align.ts'
import { finiteNumber, roundMs } from '../html.ts'
import { renderStep } from '../motion.ts'
import { planPunchIns } from '../punch-in.ts'

/** Motion for projects without a pace profile: a short settle, then hold. */
export function buildClassicMotionScript(
  scene: ResolvedScene,
  visualStart: number,
  durationSec: number,
): string {
  const idLit = JSON.stringify(scene.id)
  const selectorPrefix = `[data-composition-id=${idLit}]`
  const stageSel = JSON.stringify(`${selectorPrefix} .sb-stage > *`)
  const fullSel = JSON.stringify(`${selectorPrefix} .sb-full`)
  const barSel = JSON.stringify(`${selectorPrefix} .sb-bar-fill`)
  const gaugeArcSel = JSON.stringify(`${selectorPrefix} .sb-gauge-arc`)
  const focusSel = JSON.stringify(`${selectorPrefix} .sb-focus-box`)
  const settleDur = Math.min(0.32, Math.max(0.12, roundMs(durationSec * 0.25)))
  const lines: string[] = ['const tl = gsap.timeline({ paused: true });']

  if (scene.kind === 'broll') {
    const moveDur = Math.min(durationSec, 3.0)
    lines.push(
      `tl.fromTo(${fullSel}, { scale: 1.04 }, { scale: 1, duration: ${moveDur}, ease: "power1.out" }, 0);`,
    )
  } else {
    // Use fromTo so HyperFrames seek-back never drifts; keep opacity 1 for thumbnail safety
    lines.push(
      `tl.fromTo(${stageSel}, { y: 12, scale: 0.985 }, { y: 0, scale: 1, duration: ${settleDur}, ease: "power2.out" }, 0);`,
    )
  }

  if (scene.kind === 'barchart' || scene.kind === 'progress') {
    const barDur = Math.min(0.42, Math.max(0.15, roundMs(durationSec * 0.35)))
    lines.push(
      `tl.fromTo(${barSel}, { scaleX: 0, transformOrigin: "left center" }, { scaleX: 1, duration: ${barDur}, ease: "power2.out" }, 0);`,
    )
  } else if (scene.kind === 'gauge') {
    const gaugeDur = Math.min(0.45, Math.max(0.15, roundMs(durationSec * 0.38)))
    const val = finiteNumber(scene.input.value, 75, -1e6, 1e6)
    const min = finiteNumber(scene.input.min, 0, -1e6, 1e6)
    const max = finiteNumber(scene.input.max, 100, min + 1e-6, 1e6)
    const pct = Math.max(0, Math.min(100, Math.round(((val - min) / (max - min)) * 100)))
    const targetOffset = roundMs(100 - pct)
    lines.push(
      `tl.fromTo(${gaugeArcSel}, { strokeDashoffset: 100 }, { strokeDashoffset: ${targetOffset}, duration: ${gaugeDur}, ease: "power2.out" }, 0);`,
    )
  }

  // Cue item reveals: align to item.atWord if supplied, else quick sequential settle before midpoint
  const cueItems = scene.input.items ?? []
  for (let i = 0; i < cueItems.length; i++) {
    const item = cueItems[i]
    const atWord = typeof item?.atWord === 'string' ? item.atWord : undefined
    const spokenSec = atWord ? findCueWordSec(scene.words, atWord) : undefined
    if (spokenSec !== undefined) {
      const delay = roundMs(Math.max(0, Math.min(durationSec - 0.12, spokenSec - visualStart)))
      const itemSel = JSON.stringify(`${selectorPrefix} [data-cue-item="${i}"]`)
      lines.push(
        `tl.fromTo(${itemSel}, { y: 10, opacity: 0.25 }, { y: 0, opacity: 1, duration: 0.2, ease: "power2.out" }, ${delay});`,
      )
    }
  }

  if (scene.input.highlight) {
    const rawCueSec = scene.input.highlight.atWord
      ? findCueWordSec(scene.words, scene.input.highlight.atWord)
      : undefined
    const hlDelay =
      rawCueSec !== undefined
        ? roundMs(Math.max(0.05, Math.min(durationSec - 0.15, rawCueSec - visualStart)))
        : Math.min(0.12, roundMs(durationSec * 0.15))
    lines.push(
      `tl.fromTo(${focusSel}, { scale: 1.08, opacity: 0.35 }, { scale: 1, opacity: 1, duration: 0.24, ease: "power2.out" }, ${hlDelay});`,
    )
  }

  lines.push(...planPunchIns(scene, visualStart).map((step) => renderStep(scene.id, step)))
  lines.push('window.__timelines = window.__timelines || {};', `window.__timelines[${idLit}] = tl;`)
  return `(function () {\n      ${lines.join('\n      ')}\n    })();`
}
