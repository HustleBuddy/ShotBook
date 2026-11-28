import { describe, expect, test } from 'bun:test'
import { DEFAULT_BRAND } from '@shotbook/shared'
import {
  analyzeRgb24Frame,
  computeSampleTimestamps,
  evaluateFrameAudit,
} from '../src/frame-audit.ts'

function makeRgbFrame(
  width: number,
  height: number,
  paint: (x: number, y: number) => [number, number, number],
): Uint8Array {
  const buf = new Uint8Array(width * height * 3)
  let ptr = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y)
      buf[ptr++] = r
      buf[ptr++] = g
      buf[ptr++] = b
    }
  }
  return buf
}

describe('sampled frame audit', () => {
  test('flags uniform solid frames as blank while passing high-contrast content', () => {
    const black = makeRgbFrame(32, 18, () => [0, 0, 0])
    const blankSample = analyzeRgb24Frame(black, 32, 18, 1.2)
    expect(blankSample.blank).toBe(true)
    expect(blankSample.lumaStdDev).toBe(0)

    const slide = makeRgbFrame(32, 18, (x, y) =>
      x >= 8 && x <= 24 && y >= 5 && y <= 12 ? [245, 245, 248] : [14, 17, 23],
    )
    const contentSample = analyzeRgb24Frame(slide, 32, 18, 2.5)
    expect(contentSample.blank).toBe(false)
    expect(contentSample.lumaStdDev).toBeGreaterThan(20)
  })

  test('computes representative scene midpoints and validates resolution and caption bounds', () => {
    const times = computeSampleTimestamps(9.0, [
      { startSec: 0.1, endSec: 3.1, durationSec: 3.0 },
      { startSec: 3.1, endSec: 6.1, durationSec: 3.0 },
      { startSec: 6.1, endSec: 9.0, durationSec: 2.9 },
    ])
    expect(times).toEqual([1.6, 4.6, 7.55])

    const goodSlide = analyzeRgb24Frame(
      makeRgbFrame(16, 9, (x) => (x % 2 === 0 ? [20, 24, 30] : [220, 225, 235])),
      16,
      9,
      1.6,
    )

    const passReport = evaluateFrameAudit({
      samples: [goodSlide],
      width: 1920,
      height: 1080,
      durationSec: 9.0,
      expectedWidth: 1920,
      expectedHeight: 1080,
      captions: DEFAULT_BRAND.captions,
    })
    expect(passReport.passed).toBe(true)
    expect(passReport.warnings).toHaveLength(0)

    const badReport = evaluateFrameAudit({
      samples: [goodSlide],
      width: 1280,
      height: 720,
      durationSec: 9.0,
      expectedWidth: 1920,
      expectedHeight: 1080,
      captions: { enabled: true, fontSizePx: 54, maxBottomY: 900 },
    })
    expect(badReport.passed).toBe(false)
    expect(badReport.warnings).toHaveLength(2)
  })
})
