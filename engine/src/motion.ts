import type { PaceProfileName, SceneExit } from '@shotbook/shared'
import { roundMs } from './html.ts'

/**
 * The motion kit. Every verb returns plain data describing one finite move, so the compiler can
 * print it as GSAP, `lint` can count it before anything renders, and any frame comes out the same
 * twice.
 */
export type MotionVerb =
  | 'enter'
  | 'drift'
  | 'exit'
  | 'trail'
  | 'stamp'
  | 'strike'
  | 'type'
  | 'count'
  | 'draw'
  | 'push'
  | 'punch'
  | 'wipe'

type MotionValues = Record<string, number | string>

export interface MotionStep {
  verb: MotionVerb
  /** CSS selector inside the composition. */
  target: string
  from: MotionValues
  to: MotionValues
  at: number
  dur: number
  ease: string
  /** Seconds between matches when the selector hits several elements. */
  stagger?: number
  /** Number of matches, when a stagger spreads them out. */
  count?: number
  /** Leave the element as it is until this step starts. */
  waits?: boolean
}

export interface MotionFeel {
  enterSec: number
  /** Entrance travel as a share of the frame's short edge. */
  travel: number
  enterScale: number
  enterEase: string
  staggerSec: number
  exitSec: number
  /** Slow zoom across a whole scene, per second. */
  driftPerSec: number
  /** Seconds a finished scene may sit before the camera pushes in. 0 turns pushes off. */
  pushGapSec: number
  pushScale: number
  trails: boolean
  /** Background texture speed. 0 leaves the background plain. */
  texturePxPerSec: number
}

export const MOTION_FEELS: Record<PaceProfileName, MotionFeel> = {
  calm: {
    enterSec: 0.5,
    travel: 0.03,
    enterScale: 0.98,
    enterEase: 'power2.out',
    staggerSec: 0.12,
    exitSec: 0.2,
    driftPerSec: 0.006,
    pushGapSec: 0,
    pushScale: 0,
    trails: false,
    texturePxPerSec: 0,
  },
  standard: {
    enterSec: 0.42,
    travel: 0.07,
    enterScale: 0.92,
    enterEase: 'power3.out',
    staggerSec: 0.08,
    exitSec: 0.18,
    driftPerSec: 0.012,
    pushGapSec: 1.1,
    pushScale: 0.05,
    trails: false,
    texturePxPerSec: 36,
  },
  punchy: {
    enterSec: 0.32,
    travel: 0.16,
    enterScale: 0.8,
    enterEase: 'back.out(1.6)',
    staggerSec: 0.05,
    exitSec: 0.14,
    driftPerSec: 0.02,
    pushGapSec: 0.6,
    pushScale: 0.09,
    trails: true,
    texturePxPerSec: 80,
  },
}

/** Small seeded generator (mulberry32), so "random" motion is the same on every render. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type EnterFrom = 'below' | 'above' | 'left' | 'right' | 'place'

export function enter(
  target: string,
  at: number,
  feel: MotionFeel,
  shortEdge: number,
  opts: { from?: EnterFrom; reach?: number } = {},
): MotionStep {
  const px = Math.round(feel.travel * shortEdge * (opts.reach ?? 1))
  const offsets: Record<EnterFrom, MotionValues> = {
    below: { x: 0, y: px },
    above: { x: 0, y: -px },
    left: { x: -px * 2, y: 0 },
    right: { x: px * 2, y: 0 },
    place: { x: 0, y: 0 },
  }
  return {
    verb: 'enter',
    target,
    from: {
      ...offsets[opts.from ?? 'below'],
      scale: feel.enterScale,
      opacity: 0,
    },
    to: { x: 0, y: 0, scale: 1, opacity: 1 },
    at,
    dur: feel.enterSec,
    ease: feel.enterEase,
  }
}

/** Slow zoom and slide that keeps a finished scene alive. */
export function drift(target: string, dur: number, feel: MotionFeel, seed: number): MotionStep {
  const random = seededRandom(seed)
  const amount = feel.driftPerSec * dur
  const side = random() < 0.5 ? -1 : 1
  return {
    verb: 'drift',
    target,
    from: { scale: 1, x: 0, y: 0 },
    to: {
      scale: roundMs(1 + amount),
      x: roundMs(side * amount * 160),
      y: roundMs((random() - 0.5) * amount * 160),
    },
    at: 0,
    dur,
    ease: 'none',
  }
}

/** Quick camera move toward the content, held until the next one. */
export function push(target: string, at: number, fromScale: number, toScale: number): MotionStep {
  return {
    verb: 'push',
    target,
    from: { scale: roundMs(fromScale) },
    to: { scale: roundMs(toScale) },
    at,
    dur: 0.28,
    ease: 'power3.out',
    waits: true,
  }
}

