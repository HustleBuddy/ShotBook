import { describe, expect, test } from 'bun:test'
import {
  buildCaptionGroups,
  findLineSpan,
  lintStory,
  parseStory,
  resolveScenes,
} from '../src/index.ts'
import { storyOf, voicedStory } from './helpers.ts'

const hook: [string, ...string[]] = ['hook', 'The code is torn', 'it still scans']
const why: [string, ...string[]] = ['why', 'Spare data hides inside']

describe('story file', () => {
  test('fills in defaults and keeps spoken and shown text apart', () => {
    const story = parseStory({
      voices: { host: {}, guest: { provider: 'sarvam', voice: 'shubh', pace: 1.2 } },
      lines: [
        { id: 'a', speaker: 'host', say: 'Namaste' },
        {
          id: 'b',
          speaker: 'guest',
          parts: [
            { say: 'Kaise ho', caption: 'How are you?' },
            { say: 'haan', caption: '' },
          ],
        },
      ],
    })
    expect(story.voices.host).toEqual({ provider: 'edge', pace: 1 })
    expect(story.lines[0]).toMatchObject({ parts: [{ say: 'Namaste', caption: 'Namaste' }] })
    expect(story.lines[1]?.parts.map((p) => p.caption)).toEqual(['How are you?', ''])
    expect(story.sources).toEqual([])
  })

  test.each([
    ['no lines', { voices: { host: {} }, lines: [] }, /no lines/],
    ['no voices', { lines: [{ id: 'a', say: 'Hi' }] }, /no voices/],
    ['repeated id', storyOf(['a', 'Hi'], ['a', 'Again']), /share the id "a"/],
    ['unsafe id', storyOf(['../a', 'Hi']), /needs an `id`/],
    [
      'unknown speaker',
      { voices: { host: {} }, lines: [{ id: 'a', speaker: 'x', say: 'Hi' }] },
      /unknown speaker/,
    ],
    ['unknown provider', { voices: { host: { provider: 'x' } }, lines: [] }, /unknown provider/],
    ['fast pace', { voices: { host: { pace: 9 } }, lines: [] }, /pace is 9/],
    ['nothing spoken', storyOf(['a', '...']), /nothing to say/],
    ['bad source', { ...storyOf(['a', 'Hi']), sources: [{ claim: 'x' }] }, /no web address/],
  ])('explains %s', (_name, raw, message) => {
    expect(() => parseStory(raw)).toThrow(message)
  })

  test('manual part starts must fit the parts', () => {
    const story = storyOf(hook)
    const withStarts = (starts: number[]) => ({ ...story, lines: [{ ...story.lines[0], starts }] })
    expect(parseStory(withStarts([0, 1.4])).lines[0]?.starts).toEqual([0, 1.4])
    expect(() => parseStory(withStarts([0]))).toThrow(/don't fit/)
    expect(() => parseStory(withStarts([0, 0]))).toThrow(/don't fit/)
  })
})

describe('line anchors', () => {
  const transcript = voicedStory(hook, why)

  test('scenes start on a line or on one of its parts', () => {
    const scenes = resolveScenes(
      [
        { kind: 'headline', line: 'hook' },
        { kind: 'headline', line: 'hook', part: 1 },
        { kind: 'headline', at: 'hides inside' },
      ],
      transcript,
    )
    expect(scenes.map((s) => s.startSec)).toEqual([0, 1, 2.5])
    expect(scenes.map((s) => s.at)).toEqual(['The code is torn', 'it still scans', 'hides inside'])
    expect(scenes[1]?.words[0]?.word).toBe('it')
  })

  test('explains unknown lines, parts, and order', () => {
    const resolve =
      (...scenes: Parameters<typeof resolveScenes>[0]) =>
      () =>
        resolveScenes(scenes, transcript)
    expect(resolve({ kind: 'headline', line: 'nope' })).toThrow(/no story line called "nope"/)
    expect(resolve({ kind: 'headline', line: 'why', part: 3 })).toThrow(/no part 3/)
    expect(resolve({ kind: 'headline', line: 'why', at: 'Spare' })).toThrow(/both/)
    expect(resolve({ kind: 'headline', line: 'why' }, { kind: 'headline', line: 'hook' })).toThrow(
      /isn't after/,
    )
    expect(() => findLineSpan(undefined, 'why')).toThrow(/no line timings/)
  })
})

describe('story captions', () => {
  test('never join two lines, and skip hidden words', () => {
    const transcript = voicedStory(['a', 'yes it does'], ['b', 'secret card'], ['c', 'then more'])
    for (const word of transcript.segments[1]?.words ?? []) word.hidden = true
    const groups = buildCaptionGroups(transcript, { maxWordsPerCue: 9 })
    expect(groups.map((g) => g.words.map((w) => w.word).join(' '))).toEqual([
      'yes it does',
      'then more',
    ])
  })
})

describe('story lint', () => {
  const codes = (raw: unknown, ...lines: Array<[string, ...string[]]>) =>
    lintStory(parseStory(raw), voicedStory(...lines)).map((i) => i.code)

  test('passes a sourced story that matches its voice', () => {
    expect(codes(storyOf(hook, why), hook, why)).toEqual([])
  })

  test('warns about missing sources and an outdated voice', () => {
    expect(codes({ ...storyOf(hook), sources: [] }, hook)).toEqual(['STORY_NO_SOURCES'])
    expect(codes(storyOf(hook, why), hook)).toEqual(['STORY_CHANGED'])
    expect(codes(storyOf(['hook', 'New words']), hook)).toEqual(['STORY_CHANGED'])
  })
})
