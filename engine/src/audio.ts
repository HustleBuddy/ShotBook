import type {
  AudioCheckReport,
  BrandDesign,
  PlannedSfxEvent,
  ResolvedScene,
  SceneInput,
  SfxAlign,
  SfxCue,
  SfxManifestEntry,
  TimedLine,
} from '@shotbook/shared'
import { AlignError, findCueWordSec, findLineSpan } from './align.ts'

export interface WavAnalysis {
  sampleRate: number
  channels: number
  bitsPerSample: number
  durationSec: number
  peakOffsetSec: number
  onsetOffsetSec: number
  peakAmplitude: number
  rmsDbfs: number
}

const PEAK_ALIGNED_NAMES = new Set(['whoosh', 'riser', 'swell', 'sweep'])

/** How often voice loudness is sampled for characters' mouths. */
export const VOICE_LEVELS_PER_SEC = 30

/** HyperFrames plays a mono file 3 dB louder than a stereo one, so mono needs this gain to match. */
export function monoGain(channels: number | undefined): number {
  return channels === 1 ? Math.SQRT1_2 : 1
}

/** Measure voice loudness from 0 (silent) to 1 (loud speech) over time, from mono samples. */
export function measureVoiceLevels(samples: Int16Array, sampleRate: number): number[] {
  const size = Math.max(1, Math.round(sampleRate / VOICE_LEVELS_PER_SEC))
  const levels: number[] = []
  for (let from = 0; from < samples.length; from += size) {
    const part = samples.subarray(from, from + size)
    let sum = 0
    for (const sample of part) sum += sample * sample
    levels.push(Math.sqrt(sum / part.length))
  }
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.95)] ?? 0
  return levels.map((level) => (loud > 0 ? Math.min(1, level / loud) : 0))
}

/** Parse an uncompressed PCM/IEEE-float WAV buffer and measure peak, onset, and RMS. */
export function analyzeWavPcm(bytes: Uint8Array): WavAnalysis {
  if (bytes.byteLength < 44) {
    throw new Error('WAV file is smaller than the 44-byte RIFF header.')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const riff = ascii(bytes, 0, 4)
  const wave = ascii(bytes, 8, 4)
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error(`Expected RIFF/WAVE header, got ${riff}/${wave}.`)
  }

  let audioFormat = 1
  let channels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  let seenFmt = false
  let dataOffset = -1
  let dataSize = 0

  let offset = 12
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = ascii(bytes, offset, 4)
    const chunkSize = view.getUint32(offset + 4, true)
    const payloadOffset = offset + 8
    if (chunkId === 'fmt ' && chunkSize >= 16 && payloadOffset + 16 <= bytes.byteLength) {
      audioFormat = view.getUint16(payloadOffset, true)
      channels = view.getUint16(payloadOffset + 2, true)
      sampleRate = view.getUint32(payloadOffset + 4, true)
      bitsPerSample = view.getUint16(payloadOffset + 14, true)
      seenFmt = true
    } else if (chunkId === 'data') {
      dataOffset = payloadOffset
      dataSize = Math.min(chunkSize, bytes.byteLength - payloadOffset)
    }
    if (seenFmt && dataOffset >= 0) break
    offset = payloadOffset + chunkSize + (chunkSize % 2)
  }

  if (!seenFmt || dataOffset < 0 || dataSize <= 0) {
    throw new Error('WAV file does not contain valid fmt and data chunks.')
  }
  if (channels <= 0 || sampleRate <= 0 || bitsPerSample <= 0) {
    throw new Error(
      `Invalid WAV format values (channels=${channels}, rate=${sampleRate}, bits=${bitsPerSample}).`,
    )
  }
  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error(`Unsupported WAV format code ${audioFormat}; expected PCM (1) or float (3).`)
  }

  const bytesPerSample = bitsPerSample / 8
  const frameStride = bytesPerSample * channels
  const totalFrames = Math.floor(dataSize / frameStride)
  if (totalFrames === 0) {
    throw new Error('WAV data chunk contains zero audio frames.')
  }

  let maxAbs = 0
  let peakFrame = 0
  let sumSq = 0
  const frameAmps = new Float32Array(totalFrames)

  for (let frame = 0; frame < totalFrames; frame++) {
    let framePeak = 0
    for (let ch = 0; ch < channels; ch++) {
      const pos = dataOffset + frame * frameStride + ch * bytesPerSample
      const sample = readNormalizedSample(view, pos, audioFormat, bitsPerSample)
      framePeak = Math.max(framePeak, Math.abs(sample))
      sumSq += sample * sample
    }
    frameAmps[frame] = framePeak
    if (framePeak > maxAbs) {
      maxAbs = framePeak
      peakFrame = frame
    }
  }

  const onsetThreshold = maxAbs * 0.15
  let onsetFrame = 0
  for (let frame = 0; frame < totalFrames; frame++) {
    if ((frameAmps[frame] ?? 0) >= onsetThreshold) {
      onsetFrame = frame
      break
    }
  }

  const totalSamples = totalFrames * channels
  const rms = Math.sqrt(sumSq / Math.max(totalSamples, 1))
  const rmsDbfs = rms > 1e-9 ? round3(20 * Math.log10(rms)) : -120

  return {
    sampleRate,
    channels,
    bitsPerSample,
    durationSec: round3(totalFrames / sampleRate),
    peakOffsetSec: round3(peakFrame / sampleRate),
    onsetOffsetSec: round3(onsetFrame / sampleRate),
    peakAmplitude: round3(maxAbs),
    rmsDbfs,
  }
}

