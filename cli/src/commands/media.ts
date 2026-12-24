import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, parse, resolve } from 'node:path'
import { buildCaptionGroups, formatAssFromCues, formatSrtFromCues } from '@shotbook/engine'
import { CliError, info, ok, printSuccess, table, warn } from '../output.ts'
import {
  aspectToDimensions,
  loadBrandDesign,
  loadProjectConfig,
  loadStory,
  loadTranscript,
  probeVideoInfo,
  resolveProjectDir,
  resolveVoicePath,
  resolveVoiceToTranscribe,
  resolveWordsOutPath,
  runPythonWorker,
  setAsideTightened,
} from '../project.ts'

export function ttsCommand(opts: {
  scriptPath?: string
  outPath?: string
  wordsOutPath?: string
  noWords?: boolean
  provider: string
  voice?: string
  rate?: string
  model?: string
  language?: string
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

  if (extname(scriptFile).toLowerCase() === '.json') {
    storyVoiceCommand(scriptFile, projectDir, opts)
    return
  }

  const outFile = resolve(projectDir, opts.outPath ?? join('audio', 'voice.mp3'))
  mkdirSync(dirname(outFile), { recursive: true })

  const wordsFile =
    !opts.noWords && opts.provider === 'edge'
      ? resolve(projectDir, opts.wordsOutPath ?? join('audio', 'words.json'))
      : undefined

  const args = ['--script', scriptFile, '--out', outFile, '--provider', opts.provider]
  if (wordsFile) args.push('--words', wordsFile)
  if (opts.voice) args.push(`--voice=${opts.voice}`)
  if (opts.rate) args.push(`--rate=${opts.rate}`)
  if (opts.model) args.push('--model', opts.model)
  if (opts.language) args.push('--language', opts.language)

  const data = runPythonWorker<{
    provider: string
    voice: string
    outFile: string
    characters: number
    wordsFile?: string
    wordCount?: number
    durationSec?: number
    summary?: Record<string, unknown>
  }>('tts', args, projectDir)
  const warnings = setAsideTightened(projectDir, outFile)
  if (opts.json) {
    printSuccess({ ...data, ...(warnings.length > 0 ? { warnings } : {}) }, true)
    return
  }

  ok(`Generated voiceover via ${data.provider} (${data.voice}) -> ${data.outFile}`)
  if (data.wordsFile) {
    info(`  Aligned ${data.wordCount ?? 0} words -> ${data.wordsFile}`)
  }
  for (const w of warnings) warn(w)
  if (data.wordsFile) {
    info('\n  Next: shotbook tighten')
  } else {
    info('\n  Next: shotbook transcribe audio/voice.mp3')
  }
}

/** Speak a story file, one clip per line, and write the finished voice with its timings. */
function storyVoiceCommand(
  storyFile: string,
  projectDir: string,
  opts: { outPath?: string; wordsOutPath?: string; json: boolean },
): void {
  const story = loadStory(storyFile)
  // The result is already trimmed and levelled, so it takes the place of `shotbook tighten`
  const outFile = resolve(projectDir, opts.outPath ?? join('audio', 'voice_tight.wav'))
  const wordsFile = resolve(projectDir, opts.wordsOutPath ?? join('audio', 'words_tight.json'))
  const data = runPythonWorker<{
    outFile: string
    wordsFile: string
    durationSec: number
    lineCount: number
    clips: { made: number; reused: number }
    characters: {
      sent: number
      reused: number
      byProvider: Record<string, { sent: number; reused: number }>
    }
    lines: Array<{ id: string; speaker: string; startSec: number; endSec: number }>
  }>(
    'story',
    [
      ...['--out', outFile, '--words', wordsFile],
      ...['--cache', join(projectDir, 'audio', 'tts-cache')],
    ],
    projectDir,
    JSON.stringify(story),
  )
  if (opts.json) {
    printSuccess(data, true)
    return
  }

  ok(`Voiced ${data.lineCount} lines (${data.durationSec.toFixed(1)} s) -> ${data.outFile}`)
  info(`  Line and word timings -> ${data.wordsFile}`)
  info(`  Clips: ${data.clips.made} new, ${data.clips.reused} reused from audio/tts-cache`)
  for (const [provider, used] of Object.entries(data.characters.byProvider)) {
    info(`  Characters (${provider}): ${used.sent} sent, ${used.reused} reused`)
  }
  const rows = data.lines.map((line) => [
    `  ${line.id}`,
    line.speaker,
    `${line.startSec.toFixed(2)}s to ${line.endSec.toFixed(2)}s`,
  ])
  info(`\n${table(rows)}\n`)
  const cfg = loadProjectConfig(projectDir)
  if ((cfg.voice || cfg.transcript) && !opts.outPath) {
    warn('shotbook.json sets its own `voice` or `transcript`. Remove them to use this voice.')
  }
  info('\n  Next: shotbook build')
}

export function transcribeCommand(opts: {
  audioPath?: string
  outPath?: string
  model?: string
  language?: string
  device?: string
  threads?: number
  projectDir?: string
  json: boolean
}): void {
  const projectDir = resolveProjectDir(opts.projectDir)
  const audioFile = opts.audioPath
    ? resolve(projectDir, opts.audioPath)
    : resolveVoiceToTranscribe(projectDir)
  if (!audioFile || !existsSync(audioFile)) {
    throw new CliError(
      'NO_AUDIO',
      'No voiceover audio file found.',
      'Pass a path like `shotbook transcribe audio/voice.mp3`, or generate one with `shotbook tts`.',
    )
  }

  const projectWords = join(projectDir, 'audio', 'words.json')
  const outFile = opts.outPath
    ? resolve(projectDir, opts.outPath)
    : resolveWordsOutPath(projectDir, audioFile)
  mkdirSync(dirname(outFile), { recursive: true })

  const args = ['--audio', audioFile, '--out', outFile]
  if (opts.model) args.push('--model', opts.model)
  if (opts.language) args.push('--language', opts.language)
  if (opts.device) args.push('--device', opts.device)
  if (opts.threads && opts.threads > 0) args.push('--threads', String(opts.threads))

  const data = runPythonWorker<{
    outFile: string
    wordCount: number
    durationSec: number
    summary?: Record<string, unknown>
  }>('transcribe', args)
  const warnings = outFile === projectWords ? setAsideTightened(projectDir, audioFile) : []
  if (opts.json) {
    printSuccess({ ...data, ...(warnings.length > 0 ? { warnings } : {}) }, true)
    return
  }

  ok(`Transcribed ${data.wordCount} words (${data.durationSec.toFixed(1)} s) -> ${data.outFile}`)
  for (const w of warnings) warn(w)
  const isTightened = audioFile === join(projectDir, 'audio', 'voice_tight.wav')
  info(
    isTightened
      ? '\n  Next: shotbook build && shotbook storyboard'
      : `\n  Next: shotbook tighten${opts.audioPath ? ` ${opts.audioPath}` : ''}`,
  )
}

/** Sound files can carry cover art, which FFprobe reports as video. */
const SOUND_EXT_RE = /\.(mp3|m4a|wav|flac|ogg|opus|aac)$/i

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

  const isTake = !SOUND_EXT_RE.test(audioFile) && probeVideoInfo(audioFile).hasVideo
  const takeSrc = `assets/${parse(audioFile).name}_tight.mp4`
  if (isTake) {
    const { fps } = loadProjectConfig(projectDir)
    args.push('--out-video', join(projectDir, takeSrc), '--fps', String(fps))
  }

  const data = runPythonWorker<{
    outAudio: string
    outVideo?: string
    outWords: string | null
    cutCount: number
    trimmedSec: number
    finalDurationSec: number
  }>('tighten', args, projectDir)

  if (opts.json) {
    printSuccess(data, true)
    return
  }

  const removed = `${data.cutCount} pauses, ${data.trimmedSec.toFixed(2)} s`
  ok(`Tightened voiceover (removed ${removed}) -> ${data.outAudio}`)
  if (data.outVideo) {
    ok(`Cut the picture to match -> ${data.outVideo}`)
    info(`\n  Show it in a scene with: "src": "${takeSrc}", "syncToVoice": true`)
  }
  info(
    data.outWords
      ? '\n  Next: shotbook build && shotbook storyboard'
      : '\n  Next: shotbook transcribe audio/voice_tight.wav --out audio/words_tight.json',
  )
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

export function captionsCommand(opts: {
  transcriptPath?: string
  outPath?: string
  format: string
  maxWords?: number
  projectDir?: string
  json: boolean
}): void {
  const fmt = opts.format.toLowerCase()
  if (fmt !== 'srt' && fmt !== 'ass' && fmt !== 'both') {
    throw new CliError(
      'INVALID_CAPTION_FORMAT',
      `Unsupported caption format "${opts.format}".`,
      'Use `--format srt`, `--format ass`, or `--format both`.',
    )
  }

  const projectDir = resolveProjectDir(opts.projectDir)
  const cfg = loadProjectConfig(projectDir)
  const { brand } = loadBrandDesign(projectDir)
  const { transcript, path: transcriptPath } = loadTranscript(projectDir, opts.transcriptPath)
  const dims = aspectToDimensions(cfg.aspectRatio)
  const defaultMaxWords = cfg.aspectRatio === '9:16' ? 4 : 6
  const maxWordsPerCue = opts.maxWords ?? defaultMaxWords

  const cues = buildCaptionGroups(transcript, { maxWordsPerCue })
  if (cues.length === 0) {
    throw new CliError(
      'EMPTY_TRANSCRIPT',
      `Transcript ${transcriptPath} contains zero timed words for captions.`,
      'Run `shotbook transcribe` on a non-empty voiceover first.',
    )
  }

  const outFiles: string[] = []
  const writeSrt = fmt === 'srt' || fmt === 'both'
  const writeAss = fmt === 'ass' || fmt === 'both'

  const resolveOutputTarget = (ext: '.srt' | '.ass'): string => {
    if (!opts.outPath) return join(projectDir, 'audio', `captions${ext}`)
    const resolvedOut = resolve(projectDir, opts.outPath)
    if (fmt !== 'both') {
      return extname(resolvedOut) ? resolvedOut : join(resolvedOut, `captions${ext}`)
    }
    const givenExt = extname(resolvedOut).toLowerCase()
    if (givenExt === '.srt' || givenExt === '.ass') {
      return resolvedOut.slice(0, -givenExt.length) + ext
    }
    return join(resolvedOut, `captions${ext}`)
  }

  if (writeSrt) {
    const srtPath = resolveOutputTarget('.srt')
    mkdirSync(dirname(srtPath), { recursive: true })
    writeFileSync(srtPath, formatSrtFromCues(cues), 'utf8')
    outFiles.push(srtPath)
  }

  if (writeAss) {
    const assPath = resolveOutputTarget('.ass')
    mkdirSync(dirname(assPath), { recursive: true })
    writeFileSync(
      assPath,
      formatAssFromCues(cues, {
        width: dims.width,
        height: dims.height,
        brand,
        title: cfg.name,
        maxWordsPerCue,
      }),
      'utf8',
    )
    outFiles.push(assPath)
  }

  const payload = {
    projectDir,
    transcriptPath,
    format: fmt,
    cueCount: cues.length,
    files: outFiles,
  }

  if (opts.json) {
    printSuccess(payload, true)
    return
  }

  ok(`Generated ${cues.length} caption cues -> ${outFiles.join(', ')}`)
  info('\n  Next: shotbook build && shotbook storyboard')
}
