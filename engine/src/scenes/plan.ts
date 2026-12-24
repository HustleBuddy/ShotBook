import type { BrandDesign, PaceProfileName, ResolvedScene, SectionInput } from '@shotbook/shared'
import { findCueWordSec } from '../align.ts'
import { finiteNumber, roundMs } from '../html.ts'
import {
  count,
  draw,
  drawStroke,
  drift,
  type EnterFrom,
  enter,
  exit,
  MOTION_FEELS,
  type MotionFeel,
  type MotionStep,
  push,
  stamp,
  stepEndSec,
  strike,
  trail,
  type,
} from '../motion.ts'
import { planPunchIns } from '../punch-in.ts'
import { type ResolvedSection, visualStartSec } from '../sections.ts'
import { findSpokenSecs, headlineLines, splitDisplayWords } from './words.ts'

/** Land a move just before its word, because an eased entrance reads a beat after it starts. */
const WORD_LEAD_SEC = 0.06
/** Closest a camera push may come to the next build, so two moves don't blur into one. */
const MIN_BEAT_GAP_SEC = 0.3

export interface SceneMotionContext {
  /** Absolute time the scene appears. */
  startSec: number
  durationSec: number
  feel: MotionFeel
  width: number
  height: number
  isFirst: boolean
  isLast: boolean
  /** Seconds before the end when a section wipe starts covering the scene. */
  wipeOutSec: number
  /** An end card shows a logo from the scene or the brand. */
  hasLogo: boolean
}

export interface SceneMotionPlan {
  steps: MotionStep[]
  /** Scene-relative times where something visibly changes. */
  changeSecs: number[]
  /** Scene-relative time when everything has landed and nothing has left, for storyboard stills. */
  stillSec: number
}

/**
 * Pick the motion for a project. Without a pace profile or sections, scenes keep their original
 * still style, so older projects look the same.
 */
export function resolvePaceProfile(
  brand: BrandDesign,
  sections: SectionInput[] = [],
): PaceProfileName | undefined {
  return brand.pace.profile ?? (sections.length > 0 ? 'standard' : undefined)
}

/** Work out when a scene is on screen and how it should move. */
export function sceneMotionContext(
  scenes: ResolvedScene[],
  index: number,
  opts: {
    brand: BrandDesign
    profile: PaceProfileName
    width: number
    height: number
    sections: ResolvedSection[]
  },
): SceneMotionContext {
  const scene = scenes[index] as ResolvedScene
  const startSec = visualStartSec(scene, index, true)
  return {
    startSec,
    durationSec: roundMs(Math.max(0.05, scene.endSec - startSec)),
    feel: MOTION_FEELS[opts.profile],
    width: opts.width,
    height: opts.height,
    isFirst: index === 0,
    isLast: index === scenes.length - 1,
    wipeOutSec: opts.sections.find((s) => s.sceneIds[0] === scenes[index + 1]?.id)?.wipeSec ?? 0,
    hasLogo: Boolean(scene.input.src ?? opts.brand.logos?.dark ?? opts.brand.logos?.light),
  }
}

/** Plan every move in one scene: entrance, builds on spoken words, drift, camera pushes, exit. */
export function planSceneMotion(scene: ResolvedScene, ctx: SceneMotionContext): SceneMotionPlan {
  const { feel, durationSec } = ctx
  const isMedia = scene.kind === 'broll'
  const covered = ctx.wipeOutSec > 0
  const style = scene.input.exit ?? (ctx.isLast || isMedia || covered ? 'cut' : 'rise')
  const leaving =
    durationSec >= 0.7 ? exit('.sb-exit', durationSec, ctx.isLast ? 'cut' : style, feel, ctx) : null
  const exitAt = Math.min(leaving?.at ?? durationSec, durationSec - ctx.wipeOutSec)

  const planned = planBuilds(scene, ctx, exitAt)
  const builds = (ctx.isFirst ? openWithContent(planned) : planned).map((step) => ({
    ...step,
    // Finish every build while the scene is still on screen
    dur: roundMs(Math.max(0.01, Math.min(step.dur, exitAt - step.at))),
  }))
  const changes = builds
    .filter((s) => s.verb !== 'trail')
    .flatMap((s) => (s.verb === 'type' ? [s.at, stepEndSec(s)] : [s.at]))
  const landed = Math.max(0, ...builds.map((s) => (s.verb === 'trail' ? s.at : stepEndSec(s))))
  const pushes = planPushes(scene, ctx, changes, exitAt)

  return {
    steps: [
      ...builds,
      ...pushes,
      drift(isMedia ? '.sb-full' : '.sb-drift', durationSec, feel, scene.index + 1),
      ...(leaving ? [leaving] : []),
    ],
    changeSecs: [0, ...changes, ...pushes.map((s) => s.at), ...(leaving || covered ? [exitAt] : [])]
      .map(roundMs)
      .sort((a, b) => a - b),
    stillSec: roundMs(
      Math.max(0, Math.min(exitAt - 0.02, Math.max(durationSec * 0.5, landed + 0.02))),
    ),
  }
}

