import type { PunchIn, ResolvedScene } from '@shotbook/shared'
import { AlignError, findCueWordSec } from './align.ts'
import { showsFullMedia } from './clips.ts'
import { roundMs } from './html.ts'
import type { ProjectLintIssue } from './lint.ts'
import type { MotionStep } from './motion.ts'

const DEFAULT_SCALE = 1.15
/** Faces sit a little above the middle of a frame. */
const DEFAULT_FOCUS = { x: 0.5, y: 0.4 }
/** The jump finishes this long before its word, so the word's first frame is already closer. */
const SNAP_SEC = 0.01

interface TimedPunchIn {
  sec: number
  scale: number
  origin: string
}

/** Check a scene's `punchIn` and fill in its defaults. */
export function readPunchIns(scene: ResolvedScene): Required<PunchIn>[] {
  const raw = scene.input.punchIn
  if (raw === undefined) return []
  return (Array.isArray(raw) ? raw : [raw]).map((entry) => {
    const punch = { scale: DEFAULT_SCALE, ...DEFAULT_FOCUS, ...entry }
    if (typeof punch.atWord !== 'string' || !punch.atWord.trim()) {
      throw invalid(scene.id, 'needs an `atWord`', 'Name the spoken word it lands on.')
    }
    if (!isBetween(punch.scale, 1, 3)) {
      throw invalid(
        scene.id,
        `has a \`scale\` of ${JSON.stringify(punch.scale)}, which can't be used`,
        'Use 1 for the whole picture, and up to 3 to go closer. 1.15 suits most faces.',
      )
    }
    if (!isBetween(punch.x, 0, 1) || !isBetween(punch.y, 0, 1)) {
      throw invalid(
        scene.id,
        'has an `x` or `y` outside the picture',
        'Use 0 to 1, where 0 is the left or top edge and 1 is the right or bottom edge.',
      )
    }
    return punch
  })
}

/** Find when each punch-in lands. Ones on a word nobody says are left out, and `lint` reports them. */
function timePunchIns(scene: ResolvedScene): TimedPunchIn[] {
  if (!hasFullMedia(scene)) return []
  return readPunchIns(scene)
    .flatMap((punch) => {
      const sec = findCueWordSec(scene.words, punch.atWord)
      const origin = `${roundMs(punch.x * 100)}% ${roundMs(punch.y * 100)}%`
      return sec === undefined ? [] : [{ sec, scale: punch.scale, origin }]
    })
    .sort((a, b) => a.sec - b.sec)
}

/** Plan the jumps closer to the picture. Each one is a hard cut, like changing lenses. */
export function planPunchIns(scene: ResolvedScene, startSec: number): MotionStep[] {
  let before = { scale: 1, transformOrigin: '50% 50%' }
  return timePunchIns(scene).map(({ sec, scale, origin }) => {
    const at = roundMs(Math.max(0, sec - startSec - SNAP_SEC))
    const to = { scale, transformOrigin: origin }
    // On the scene's first frame there is nothing to jump from
    const from = at === 0 ? to : before
    before = to
    return {
      ...({ verb: 'punch', target: '.sb-punch', from, to } as const),
      ...{ at, dur: SNAP_SEC, ease: 'steps(1)', waits: at > 0 },
    }
  })
}

/** The longest a scene goes without a cut, counting each punch-in as one. */
export function longestShotSec(scene: ResolvedScene): number {
  const cuts = [scene.startSec, ...timePunchIns(scene).map((p) => p.sec), scene.endSec]
  return Math.max(...cuts.slice(1).map((sec, i) => sec - (cuts[i] as number)))
}

/** Find punch-ins on scenes with no picture to move closer to. */
export function lintPunchIns(scene: ResolvedScene): ProjectLintIssue[] {
  if (readPunchIns(scene).length === 0 || hasFullMedia(scene)) return []
  return [
    {
      severity: 'warning',
      code: 'PUNCH_IN_IGNORED',
      sceneId: scene.id,
      message: `${scene.id} sets \`punchIn\`, but has no single picture or video to move closer to.`,
      hint: 'Use it in a broll, clip, screen, or browser scene that has a `src`.',
    },
  ]
}

function hasFullMedia(scene: ResolvedScene): boolean {
  return showsFullMedia(scene.kind) && Boolean(scene.input.src?.trim())
}

function isBetween(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && value >= min && value <= max
}

function invalid(sceneId: string, problem: string, hint: string): AlignError {
  return new AlignError('INVALID_PUNCH_IN', `The \`punchIn\` in ${sceneId} ${problem}.`, hint)
}
