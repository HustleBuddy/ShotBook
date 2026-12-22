import { describe, expect, test } from 'bun:test'
import { DEFAULT_BRAND, type TranscriptDocument } from '@shotbook/shared'
import {
  buildCaptionGroups,
  fitFontToLongestWord,
  formatAss,
  formatSrt,
  resolveCaptionLayout,
} from '../src/captions.ts'

const SAMPLE_DOC: TranscriptDocument = {
  language: 'en',
  durationSec: 5.0,
  segments: [
    {
      startSec: 0.1,
      endSec: 2.0,
      text: 'Stop fighting timeline editors.',
      words: [
        { word: 'Stop', startSec: 0.1, endSec: 0.45 },
        { word: 'fighting', startSec: 0.5, endSec: 0.9 },
        { word: 'timeline', startSec: 0.95, endSec: 1.4 },
        { word: 'editors.', startSec: 1.45, endSec: 1.9 },
      ],
    },
    {
      startSec: 2.3,
      endSec: 4.5,
      text: 'Ship clean videos fast in code.',
      words: [
        { word: 'Ship', startSec: 2.3, endSec: 2.6 },
        { word: 'clean', startSec: 2.65, endSec: 2.95 },
        { word: 'videos', startSec: 3.0, endSec: 3.35 },
        { word: 'fast', startSec: 3.4, endSec: 3.7 },
        { word: 'in', startSec: 3.75, endSec: 3.9 },
        { word: 'code.', startSec: 3.95, endSec: 4.35 },
      ],
    },
  ],
}

describe('captions formatter', () => {
  test('groups words verbatim on sentence boundaries and formats SRT cleanly', () => {
    const cues = buildCaptionGroups(SAMPLE_DOC, { maxWordsPerCue: 4 })
    expect(cues).toHaveLength(3)
    expect(cues[0]?.text).toBe('Stop fighting timeline editors.')
    expect(cues[1]?.text).toBe('Ship clean videos fast')
    expect(cues[2]?.text).toBe('in code.')

    const srt = formatSrt(SAMPLE_DOC, { maxWordsPerCue: 4 })
    expect(srt).toContain('00:00:00,100 --> 00:00:01,900')
    expect(srt).toContain('Stop fighting timeline editors.')
    expect(srt).toContain('00:00:03,750 --> 00:00:04,350')
  })

  test('formats ASS styles using brand fonts, safe bottom margin, and escaped text', () => {
    const ass = formatAss(SAMPLE_DOC, {
      width: 1080,
      height: 1920,
      brand: {
        ...DEFAULT_BRAND,
        captions: { enabled: true, fontSizePx: 60, maxBottomY: 1480 },
      },
      title: 'Vertical Demo',
      maxWordsPerCue: 4,
    })
    expect(ass).toContain('PlayResX: 1080')
    expect(ass).toContain('PlayResY: 1920')
    // 1920 - 1480 = 440 MarginV
    expect(ass).toContain(',60,')
    expect(ass).toContain(',440,1')
    expect(ass).toContain(
      'Dialogue: 0,0:00:00.10,0:00:01.90,Default,,0,0,0,,Stop fighting timeline editors.',
    )
  })

  test('keeps default 9:16 captions above app buttons and honors explicit bounds', () => {
    const layoutScaled = resolveCaptionLayout(
      { ...DEFAULT_BRAND, captions: { enabled: true, fontSizePx: 52, maxBottomY: 780 } },
      1080,
      1920,
    )
    expect(layoutScaled.aspectRatio).toBe('9:16')
    // TikTok, Reels, and Shorts all leave 1248px and up clear, and the rail starts at 780px across
    expect(layoutScaled.maxBottomY).toBe(1248)
    expect(layoutScaled.insideAppSafeArea).toBe(true)
    expect(540 + layoutScaled.maxWidthPx / 2).toBeLessThanOrEqual(780)

    const layoutExplicit = resolveCaptionLayout(
      {
        ...DEFAULT_BRAND,
        captions: {
          enabled: true,
          fontSizePx: 54,
          maxBottomY: 960,
          byAspect: { '9:16': { fontSizePx: 62, maxBottomY: 1500 } },
        },
      },
      1080,
      1920,
    )
    expect(layoutExplicit.fontSizePx).toBe(62)
    expect(layoutExplicit.maxBottomY).toBe(1500)
    expect(layoutExplicit.marginBottomPx).toBe(420)
    expect(layoutExplicit.insideAppSafeArea).toBe(false)
    expect(layoutExplicit.maxWidthPx).toBe(864)
  })

  test('shrinks captions only when one word is too wide for the column', () => {
    expect(fitFontToLongestWord('Three seconds to hook', 60, 430)).toBe(60)
    const fitted = fitFontToLongestWord('Internationalization matters', 60, 430)
    expect(fitted).toBeLessThan(60)
    expect(fitted).toBeGreaterThanOrEqual(24)
  })
})
