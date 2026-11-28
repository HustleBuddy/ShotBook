import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { CliError, info, ok, printSuccess, warn } from '../output.ts'
import { resolveProjectDir, resolveVoicePath, runPythonWorker } from '../project.ts'

export function ttsCommand(opts: {
  scriptPath?: string
  outPath?: string
  provider: string
  voice?: string
  rate?: string
  projectDir?: string
  json: boolean
}): void {
  const projectDir = resolveProjectDir(opts.projectDir)
  const scriptFile = resolve(projectDir, opts.scriptPath ?? 'script.txt')
  if (!existsSync(scriptFile)) {
    throw new CliError(
      'NO_SCRIPT',
      `No script file found at ${scriptFile}.`,
      'Provide your own recorded `audio/voice.mp3` or create `script.txt` and re-run `shotbook tts`.',
    )
  }

  const outFile = resolve(projectDir, opts.outPath ?? join('audio', 'voice.mp3'))
  mkdirSync(dirname(outFile), { recursive: true })

  const args = ['--script', scriptFile, '--out', outFile, '--provider', opts.provider]
  if (opts.voice) args.push(`--voice=${opts.voice}`)
  if (opts.rate) args.push(`--rate=${opts.rate}`)

  const data = runPythonWorker<{ provider: string; voice: string; outFile: string }>(
    'tts',
    args,
    projectDir,
  )
  if (opts.json) {
    printSuccess(data, true)
    return
  }

  ok(`Generated voiceover via ${data.provider} (${data.voice}) -> ${data.outFile}`)
  info('\n  Next: shotbook transcribe audio/voice.mp3')
}

export function transcribeCommand(opts: {
  audioPath?: string
  outPath?: string
  model?: string
  language?: string
  projectDir?: string
  json: boolean
}): void {
  const projectDir = resolveProjectDir(opts.projectDir)
  const audioFile = opts.audioPath
    ? resolve(projectDir, opts.audioPath)
    : resolveVoicePath(projectDir)
  if (!audioFile || !existsSync(audioFile)) {
    throw new CliError(
      'NO_AUDIO',
      'No voiceover audio file found.',
      'Pass a path like `shotbook transcribe audio/voice.mp3`, or generate one with `shotbook tts`.',
    )
  }

  const outFile = resolve(projectDir, opts.outPath ?? join('audio', 'words.json'))
  mkdirSync(dirname(outFile), { recursive: true })

  const args = ['--audio', audioFile, '--out', outFile]
  if (opts.model) args.push('--model', opts.model)
  if (opts.language) args.push('--language', opts.language)

  const data = runPythonWorker<{ outFile: string; wordCount: number; durationSec: number }>(
    'transcribe',
    args,
  )
  if (opts.json) {
    printSuccess(data, true)
    return
  }

  ok(`Transcribed ${data.wordCount} words (${data.durationSec.toFixed(1)} s) -> ${data.outFile}`)
  info('\n  Next: shotbook tighten')
}

export function tightenCommand(opts: {
  audioPath?: string
  transcriptPath?: string
  projectDir?: string
  json: boolean
}): void {
  const projectDir = resolveProjectDir(opts.projectDir)
  const audioFile = opts.audioPath
    ? resolve(projectDir, opts.audioPath)
    : resolveVoicePath(projectDir)
  if (!audioFile || !existsSync(audioFile)) {
    throw new CliError(
      'NO_AUDIO',
      'No source voiceover audio file found.',
      'Provide audio/voice.mp3 (or voice.wav) or pass the audio path explicitly.',
    )
  }

  const transcriptIn = resolve(projectDir, opts.transcriptPath ?? join('audio', 'words.json'))
  const outAudio = join(projectDir, 'audio', 'voice_tight.wav')
  const outWords = join(projectDir, 'audio', 'words_tight.json')
  if (resolve(audioFile) === resolve(outAudio)) {
    throw new CliError(
      'SAME_INPUT_OUTPUT',
      `Input and output audio paths are identical (${outAudio}).`,
      'Pass the original un-tightened recording (e.g. audio/voice.mp3) to `shotbook tighten`.',
    )
  }

  const args = ['--audio', audioFile, '--out-audio', outAudio, '--out-words', outWords]
  if (existsSync(transcriptIn)) args.push('--transcript', transcriptIn)

  const data = runPythonWorker<{
    outAudio: string
    outWords: string | null
    trimmedSec: number
    finalDurationSec: number
  }>('tighten', args, projectDir)

  if (opts.json) {
    printSuccess(data, true)
    return
  }

  ok(`Tightened voiceover (removed ${data.trimmedSec.toFixed(2)} s of silence) -> ${data.outAudio}`)
  info('\n  Next: shotbook build && shotbook storyboard')
}

export function stockCommand(opts: {
  query: string
  outDir?: string
  orientation: string
  projectDir?: string
  json: boolean
}): void {
  const projectDir = resolveProjectDir(opts.projectDir)
  const outDir = resolve(projectDir, opts.outDir ?? join('assets', 'broll'))
  mkdirSync(outDir, { recursive: true })

  const data = runPythonWorker<{
    status: 'downloaded' | 'needs_ai_generation'
    provider: string
    file?: string
    license?: string
    prompt?: string
  }>(
    'stock',
    [`--query=${opts.query}`, '--out', outDir, '--orientation', opts.orientation],
    projectDir,
  )

  if (opts.json) {
    printSuccess(data, true)
    return
  }

  if (data.status === 'downloaded') {
    ok(`Fetched ${data.provider} asset (${data.license ?? 'verified'}) -> ${data.file ?? ''}`)
  } else {
    warn(`No safe stock match found for "${opts.query}"`)
    if (data.prompt) info(`\n  Suggested AI image prompt:\n  ${data.prompt}`)
  }
}
