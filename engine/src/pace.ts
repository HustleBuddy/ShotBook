import type {
  PaceCheck,
  PaceHold,
  PaceProfileName,
  PaceReport,
  PaceWeakMoment,
  ResolvedScene,
  TranscriptWord,
} from '@shotbook/shared'

/** Frames are read at this rate and width so scores compare across videos of any size. */
export const PACE_FPS = 30
export const PACE_WIDTH = 180

/**
 * Mean brightness change per frame, on a 0-255 scale, that counts as each kind of moment.
 * Measured on Shotbook renders and one reference reel: frames where nothing moves sit below 0.15,
 * a slow drift sits around 0.25, a card or word landing peaks between 1.3 and 1.7 on a 9:16 frame,
 * and a scene cut or wipe goes past 8.
 */
const STILL_LEVEL = 0.15
const CHANGE_LEVEL = 1.2
const BIG_LEVEL = 8
/** How far the picture must move from its opening frame to count as the first payoff. */
const PAYOFF_LEVEL = 4

const WINDOW_FRAMES = Math.round(PACE_FPS / 2)
const BIG_MOMENT_GAP_FRAMES = 12
const FLASH_CELL_PX = 12
/** WCAG 2.3.1: a flash is a pair of opposing changes of 10% or more, over a quarter of the frame. */
const FLASH_STEP = 0.1
const FLASH_DARK_LIMIT = 0.8
const FLASH_AREA = 0.25
const MAX_FLASHES_PER_SEC = 3

export interface PaceTargets {
  motion: number
  bigMomentsPerSec: number
  stillShare: number
  longestStillSec: number
  firstPayoffSec: number
  changeGapSec: number
  /** Half-second windows below this motion level are listed as weak moments. */
  weakLevel: number
}

export const PACE_TARGETS: Record<PaceProfileName, PaceTargets> = {
  calm: {
    motion: 0.4,
    bigMomentsPerSec: 0,
    stillShare: 0.7,
    longestStillSec: 2.5,
    firstPayoffSec: 2.5,
    changeGapSec: 3.5,
    weakLevel: 0.06,
  },
  standard: {
    motion: 1,
    bigMomentsPerSec: 0.15,
    stillShare: 0.2,
    longestStillSec: 1.2,
    firstPayoffSec: 1.5,
    changeGapSec: 2.5,
    weakLevel: 0.25,
  },
  punchy: {
    motion: 2,
    bigMomentsPerSec: 0.25,
    stillShare: 0.1,
    longestStillSec: 0.6,
    firstPayoffSec: 1.5,
    changeGapSec: 1,
    weakLevel: 0.6,
  },
}

export function isPaceProfile(raw: unknown): raw is PaceProfileName {
  return raw === 'calm' || raw === 'standard' || raw === 'punchy'
}

export interface PaceMeasurement {
  durationSec: number
  /** Mean brightness change from the previous frame, one value per frame. */
  motion: number[]
  /** Mean brightness distance from the opening frame, one value per frame. */
  openingShift: number[]
  maxFlashesPerSec: number
}

const RELATIVE_LUMINANCE = Float32Array.from({ length: 256 }, (_, v) => {
  const s = v / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
})

interface FlashCell {
  low: number
  high: number
  rising: boolean | null
  turns: number[]
}