function readNormalizedSample(
  view: DataView,
  pos: number,
  audioFormat: number,
  bitsPerSample: number,
): number {
  if (audioFormat === 3 && bitsPerSample === 32) {
    const raw = view.getFloat32(pos, true)
    if (!Number.isFinite(raw)) return 0
    return Math.max(-1, Math.min(1, raw))
  }
  if (bitsPerSample === 16) {
    return view.getInt16(pos, true) / 32768
  }
  if (bitsPerSample === 24) {
    const b0 = view.getUint8(pos)
    const b1 = view.getUint8(pos + 1)
    const b2 = view.getUint8(pos + 2)
    let val = b0 | (b1 << 8) | (b2 << 16)
    if (val & 0x800000) val |= ~0xffffff
    return val / 8388608
  }
  if (bitsPerSample === 32) {
    return view.getInt32(pos, true) / 2147483648
  }
  throw new Error(`Unsupported WAV bit depth ${bitsPerSample}.`)
}

function ascii(bytes: Uint8Array, start: number, len: number): string {
  let s = ''
  for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[start + i] ?? 0)
  return s
}

/** List a scene's sounds, however it wrote them. */
export function listSfxCues(raw: SceneInput['sfx']): SfxCue[] {
  if (!raw) return []
  const cues = Array.isArray(raw) ? raw : [raw]
  return cues.map((cue) => (typeof cue === 'string' ? { name: cue } : cue))
}

/** Find when a sound should land: on a story line, on a spoken word, or as the scene starts. */
function findSfxTrigger(cue: SfxCue, scene: ResolvedScene, lines?: TimedLine[]): number {
  if (cue.line !== undefined && cue.atWord !== undefined) {
    throw new AlignError(
      'TWO_ANCHORS',
      `The "${cue.name}" sound in ${scene.id} has both \`atWord\` and \`line\`, so its time is unclear.`,
      'Keep one of them.',
    )
  }
  if (cue.line !== undefined) return findLineSpan(lines, cue.line, cue.part).startSec
  const spokenSec = cue.atWord ? findCueWordSec(scene.words, cue.atWord) : undefined
  return spokenSec ?? scene.startSec
}

export function defaultAlignForName(name: string): SfxAlign {
  const base = name.toLowerCase().replace(/[_-]\d+$/, '')
  return PEAK_ALIGNED_NAMES.has(base) ? 'peak' : 'onset'
}

