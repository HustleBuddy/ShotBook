import type { BrandDesign, PipInput, ResolvedScene } from '@shotbook/shared'
import { AlignError } from '../align.ts'
import { type Clip, type ClipInfoMap, readClip, renderClipVideo } from '../clips.ts'
import { roundMs, VIDEO_EXT_RE } from '../html.ts'
import type { MotionStep } from '../motion.ts'
import { SHORTS_SAFE_AREA, shortsSafeBottomPx } from '../safe-area.ts'
import { checkChoice, visualStartSec } from '../sections.ts'
import type { ChromeLayout } from './chrome.ts'
import { type LayerPage, renderLayerDocument } from './document.ts'

type PipLook = Required<Pick<PipInput, 'corner' | 'size' | 'shape'>>

/** One small video on screen, which can stay up across several scenes. */
export interface PipRun {
  clip: Clip
  look: PipLook
  startSec: number
  endSec: number
}

const DEFAULT_LOOK: PipLook = { corner: 'bottom-right', size: 0.32, shape: 'rounded' }
const POP_SEC = 0.22
/** Two scenes share one video when it would carry on from the same moment. */
const SAME_MOMENT_SEC = 0.01

function readPip(scene: ResolvedScene, startSec: number): { clip: Clip; look: PipLook } | null {
  const input = scene.input.pip
  if (input === undefined) return null
  const where = `${scene.id} (pip)`
  const clip = readClip(input, where, startSec)
  if (!VIDEO_EXT_RE.test(clip.src)) {
    throw new AlignError(
      'INVALID_PIP',
      `${where} needs a video in \`src\`.`,
      'Point it at an .mp4, .webm, or .mov, such as the take `shotbook tighten` wrote.',
    )
  }
  const { corner, size, shape } = { ...DEFAULT_LOOK, ...input }
  checkChoice(
    'corner',
    corner,
    ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
    `The pip in ${scene.id}`,
  )
  checkChoice('shape', shape, ['rounded', 'circle'], `The pip in ${scene.id}`)
  if (typeof size !== 'number' || size < 0.1 || size > 0.8) {
    throw new AlignError(
      'INVALID_PIP',
      `${where} has a \`size\` of ${JSON.stringify(size)}, which can't be used.`,
      "Use 0.1 to 0.8, as a share of the frame's shorter side. 0.32 is the default.",
    )
  }
  return { clip, look: { corner, size, shape } }
}

/** Work out which small videos show and when, joining scenes the same one plays through. */
export function planPips(scenes: ResolvedScene[], live: boolean): PipRun[] {
  const runs: PipRun[] = []
  scenes.forEach((scene, index) => {
    const startSec = visualStartSec(scene, index, live)
    const pip = readPip(scene, startSec)
    if (!pip) return
    const last = runs.at(-1)
    if (last && playsOn(last, pip, startSec)) last.endSec = scene.endSec
    else runs.push({ ...pip, startSec, endSec: scene.endSec })
  })
  return runs
}

function playsOn(run: PipRun, next: { clip: Clip; look: PipLook }, startSec: number): boolean {
  const reachedSec = run.clip.startOffsetSec + startSec - run.startSec
  return (
    Math.abs(startSec - run.endSec) < SAME_MOMENT_SEC &&
    Math.abs(reachedSec - next.clip.startOffsetSec) < SAME_MOMENT_SEC &&
    run.clip.src === next.clip.src &&
    run.clip.volume === next.clip.volume &&
    run.look.corner === next.look.corner &&
    run.look.size === next.look.size &&
    run.look.shape === next.look.shape
  )
}

/** What a small video has to stay clear of. */
export interface PipSpace {
  chrome: ChromeLayout
  /** Space that labels and captions need. */
  clearance: { topPx: number; bottomPx: number }
  /** Lowest pixel row of pill captions, which a brand can move down. */
  captionsEndPx: number
}