/** Measure motion from 8-bit grayscale frames pushed one at a time, so long videos stay cheap. */
export class PaceAnalyzer {
  private previous: Uint8Array | null = null
  private opening: Uint8Array | null = null
  private readonly motion: number[] = []
  private readonly openingShift: number[] = []
  private readonly cells: FlashCell[]
  private readonly cols: number
  private readonly rows: number
  private frameCount = 0
  private maxFlashesPerSec = 0

  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly fps = PACE_FPS,
  ) {
    if (width <= 0 || height <= 0) throw new Error(`Invalid frame dimensions ${width}x${height}.`)
    this.cols = Math.max(1, Math.floor(width / FLASH_CELL_PX))
    this.rows = Math.max(1, Math.floor(height / FLASH_CELL_PX))
    this.cells = Array.from({ length: this.cols * this.rows }, () => ({
      low: 0,
      high: 0,
      rising: null,
      turns: [],
    }))
  }

  push(frame: Uint8Array): void {
    const pixels = this.width * this.height
    if (frame.byteLength < pixels) {
      throw new Error(`Gray frame too small (${frame.byteLength} bytes, expected ${pixels}).`)
    }
    const { previous, opening } = this
    if (previous && opening) {
      let moved = 0
      let shifted = 0
      for (let i = 0; i < pixels; i++) {
        const v = frame[i] as number
        moved += Math.abs(v - (previous[i] as number))
        shifted += Math.abs(v - (opening[i] as number))
      }
      this.motion.push(moved / pixels)
      this.openingShift.push(shifted / pixels)
    } else {
      this.opening = frame.slice(0, pixels)
      this.motion.push(0)
      this.openingShift.push(0)
    }
    this.trackFlashes(frame)
    this.previous = frame.slice(0, pixels)
    this.frameCount++
  }

  finish(): PaceMeasurement {
    return {
      durationSec: round3(this.frameCount / this.fps),
      motion: this.motion,
      openingShift: this.openingShift,
      maxFlashesPerSec: this.maxFlashesPerSec,
    }
  }

  private trackFlashes(frame: Uint8Array): void {
    const oldest = this.frameCount - this.fps
    const turnCounts: number[] = []
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const cell = this.cells[row * this.cols + col] as FlashCell
        const level = this.cellLuminance(frame, col, row)
        if (this.frameCount === 0) {
          cell.low = level
          cell.high = level
        } else {
          cell.low = Math.min(cell.low, level)
          cell.high = Math.max(cell.high, level)
          const rose = level - cell.low >= FLASH_STEP && cell.low < FLASH_DARK_LIMIT
          const fell = cell.high - level >= FLASH_STEP && level < FLASH_DARK_LIMIT
          if (rose && cell.rising !== true) {
            cell.turns.push(this.frameCount)
            cell.rising = true
            cell.high = level
          } else if (fell && cell.rising !== false) {
            cell.turns.push(this.frameCount)
            cell.rising = false
            cell.low = level
          }
          if (cell.rising === true) cell.low = level
          else if (cell.rising === false) cell.high = level
        }
        while (cell.turns.length > 0 && (cell.turns[0] as number) <= oldest) cell.turns.shift()
        turnCounts.push(cell.turns.length)
      }
    }
    turnCounts.sort((a, b) => b - a)
    const areaCount = turnCounts[Math.ceil(turnCounts.length * FLASH_AREA) - 1] ?? 0
    this.maxFlashesPerSec = Math.max(this.maxFlashesPerSec, Math.floor(areaCount / 2))
  }

  private cellLuminance(frame: Uint8Array, col: number, row: number): number {
    let sum = 0
    let count = 0
    for (let y = row * FLASH_CELL_PX; y < (row + 1) * FLASH_CELL_PX && y < this.height; y += 3) {
      for (let x = col * FLASH_CELL_PX; x < (col + 1) * FLASH_CELL_PX && x < this.width; x += 3) {
        sum += RELATIVE_LUMINANCE[frame[y * this.width + x] as number] as number
        count++
      }
    }
    return count > 0 ? sum / count : 0
  }
}

type PaceScene = Pick<ResolvedScene, 'id' | 'kind' | 'startSec' | 'endSec'> & {
  input?: ResolvedScene['input']
}