/** Put the first build on screen at frame 0, because that frame is the video's thumbnail. */
function openWithContent(steps: MotionStep[]): MotionStep[] {
  const entrances = steps.filter((s) => s.verb === 'enter' || s.verb === 'stamp')
  const first = entrances.reduce<MotionStep | undefined>(
    (best, s) => (best === undefined || s.at < best.at ? s : best),
    undefined,
  )
  return steps.map((s) => (s === first ? { ...s, at: 0, from: { ...s.from, opacity: 1 } } : s))
}

function planBuilds(scene: ResolvedScene, ctx: SceneMotionContext, exitAt: number): MotionStep[] {
  const { feel } = ctx
  const input = scene.input
  const short = Math.min(ctx.width, ctx.height)
  const latest = Math.max(0, exitAt - feel.enterSec * 0.6)
  const appear = (target: string, at: number, from: EnterFrom = 'below', reach = 1) =>
    enter(target, Math.min(at, latest), feel, short, { from, reach })
  const relative = (absoluteSec: number) =>
    roundMs(Math.max(0, Math.min(latest, absoluteSec - ctx.startSec - WORD_LEAD_SEC)))

  /** Use spoken times where they exist and space the rest out after them. */
  const settle = (spoken: Array<number | undefined>, first: number, gap: number): number[] => {
    let last = first - gap
    return spoken.map((sec) => {
      last = sec === undefined ? Math.min(latest, last + gap) : relative(sec)
      return roundMs(last)
    })
  }

  const wordBuilds = (lines: string[], first: number): MotionStep[] => {
    const words = splitDisplayWords(scene, lines)
    const spoken = findSpokenSecs(
      words.map((w) => w.text),
      scene.words,
    )
    const times = settle(spoken, first, feel.staggerSec)
    return words.flatMap((w, i) => {
      const at = times[i] ?? first
      const landedAt = Math.min(latest, at + feel.enterSec * 0.6)
      return [
        appear(`[data-w="${i}"] > .sb-w-in`, at),
        ...(w.accent && feel.trails ? [trail(`[data-w="${i}"] > .sb-ghost`, at, feel, short)] : []),
        ...(w.accent && !w.struck ? [draw(`[data-w="${i}"] > .sb-underline`, landedAt)] : []),
        ...(w.struck ? [strike(`[data-w="${i}"] > .sb-strike`, landedAt)] : []),
      ]
    })
  }

  const itemTimes = (first: number): number[] => {
    const items = input.items ?? []
    const labels = items.map((item) => firstWord(String(item.label ?? item.text ?? '')))
    const spokenLabels = findSpokenSecs(labels, scene.words)
    const cues = items.map((item, i) =>
      typeof item.atWord === 'string'
        ? (findCueWordSec(scene.words, item.atWord) ?? spokenLabels[i])
        : spokenLabels[i],
    )
    const spread = (exitAt * 0.65 - first) / Math.max(1, items.length)
    return settle(cues, first, Math.max(feel.staggerSec, Math.min(0.7, spread)))
  }

  const itemBuilds = (first: number, from: EnterFrom = 'below'): MotionStep[] =>
    itemTimes(first).flatMap((at, i) => [
      appear(`[data-cue-item="${i}"]`, at, from),
      ...(scene.kind === 'flow' && i > 0 ? [appear(`[data-arrow="${i}"]`, at, 'left', 0.4)] : []),
    ])

  const growSec = Math.min(0.9, Math.max(0.3, exitAt * 0.5))

  switch (scene.kind) {
    case 'headline':
      return wordBuilds(headlineLines(scene), 0)
    case 'chapter': {
      const label = input.label ?? `Chapter ${scene.index + 1}`
      return [
        appear('.sb-card', 0),
        type('.sb-eyebrow .sb-ch', 0.08, Math.min(0.5, exitAt * 0.3), label.length),
        ...wordBuilds([input.title ?? scene.at], feel.enterSec * 0.5),
        ...(input.subtitle ? [appear('.sb-sub', feel.enterSec * 1.5)] : []),
      ]
    }
    case 'callout':
    case 'list':
    case 'graph':
      return [
        ...(input.title || scene.kind === 'graph'
          ? [appear(scene.kind === 'graph' ? '.sb-eyebrow' : '.sb-h2', 0, 'above')]
          : []),
        ...itemBuilds(feel.enterSec * 0.5, scene.kind === 'list' ? 'left' : 'below'),
      ]
    case 'flow':
      return itemBuilds(0)
    case 'chat':
      return [appear('.sb-window', 0), ...itemBuilds(feel.enterSec * 0.6)]
    case 'comparison':
    case 'split': {
      const rightText = String(input.right?.title ?? input.right?.label ?? input.right?.body ?? '')
      const [spoken] = findSpokenSecs([firstWord(rightText)], scene.words)
      const rightAt =
        spoken === undefined ? Math.min(0.7, exitAt * 0.3) : Math.max(0.12, relative(spoken))
      return [
        appear('.sb-panel:not(.sb-panel-accent)', 0, 'left'),
        appear('.sb-panel-accent', rightAt, 'right'),
        ...(scene.kind === 'comparison'
          ? [stamp('.sb-vs-badge', Math.min(latest, rightAt + feel.enterSec * 0.5), 0)]
          : []),
      ]
    }
    case 'barchart': {
      if ((input.items ?? []).length === 0) {
        return [
          appear('.sb-card', 0),
          count('.sb-metric .sb-roll-strip', 0.1, growSec),
          draw('.sb-bar-fill', 0.1, growSec),
        ]
      }
      return [
        appear('.sb-card', 0),
        ...itemTimes(feel.enterSec * 0.5).flatMap((at, i) => [
          appear(`[data-cue-item="${i}"]`, at, 'left', 0.5),
          draw(`[data-cue-item="${i}"] .sb-bar-fill`, at + 0.08, 0.45),
          count(`[data-cue-item="${i}"] .sb-roll-strip`, at + 0.08, 0.5),
        ]),
      ]
    }
    case 'progress':
      return [
        appear('.sb-card', 0),
        count('.sb-progress-val .sb-roll-strip', 0.1, growSec),
        draw('.sb-bar-fill', 0.1, growSec),
      ]
    case 'gauge': {
      const min = finiteNumber(input.min, 0, -1e6, 1e6)
      const max = finiteNumber(input.max, 100, min + 1e-6, 1e6)
      const share = (finiteNumber(input.value, 75, -1e6, 1e6) - min) / (max - min)
      const filled = Math.max(0, Math.min(100, Math.round(share * 100)))
      return [
        appear('.sb-card', 0),
        drawStroke('.sb-gauge-arc', 0.1, 100 - filled, growSec),
        count('.sb-gauge-readout .sb-roll-strip', 0.1, growSec),
      ]
    }
    case 'terminal': {
      const lines = terminalLines(scene)
      const typedSec = Math.max(0.3, exitAt * 0.6)
      const letters = Math.max(1, lines.join('').length)
      let at = feel.enterSec * 0.5
      return [
        appear('.sb-window', 0),
        ...lines.flatMap((line, i): MotionStep[] => {
          const share = (line.length / letters) * typedSec
          const startedAt = roundMs(Math.min(latest, at))
          at += share
          return line.length > 0
            ? [type(`[data-line="${i}"] .sb-ch`, startedAt, share, line.length)]
            : []
        }),
      ]
    }
    case 'code': {
      const lines = terminalLines(scene)
      const gap = Math.max(feel.staggerSec, Math.min(0.35, (exitAt * 0.6) / lines.length))
      return [
        appear('.sb-window', 0),
        ...lines.map((_, i) =>
          appear(`[data-line="${i}"]`, feel.enterSec * 0.5 + i * gap, 'left', 0.4),
        ),
      ]
    }
    case 'screen':
    case 'browser':
    case 'clip':
      return [
        appear(scene.kind === 'clip' ? '.sb-clip-frame' : '.sb-window', 0),
        ...highlightBuilds(scene, relative, latest, feel),
        ...planPunchIns(scene, ctx.startSec),
      ]
    case 'broll':
      return [
        {
          verb: 'enter',
          target: '.sb-full-wrap',
          from: { scale: 1 + (1 - feel.enterScale) },
          to: { scale: 1 },
          at: 0,
          dur: feel.enterSec,
          ease: 'power3.out',
        },
        ...planPunchIns(scene, ctx.startSec),
      ]
    case 'placeholder':
      return [appear('.sb-card', 0)]
    // Custom scenes draw their own motion
    case 'custom':
      return []
    case 'endcard': {
      const hasLead = ctx.hasLogo || Boolean(input.title)
      return [
        ...(ctx.hasLogo ? [appear('.sb-endcard-logo', 0, 'place')] : []),
        ...(input.title ? wordBuilds([input.title], feel.enterSec * 0.4) : []),
        ...(input.subtitle ? [appear('.sb-sub', feel.enterSec)] : []),
        ...((input.cta ?? input.label)
          ? [stamp('.sb-endcard-cta', hasLead ? Math.min(latest, feel.enterSec * 1.4) : 0, 0)]
          : []),
      ]
    }
  }
}

