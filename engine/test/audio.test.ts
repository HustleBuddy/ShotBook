import { describe, expect, test } from 'bun:test'
import { DEFAULT_BRAND, type SceneInput } from '@shotbook/shared'
import {
  analyzeWavPcm,
  computeSpeechMusicHeadroomDb,
  evaluateAudioMix,
  findSfxGapViolations,
  measureVoiceOverEffects,
  parseEbur128Summary,
  planSfxEvents,
} from '../src/audio.ts'
import { lintProject, makeSfxPack, resolveScenes } from '../src/index.ts'
import { voicedStory } from './helpers.ts'

/** Build a valid 16-bit mono PCM WAV in memory with a single impulse peak at `peakAtSec`. */
function makeSyntheticWav(durationSec: number, peakAtSec: number, sampleRate = 8000): Uint8Array {
  const totalSamples = Math.floor(durationSec * sampleRate)
  const dataSize = totalSamples * 2
  const buf = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buf)
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, dataSize, true)

  const peakSample = Math.floor(peakAtSec * sampleRate)
  for (let i = 0; i < totalSamples; i++) {
    const dist = Math.abs(i - peakSample)
    const val = dist < 40 ? Math.round(30000 * (1 - dist / 40)) : 300
    view.setInt16(44 + i * 2, val, true)
  }
  return new Uint8Array(buf)
}

describe('WAV PCM analyzer and audio checks', () => {
  test('detects peak and onset offset in synthetic WAV', () => {
    const wav = makeSyntheticWav(1.0, 0.6)
    const result = analyzeWavPcm(wav)
    expect(result.durationSec).toBe(1.0)
    expect(result.peakOffsetSec).toBeCloseTo(0.6, 2)
    expect(result.onsetOffsetSec).toBeLessThan(result.peakOffsetSec)
    expect(result.peakAmplitude).toBeGreaterThan(0.8)
  })

  test('parses FFmpeg ebur128 summary and validates LUFS, peak, and SFX gaps', () => {
    const sampleLog = `
      [Parsed_ebur128_0 @ 0x1] Summary:
        Integrated loudness:
          I:         -14.2 LUFS
          Threshold: -24.5 LUFS
        True peak:
          Peak:      -1.5 dBFS
    `
    expect(parseEbur128Summary(sampleLog)).toEqual({
      integratedLufs: -14.2,
      truePeakDbtp: -1.5,
    })

    const clean = evaluateAudioMix(
      sampleLog,
      [
        {
          name: 'whoosh',
          triggerSec: 1.0,
          startAtSec: 0.4,
          peakOffsetSec: 0.6,
          align: 'peak',
          volume: 0.25,
        },
        {
          name: 'click',
          triggerSec: 2.0,
          startAtSec: 2.0,
          peakOffsetSec: 0.0,
          align: 'onset',
          volume: 0.25,
        },
      ],
      DEFAULT_BRAND.audio,
    )
    expect(clean.passed).toBe(true)

    const violations = findSfxGapViolations(
      [
        {
          name: 'whoosh',
          triggerSec: 1.0,
          startAtSec: 0.4,
          peakOffsetSec: 0.6,
          align: 'peak',
          volume: 0.25,
        },
        {
          name: 'pop',
          triggerSec: 1.2,
          startAtSec: 1.2,
          peakOffsetSec: 0.0,
          align: 'onset',
          volume: 0.25,
        },
      ],
      0.35,
    )
    expect(violations).toHaveLength(1)

    const outOfSpecLog = `
      [Parsed_ebur128_0 @ 0x1] Summary:
        Integrated loudness:
          I:         -15.6 LUFS
        True peak:
          Peak:      -1.2 dBFS
    `
    expect(evaluateAudioMix(outOfSpecLog, [], DEFAULT_BRAND.audio).passed).toBe(false)

    // Voice -16 dBFS, raw music -14 dBFS at volume 0.1 (-20 dB) => effective music -34 dBFS (+18 dB headroom)
    expect(computeSpeechMusicHeadroomDb(-16, -14, 0.1)).toBeCloseTo(18, 1)
    expect(
      evaluateAudioMix(sampleLog, [], DEFAULT_BRAND.audio, {
        speechMusicHeadroomDb: 8,
      }).passed,
    ).toBe(false)
    expect(
      evaluateAudioMix(sampleLog, [], DEFAULT_BRAND.audio, {
        speechMusicHeadroomDb: 16,
      }).passed,
    ).toBe(true)
  })
})