/** Judge measured motion against a pace profile and list the moments that fall flat. */
export function evaluatePace(
  measured: PaceMeasurement,
  opts: {
    profile: PaceProfileName
    words?: TranscriptWord[]
    scenes?: PaceScene[]
    fps?: number
  },
): PaceReport {
  const fps = opts.fps ?? PACE_FPS
  const target = PACE_TARGETS[opts.profile]
  // Frame 0 has nothing before it to move from
  const motion = measured.motion.slice(1)
  const seconds = Math.max(1 / fps, motion.length / fps)

  const windows = rollingMeans(motion, WINDOW_FRAMES)
  const payoffFrame = measured.openingShift.findIndex((v) => v >= PAYOFF_LEVEL)

  const holdScenes = (opts.scenes ?? []).filter((scene) => scene.input?.hold)
  // Motion value `i` is the change into frame `i + 1`
  const isHeld = (sec: number) => holdScenes.some((s) => sec >= s.startSec && sec < s.endSec)
  const unheld = motion.map((value, i) =>
    isHeld((i + 1) / fps) ? Number.POSITIVE_INFINITY : value,
  )
  const freeWindows = windows.filter((_, i) => !isHeld((i + WINDOW_FRAMES / 2) / fps))
  const still = freeWindows.filter((w) => w < STILL_LEVEL).length

  const checks: PaceCheck[] = [
    check('motion', 'Average motion', mean(motion), target.motion, 'min', ''),
    check(
      'bigMoments',
      'Big moments',
      countBigMoments(motion) / seconds,
      target.bigMomentsPerSec,
      'min',
      '/s',
    ),
    check(
      'stillShare',
      'Time with nothing moving',
      freeWindows.length > 0 ? still / freeWindows.length : holdScenes.length > 0 ? 0 : 1,
      target.stillShare,
      'max',
      '',
    ),
    check(
      'longestStill',
      'Longest still stretch',
      longestRunBelow(unheld, STILL_LEVEL) / fps,
      target.longestStillSec,
      'max',
      's',
    ),
    check(
      'firstPayoff',
      'First payoff',
      payoffFrame >= 0 ? payoffFrame / fps : null,
      target.firstPayoffSec,
      'max',
      's',
    ),
    check(
      'changeGap',
      'Longest wait for a change',
      longestRunBelow(unheld, CHANGE_LEVEL) / fps,
      target.changeGapSec,
      'max',
      's',
    ),
    check(
      'flashes',
      'Large flashes in one second',
      measured.maxFlashesPerSec,
      MAX_FLASHES_PER_SEC,
      'max',
      '',
    ),
  ]

  return {
    passed: checks.every((c) => c.passed),
    profile: opts.profile,
    score: scoreChecks(checks),
    durationSec: measured.durationSec,
    checks,
    weakMoments: findWeakMoments(windows, target.weakLevel, fps, opts.words, opts.scenes).filter(
      (moment) => !holdScenes.some((scene) => scene.id === moment.sceneId),
    ),
    holds: holdScenes.map((scene): PaceHold => {
      const inside = motion.slice(
        Math.max(0, Math.round(scene.startSec * fps) - 1),
        Math.max(0, Math.round(scene.endSec * fps) - 1),
      )
      return {
        sceneId: scene.id,
        reason: scene.input?.hold ?? '',
        startSec: scene.startSec,
        endSec: scene.endSec,
        longestWaitSec: Math.round((longestRunBelow(inside, CHANGE_LEVEL) / fps) * 100) / 100,
      }
    }),
  }
}

const SCORE_WEIGHTS: Partial<Record<PaceCheck['id'], number>> = {
  motion: 25,
  bigMoments: 20,
  stillShare: 20,
  longestStill: 10,
  firstPayoff: 10,
  changeGap: 15,
}

function scoreChecks(checks: PaceCheck[]): number {
  let earned = 0
  for (const c of checks) {
    const weight = SCORE_WEIGHTS[c.id]
    if (!weight || c.value === null) continue
    if (c.passed) earned += weight
    else if (c.id === 'stillShare') earned += weight * ((1 - c.value) / (1 - c.target))
    else if (c.direction === 'min') earned += weight * (c.value / c.target)
    else earned += weight * (c.target / c.value)
  }
  return Math.round(earned)
}

