import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, renameSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  analyzeWavPcm,
  type ClipInfo,
  findMediaFile,
  isPaceProfile,
  listClips,
  parseStory,
} from '@shotbook/engine'
import {
  type AspectRatio,
  type BrandCaptionOverrides,
  type BrandDesign,
  type BrandLogos,
  type BrandSources,
  type BrandTheme,
  DEFAULT_BRAND,
  type ProjectConfig,
  type ResolvedScene,
  type SfxManifestEntry,
  type ShotsDocument,
  type StoryDocument,
  type TranscriptDocument,
} from '@shotbook/shared'
import { CliError } from './output.ts'

export interface CommandOutput {
  status: number
  stdout: string
  stderr: string
}

export interface CommandBinaryOutput {
  status: number
  stdout: Buffer
  stderr: string
}

export function runCommand(
  cmd: string,
  args: string[],
  cwd?: string,
  input?: string,
): CommandOutput {
  const result = spawnSync(cmd, args, {
    cwd,
    input,
    encoding: 'utf8',
    windowsHide: true,
  })
  return {
    status: result.status ?? (result.error ? 1 : 0),
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? (result.error ? result.error.message : ''),
  }
}

export function runBinaryCommand(cmd: string, args: string[], cwd?: string): CommandBinaryOutput {
  const result = spawnSync(cmd, args, {
    cwd,
    encoding: null,
    windowsHide: true,
  })
  return {
    status: result.status ?? (result.error ? 1 : 0),
    stdout: result.stdout ? Buffer.from(result.stdout) : Buffer.alloc(0),
    stderr: result.stderr
      ? Buffer.from(result.stderr).toString('utf8')
      : (result.error?.message ?? ''),
  }
}

function spawnBufferAsync(
  cmd: string,
  args: string[],
  cwd?: string,
): Promise<{ status: number; stdout: Buffer; stderr: Buffer; errorMessage?: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true })
    const outChunks: Buffer[] = []
    const errChunks: Buffer[] = []
    child.stdout?.on('data', (chunk: Buffer) => outChunks.push(chunk))
    child.stderr?.on('data', (chunk: Buffer) => errChunks.push(chunk))
    child.on('error', (err) => {
      resolvePromise({
        status: 1,
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        errorMessage: err.message,
      })
    })
    child.on('close', (code) => {
      resolvePromise({
        status: code ?? 1,
        stdout: Buffer.concat(outChunks),
        stderr: Buffer.concat(errChunks),
      })
    })
  })
}

export async function runCommandAsync(
  cmd: string,
  args: string[],
  cwd?: string,
): Promise<CommandOutput> {
  const res = await spawnBufferAsync(cmd, args, cwd)
  return {
    status: res.status,
    stdout: res.stdout.toString('utf8'),
    stderr: res.errorMessage ?? res.stderr.toString('utf8'),
  }
}

export async function runBinaryCommandAsync(
  cmd: string,
  args: string[],
  cwd?: string,
): Promise<CommandBinaryOutput> {
  const res = await spawnBufferAsync(cmd, args, cwd)
  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.errorMessage ?? res.stderr.toString('utf8'),
  }
}

export interface VideoProbeInfo {
  durationSec?: number
  hasVideo: boolean
  hasAudio: boolean
  audioChannels?: number
  width?: number
  height?: number
}