/** Plan peak-aligned SFX timings for every sound in every scene. */
export function planSfxEvents(
  scenes: ResolvedScene[],
  manifest: Map<string, SfxManifestEntry>,
  defaultVolume = 0.25,
  lines?: TimedLine[],
): PlannedSfxEvent[] {
  const ids = new Set<string>()
  const planCue = (scene: ResolvedScene, cue: SfxCue): PlannedSfxEvent => {
    if (cue.id !== undefined && ids.has(cue.id)) {
      throw new AlignError(
        'DUPLICATE_SOUND_ID',
        `Two sounds are called "${cue.id}".`,
        'Give each sound in shots.json its own `id`.',
      )
    }
    if (cue.id !== undefined) ids.add(cue.id)
    const entry = manifest.get(cue.name)
    const align: SfxAlign = cue.align ?? defaultAlignForName(cue.name)

    const triggerSec = round3(findSfxTrigger(cue, scene, lines) + (cue.offsetSec ?? 0))

    let shiftSec = 0
    if (entry) {
      if (align === 'peak') shiftSec = entry.peakOffsetSec
      else if (align === 'onset') shiftSec = entry.onsetOffsetSec
      else if (align === 'end') shiftSec = entry.durationSec
    }

    const startAtSec = round3(Math.max(0, triggerSec - shiftSec))
    return {
      ...(cue.id !== undefined ? { id: cue.id } : {}),
      name: cue.name,
      ...(entry ? { filePath: entry.file, durationSec: entry.durationSec } : {}),
      triggerSec,
      startAtSec,
      peakOffsetSec: entry?.peakOffsetSec ?? 0,
      align,
      volume: cue.volume ?? defaultVolume,
    }
  }
  return scenes.flatMap((scene) => {
    const events = listSfxCues(scene.input.sfx).map((cue) => planCue(scene, cue))
    if (events.length > 0) scene.sfxEvents = events
    return events
  })
}

/** Sound effects should sit at least this far below the voice in every line. */
export const MIN_VOICE_OVER_EFFECTS_DB = 10

/** Measure how many dB the voice sits above the sound effects in each line. Null means no effects. */
export function measureVoiceOverEffects(opts: {
  voice: Int16Array
  effects: Array<{ samples: Int16Array; startAtSec: number; gain: number }>
  sampleRate: number
  lines: Array<{ startSec: number; endSec: number }>
}): Array<number | null> {
  const { voice, sampleRate } = opts
  const mixed = new Float32Array(voice.length)
  for (const { samples, startAtSec, gain } of opts.effects) {
    const from = Math.round(startAtSec * sampleRate)
    const count = Math.min(samples.length, mixed.length - from)
    for (let i = 0; i < count; i++)
      mixed[from + i] = (mixed[from + i] ?? 0) + (samples[i] ?? 0) * gain
  }
  return opts.lines.map((line) => {
    const from = Math.round(line.startSec * sampleRate)
    const to = Math.round(line.endSec * sampleRate)
    let voicePower = 0
    let effectsPower = 0
    for (let i = from; i < to && i < voice.length; i++) {
      voicePower += (voice[i] ?? 0) ** 2
      effectsPower += (mixed[i] ?? 0) ** 2
    }
    // Under one step of 16-bit audio is silence
    if (effectsPower <= to - from) return null
    return Math.round(100 * Math.log10(Math.max(voicePower, 1) / effectsPower)) / 10
  })
}

/** Detect SFX triggers that land too close together (causing muddy overlaps). */
export function findSfxGapViolations(
  events: PlannedSfxEvent[],
  minGapSec: number,
): Array<{ firstIndex: number; secondIndex: number; gapSec: number }> {
  const indexed = events
    .map((event, originalIndex) => ({ event, originalIndex }))
    .sort((a, b) => a.event.triggerSec - b.event.triggerSec)
  const violations: Array<{ firstIndex: number; secondIndex: number; gapSec: number }> = []
  for (let i = 0; i < indexed.length - 1; i++) {
    const a = indexed[i]
    const b = indexed[i + 1]
    if (!a || !b) continue
    const gap = round3(b.event.triggerSec - a.event.triggerSec)
    if (gap < minGapSec) {
      violations.push({
        firstIndex: a.originalIndex,
        secondIndex: b.originalIndex,
        gapSec: gap,
      })
    }
  }
  return violations
}

