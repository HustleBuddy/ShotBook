import {
  flattenWords,
  MIN_VOICE_OVER_EFFECTS_DB,
  measureVoiceOverEffects,
  monoGain,
} from '@shotbook/engine'
import type { PlannedSfxEvent, TranscriptDocument } from '@shotbook/shared'
import { info } from '../output.ts'
import { decodeMono, probeAudioInfo, runPythonWorker } from '../project.ts'

/** `small` is slower on a CPU and mishears far more, so use the larger model unless told otherwise. */
export const VOICE_CHECK_MODEL = 'large-v3-turbo'
const SAMPLE_RATE = 16_000

export interface CheckedLine {
  id: string
  startSec: number
  endSec: number
  said: string
  heard: string
  /** Words the transcriber didn't hear as written. Listen to these. */
  doubtfulWords: string[]
  /** How far the voice sits above sound effects. Null when the line has none. */
  voiceOverEffectsDb: number | null
}

export interface VoiceCheckReport {
  model: string
  language: string
  lines: CheckedLine[]
  warnings: string[]
}

/** Transcribe a finished video and compare every line with what the script says. */
export async function checkVoice(opts: {
  projectDir: string
  mediaFile: string
  transcript: TranscriptDocument
  voiceFile?: string
  sfxEvents: PlannedSfxEvent[]
  model?: string
  language?: string
}): Promise<VoiceCheckReport> {
  const model = opts.model ?? VOICE_CHECK_MODEL
  const lines = listSpokenLines(opts.transcript)
  const args = ['--audio', opts.mediaFile, '--model', model]
  if (opts.language) args.push('--language', opts.language)
  const heard = runPythonWorker<{
    language: string
    lines: Array<{ heard: string; doubtfulWords: string[] }>
  }>('voice-check', args, opts.projectDir, JSON.stringify({ lines }))
  const levels = opts.voiceFile
    ? await measureLevels(opts.voiceFile, opts.sfxEvents, lines)
    : lines.map(() => null)

  const checked = lines.map(({ language: _language, ...line }, i) => ({
    ...line,
    heard: heard.lines[i]?.heard ?? '',
    doubtfulWords: heard.lines[i]?.doubtfulWords ?? [],
    voiceOverEffectsDb: levels[i] ?? null,
  }))
  return {
    model,
    language: heard.language,
    lines: checked,
    warnings: checked.flatMap(describeLine),
  }
}

export function printVoiceCheck(report: VoiceCheckReport): void {
  const doubtful = report.lines.reduce((sum, line) => sum + line.doubtfulWords.length, 0)
  info(
    `  Voice: ${report.lines.length} lines checked with ${report.model}, ${doubtful} doubtful word${doubtful === 1 ? '' : 's'}`,
  )
  const levels = report.lines.filter((line) => line.voiceOverEffectsDb !== null)
  if (levels.length > 0) {
    const list = levels.map((line) => `${line.id} ${line.voiceOverEffectsDb}`).join(', ')
    info(`  Voice above sound effects, in dB: ${list}`)
  }
  for (const warning of report.warnings) info(`  - ${warning}`)
}

/** Story lines, or the sentences of an ordinary voiceover. */
function listSpokenLines(transcript: TranscriptDocument) {
  if (transcript.lines) {
    return transcript.lines.map((line) => ({
      id: line.id,
      said: line.parts.map((part) => part.say).join(' '),
      startSec: line.startSec,
      endSec: line.endSec,
      language: line.language,
    }))
  }
  return transcript.segments.map((segment, i) => ({
    id: `sentence ${i + 1}`,
    said: flattenWords({ ...transcript, segments: [segment] })
      .map((word) => word.word)
      .join(' '),
    startSec: segment.startSec,
    endSec: segment.endSec,
    language: transcript.language,
  }))
}

async function measureLevels(
  voiceFile: string,
  sfxEvents: PlannedSfxEvent[],
  lines: Array<{ startSec: number; endSec: number }>,
): Promise<Array<number | null>> {
  const files = [...new Set(sfxEvents.flatMap((event) => event.filePath ?? []))]
  const sounds = new Map(
    await Promise.all(
      files.map(async (file) => [file, await decodeMono(file, SAMPLE_RATE)] as const),
    ),
  )
  // The build lowers a mono voice by 3 dB, but not effects. See `voiceVol` in the compiler.
  const voiceGain = monoGain(probeAudioInfo(voiceFile).channels)
  return measureVoiceOverEffects({
    voice: await decodeMono(voiceFile, SAMPLE_RATE),
    effects: sfxEvents.flatMap((event) => {
      const samples = event.filePath ? sounds.get(event.filePath) : undefined
      return samples
        ? [{ samples, startAtSec: event.startAtSec, gain: event.volume / voiceGain }]
        : []
    }),
    sampleRate: SAMPLE_RATE,
    lines,
  })
}

function describeLine(line: CheckedLine): string[] {
  const out: string[] = []
  if (line.doubtfulWords.length > 0) {
    const words = line.doubtfulWords.map((word) => `"${word}"`).join(', ')
    const heard = line.heard ? `The transcriber heard "${line.heard}".` : 'It heard nothing there.'
    out.push(`Listen to ${words} in ${line.id} (${line.startSec.toFixed(1)}s). ${heard}`)
  }
  if (line.voiceOverEffectsDb !== null && line.voiceOverEffectsDb < MIN_VOICE_OVER_EFFECTS_DB) {
    out.push(
      `The voice is only ${line.voiceOverEffectsDb} dB above the sound effects in ${line.id} (${line.startSec.toFixed(1)}s). Lower their \`volume\` until it is at least ${MIN_VOICE_OVER_EFFECTS_DB} dB.`,
    )
  }
  return out
}