function check(
  id: PaceCheck['id'],
  label: string,
  rawValue: number | null,
  target: number,
  direction: PaceCheck['direction'],
  unit: string,
): PaceCheck {
  const value = rawValue === null ? null : Math.round(rawValue * 100) / 100
  const passed = value !== null && (direction === 'min' ? value >= target : value <= target)
  return { id, label, value, target, direction, unit, passed }
}

function findWeakMoments(
  windows: number[],
  weakLevel: number,
  fps: number,
  words: TranscriptWord[] = [],
  scenes: PaceScene[] = [],
): PaceWeakMoment[] {
  const moments: PaceWeakMoment[] = []
  const sceneAt = (window: number) => {
    const middle = (window + WINDOW_FRAMES / 2) / fps
    return scenes.find((s) => middle >= s.startSec && middle < s.endSec)
  }
  let start = -1
  for (let i = 0; i <= windows.length; i++) {
    const weak = i < windows.length && (windows[i] as number) < weakLevel
    if (weak && start < 0) start = i
    if (start < 0) continue
    // Break at scene cuts so every fix points at one scene
    if (weak && sceneAt(i)?.id === sceneAt(start)?.id) continue
    const scene = sceneAt(start)
    const firstWindow = start
    const startSec = Math.max(start / fps, scene?.startSec ?? 0)
    const endSec = Math.min(
      (i - 1 + WINDOW_FRAMES) / fps,
      scene?.endSec ?? Number.POSITIVE_INFINITY,
    )
    start = weak ? i : -1
    const previous = moments.at(-1)
    if (previous && previous.sceneId === scene?.id && startSec <= previous.endSec) {
      // Half-second windows overlap, so one quiet stretch can show up twice
      previous.endSec = round3(endSec)
      previous.words = spokenBetween(words, previous.startSec, endSec)
      continue
    }
    moments.push({
      startSec: round3(startSec),
      endSec: round3(endSec),
      motion: Math.round(mean(windows.slice(firstWindow, i)) * 100) / 100,
      ...(scene ? { sceneId: scene.id } : {}),
      words: spokenBetween(words, startSec, endSec),
      suggestion: suggestFix(startSec, scene),
    })
  }
  return moments
}

function spokenBetween(words: TranscriptWord[], startSec: number, endSec: number): string {
  return words
    .filter((w) => w.endSec > startSec && w.startSec < endSec)
    .map((w) => w.word)
    .join(' ')
}

function suggestFix(startSec: number, scene: PaceScene | undefined): string {
  if (startSec < 0.5) return 'open on movement, and land the first idea by 1.5s'
  const items = scene?.input?.items ?? []
  if (items.some((item) => !item.atWord)) {
    return 'give each item an `atWord`, so one lands on every spoken idea'
  }
  switch (scene?.kind) {
    case 'screen':
    case 'browser':
    case 'clip':
    case 'broll':
    case 'split':
      return 'add a `highlight` on a spoken word, or cut to a closer shot'
    default:
      return 'split it into two shots, or start a new section on a spoken word'
  }
}

/** Mean of every `size`-frame window. Clips shorter than one window give a single overall mean. */
function rollingMeans(values: number[], size: number): number[] {
  if (values.length === 0) return []
  if (values.length < size) return [mean(values)]
  const out: number[] = []
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i] as number
    if (i >= size) sum -= values[i - size] as number
    if (i >= size - 1) out.push(sum / size)
  }
  return out
}

function countBigMoments(motion: number[]): number {
  let count = 0
  let last = Number.NEGATIVE_INFINITY
  motion.forEach((v, i) => {
    if (v < BIG_LEVEL) return
    if (i - last > BIG_MOMENT_GAP_FRAMES) count++
    last = i
  })
  return count
}

function longestRunBelow(values: number[], level: number): number {
  let longest = 0
  let run = 0
  for (const v of values) {
    run = v < level ? run + 1 : 0
    longest = Math.max(longest, run)
  }
  return longest
}

function mean(values: number[]): number {
  return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 0
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}