/** Move the camera toward the highlighted area as its word is spoken. */
function highlightBuilds(
  scene: ResolvedScene,
  relative: (sec: number) => number,
  latest: number,
  feel: MotionFeel,
): MotionStep[] {
  const box = scene.input.highlight
  if (!box) return []
  const spoken = box.atWord ? findCueWordSec(scene.words, box.atWord) : undefined
  const at = spoken === undefined ? Math.min(latest, feel.enterSec) : relative(spoken)
  const center = `${Math.round(box.x + box.width / 2)}px ${Math.round(box.y + box.height / 2)}px`
  return [
    {
      verb: 'enter',
      target: '.sb-focus-box',
      from: { scale: 1.3, opacity: 0 },
      to: { scale: 1, opacity: 1 },
      at,
      dur: 0.24,
      ease: 'power2.out',
    },
    {
      verb: 'push',
      target: '.sb-media-cam',
      from: { scale: 1, transformOrigin: center },
      to: { scale: roundMs(1 + feel.pushScale * 3) },
      at,
      dur: 0.45,
      ease: 'power3.inOut',
    },
  ]
}

/** Fill long gaps between builds with camera pushes, each landing on a spoken word if it can. */
function planPushes(
  scene: ResolvedScene,
  ctx: SceneMotionContext,
  changes: number[],
  exitAt: number,
): MotionStep[] {
  const { pushGapSec, pushScale } = ctx.feel
  if (pushGapSec <= 0) return []
  const scales = [1, 0.25, 1.1, 0.35].map((share) => 1 + pushScale * share)
  const steps: MotionStep[] = []
  const beats = [0, ...changes, exitAt].sort((a, b) => a - b)
  let from = 1
  beats.slice(1).forEach((next, i) => {
    let last = beats[i] as number
    while (next - last > pushGapSec * 1.5) {
      // Split a short leftover gap in half instead of crowding the next beat
      const ideal = last + Math.min(pushGapSec, (next - last) / 2)
      const spoken = scene.words
        .map((w) => w.startSec - ctx.startSec - WORD_LEAD_SEC)
        .filter((sec) => Math.abs(sec - ideal) <= pushGapSec * 0.4 && sec < next - MIN_BEAT_GAP_SEC)
        .sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal))[0]
      const at = roundMs(spoken ?? ideal)
      const to = scales[steps.length % scales.length] as number
      steps.push(push('.sb-cam', at, from, to))
      from = to
      last = at
    }
  })
  return steps
}

export function terminalLines(scene: ResolvedScene): string[] {
  return scene.input.lines ?? (scene.input.code ? scene.input.code.split('\n') : [scene.at])
}

function firstWord(text: string): string {
  return text.trim().split(/\s+/)[0] ?? ''
}