/** Render the small videos as one layer over the scenes, so a cut underneath never restarts them. */
export function renderPipHtml(
  page: LayerPage,
  brand: BrandDesign,
  runs: PipRun[],
  opts: {
    space: PipSpace
    clips?: ClipInfoMap
    /** Copies a video into the build and returns its path from the page. */
    stage: (src: string) => string
  },
): string {
  const steps: MotionStep[] = []
  const frames = runs.map((run, i) => {
    const id = `pip-${i + 1}`
    const target = `#${id}`
    // The first frame is the video's thumbnail, so nothing pops in there
    if (run.startSec > 0) {
      steps.push({
        ...({ verb: 'enter', target, at: run.startSec, dur: POP_SEC, ease: 'power3.out' } as const),
        ...{ from: { scale: 0.85, opacity: 0 }, to: { scale: 1, opacity: 1 } },
      })
    }
    if (run.endSec < page.totalDurationSec - SAME_MOMENT_SEC) {
      steps.push({
        ...({ verb: 'exit', target, at: roundMs(run.endSec - 0.01), dur: 0.01 } as const),
        ...{ from: { opacity: 1 }, to: { opacity: 0 }, ease: 'steps(1)', waits: true },
      })
    }
    const video = renderClipVideo({
      id: `${id}-video`,
      file: opts.stage(run.clip.src),
      startSec: run.startSec,
      durationSec: roundMs(run.endSec - run.startSec),
      clip: run.clip,
      info: opts.clips?.get(run.clip.src),
    })
    return `<div id="${id}" class="sb-pip sb-pip-${run.look.shape}" style="${pipBox(run.look, page, opts.space)}">${video}</div>`
  })

  const short = Math.min(page.width, page.height)
  const css = `
.sb-pip { position: absolute; overflow: hidden; background: var(--sb-surface); border: ${Math.max(2, Math.round(short * 0.005))}px solid var(--sb-text); box-shadow: 0 ${Math.round(short * 0.012)}px ${Math.round(short * 0.04)}px rgba(0, 0, 0, 0.35); }
.sb-pip-rounded { border-radius: ${Math.round(short * 0.026)}px; }
.sb-pip-circle { border-radius: 50%; }
.sb-pip video { width: 100%; height: 100%; object-fit: cover; object-position: 50% 30%; }`
  return renderLayerDocument(
    page,
    { id: 'sb-pip', title: 'Picture in picture', brand, css, body: frames.join('\n    ') },
    steps,
  )
}

/** Place a small video in its corner, clear of labels, captions, and the apps' own buttons. */
function pipBox(look: PipLook, page: LayerPage, space: PipSpace): string {
  const { chrome, clearance, captionsEndPx } = space
  const portrait = page.height > page.width
  const widthPx = Math.round(Math.min(page.width, page.height) * look.size)
  const heightPx =
    look.shape === 'circle' ? widthPx : Math.round(widthPx * (portrait ? 4 / 3 : 3 / 4))
  const [side, edge] = look.corner.split('-') as ['top' | 'bottom', 'left' | 'right']
  const edgePx = edge === 'left' ? chrome.leftPx : chrome.rightPx
  const size = `width:${widthPx}px;height:${heightPx}px`
  if (side === 'top') {
    return `top:${Math.max(chrome.topPx, clearance.topPx)}px;${edge}:${edgePx}px;${size}`
  }
  if (!portrait) {
    return `bottom:${Math.max(edgePx, clearance.bottomPx)}px;${edge}:${edgePx}px;${size}`
  }
  // Words fill the clear part of a tall frame, so the video goes right below them. Apps put a wider
  // column of buttons down that side.
  const railPx = Math.round(page.width * (1 - SHORTS_SAFE_AREA.railRight))
  const belowWordsPx = Math.max(shortsSafeBottomPx(page.height), captionsEndPx) + chrome.fontSizePx
  const topPx = Math.min(belowWordsPx, page.height - heightPx - chrome.fontSizePx)
  return `top:${topPx}px;${edge}:${edge === 'left' ? edgePx : railPx}px;${size}`
}
