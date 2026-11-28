import { describe, expect, test } from 'bun:test'
import { DEFAULT_BRAND } from '@shotbook/shared'
import {
  analyzeWavPcm,
  computeSpeechMusicHeadroomDb,
  evaluateAudioMix,
  findSfxGapViolations,
  parseEbur128Summary,
} from '../src/audio.ts'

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