export function probeVideoInfo(filePath: string): VideoProbeInfo {
  const res = runCommand('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration:stream=codec_type,width,height,channels',
    '-of',
    'json',
    filePath,
  ])
  if (res.status !== 0) return { hasVideo: false, hasAudio: false }
  try {
    const parsed = JSON.parse(res.stdout) as {
      format?: { duration?: string }
      streams?: Array<{
        codec_type?: string
        width?: number
        height?: number
        channels?: number
      }>
    }
    const rawDur = parsed.format?.duration ? Number.parseFloat(parsed.format.duration) : Number.NaN
    const vStream = parsed.streams?.find((s) => s.codec_type === 'video')
    const aStream = parsed.streams?.find((s) => s.codec_type === 'audio')
    return {
      ...(Number.isFinite(rawDur) && rawDur > 0
        ? { durationSec: Math.round(rawDur * 1000) / 1000 }
        : {}),
      hasVideo: Boolean(vStream),
      hasAudio: Boolean(aStream),
      ...(aStream?.channels ? { audioChannels: aStream.channels } : {}),
      ...(typeof vStream?.width === 'number' ? { width: vStream.width } : {}),
      ...(typeof vStream?.height === 'number' ? { height: vStream.height } : {}),
    }
  } catch {
    return { hasVideo: false, hasAudio: false }
  }
}

/** Read the length and sound of every video the scenes show. Skips files FFprobe can't read. */
export function loadClipInfo(projectDir: string, scenes: ResolvedScene[]): Map<string, ClipInfo> {
  const sources = new Set(scenes.flatMap((s) => listClips(s.input, s.id).map((clip) => clip.src)))
  const infos = new Map<string, ClipInfo>()
  for (const src of sources) {
    const file = findMediaFile(projectDir, src)
    const info = file ? probeVideoInfo(file) : undefined
    if (info?.hasVideo) infos.set(src, info)
  }
  return infos
}

/** Resolve a bundled repository asset folder (`skills`, `starters`, `worker`) from source or dist. */
export function repoAssetPath(...segments: string[]): string | null {
  const selfDir = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    join(selfDir, ...segments),
    join(selfDir, '..', ...segments),
    join(selfDir, '..', '..', ...segments),
  ]
  return candidates.find((p) => existsSync(p)) ?? null
}

export interface ShotbookBuildInfo {
  commit?: string
  builtAt?: string
}

/** Read build-time commit metadata generated in `cli/dist/build-info.json`. */
export function readBuildInfo(): ShotbookBuildInfo | null {
  const infoPath = repoAssetPath('build-info.json') ?? repoAssetPath('dist', 'build-info.json')
  if (!infoPath) return null
  try {
    const parsed = JSON.parse(readFileSync(infoPath, 'utf8')) as {
      commit?: unknown
      builtAt?: unknown
    }
    const commit =
      typeof parsed.commit === 'string' && parsed.commit.trim() ? parsed.commit.trim() : undefined
    const builtAt =
      typeof parsed.builtAt === 'string' && parsed.builtAt.trim()
        ? parsed.builtAt.trim()
        : undefined
    return commit || builtAt
      ? { ...(commit ? { commit } : {}), ...(builtAt ? { builtAt } : {}) }
      : null
  } catch {
    return null
  }
}

/** Resolve the Shotbook repository root through symlinks/junctions when running from a checkout. */
export function resolveShotbookRepoRoot(): { repoRoot: string; hasGit: boolean } | null {
  let dir: string
  try {
    dir = dirname(realpathSync(fileURLToPath(import.meta.url)))
  } catch {
    dir = dirname(fileURLToPath(import.meta.url))
  }
  for (let i = 0; i < 6; i++) {
    const pkgPath = join(dir, 'package.json')
    if (existsSync(pkgPath) && existsSync(join(dir, 'cli', 'package.json'))) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: string }
        if (pkg.name === 'shotbook-monorepo') {
          return { repoRoot: dir, hasGit: existsSync(join(dir, '.git')) }
        }
      } catch {
        // Ignore unreadable package.json
      }
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

let cachedHyperframesPkgRoot: string | null | undefined
let cachedHyperframesCmd: { cmd: string; prefixArgs: string[] } | null | undefined

