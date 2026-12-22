import { describe, expect, test } from 'bun:test'
import type { SceneInput, TranscriptDocument } from '@shotbook/shared'
import {
  AlignError,
  findCueWordSec,
  findPhraseIndex,
  flattenWords,
  resolveScenes,
} from '../src/align.ts'

const SAMPLE_TRANSCRIPT: TranscriptDocument = {
  language: 'en',
  durationSec: 7.5,
  segments: [
    {
      startSec: 0,
      endSec: 4.0,
      text: 'Here are three steps to ship faster',
      words: [
        { word: 'Here', startSec: 0.1, endSec: 0.3 },
        { word: 'are', startSec: 0.35, endSec: 0.5 },
        { word: 'three', startSec: 0.55, endSec: 0.85 },
        { word: 'steps', startSec: 0.9, endSec: 1.2 },
        { word: 'to', startSec: 1.25, endSec: 1.4 },
        { word: 'ship', startSec: 1.45, endSec: 1.8 },
        { word: 'faster', startSec: 1.85, endSec: 2.3 },
      ],
    },
    {
      startSec: 2.6,
      endSec: 6.5,
      text: 'First record your own voice and preview',
      words: [
        { word: 'First,', startSec: 2.7, endSec: 3.1 },
        { word: 'record', startSec: 3.2, endSec: 3.6 },
        { word: 'your', startSec: 3.65, endSec: 3.85 },
        { word: 'own', startSec: 3.9, endSec: 4.1 },
        { word: 'voice', startSec: 4.15, endSec: 4.5 },
        { word: 'and', startSec: 4.55, endSec: 4.7 },
        { word: 'preview', startSec: 4.75, endSec: 5.3 },
      ],
    },
  ],
}

describe('exact-word alignment', () => {
  test('matches number words and ignores punctuation', () => {
    const words = SAMPLE_TRANSCRIPT.segments.flatMap((s) => s.words)
    expect(findPhraseIndex(words, '3 steps')).toBe(2)
    expect(findPhraseIndex(words, 'first record', 3)).toBe(7)
  })

  test('snaps headline scene onset to first displayed word when spoken later', () => {
    const scenes: SceneInput[] = [
      { at: 'Here are three steps', kind: 'chapter', title: 'Intro' },
      { at: 'First record your own voice', kind: 'headline', lines: ['VOICE FIRST'] },
    ]
    const resolved = resolveScenes(scenes, SAMPLE_TRANSCRIPT)
    expect(resolved).toHaveLength(2)
    expect(resolved[0]?.startSec).toBe(0.1)
    // "voice" starts at 4.15s, > 0.35s after "First" (2.7s), so headline snaps to 4.1s
    expect(resolved[1]?.startSec).toBe(4.1)
    expect(resolved[0]?.endSec).toBe(4.1)
  })

  test('fails with PHRASE_NOT_FOUND and nearby hint on missing anchor', () => {
    const scenes: SceneInput[] = [{ at: 'nonexistent phrase', kind: 'headline' }]
    expect(() => resolveScenes(scenes, SAMPLE_TRANSCRIPT)).toThrow(AlignError)
  })

  test('preserves Unicode letters, respects word boundaries, snaps scene 0, and rejects bad scene IDs', () => {
    const unicodeTranscript: TranscriptDocument = {
      durationSec: 4.0,
      segments: [
        {
          startSec: 0,
          endSec: 4.0,
          text: 'नमस्ते cartoon cart on',
          words: [
            { word: 'नमस्ते', startSec: 0.1, endSec: 0.5 },
            { word: 'cartoon', startSec: 0.7, endSec: 1.1 },
            { word: 'cart', startSec: 1.3, endSec: 1.6 },
            { word: 'on', startSec: 1.7, endSec: 2.0 },
          ],
        },
      ],
    }
    const words = unicodeTranscript.segments.flatMap((s) => s.words)
    expect(findPhraseIndex(words, 'नमस्ते')).toBe(0)
    // "cart on" must match index 2, never concatenate "cart" + "on" against "cartoon" at index 1
    expect(findPhraseIndex(words, 'cart on')).toBe(2)

    const snapped = resolveScenes(
      [{ at: 'नमस्ते cartoon', kind: 'headline', lines: ['CARTOON'] }],
      unicodeTranscript,
    )
    expect(snapped[0]?.startSec).toBe(0.65)

    expect(() =>
      resolveScenes([{ id: '../evil', at: 'नमस्ते', kind: 'headline' }], unicodeTranscript),
    ).toThrow(AlignError)
  })

  test('matches decimals and hyphenated words across whole or split transcript tokens', () => {
    const words = [
      { word: 'About', startSec: 0.1, endSec: 0.3 },
      { word: '13.8', startSec: 0.35, endSec: 0.9 },
      { word: 'billion', startSec: 0.95, endSec: 1.3 },
      { word: 'real-time', startSec: 1.4, endSec: 1.9 },
      { word: 'copilot', startSec: 1.95, endSec: 2.3 },
    ]
    expect(findPhraseIndex(words, 'About 13')).toBe(0)
    expect(findPhraseIndex(words, 'About 13.8')).toBe(0)
    expect(findPhraseIndex(words, 'real time copilot')).toBe(3)
    expect(findPhraseIndex(words, 'real-time copilot')).toBe(3)
  })

  test('joins numbers the transcriber split, so captions and cue words see one number', () => {
    const words = flattenWords({
      segments: [
        {
          startSec: 0,
          endSec: 3,
          text: 'got 72,000, views at 3.5% in 2024. 10 more',
          words: [
            { word: 'got', startSec: 0, endSec: 0.2 },
            { word: '72', startSec: 0.3, endSec: 0.7 },
            { word: ',000,', startSec: 0.7, endSec: 1.1 },
            { word: 'views', startSec: 1.2, endSec: 1.5 },
            { word: '3', startSec: 1.6, endSec: 1.7 },
            { word: '.5', startSec: 1.7, endSec: 1.9 },
            { word: '%', startSec: 1.9, endSec: 2 },
            { word: '2024.', startSec: 2.1, endSec: 2.4 },
            { word: '10', startSec: 2.5, endSec: 2.7 },
            { word: 'more', startSec: 2.7, endSec: 3 },
          ],
        },
      ],
    })
    expect(words.map((w) => w.word)).toEqual([
      ...['got', '72,000,', 'views', '3.5%', '2024.', '10', 'more'],
    ])
    expect(words[1]).toEqual({ word: '72,000,', startSec: 0.3, endSec: 1.1 })
    expect(findCueWordSec(words, '72,000')).toBe(0.3)
  })
})