describe('sound cues', () => {
  const story = voicedStory(['hook', 'It is torn', 'it still scans'], ['why', 'Spare data'])
  const pop = { name: 'pop', file: 'pop.wav', durationSec: 0.2, peakOffsetSec: 0.05 }
  const sounds = new Map([['pop', { ...pop, onsetOffsetSec: 0 }]])
  const scenesWith = (sfx: SceneInput['sfx']) =>
    resolveScenes(
      [
        { line: 'hook', kind: 'headline', title: 'Torn', sfx },
        { line: 'why', kind: 'headline', title: 'Why' },
      ],
      story,
    )
  const plan = (sfx: SceneInput['sfx']) =>
    planSfxEvents(scenesWith(sfx), sounds, undefined, story.lines)

  test('one scene can have several, on lines, parts, and words', () => {
    const events = plan([
      'pop',
      { id: 'scan', name: 'pop', line: 'hook', part: 1, offsetSec: 0.25, align: 'peak' },
      { name: 'pop', line: 'why', volume: 0.5 },
      { name: 'pop', atWord: 'still' },
    ])
    expect(events.map((e) => e.triggerSec)).toEqual([0, 1.25, 2, expect.any(Number)])
    expect(events[1]).toMatchObject({ id: 'scan', startAtSec: 1.2 })
    expect(events[2]?.volume).toBe(0.5)
    expect(events[3]?.triggerSec).toBeWithin(1, 2)
  })

  test('single sounds still work', () => {
    expect(plan('pop')).toHaveLength(1)
    expect(plan({ name: 'pop', offsetSec: 0.5 })[0]?.triggerSec).toBe(0.5)
    expect(plan(undefined)).toEqual([])
  })

  test('unclear cues are refused', () => {
    expect(() => plan([{ name: 'pop', line: 'nope' }])).toThrow('no story line called "nope"')
    expect(() => plan([{ name: 'pop', line: 'hook', atWord: 'torn' }])).toThrow('time is unclear')
    const twice = { id: 'a', name: 'pop' }
    expect(() => plan([twice, twice])).toThrow('Two sounds are called "a"')
  })

  test('lint names sounds that have no file', () => {
    const resolved = scenesWith(['pop', 'whosh'])
    planSfxEvents(resolved, sounds, undefined, story.lines)
    const { issues } = lintProject({
      ...{ projectDir: '.', resolved, transcript: story, brand: DEFAULT_BRAND },
      ...{ width: 1080, height: 1920 },
    })
    const missing = issues.filter((i) => i.code === 'MISSING_SOUND')
    expect(missing.map((i) => i.message)).toEqual([
      'scene-01 plays "whosh", but sfx/ has no whosh.wav.',
    ])
  })
})

test('voice level over effects is measured line by line', () => {
  const tone = (length: number, level: number) =>
    Int16Array.from({ length }, (_, i) => (i % 2 ? level : -level))
  const levels = measureVoiceOverEffects({
    voice: tone(3000, 10_000),
    effects: [
      { samples: tone(1000, 10_000), startAtSec: 0, gain: 0.1 },
      { samples: tone(5000, 10_000), startAtSec: 2, gain: 0.5 },
    ],
    sampleRate: 1000,
    lines: [
      { startSec: 0, endSec: 1 },
      { startSec: 1, endSec: 2 },
      { startSec: 2, endSec: 3 },
    ],
  })
  expect(levels).toEqual([20, null, 6])
})

test('the starter sound pack is valid, repeatable, and never clips', () => {
  const pack = makeSfxPack()
  expect(pack.map((s) => s.name)).toContain('whoosh')
  for (const sound of pack) {
    const wav = analyzeWavPcm(sound.wav)
    expect(wav.durationSec).toBeCloseTo(sound.durationSec, 2)
    expect(wav.peakAmplitude).toBeWithin(0.3, 0.85)
  }
  const peakOf = (name: string) =>
    analyzeWavPcm(pack.find((s) => s.name === name)?.wav ?? new Uint8Array()).peakOffsetSec
  expect(peakOf('whoosh')).toBeWithin(0.12, 0.4)
  expect(peakOf('riser')).toBeGreaterThan(1.1)
  expect(peakOf('pop')).toBeLessThan(0.02)
  expect(makeSfxPack()[0]?.wav).toEqual(pack[0]?.wav as Uint8Array)
})