function findHyperframesPackageJson(): string | null {
  const candidates: string[] = [
    join(process.cwd(), 'node_modules', 'hyperframes', 'package.json'),
    join(dirname(process.execPath), 'node_modules', 'hyperframes', 'package.json'),
  ]
  if (process.env.APPDATA) {
    candidates.push(join(process.env.APPDATA, 'npm', 'node_modules', 'hyperframes', 'package.json'))
  }
  for (const c of candidates) {
    if (existsSync(c)) return c
  }

  // Fallback for nvm/custom global npm prefixes on Windows or Unix
  if (process.platform === 'win32') {
    const whereRes = runCommand('where.exe', ['hyperframes'])
    if (whereRes.status === 0) {
      for (const line of whereRes.stdout.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed) continue
        const fromBinDir = join(dirname(trimmed), 'node_modules', 'hyperframes', 'package.json')
        if (existsSync(fromBinDir)) return fromBinDir
      }
    }
    const npmRootRes = runCommand('node', [
      '-e',
      "const p=require('node:path'),f=require('node:fs');const b=p.dirname(process.execPath);for(const c of [p.join(b,'node_modules','hyperframes','package.json'),p.join(process.env.APPDATA||'','npm','node_modules','hyperframes','package.json')]){if(f.existsSync(c)){console.log(c);break}}",
    ])
    const foundPkg = npmRootRes.stdout.trim()
    if (foundPkg && existsSync(foundPkg)) return foundPkg
  }
  return null
}

/** Resolve a JS entrypoint for HyperFrames so Windows Node never spawns `npx.cmd` without a shell. */
export function resolveHyperframesCommand(): { cmd: string; prefixArgs: string[] } | null {
  if (cachedHyperframesCmd !== undefined) return cachedHyperframesCmd

  const pkgPath = findHyperframesPackageJson()
  if (pkgPath) {
    try {
      const pkgRoot = dirname(pkgPath)
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
        bin?: string | Record<string, string>
      }
      const relBin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.hyperframes
      if (relBin) {
        const jsEntry = resolve(pkgRoot, relBin)
        if (existsSync(jsEntry)) {
          cachedHyperframesPkgRoot = pkgRoot
          cachedHyperframesCmd = { cmd: 'node', prefixArgs: [jsEntry] }
          return cachedHyperframesCmd
        }
      }
    } catch {
      // Ignore unreadable package metadata
    }
  }

  if (process.platform !== 'win32') {
    const whichRes = runCommand('which', ['hyperframes'])
    if (whichRes.status === 0) {
      cachedHyperframesPkgRoot = null
      cachedHyperframesCmd = { cmd: 'hyperframes', prefixArgs: [] }
      return cachedHyperframesCmd
    }
  }

  cachedHyperframesPkgRoot = null
  cachedHyperframesCmd = null
  return null
}

/** Resolve local GSAP UMD bundle shipped inside installed HyperFrames, if available. */
export function resolveHyperframesGsapPath(): string | undefined {
  if (cachedHyperframesPkgRoot === undefined) resolveHyperframesCommand()
  const roots: string[] = []
  if (cachedHyperframesPkgRoot) roots.push(cachedHyperframesPkgRoot)
  if (process.env.APPDATA) {
    roots.push(join(process.env.APPDATA, 'npm', 'node_modules', 'hyperframes'))
  }
  for (const root of roots) {
    for (const ver of ['gsap@3.15.0', 'gsap@3.14.2']) {
      const candidate = join(root, 'dist', 'vendor', 'npm', ver, 'dist', 'gsap.min.js')
      if (existsSync(candidate)) return candidate
    }
  }
  return undefined
}

function readJsonFile<T>(filePath: string, label: string): T {
  let raw: string
  try {
    raw = readFileSync(filePath, 'utf8')
  } catch (err) {
    throw new CliError(
      'FILE_UNREADABLE',
      `Couldn't read ${label} at ${filePath}.`,
      err instanceof Error ? err.message : undefined,
    )
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected a JSON object')
    }
    return parsed as T
  } catch (err) {
    throw new CliError(
      'INVALID_JSON',
      `Invalid ${label} JSON in ${filePath}.`,
      err instanceof Error ? err.message : 'Check JSON syntax and retry.',
    )
  }
}

