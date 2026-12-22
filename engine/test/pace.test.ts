import { describe, expect, test } from 'bun:test'
import type { PaceCheck } from '@shotbook/shared'
import { evaluatePace, PACE_FPS, PaceAnalyzer, type PaceMeasurement } from '../src/pace.ts'
import { speak } from './helpers.ts'

const WIDTH = 48
const HEIGHT = 48

function gray(level: number): Uint8Array {
  return new Uint8Array(WIDTH * HEIGHT).fill(level)
}

function measure(levels: number[]): PaceMeasurement {
  const analyzer = new PaceAnalyzer(WIDTH, HEIGHT)
  for (const level of levels) analyzer.push(gray(level))
  return analyzer.finish()
}

/** Build a measurement straight from per-frame motion, so targets can be tested on their own. */
function motionOf(frames: number[], shiftFromFrame = 0): PaceMeasurement {
  return {
    durationSec: frames.length / PACE_FPS,
    motion: frames,
    openingShift: frames.map((_, i) => (i >= shiftFromFrame ? 20 : 0)),
    maxFlashesPerSec: 0,
  }
}

function checkOf(checks: PaceCheck[], id: PaceCheck['id']): PaceCheck {
  const found = checks.find((c) => c.id === id)
  if (!found) throw new Error(`No ${id} check`)
  return found
}

describe('pace score', () => {
  test('measures motion as mean brightness change and rejects short frames', () => {
    const measured = measure([10, 10, 14, 14])
    expect(measured.motion).toEqual([0, 0, 4, 0])
    expect(measured.openingShift).toEqual([0, 0, 4, 4])
    expect(measured.durationSec).toBeCloseTo(4 / PACE_FPS, 3)
    expect(() => new PaceAnalyzer(WIDTH, HEIGHT).push(new Uint8Array(10))).toThrow('too small')
    expect(() => new PaceAnalyzer(0, HEIGHT)).toThrow('Invalid frame dimensions')
  })

  test('counts a flash as a pair of large brightness changes within one second', () => {
    // Four dark-to-bright-and-back pairs in a second is over the WCAG limit of three
    const strobe = Array.from({ length: PACE_FPS }, (_, i) => (Math.floor(i / 3) % 2 ? 255 : 0))
    expect(measure(strobe).maxFlashesPerSec).toBeGreaterThan(3)
    const report = evaluatePace(measure(strobe), { profile: 'punchy' })
    expect(checkOf(report.checks, 'flashes').passed).toBe(false)
    expect(report.passed).toBe(false)

    // One cut to white is a change, not a flash
    const cut = Array.from({ length: PACE_FPS }, (_, i) => (i < 15 ? 0 : 255))
    expect(measure(cut).maxFlashesPerSec).toBe(0)
  })

  test('ignores flashing that covers less than a quarter of the frame', () => {
    const analyzer = new PaceAnalyzer(WIDTH, HEIGHT)
    for (let i = 0; i < PACE_FPS; i++) {
      const frame = gray(0)
      if (Math.floor(i / 3) % 2) {
        for (let y = 0; y < 12; y++) frame.fill(255, y * WIDTH, y * WIDTH + 12)
      }
      analyzer.push(frame)
    }
    expect(analyzer.finish().maxFlashesPerSec).toBe(0)
  })

  test('fails a video that holds still and passes one that keeps moving', () => {
    const still = evaluatePace(motionOf(new Array(PACE_FPS * 6).fill(0), 1000), {
      profile: 'standard',
    })
    expect(still.passed).toBe(false)
    expect(still.score).toBeLessThan(20)
    expect(checkOf(still.checks, 'stillShare').value).toBe(1)
    expect(checkOf(still.checks, 'longestStill').value).toBeCloseTo(6, 1)
    expect(checkOf(still.checks, 'firstPayoff').value).toBeNull()

    const lively = Array.from({ length: PACE_FPS * 6 }, (_, i) => (i % 45 === 0 ? 30 : 2.2))
    const moving = evaluatePace(motionOf(lively), { profile: 'punchy' })
    expect(moving.passed).toBe(true)
    expect(moving.score).toBe(100)
    expect(moving.weakMoments).toEqual([])
  })

  test('judges the same video differently for each profile', () => {
    // A slow drift with a card landing every 1.5s
    const steady = Array.from({ length: PACE_FPS * 6 }, (_, i) => {
      if (i === 60) return 30
      return i % 45 < 6 ? 4 : 0.6
    })
    const passes = (profile: 'calm' | 'standard' | 'punchy') =>
      evaluatePace(motionOf(steady), { profile }).passed
    expect(passes('calm')).toBe(true)
    expect(passes('standard')).toBe(true)
    expect(passes('punchy')).toBe(false)
  })

  test('lists weak moments per scene with the words spoken over them', () => {
    const frames = Array.from({ length: PACE_FPS * 4 }, (_, i) => (i < PACE_FPS ? 5 : 0.02))
    const report = evaluatePace(motionOf(frames), {
      profile: 'standard',
      words: speak('one two three four five six seven eight', 0, 0.5),
      scenes: [
        { id: 'scene-01', kind: 'headline', startSec: 0, endSec: 2 },
        {
          id: 'scene-02',
          kind: 'callout',
          startSec: 2,
          endSec: 4,
          input: { at: 'five', kind: 'callout', items: [{ text: 'Five' }] },
        },
      ],
    })
    expect(report.weakMoments.map((m) => m.sceneId)).toEqual(['scene-01', 'scene-02'])
    const [first, second] = report.weakMoments
    expect(first?.words).toBe('three four')
    expect(first?.endSec).toBe(2)
    expect(second?.startSec).toBe(2)
    expect(second?.words).toBe('five six seven eight')
    expect(second?.suggestion).toContain('atWord')
  })

  test('allows a scene held on purpose, and still reports it', () => {
    // Two seconds of movement, a three-second card, then one more second of movement
    const frames = Array.from({ length: PACE_FPS * 6 }, (_, i) =>
      i > PACE_FPS * 2 && i < PACE_FPS * 5 ? 0.02 : i % 45 === 0 ? 30 : 2.2,
    )
    const card = { id: 'scene-02', kind: 'list' as const, startSec: 2, endSec: 5 }
    const judge = (hold?: string) =>
      evaluatePace(motionOf(frames), {
        profile: 'punchy',
        scenes: [
          { id: 'scene-01', kind: 'headline', startSec: 0, endSec: 2 },
          { ...card, input: { kind: 'list', hold } },
          { id: 'scene-03', kind: 'headline', startSec: 5, endSec: 6 },
        ],
      })
    const plain = judge()
    expect(checkOf(plain.checks, 'changeGap')).toMatchObject({ value: 2.97, passed: false })
    expect(plain.weakMoments.map((m) => m.sceneId)).toEqual(['scene-02'])
    expect(plain.holds).toEqual([])

    const held = judge('answer card')
    for (const id of ['changeGap', 'longestStill', 'stillShare'] as const) {
      expect(checkOf(held.checks, id).passed).toBe(true)
    }
    expect(held.weakMoments).toEqual([])
    expect(held.holds).toEqual([
      { sceneId: 'scene-02', reason: 'answer card', startSec: 2, endSec: 5, longestWaitSec: 2.97 },
    ])
  })
})