/** Leave the screen, finishing exactly at `endSec`. Returns null for a plain cut. */
export function exit(
  target: string,
  endSec: number,
  style: SceneExit,
  feel: MotionFeel,
  frame: { width: number; height: number },
): MotionStep | null {
  if (style === 'cut') return null
  const short = Math.min(frame.width, frame.height)
  const ends: Record<Exclude<SceneExit, 'cut'>, MotionValues> = {
    fade: { x: 0, y: 0, rotation: 0, opacity: 0 },
    rise: { x: 0, y: Math.round(-short * 0.22), rotation: 0, opacity: 0 },
    slide: { x: Math.round(-frame.width * 1.05), y: 0, rotation: 0, opacity: 1 },
    toss: {
      x: Math.round(-frame.width * 1.1),
      y: Math.round(-frame.height * 0.25),
      rotation: -18,
      opacity: 1,
    },
  }
  const dur = style === 'slide' || style === 'toss' ? feel.exitSec * 1.5 : feel.exitSec
  return {
    verb: 'exit',
    target,
    from: { x: 0, y: 0, rotation: 0, opacity: 1 },
    to: ends[style],
    at: roundMs(Math.max(0, endSec - dur)),
    dur,
    ease: 'power2.in',
  }
}

/** Fading copies that follow a fast entrance. */
export function trail(target: string, at: number, feel: MotionFeel, shortEdge: number): MotionStep {
  return {
    verb: 'trail',
    target,
    from: { y: Math.round(feel.travel * shortEdge * 1.5), opacity: 0.45 },
    to: { y: 0, opacity: 0 },
    at,
    dur: feel.enterSec * 1.3,
    ease: 'power2.out',
    stagger: 0.05,
    waits: true,
  }
}

/** Slam down like a rubber stamp and stay at a slight tilt. */
export function stamp(target: string, at: number, tilt = -4): MotionStep {
  return {
    verb: 'stamp',
    target,
    from: { scale: 2.1, rotation: tilt - 12, opacity: 0 },
    to: { scale: 1, rotation: tilt, opacity: 1 },
    at,
    dur: 0.26,
    ease: 'back.out(1.8)',
  }
}

/** Cross something out, left to right. */
export function strike(target: string, at: number): MotionStep {
  return { ...grow(target, at, 0.22), verb: 'strike' }
}

/** Draw a line or bar, left to right. */
export function draw(target: string, at: number, dur = 0.32): MotionStep {
  return { ...grow(target, at, dur), verb: 'draw' }
}

/** Draw an SVG path by moving its dash offset. */
export function drawStroke(target: string, at: number, endOffset: number, dur: number): MotionStep {
  return {
    verb: 'draw',
    target,
    from: { strokeDashoffset: 100 },
    to: { strokeDashoffset: endOffset },
    at,
    dur,
    ease: 'power2.out',
  }
}

/** Show letters one at a time across `dur` seconds. */
export function type(target: string, at: number, dur: number, letters: number): MotionStep {
  return {
    verb: 'type',
    target,
    from: { opacity: 0 },
    to: { opacity: 1 },
    at,
    dur: 0.01,
    ease: 'none',
    stagger: Math.max(0.004, Math.round((dur / Math.max(1, letters)) * 10000) / 10000),
    count: letters,
  }
}

/** When a step's last match has finished moving. */
export function stepEndSec(step: MotionStep): number {
  return step.at + step.dur + (step.stagger ?? 0) * Math.max(0, (step.count ?? 1) - 1)
}

/** Roll digit columns down onto their final numbers. See `renderRollingNumber` for the markup. */
export function count(target: string, at: number, dur: number): MotionStep {
  return {
    verb: 'count',
    target,
    from: { yPercent: -90 },
    to: { yPercent: 0 },
    at,
    dur,
    ease: 'power3.out',
    stagger: 0.05,
  }
}

function grow(target: string, at: number, dur: number): Omit<MotionStep, 'verb'> {
  return {
    target,
    from: { scaleX: 0, transformOrigin: 'left center' },
    to: { scaleX: 1 },
    at,
    dur,
    ease: 'power2.inOut',
  }
}

/** Print one step as a line that adds it to the timeline `tl`. */
export function renderStep(compositionId: string, step: MotionStep): string {
  const selector = `[data-composition-id=${JSON.stringify(compositionId)}] ${step.target}`
  const to = {
    ...step.to,
    duration: Math.max(0.01, roundMs(step.dur)),
    ease: step.ease,
    ...(step.stagger ? { stagger: step.stagger } : {}),
    ...(step.waits ? { immediateRender: false } : {}),
  }
  return `tl.fromTo(${JSON.stringify(selector)}, ${JSON.stringify(step.from)}, ${JSON.stringify(to)}, ${roundMs(Math.max(0, step.at))});`
}

/** Print steps as one paused GSAP timeline registered for HyperFrames. */
export function renderTimelineScript(compositionId: string, steps: MotionStep[]): string {
  const id = JSON.stringify(compositionId)
  const lines = steps.map((step) => renderStep(compositionId, step))
  return `(function () {
      const tl = gsap.timeline({ paused: true });
      ${lines.join('\n      ')}
      window.__timelines = window.__timelines || {};
      window.__timelines[${id}] = tl;
    })();`
}