/** Parse integrated LUFS and true peak dBTP from FFmpeg `ebur128=peak=true` stderr output. */
export function parseEbur128Summary(stderr: string): {
  integratedLufs: number | null
  truePeakDbtp: number | null
} {
  const lufsMatches = [...stderr.matchAll(/I:\s*(-?(?:\d+(?:\.\d+)?|inf))\s*LUFS/gi)]
  const peakMatches = [...stderr.matchAll(/(?:True\s+)?Peak:\s*(-?(?:\d+(?:\.\d+)?|inf))\s*dBFS/gi)]
  const lastLufs = lufsMatches.at(-1)?.[1]
  const lastPeak = peakMatches.at(-1)?.[1]
  const parsedLufs =
    lastLufs !== undefined && !lastLufs.toLowerCase().includes('inf')
      ? Number.parseFloat(lastLufs)
      : null
  const parsedPeak =
    lastPeak !== undefined && !lastPeak.toLowerCase().includes('inf')
      ? Number.parseFloat(lastPeak)
      : null
  return {
    integratedLufs: parsedLufs !== null && Number.isFinite(parsedLufs) ? parsedLufs : null,
    truePeakDbtp: parsedPeak !== null && Number.isFinite(parsedPeak) ? parsedPeak : null,
  }
}

/** Compute speech-to-music RMS headroom in dB after applying configured music linear gain. */
export function computeSpeechMusicHeadroomDb(
  voiceRmsDbfs: number,
  musicRawRmsDbfs: number,
  musicLinearVolume: number,
): number {
  const gainDb = musicLinearVolume > 1e-6 ? 20 * Math.log10(musicLinearVolume) : -120
  const effectiveMusicDbfs = musicRawRmsDbfs + gainDb
  return round3(voiceRmsDbfs - effectiveMusicDbfs)
}

/** Evaluate FFmpeg loudness output, SFX spacing, and optional speech/music headroom against brand rules. */
export function evaluateAudioMix(
  ebur128Stderr: string,
  sfxEvents: PlannedSfxEvent[],
  audioRules: BrandDesign['audio'],
  opts?: { speechMusicHeadroomDb?: number | null; minHeadroomDb?: number },
): AudioCheckReport {
  const { integratedLufs, truePeakDbtp } = parseEbur128Summary(ebur128Stderr)
  const sfxGapViolations = findSfxGapViolations(sfxEvents, audioRules.minSfxGapSec)
  const warnings: string[] = []
  const headroomDb = opts?.speechMusicHeadroomDb ?? null
  const minHeadroom = opts?.minHeadroomDb ?? 12

  if (integratedLufs === null) {
    warnings.push('Could not parse integrated LUFS from FFmpeg ebur128 output.')
  } else if (Math.abs(integratedLufs - audioRules.targetLufs) > 1.0) {
    warnings.push(
      `Integrated loudness is ${integratedLufs} LUFS (target ${audioRules.targetLufs} LUFS ±1).`,
    )
  }

  if (truePeakDbtp === null) {
    warnings.push('Could not parse true peak dBTP from FFmpeg ebur128 output.')
  } else if (truePeakDbtp > audioRules.maxTruePeakDbtp) {
    warnings.push(
      `True peak is ${truePeakDbtp} dBTP (must stay <= ${audioRules.maxTruePeakDbtp} dBTP).`,
    )
  }

  for (const v of sfxGapViolations) {
    warnings.push(
      `SFX #${v.firstIndex + 1} and #${v.secondIndex + 1} are ${v.gapSec} s apart (minimum ${audioRules.minSfxGapSec} s).`,
    )
  }

  if (headroomDb !== null && headroomDb < minHeadroom) {
    warnings.push(
      `Background music sits too close to voiceover (${headroomDb} dB headroom; keep >= ${minHeadroom} dB below speech).`,
    )
  }

  const passed =
    warnings.length === 0 &&
    integratedLufs !== null &&
    truePeakDbtp !== null &&
    sfxGapViolations.length === 0

  return {
    passed,
    integratedLufs,
    truePeakDbtp,
    targetLufs: audioRules.targetLufs,
    maxTruePeakDbtp: audioRules.maxTruePeakDbtp,
    sfxGapViolations,
    ...(headroomDb !== null ? { speechMusicHeadroomDb: headroomDb } : {}),
    warnings,
  }
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}