/** Find the closest Shotbook project directory containing `shotbook.json` or `shots.json`. */
export function resolveProjectDir(explicitDir?: string): string {
  if (explicitDir) {
    const abs = resolve(explicitDir)
    if (!existsSync(abs)) {
      throw new CliError(
        'PROJECT_NOT_FOUND',
        `Project folder doesn't exist: ${abs}`,
        'Run `shotbook init` to create a project or pass a valid `--project` path.',
      )
    }
    return abs
  }
  let dir = process.cwd()
  while (true) {
    if (existsSync(join(dir, 'shotbook.json')) || existsSync(join(dir, 'shots.json'))) {
      return dir
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}

export function loadProjectConfig(projectDir: string): ProjectConfig {
  const cfgPath = join(projectDir, 'shotbook.json')
  if (!existsSync(cfgPath)) {
    return {
      schemaVersion: 1,
      name: basename(projectDir),
      aspectRatio: '16:9',
      fps: 30,
    }
  }
  const parsed = readJsonFile<Partial<ProjectConfig>>(cfgPath, 'shotbook.json')
  return {
    schemaVersion: parsed.schemaVersion ?? 1,
    name:
      typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name : basename(projectDir),
    aspectRatio: parsed.aspectRatio ?? '16:9',
    fps: typeof parsed.fps === 'number' && Number.isFinite(parsed.fps) ? parsed.fps : 30,
    ...(parsed.voice ? { voice: parsed.voice } : {}),
    ...(parsed.transcript ? { transcript: parsed.transcript } : {}),
    ...(parsed.music ? { music: parsed.music } : {}),
    ...(parsed.tts ? { tts: parsed.tts } : {}),
  }
}

function cleanStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean)
  return items.length > 0 ? items : undefined
}

function normalizeBrandSources(raw: unknown): BrandSources | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const src = raw as Record<string, unknown>
  const out: BrandSources = {}
  for (const key of ['website', 'youtube', 'instagram'] as const) {
    if (typeof src[key] === 'string' && src[key].trim()) out[key] = src[key].trim()
  }
  const localRefs = cleanStringArray(src.localRefs)
  const references = cleanStringArray(src.references)
  if (localRefs) out.localRefs = localRefs
  if (references) out.references = references
  return Object.keys(out).length > 0 ? out : undefined
}

function normalizeBrandLogos(raw: unknown): BrandLogos | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const src = raw as Record<string, unknown>
  const out: BrandLogos = {}
  for (const key of ['dark', 'light', 'icon', 'watermark'] as const) {
    if (typeof src[key] === 'string' && src[key].trim()) out[key] = src[key].trim()
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function checkCaptionChoice(field: string, value: unknown, choices: string[]): void {
  if (value === undefined || choices.includes(value as string)) return
  throw new CliError(
    'INVALID_BRAND',
    `Unknown captions.${field} "${String(value)}" in brand/design.json.`,
    `Use ${choices.join(' or ')}, or remove it.`,
  )
}

function normalizeCaptionAspectOverrides(
  raw: unknown,
): Partial<Record<AspectRatio, BrandCaptionOverrides>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const src = raw as Record<string, unknown>
  const out: Partial<Record<AspectRatio, BrandCaptionOverrides>> = {}
  for (const ratio of ['16:9', '9:16', '1:1'] as const) {
    const entry = src[ratio]
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const rec = entry as Record<string, unknown>
    const item: BrandCaptionOverrides = {}
    if (typeof rec.fontSizePx === 'number' && Number.isFinite(rec.fontSizePx)) {
      item.fontSizePx = rec.fontSizePx
    }
    if (typeof rec.maxBottomY === 'number' && Number.isFinite(rec.maxBottomY)) {
      item.maxBottomY = rec.maxBottomY
    }
    if (Object.keys(item).length > 0) out[ratio] = item
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function loadBrandDesign(projectDir: string): { brand: BrandDesign; found: boolean } {
  for (const candidate of [
    join(projectDir, 'brand', 'design.json'),
    join(dirname(projectDir), 'brand', 'design.json'),
  ]) {
    if (existsSync(candidate)) {
      const parsed = readJsonFile<Partial<BrandDesign>>(candidate, 'brand/design.json')
      const {
        sources: rawSources,
        logos: rawLogos,
        rules: rawRules,
        theme: rawTheme,
        assetsCatalog: rawCatalog,
        captions: rawCaptions,
        ...rest
      } = parsed
      const sources = normalizeBrandSources(rawSources)
      const logos = normalizeBrandLogos(rawLogos)
      const rules = cleanStringArray(rawRules)
      const theme: BrandTheme | undefined =
        rawTheme === 'dark' || rawTheme === 'light' ? rawTheme : undefined
      const assetsCatalog =
        typeof rawCatalog === 'string' && rawCatalog.trim() ? rawCatalog.trim() : undefined
      const byAspect = normalizeCaptionAspectOverrides(rawCaptions?.byAspect)
      if (parsed.pace?.profile !== undefined && !isPaceProfile(parsed.pace.profile)) {
        throw new CliError(
          'INVALID_BRAND',
          `Unknown pace.profile "${String(parsed.pace.profile)}" in brand/design.json.`,
          'Use calm, standard, or punchy, or remove it.',
        )
      }
      checkCaptionChoice('mode', rawCaptions?.mode, ['pill', 'kinetic'])
      checkCaptionChoice('position', rawCaptions?.position, ['top', 'bottom'])
      return {
        found: true,
        brand: {
          ...DEFAULT_BRAND,
          ...rest,
          ...(theme ? { theme } : {}),
          ...(assetsCatalog ? { assetsCatalog } : {}),
          colors: { ...DEFAULT_BRAND.colors, ...(parsed.colors ?? {}) },
          fonts: { ...DEFAULT_BRAND.fonts, ...(parsed.fonts ?? {}) },
          captions: {
            ...DEFAULT_BRAND.captions,
            ...(rawCaptions ?? {}),
            ...(byAspect ? { byAspect } : {}),
          },
          audio: { ...DEFAULT_BRAND.audio, ...(parsed.audio ?? {}) },
          pace: { ...DEFAULT_BRAND.pace, ...(parsed.pace ?? {}) },
          ...(sources ? { sources } : {}),
          ...(logos ? { logos } : {}),
          ...(rules ? { rules } : {}),
        },
      }
    }
  }
  return { found: false, brand: DEFAULT_BRAND }
}

export function loadShots(projectDir: string): ShotsDocument {
  const shotsPath = join(projectDir, 'shots.json')
  if (!existsSync(shotsPath)) {
    throw new CliError(
      'NO_SHOTS',
      `No shots.json found in ${projectDir}.`,
      'Create shots.json or start from a template with `shotbook init saas-demo`.',
    )
  }
  const parsed = readJsonFile<Partial<ShotsDocument>>(shotsPath, 'shots.json')
  if (!Array.isArray(parsed.scenes)) {
    throw new CliError(
      'INVALID_SHOTS',
      `shots.json in ${projectDir} must contain a "scenes" array.`,
      'Check shots.json structure against starters/saas-demo/shots.json.',
    )
  }
  return parsed as ShotsDocument
}

export function loadTranscript(
  projectDir: string,
  explicitPath?: string,
): {
  transcript: TranscriptDocument
  path: string
} {
  const candidates = explicitPath
    ? [resolve(projectDir, explicitPath)]
    : [join(projectDir, 'audio', 'words_tight.json'), join(projectDir, 'audio', 'words.json')]
  const found = candidates.find((p) => existsSync(p))
  if (!found) {
    throw new CliError(
      'NO_TRANSCRIPT',
      'No word transcript found (expected audio/words_tight.json or audio/words.json).',
      'Provide audio/voice.mp3 and run `shotbook transcribe audio/voice.mp3`, or generate one with `shotbook tts`.',
    )
  }
  const parsed = readJsonFile<Partial<TranscriptDocument>>(found, 'transcript')
  if (!Array.isArray(parsed.segments)) {
    throw new CliError(
      'INVALID_TRANSCRIPT',
      `Transcript ${found} must contain a "segments" array.`,
      'Re-run `shotbook transcribe` to regenerate the transcript.',
    )
  }
  return {
    path: found,
    transcript: parsed as TranscriptDocument,
  }
}

/** Load and check a story file. */
export function loadStory(storyPath: string): StoryDocument {
  return parseStory(readJsonFile(storyPath, 'story.json'))
}

/** Load the story behind this voiceover, if `shotbook tts story.json` made it. */
export function loadProjectStory(
  projectDir: string,
  transcript: TranscriptDocument,
): StoryDocument | undefined {
  const storyPath = join(projectDir, 'story.json')
  return transcript.lines && existsSync(storyPath) ? loadStory(storyPath) : undefined
}

export function resolveVoicePath(projectDir: string, explicit?: string): string | undefined {
  const candidates = explicit
    ? [resolve(projectDir, explicit)]
    : [join(projectDir, 'audio', 'voice_tight.wav'), ...sourceVoicePaths(projectDir)]
  return candidates.find((p) => existsSync(p))
}

/** Where a voice lives before `shotbook tighten`, in the order builds look for it. */
function sourceVoicePaths(projectDir: string): string[] {
  return [join(projectDir, 'audio', 'voice.mp3'), join(projectDir, 'audio', 'voice.wav')]
}

/** Pick the voice `shotbook transcribe` reads when it gets no path. */
export function resolveVoiceToTranscribe(projectDir: string): string | undefined {
  // A tightened voice that has its words is finished, so new words are for the recording behind it.
  // A story's voice has no recording behind it.
  const finished =
    existsSync(join(projectDir, 'audio', 'words_tight.json')) &&
    !existsSync(join(projectDir, 'story.json'))
  const recording = sourceVoicePaths(projectDir).find((p) => existsSync(p))
  return (finished ? recording : undefined) ?? resolveVoicePath(projectDir)
}

/**
 * Pick where `shotbook transcribe` saves the words of `voiceFile`.
 * `words.json` holds times in the recording, and `shotbook tighten` moves them to fit its cuts.
 * Times from the tightened voice would be moved twice, so they go in `words_tight.json`.
 */
export function resolveWordsOutPath(projectDir: string, voiceFile: string): string {
  const audioDir = join(projectDir, 'audio')
  const tightWords = join(audioDir, 'words_tight.json')
  // A story's voice is made already tightened, so there is no recording to mix it up with
  const isFromRecording = !existsSync(join(projectDir, 'story.json'))
  const isTightened = voiceFile === join(audioDir, 'voice_tight.wav')
  if (!isTightened || !isFromRecording) return join(audioDir, 'words.json')
  if (!existsSync(tightWords)) return tightWords
  throw new CliError(
    'ALREADY_TIGHTENED',
    "audio/voice_tight.wav is already tightened and has its words, so there's nothing new to transcribe.",
    'Pass the recording it came from, like `shotbook transcribe assets/take.mp4`. To time the tightened voice again, add `--out audio/words_tight.json`.',
  )
}

/**
 * Rename an older tightened voice and its words, which builds would pick over `voiceFile`.
 * They are never deleted: they can be the only copy left of a creator's recording.
 * Returns warnings for the creator.
 */
export function setAsideTightened(projectDir: string, voiceFile: string): string[] {
  const audioDir = join(projectDir, 'audio')
  const older = ['voice_tight.wav', 'words_tight.json'].filter((f) => existsSync(join(audioDir, f)))
  const isProjectVoice = sourceVoicePaths(projectDir).find((p) => existsSync(p)) === voiceFile
  if (older.length === 0 || !isProjectVoice) return []

  const voiceName = `audio/${basename(voiceFile)}`
  const cfg = loadProjectConfig(projectDir)
  const usesOtherVoice = cfg.voice && resolve(projectDir, cfg.voice) !== voiceFile
  const usesOtherWords =
    cfg.transcript && resolve(projectDir, cfg.transcript) !== join(audioDir, 'words.json')
  if (usesOtherVoice || usesOtherWords) {
    return [
      `shotbook.json sets its own \`voice\` or \`transcript\`, so videos don't use ${voiceName} yet. Remove them, then run \`shotbook tighten ${voiceName}\`.`,
    ]
  }

  let copy = 1
  const renamed = (file: string) => file.replace('.', `.old-${copy}.`)
  while (older.some((file) => existsSync(join(audioDir, renamed(file))))) copy++
  try {
    for (const file of older) renameSync(join(audioDir, file), join(audioDir, renamed(file)))
  } catch {
    throw new CliError(
      'TIGHT_VOICE_IN_USE',
      `Couldn't rename the older tightened voice in ${audioDir}, so videos don't use ${voiceName} yet.`,
      'Close any app that has it open, then rename voice_tight.wav and words_tight.json yourself.',
    )
  }
  const kept = older.map((file) => `audio/${renamed(file)}`).join(' and ')
  return [`Videos now use ${voiceName}. The older tightened voice is kept as ${kept}.`]
}

export function resolveMusicPath(projectDir: string, explicit?: string): string | undefined {
  const candidates = explicit
    ? [resolve(projectDir, explicit)]
    : [join(projectDir, 'audio', 'music.wav'), join(projectDir, 'audio', 'music.mp3')]
  return candidates.find((p) => existsSync(p))
}

export function probeAudioInfo(filePath: string): { durationSec?: number; channels?: number } {
  const res = runCommand('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration:stream=channels',
    '-of',
    'json',
    filePath,
  ])
  if (res.status !== 0) return {}
  try {
    const parsed = JSON.parse(res.stdout) as {
      format?: { duration?: string }
      streams?: Array<{ channels?: number }>
    }
    const rawDur = parsed.format?.duration ? Number.parseFloat(parsed.format.duration) : Number.NaN
    const rawCh = parsed.streams?.find((s) => typeof s.channels === 'number')?.channels
    return {
      ...(Number.isFinite(rawDur) && rawDur > 0
        ? { durationSec: Math.round(rawDur * 1000) / 1000 }
        : {}),
      ...(typeof rawCh === 'number' && rawCh > 0 ? { channels: rawCh } : {}),
    }
  } catch {
    return {}
  }
}

export function probeMediaDurationSec(filePath: string): number | undefined {
  return probeAudioInfo(filePath).durationSec
}

/** Load SFX manifest entries or compute PCM peak/onset metadata directly from `sfx/*.wav`. */
export function loadSfxManifest(projectDir: string): Map<string, SfxManifestEntry> {
  const out = new Map<string, SfxManifestEntry>()
  const dirs = [join(projectDir, 'sfx'), join(dirname(projectDir), 'sfx')]
  for (const dir of dirs) {
    if (!existsSync(dir)) continue
    const manifestPath = join(dir, 'manifest.json')
    if (existsSync(manifestPath)) {
      try {
        const entries = JSON.parse(readFileSync(manifestPath, 'utf8')) as SfxManifestEntry[]
        if (Array.isArray(entries)) {
          for (const e of entries) {
            if (e?.name && e?.file && !out.has(e.name)) {
              out.set(e.name, { ...e, file: resolve(dir, e.file) })
            }
          }
        }
      } catch {
        throw new CliError(
          'INVALID_SFX_MANIFEST',
          `Invalid JSON in ${manifestPath}.`,
          'Fix sfx/manifest.json syntax or delete it to let Shotbook analyze WAV peaks automatically.',
        )
      }
    }
    for (const name of readdirSync(dir)) {
      if (!name.toLowerCase().endsWith('.wav')) continue
      const key = name.slice(0, -4)
      if (out.has(key)) continue
      const fullPath = join(dir, name)
      const analysis = analyzeWavPcm(new Uint8Array(readFileSync(fullPath)))
      out.set(key, {
        name: key,
        file: fullPath,
        durationSec: analysis.durationSec,
        peakOffsetSec: analysis.peakOffsetSec,
        onsetOffsetSec: analysis.onsetOffsetSec,
      })
    }
  }
  return out
}

let cachedPythonCmd: { cmd: string; prefixArgs: string[] } | null | undefined

export function findPythonCommand(): { cmd: string; prefixArgs: string[] } | null {
  if (cachedPythonCmd !== undefined) return cachedPythonCmd
  for (const candidate of [
    { cmd: 'python', prefixArgs: [] },
    { cmd: 'python3', prefixArgs: [] },
    { cmd: 'py', prefixArgs: ['-3'] },
  ]) {
    const res = runCommand(candidate.cmd, [
      ...candidate.prefixArgs,
      '-c',
      'import sys; print(f"{sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]}"); sys.exit(0 if sys.version_info >= (3, 10) else 2)',
    ])
    if (res.status === 0 && res.stdout.trim().length > 0) {
      cachedPythonCmd = candidate
      return candidate
    }
  }
  cachedPythonCmd = null
  return null
}

/** Invoke a subcommand in `worker/shotbook_worker.py` and parse its JSON response. */
export function runPythonWorker<T extends Record<string, unknown>>(
  subcommand: string,
  args: string[],
  cwd?: string,
  input?: string,
): T {
  const py = findPythonCommand()
  if (!py) {
    throw new CliError(
      'NO_PYTHON',
      "Python 3.10+ isn't installed or isn't on PATH.",
      'Install Python 3.10+ and re-run `shotbook doctor`.',
    )
  }
  const workerScript = repoAssetPath('worker', 'shotbook_worker.py')
  if (!workerScript) {
    throw new CliError(
      'NO_WORKER',
      "Couldn't find worker/shotbook_worker.py.",
      'Run the CLI from the Shotbook repo or reinstall Shotbook.',
    )
  }

  const res = runCommand(py.cmd, [...py.prefixArgs, workerScript, subcommand, ...args], cwd, input)
  const lines = res.stdout
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('{'))
  const lastJson = lines.at(-1)
  if (lastJson) {
    const parsed = JSON.parse(lastJson) as
      | { ok: true; data: T }
      | { ok: false; error: { code: string; message: string; hint?: string } }
    if (parsed.ok) return parsed.data
    throw new CliError(parsed.error.code, parsed.error.message, parsed.error.hint)
  }

  throw new CliError(
    'WORKER_FAILED',
    `Worker command \`${subcommand}\` failed (exit ${res.status}).`,
    res.stderr.trim() || 'Run `shotbook doctor` to check worker dependencies.',
  )
}

/** Decode any audio or video file to mono 16-bit samples. */
export async function decodeMono(file: string, sampleRate: number): Promise<Int16Array> {
  const decoded = await runBinaryCommandAsync('ffmpeg', [
    ...['-v', 'error', '-i', file, '-ac', '1', '-ar', String(sampleRate)],
    ...['-f', 's16le', '-'],
  ])
  if (decoded.status !== 0) {
    throw new CliError(
      'AUDIO_UNREADABLE',
      `FFmpeg couldn't read the audio in ${file}.`,
      decoded.stderr.trim() || 'Check that the file plays, then try again.',
    )
  }
  // Copy so the samples start on an even byte
  const bytes = new Uint8Array(decoded.stdout)
  return new Int16Array(bytes.buffer, 0, bytes.length >> 1)
}

export function aspectToDimensions(ratio: ProjectConfig['aspectRatio']): {
  width: number
  height: number
} {
  if (ratio === '9:16') return { width: 1080, height: 1920 }
  if (ratio === '1:1') return { width: 1080, height: 1080 }
  return { width: 1920, height: 1080 }
}
