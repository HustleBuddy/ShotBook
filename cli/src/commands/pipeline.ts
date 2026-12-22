import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import {
  analyzeRgb24Frame,
  analyzeWavPcm,
  buildCaptionGroups,
  compileProject,
  computeSampleTimestamps,
  computeSpeechMusicHeadroomDb,
  confinePath,
  evaluateAudioMix,
  evaluateFrameAudit,
  flattenWords,
  formatAssFromCues,
  lintProject,
  measureVoiceLevels,
  planSfxEvents,
  resolveScenes,
  scanProjectAssets,
  writeStoryboardHtml,
} from '@shotbook/engine'
import type {
  FrameAuditReport,
  FrameAuditSample,
  PaceReport,
  PlannedSfxEvent,
} from '@shotbook/shared'
import { CliError, info, ok, printSuccess, warn } from '../output.ts'
import {
  aspectToDimensions,
  decodeMono,
  loadBrandDesign,
  loadProjectConfig,
  loadProjectStory,
  loadSfxManifest,
  loadShots,
  loadTranscript,
  probeAudioInfo,
  probeMediaDurationSec,
  probeVideoInfo,
  resolveHyperframesCommand,
  resolveHyperframesGsapPath,
  resolveMusicPath,
  resolveProjectDir,
  resolveVoicePath,
  runBinaryCommandAsync,
  runCommand,
} from '../project.ts'
import { checkCustomScenes } from '../scene-check.ts'
import { describePaceCheck, latestRender, scoreVideoPace } from './pace.ts'
import { checkVoice, printVoiceCheck } from './voice-check.ts'

function safeSlug(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '')
  return cleaned || 'video'
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function parseTrailingJson<T>(raw: string): T | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as T
    } catch {
      // Fall through to scan for a trailing JSON block after status output
    }
  }
  const matches = trimmed.matchAll(/(?:^|\r?\n)\{/g)
  for (const m of matches) {
    const idx = m.index === undefined ? -1 : m.index + (m[0].startsWith('{') ? 0 : m[0].length - 1)
    if (idx < 0) continue
    try {
      return JSON.parse(trimmed.slice(idx)) as T
    } catch {
      // Try next opening brace at line start
    }
  }
  return null
}

export async function buildCommand(opts: { projectDir?: string; json: boolean }): Promise<void> {
  const projectDir = resolveProjectDir(opts.projectDir)
  const cfg = loadProjectConfig(projectDir)
  const { brand, found: brandFound } = loadBrandDesign(projectDir)
  const shots = loadShots(projectDir)
  const { transcript, path: transcriptPath } = loadTranscript(projectDir, cfg.transcript)
  const voiceFile = resolveVoicePath(projectDir, cfg.voice)
  const voiceInfo = voiceFile ? probeAudioInfo(voiceFile) : {}
  const voiceDurationSec = voiceFile ? (voiceInfo.durationSec ?? transcript.durationSec) : undefined

  let musicConfig:
    | { src: string; volume: number; startSec: number; durationSec?: number }
    | undefined
  if (cfg.music?.enabled) {
    const musicPath = resolveMusicPath(projectDir, cfg.music.src)
    if (!musicPath) {
      if (cfg.music.src) {
        throw new CliError(
          'NO_MUSIC',
          `Configured music file not found: ${cfg.music.src}`,
          'Check `music.src` in shotbook.json or place an audio file at audio/music.wav.',
        )
      }
    } else {
      musicConfig = {
        src: musicPath,
        volume: cfg.music.volume ?? brand.audio.musicVolume,
        startSec: cfg.music.startSec ?? 0,
        durationSec: probeMediaDurationSec(musicPath),
      }
    }
  }

  const resolved = resolveScenes(shots.scenes, transcript)
  const sfxManifest = loadSfxManifest(projectDir)
  const sfxEvents = planSfxEvents(resolved, sfxManifest, undefined, transcript.lines)
  const dims = aspectToDimensions(cfg.aspectRatio)
  const width = shots.width ?? dims.width
  const height = shots.height ?? dims.height
  const assetScan = scanProjectAssets(projectDir)
  const lintReport = lintProject({
    projectDir,
    resolved,
    transcript,
    brand,
    assets: assetScan,
    width,
    height,
    sections: shots.sections,
    story: loadProjectStory(projectDir, transcript),
  })

  const customSceneIds = resolved.filter((s) => s.kind === 'custom').map((s) => s.id)
  const compiled = compileProject({
    projectDir,
    title: shots.title ?? cfg.name,
    width,
    height,
    fps: shots.fps ?? cfg.fps,
    brand,
    scenes: resolved,
    sfxEvents,
    captionWords: flattenWords(transcript),
    voiceFile,
    voiceDurationSec,
    voiceChannels: voiceInfo.channels,
    music: musicConfig,
    gsapPath: resolveHyperframesGsapPath(),
    sections: shots.sections,
    counter: shots.counter,
    lines: transcript.lines,
    voiceLevels:
      customSceneIds.length > 0 && voiceFile ? await readVoiceLevels(voiceFile) : undefined,
  })
  const sceneIssues = await checkCustomScenes({
    buildDir: compiled.hyperframesDir,
    sceneIds: customSceneIds,
    brand,
    width,
    height,
  })
  if (sceneIssues.some((i) => i.severity === 'error')) process.exitCode = 1
  const warnings = [...lintReport.warnings, ...sceneIssues.map((i) => i.message)]

  const payload = {
    projectDir,
    brandFound,
    brandName: brand.name,
    transcriptPath,
    sceneCount: resolved.length,
    sfxCount: sfxEvents.length,
    totalDurationSec: compiled.totalDurationSec,
    hyperframesDir: compiled.hyperframesDir,
    storyboardHtml: compiled.storyboardHtml,
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(sceneIssues.length > 0 ? { sceneIssues } : {}),
  }

  if (opts.json) {
    printSuccess(payload, true)
    return
  }

  if (!brandFound) {
    warn('No brand/design.json found; building with neutral default tokens')
  }
  for (const w of lintReport.warnings) warn(w)
  for (const issue of sceneIssues) warn(`${issue.message} ${issue.hint}`)
  ok(
    `Matched ${resolved.length} scenes (${compiled.totalDurationSec.toFixed(1)} s) and built HyperFrames project`,
  )
  info(`\n  Storyboard preview: ${compiled.storyboardHtml}`)
  info('  Next: shotbook storyboard')
}

/** Measure how loud the voice is over time, so characters' mouths can follow it. */
async function readVoiceLevels(voiceFile: string): Promise<number[]> {
  const sampleRate = 12_000
  return measureVoiceLevels(await decodeMono(voiceFile, sampleRate), sampleRate)
}

export function lintCommand(opts: { projectDir?: string; json: boolean }): void {
  const projectDir = resolveProjectDir(opts.projectDir)
  const cfg = loadProjectConfig(projectDir)
  const { brand } = loadBrandDesign(projectDir)
  const shots = loadShots(projectDir)
  const { transcript } = loadTranscript(projectDir, cfg.transcript)
  const resolved = resolveScenes(shots.scenes, transcript)
  planSfxEvents(resolved, loadSfxManifest(projectDir), undefined, transcript.lines)
  const dims = aspectToDimensions(cfg.aspectRatio)
  const report = lintProject({
    projectDir,
    resolved,
    transcript,
    brand,
    assets: scanProjectAssets(projectDir),
    width: shots.width ?? dims.width,
    height: shots.height ?? dims.height,
    sections: shots.sections,
    story: loadProjectStory(projectDir, transcript),
  })

  if (!report.passed) process.exitCode = 1
  if (opts.json) {
    printSuccess({ projectDir, ...report }, true)
    return
  }

  if (report.issues.length === 0) {
    ok(`Lint passed across ${resolved.length} scenes with 0 warnings`)
    return
  }
  for (const issue of report.issues) {
    warn(`[${issue.severity.toUpperCase()} ${issue.code}] ${issue.message} — ${issue.hint}`)
  }
}

const LAYER_FILES = ['sb-backdrop.html', 'sb-chrome.html', 'sb-wipes.html']

interface CaptionSlice {
  start: number
  end: number
  raw: string
}

function parseCaptionsCacheSlices(captionsHtmlPath: string): {
  styleHash: string
  slices: CaptionSlice[]
} {
  if (!existsSync(captionsHtmlPath)) return { styleHash: '', slices: [] }
  const html = readFileSync(captionsHtmlPath, 'utf8')
  const styleMatch = /<style>([\s\S]*?)<\/style>/i.exec(html)
  const styleHash = createHash('sha256')
    .update(styleMatch?.[1] ?? '')
    .digest('hex')
    .slice(0, 12)
  const slices: CaptionSlice[] = []
  const re =
    /<div\b[^>]*data-start="([^"]+)"[^>]*data-duration="([^"]+)"[^>]*>[\s\S]*?<\/div><\/div>/g
  for (const match of html.matchAll(re)) {
    const start = Number.parseFloat(match[1] ?? '')
    const dur = Number.parseFloat(match[2] ?? '')
    if (Number.isFinite(start) && Number.isFinite(dur)) {
      slices.push({ start, end: start + dur, raw: match[0] })
    }
  }
  return { styleHash, slices }
}

function computeSceneStoryboardHash(opts: {
  sceneHtmlPath: string
  compositionsDir: string
  startSec: number
  endSec: number
  captureTime: string
  captionStyleHash: string
  captionSlices: CaptionSlice[]
  layersHtml: string
}): string {
  const hash = createHash('sha256')
  if (opts.layersHtml) hash.update(opts.layersHtml)
  hash.update(`${opts.startSec}:${opts.endSec}:${opts.captureTime}\n`)
  if (existsSync(opts.sceneHtmlPath)) {
    const html = readFileSync(opts.sceneHtmlPath, 'utf8')
    hash.update(html)
    for (const m of html.matchAll(/\bsrc="([^"]+)"/g)) {
      const ref = m[1]
      if (!ref || /^https?:\/\//i.test(ref)) continue
      const abs = resolve(opts.compositionsDir, ref)
      if (existsSync(abs)) {
        const st = statSync(abs)
        hash.update(`|${ref}:${st.size}:${Math.floor(st.mtimeMs)}`)
      }
    }
  }
  const t = Number.parseFloat(opts.captureTime)
  if (Number.isFinite(t) && opts.captionSlices.length > 0) {
    hash.update(`|cap:${opts.captionStyleHash}`)
    for (const s of opts.captionSlices) {
      if (s.end >= t - 0.15 && s.start <= t + 0.15) {
        hash.update(s.raw)
      }
    }
  }
  return hash.digest('hex').slice(0, 20)
}

function rebuildContactSheetFromStills(stillPaths: string[], outPath: string): boolean {
  if (stillPaths.length === 0) return false
  const cols = Math.min(4, stillPaths.length)
  const rows = Math.ceil(stillPaths.length / cols)
  const inputs: string[] = []
  const streams: string[] = []
  for (let i = 0; i < stillPaths.length; i++) {
    const p = stillPaths[i]
    if (!p) continue
    inputs.push('-i', p)
    streams.push(`[${i}:v]scale=480:-1[s${i}]`)
  }
  const filter = `${streams.join(';')};${streams.map((_, i) => `[s${i}]`).join('')}concat=n=${stillPaths.length}:v=1:a=0,tile=${cols}x${rows}[sheet]`
  const res = runCommand('ffmpeg', [
    '-y',
    '-v',
    'error',
    ...inputs,
    '-filter_complex',
    filter,
    '-map',
    '[sheet]',
    '-frames:v',
    '1',
    outPath,
  ])
  return res.status === 0 && existsSync(outPath)
}

export function storyboardCommand(opts: {
  projectDir?: string
  force?: boolean
  json: boolean
}): void {
  const projectDir = resolveProjectDir(opts.projectDir)
  const manifestPath = join(projectDir, 'project', 'shotbook-build.json')
  if (!existsSync(manifestPath)) {
    throw new CliError(
      'NOT_BUILT',
      'Project has not been compiled yet.',
      'Run `shotbook build` first to compile scenes against your transcript.',
    )
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    title: string
    width: number
    height: number
    totalDurationSec: number
    /** When each scene has fully landed. Only projects with a motion profile have these. */
    stillSecs?: Record<string, number>
    scenes: Array<{
      id: string
      kind: string
      at: string
      startSec: number
      endSec: number
      durationSec: number
      sfxEvents?: Array<{ name: string }>
    }>
  }
  const storyboardDir = join(projectDir, 'storyboard')
  mkdirSync(storyboardDir, { recursive: true })

  const hf = resolveHyperframesCommand()
  let renderedStills = 0
  let cachedStills = 0
  let capturedStills = 0
  let contactSheet: string | undefined

  if (hf && manifest.scenes.length > 0) {
    const projectHtmlDir = join(projectDir, 'project')
    const compositionsDir = join(projectHtmlDir, 'compositions')
    const snapshotTmpDir = join(storyboardDir, '.hf-snapshots')
    const cacheFile = join(storyboardDir, '.storyboard-cache.json')
    rmSync(snapshotTmpDir, { recursive: true, force: true })

    let prevCache: Record<string, string> = {}
    if (!opts.force && existsSync(cacheFile)) {
      try {
        const parsed = JSON.parse(readFileSync(cacheFile, 'utf8')) as {
          scenes?: Record<string, string>
        }
        prevCache = parsed.scenes ?? {}
      } catch {
        prevCache = {}
      }
    }

    const usedTimes = new Set<string>()
    const maxAtSec = Math.max(0, round3(manifest.totalDurationSec - 0.02))
    const captureTimes = manifest.scenes.map((scene) => {
      const wanted = manifest.stillSecs?.[scene.id] ?? scene.startSec + scene.durationSec * 0.5
      let t = round3(Math.min(maxAtSec, Math.max(0, wanted)))
      while (usedTimes.has(t.toFixed(3))) {
        t = round3(Math.min(maxAtSec, t + 0.002))
        if (usedTimes.has(t.toFixed(3))) break
      }
      usedTimes.add(t.toFixed(3))
      return String(t)
    })

    const { styleHash: captionStyleHash, slices: captionSlices } = parseCaptionsCacheSlices(
      join(compositionsDir, 'captions.html'),
    )
    // Shared layers sit behind and above every scene, so a change there refreshes all stills
    const layersHtml = LAYER_FILES.map((name) => join(compositionsDir, name))
      .filter((path) => existsSync(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n')
    const nextCache: Record<string, string> = {}
    const expectedPngNames = new Set<string>()
    const dirtyIndices: number[] = []

    manifest.scenes.forEach((scene, idx) => {
      const stillName = `${scene.id}.png`
      expectedPngNames.add(stillName)
      const stillPath = confinePath(storyboardDir, stillName)
      const sceneHash = computeSceneStoryboardHash({
        sceneHtmlPath: join(compositionsDir, `${scene.id}.html`),
        compositionsDir,
        startSec: scene.startSec,
        endSec: scene.endSec,
        captureTime: captureTimes[idx] ?? '0',
        captionStyleHash,
        captionSlices,
        layersHtml,
      })
      nextCache[scene.id] = sceneHash
      if (!opts.force && existsSync(stillPath) && prevCache[scene.id] === sceneHash) {
        cachedStills++
      } else {
        dirtyIndices.push(idx)
      }
    })

    // Remove previous scene stills for deleted shots (or dirty shots when force-recapturing)
    for (const entry of readdirSync(storyboardDir)) {
      if (entry.toLowerCase().endsWith('.png') && !expectedPngNames.has(entry)) {
        rmSync(join(storyboardDir, entry), { force: true })
      }
    }

    if (dirtyIndices.length > 0) {
      const dirtyTimes = dirtyIndices.map((idx) => captureTimes[idx] as string)
      const cap = runCommand(
        hf.cmd,
        [
          ...hf.prefixArgs,
          'snapshot',
          '.',
          `--at=${dirtyTimes.join(',')}`,
          '--no-end',
          '-o',
          snapshotTmpDir,
          '--json',
        ],
        projectHtmlDir,
      )

      try {
        const parsed = parseTrailingJson<{
          ok?: boolean
          frames?: Array<{ path?: string; time?: number }>
          contactSheets?: string[]
        }>(cap.stdout)

        const framePaths =
          parsed?.frames?.map((f) => f.path).filter((p): p is string => Boolean(p)) ??
          (existsSync(snapshotTmpDir)
            ? readdirSync(snapshotTmpDir)
                .filter((f) => f.toLowerCase().endsWith('.png'))
                .sort()
                .map((f) => join(snapshotTmpDir, f))
            : [])

        dirtyIndices.forEach((sceneIdx, frameIdx) => {
          const scene = manifest.scenes[sceneIdx]
          const srcFrame = framePaths[frameIdx]
          if (!scene || !srcFrame || !existsSync(srcFrame)) return
          const stillPath = confinePath(storyboardDir, `${scene.id}.png`)
          renameSync(srcFrame, stillPath)
          if (existsSync(stillPath)) capturedStills++
        })

        const sheetDst = join(storyboardDir, 'contact-sheet.jpg')
        if (dirtyIndices.length === manifest.scenes.length) {
          const sheetSrc = parsed?.contactSheets?.[0]
          if (sheetSrc && existsSync(sheetSrc)) {
            copyFileSync(sheetSrc, sheetDst)
            contactSheet = sheetDst
          }
        } else {
          const allStills = manifest.scenes.map((s) => confinePath(storyboardDir, `${s.id}.png`))
          if (
            allStills.every((p) => existsSync(p)) &&
            rebuildContactSheetFromStills(allStills, sheetDst)
          ) {
            contactSheet = sheetDst
          }
        }
      } finally {
        try {
          rmSync(snapshotTmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
        } catch {
          // Ignore transient Windows handle locks on temp snapshot folder
        }
      }

      if (cap.status !== 0 || capturedStills === 0) {
        throw new CliError(
          'STORYBOARD_CAPTURE_FAILED',
          'HyperFrames is installed, but capturing storyboard stills failed.',
          cap.stderr.trim() ||
            cap.stdout.trim() ||
            'Inspect `project/index.html` or run `hyperframes check` inside `project/`.',
        )
      }
    } else {
      const sheetDst = join(storyboardDir, 'contact-sheet.jpg')
      if (existsSync(sheetDst)) contactSheet = sheetDst
    }

    renderedStills = cachedStills + capturedStills
    writeFileSync(cacheFile, JSON.stringify({ version: 1, scenes: nextCache }, null, 2), 'utf8')
  }

  const storyboardHtml = writeStoryboardHtml({
    storyboardDir,
    title: manifest.title,
    width: manifest.width,
    height: manifest.height,
    totalDurationSec: manifest.totalDurationSec,
    scenes: manifest.scenes,
  })

  if (opts.json) {
    printSuccess(
      {
        storyboardDir,
        storyboardHtml,
        renderedStills,
        cachedStills,
        capturedStills,
        ...(contactSheet ? { contactSheet } : {}),
        hyperframesAvailable: Boolean(hf),
      },
      true,
    )
    return
  }

  if (renderedStills > 0) {
    const cacheNote = cachedStills > 0 ? ` (${capturedStills} updated, ${cachedStills} cached)` : ''
    ok(`Rendered ${renderedStills} storyboard PNG stills into ${storyboardDir}${cacheNote}`)
  } else {
    ok(`Prepared interactive storyboard sheet at ${storyboardHtml}`)
    warn(
      'HyperFrames CLI not detected for PNG frame capture; open storyboard/index.html or run `shotbook doctor`',
    )
  }
  info('\n  Next: review the storyboard, then run `shotbook render`')
}

const VALID_RENDER_QUALITIES = new Set(['draft', 'looks', 'delivery', 'standard', 'high'])

export function renderCommand(opts: {
  outPath?: string
  projectDir?: string
  quality?: string
  gpu?: boolean
  browserGpu?: boolean
  noBrowserGpu?: boolean
  fastCapture?: boolean
  workers?: string
  assCaptions?: boolean
  json: boolean
}): void {
  const projectDir = resolveProjectDir(opts.projectDir)
  const cfg = loadProjectConfig(projectDir)
  const hfDir = join(projectDir, 'project')
  if (!existsSync(join(hfDir, 'hyperframes.json'))) {
    throw new CliError(
      'NOT_BUILT',
      'No compiled HyperFrames project found in project/.',
      'Run `shotbook build` and `shotbook storyboard` before rendering.',
    )
  }

  if (opts.quality && !VALID_RENDER_QUALITIES.has(opts.quality)) {
    throw new CliError(
      'INVALID_FLAG',
      `Unsupported --quality value "${opts.quality}".`,
      'Use draft, looks, delivery, standard, or high.',
    )
  }

  if (opts.assCaptions && loadBrandDesign(projectDir).brand.captions.mode === 'kinetic') {
    throw new CliError(
      'INVALID_FLAG',
      "`--ass-captions` can't draw kinetic captions.",
      'Render without the flag, or set `captions.mode` to "pill" in brand/design.json.',
    )
  }

  const outMp4 = opts.outPath
    ? resolve(projectDir, opts.outPath)
    : confinePath(join(projectDir, 'renders'), `${safeSlug(cfg.name)}_v01.mp4`)
  mkdirSync(dirname(outMp4), { recursive: true })

  const hf = resolveHyperframesCommand()
  if (!hf) {
    throw new CliError(
      'NO_HYPERFRAMES',
      "HyperFrames isn't installed, so Shotbook can't encode MP4 video locally.",
      'Install HyperFrames (npm i -g hyperframes) and verify with `shotbook doctor`.',
    )
  }

  const hfArgs = [...hf.prefixArgs, 'render', '.']
  if (opts.quality) hfArgs.push('--quality', opts.quality)
  if (opts.gpu) hfArgs.push('--gpu')
  if (opts.browserGpu) hfArgs.push('--browser-gpu')
  if (opts.noBrowserGpu) hfArgs.push('--no-browser-gpu')
  if (opts.fastCapture) hfArgs.push('--experimental-fast-capture')
  if (opts.workers) hfArgs.push('--workers', opts.workers)

  if (opts.assCaptions) {
    const indexPath = join(hfDir, 'index.html')
    const indexHtml = readFileSync(indexPath, 'utf8')
    const hasCapOverlay = indexHtml.includes('data-composition-id="captions"')
    const { brand } = loadBrandDesign(projectDir)
    const dims = aspectToDimensions(cfg.aspectRatio)
    const { transcript } = loadTranscript(projectDir, cfg.transcript)
    const maxWordsPerCue = dims.height > dims.width ? 4 : 6
    const cues = buildCaptionGroups(transcript, { maxWordsPerCue })

    if (hasCapOverlay && cues.length > 0) {
      const tempCompName = 'index.ass-render.html'
      const tempCompPath = join(hfDir, tempCompName)
      const tempRawMp4 = join(dirname(outMp4), `.${safeSlug(cfg.name)}.nocap.mp4`)
      const assPath = join(projectDir, 'audio', 'captions.ass')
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

      const strippedHtml = indexHtml.replace(
        /\s*<div[^>]*data-composition-id="captions"[^>]*><\/div>/g,
        '',
      )
      writeFileSync(tempCompPath, strippedHtml, 'utf8')
      try {
        const res = runCommand(hf.cmd, [...hfArgs, '-c', tempCompName, '-o', tempRawMp4], hfDir)
        if (res.status !== 0) {
          throw new CliError(
            'RENDER_FAILED',
            'HyperFrames render failed.',
            res.stderr.trim() || res.stdout.trim() || 'Inspect project/index.html.',
          )
        }
        const relAss = relative(projectDir, assPath).replaceAll('\\', '/')
        const crf =
          opts.quality === 'draft'
            ? '23'
            : opts.quality === 'delivery' || opts.quality === 'high'
              ? '14'
              : '16'
        const burn = runCommand(
          'ffmpeg',
          [
            '-y',
            '-v',
            'error',
            '-i',
            tempRawMp4,
            '-vf',
            `ass='${relAss}'`,
            '-c:v',
            'libx264',
            '-crf',
            crf,
            '-preset',
            'veryfast',
            '-c:a',
            'copy',
            outMp4,
          ],
          projectDir,
        )
        if (burn.status !== 0) {
          throw new CliError(
            'RENDER_FAILED',
            'FFmpeg subtitle burn-in failed.',
            burn.stderr.trim() || 'Verify FFmpeg libass support with `shotbook doctor`.',
          )
        }
      } finally {
        rmSync(tempCompPath, { force: true })
        rmSync(tempRawMp4, { force: true })
      }

      if (opts.json) {
        printSuccess({ outMp4, assCaptions: true }, true)
        return
      }
      ok(`Rendered video (ASS captions) -> ${outMp4}`)
      info('\n  Next: shotbook check')
      return
    }
  }

  const res = runCommand(hf.cmd, [...hfArgs, '-o', outMp4], hfDir)
  if (res.status !== 0) {
    throw new CliError(
      'RENDER_FAILED',
      'HyperFrames render failed.',
      res.stderr.trim() ||
        res.stdout.trim() ||
        'Inspect project/index.html and run `hyperframes check`.',
    )
  }

  if (opts.json) {
    printSuccess({ outMp4 }, true)
    return
  }
  ok(`Rendered video -> ${outMp4}`)
  info('\n  Next: shotbook check')
}

function probeMeanVolumeDbfs(filePath: string): number | null {
  const res = runCommand('ffmpeg', [
    '-nostats',
    '-i',
    filePath,
    '-af',
    'volumedetect',
    '-f',
    'null',
    '-',
  ])
  const match = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i.exec(res.stderr)
  if (!match?.[1]) return null
  const val = Number.parseFloat(match[1])
  return Number.isFinite(val) ? val : null
}

function probeAudioMeanDbfs(filePath: string): number | null {
  if (filePath.toLowerCase().endsWith('.wav')) {
    try {
      return analyzeWavPcm(new Uint8Array(readFileSync(filePath))).rmsDbfs
    } catch {
      // Fall back to FFmpeg volumedetect if WAV subformat isn't raw PCM/float
    }
  }
  return probeMeanVolumeDbfs(filePath)
}

async function sampleRenderFrames(opts: {
  mediaFile: string
  projectDir: string
  videoWidth: number
  videoHeight: number
  durationSec: number
  scenes?: Array<{ startSec: number; endSec: number; durationSec: number }>
  saveFrames?: boolean
}): Promise<FrameAuditSample[]> {
  const timestamps = computeSampleTimestamps(opts.durationSec, opts.scenes)
  if (timestamps.length === 0) return []

  const sampleW = opts.videoWidth >= opts.videoHeight ? 160 : 90
  const sampleH = Math.max(16, Math.round((sampleW * opts.videoHeight) / opts.videoWidth) & ~1)
  const qcDir = opts.saveFrames ? join(opts.projectDir, 'renders', 'qc') : null
  if (qcDir) mkdirSync(qcDir, { recursive: true })

  const results: Array<FrameAuditSample | null> = Array.from(
    { length: timestamps.length },
    () => null,
  )
  const concurrency = Math.min(4, timestamps.length)
  let nextIdx = 0

  const worker = async () => {
    while (nextIdx < timestamps.length) {
      const idx = nextIdx++
      const t = timestamps[idx]
      if (t === undefined) continue

      const args = qcDir
        ? [
            '-y',
            '-v',
            'error',
            '-ss',
            String(t),
            '-i',
            opts.mediaFile,
            '-filter_complex',
            `[0:v]split=2[full][thumb];[thumb]scale=${sampleW}:${sampleH}[scaled]`,
            '-map',
            '[full]',
            '-frames:v',
            '1',
            join(qcDir, `sample-${String(idx + 1).padStart(2, '0')}-${t.toFixed(2)}s.png`),
            '-map',
            '[scaled]',
            '-frames:v',
            '1',
            '-f',
            'rawvideo',
            '-pix_fmt',
            'rgb24',
            '-',
          ]
        : [
            '-v',
            'error',
            '-ss',
            String(t),
            '-i',
            opts.mediaFile,
            '-frames:v',
            '1',
            '-vf',
            `scale=${sampleW}:${sampleH}`,
            '-f',
            'rawvideo',
            '-pix_fmt',
            'rgb24',
            '-',
          ]

      const rawRes = await runBinaryCommandAsync('ffmpeg', args)
      if (rawRes.status === 0 && rawRes.stdout.byteLength >= sampleW * sampleH * 3) {
        results[idx] = analyzeRgb24Frame(new Uint8Array(rawRes.stdout), sampleW, sampleH, t)
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  return results.filter((s): s is FrameAuditSample => s !== null)
}

export async function checkCommand(opts: {
  targetPath?: string
  saveFrames?: boolean
  /** Also transcribe the voice and compare it with the script. */
  voice?: { model?: string; language?: string }
  projectDir?: string
  json: boolean
}): Promise<void> {
  const projectDir = resolveProjectDir(opts.projectDir)
  const { brand } = loadBrandDesign(projectDir)

  let mediaFile = opts.targetPath ? resolve(projectDir, opts.targetPath) : undefined
  if (!mediaFile) {
    mediaFile = latestRender(projectDir)
  }
  if (!mediaFile) mediaFile = resolveVoicePath(projectDir)

  if (!mediaFile || !existsSync(mediaFile)) {
    throw new CliError(
      'NO_MEDIA_TO_CHECK',
      'No rendered MP4 or voice audio file found to check.',
      'Pass a file path (`shotbook check renders/video.mp4`) or run `shotbook render` first.',
    )
  }

  const ff = runCommand('ffmpeg', [
    '-nostats',
    '-i',
    mediaFile,
    '-af',
    'ebur128=peak=true',
    '-f',
    'null',
    '-',
  ])
  if (ff.status !== 0 || !ff.stderr.includes('Integrated loudness:')) {
    throw new CliError(
      'FFMPEG_CHECK_FAILED',
      `FFmpeg failed to analyze audio loudness for ${mediaFile}.`,
      ff.stderr.trim() ||
        'Ensure the file contains an audio stream and verify FFmpeg with `shotbook doctor`.',
    )
  }

  let sfxEvents: PlannedSfxEvent[] = []
  let buildManifest:
    | {
        width?: number
        height?: number
        voiceFile?: string
        musicFile?: string
        musicVolume?: number
        scenes?: Array<{ startSec: number; endSec: number; durationSec: number }>
        sfxEvents?: PlannedSfxEvent[]
      }
    | undefined
  const buildManifestPath = join(projectDir, 'project', 'shotbook-build.json')
  if (existsSync(buildManifestPath)) {
    buildManifest = JSON.parse(readFileSync(buildManifestPath, 'utf8')) as typeof buildManifest
    sfxEvents = buildManifest?.sfxEvents ?? []
  }

  let speechMusicHeadroomDb: number | null = null
  if (buildManifest?.voiceFile && buildManifest?.musicFile) {
    const voicePath = join(projectDir, 'project', buildManifest.voiceFile)
    const musicPath = join(projectDir, 'project', buildManifest.musicFile)
    if (existsSync(voicePath) && existsSync(musicPath)) {
      const voiceMean = probeAudioMeanDbfs(voicePath)
      const musicMean = probeAudioMeanDbfs(musicPath)
      if (voiceMean !== null && musicMean !== null) {
        speechMusicHeadroomDb = computeSpeechMusicHeadroomDb(
          voiceMean,
          musicMean,
          buildManifest.musicVolume ?? brand.audio.musicVolume,
        )
      }
    }
  }

  const audioReport = evaluateAudioMix(ff.stderr, sfxEvents, brand.audio, {
    speechMusicHeadroomDb,
  })

  const videoInfo = probeVideoInfo(mediaFile)
  let frameAudit: FrameAuditReport | undefined
  let pace: PaceReport | undefined
  if (videoInfo.hasVideo && videoInfo.width && videoInfo.height && videoInfo.durationSec) {
    const samples = await sampleRenderFrames({
      mediaFile,
      projectDir,
      videoWidth: videoInfo.width,
      videoHeight: videoInfo.height,
      durationSec: videoInfo.durationSec,
      scenes: buildManifest?.scenes,
      saveFrames: opts.saveFrames,
    })
    frameAudit = evaluateFrameAudit({
      samples,
      width: videoInfo.width,
      height: videoInfo.height,
      durationSec: videoInfo.durationSec,
      expectedWidth: buildManifest?.width,
      expectedHeight: buildManifest?.height,
      captions: brand.captions,
    })
    pace = await scoreVideoPace({ file: mediaFile, projectDir, brand })
  }

  if (opts.voice && !opts.json) info('Transcribing the video. This can take a minute or two.')
  const voice = opts.voice
    ? await checkVoice({
        ...opts.voice,
        projectDir,
        mediaFile,
        transcript: loadTranscript(projectDir, loadProjectConfig(projectDir).transcript).transcript,
        voiceFile: buildManifest?.voiceFile
          ? join(projectDir, 'project', buildManifest.voiceFile)
          : undefined,
        sfxEvents,
      })
    : undefined

  // Pace is advice here, except flashing, which can trigger seizures
  const flashes = pace?.checks.find((pc) => pc.id === 'flashes')
  const flashWarnings =
    flashes && !flashes.passed
      ? [
          `${describePaceCheck(flashes)}. Slow or shrink the flashing part; it can trigger seizures.`,
        ]
      : []
  const allWarnings = [...audioReport.warnings, ...(frameAudit?.warnings ?? []), ...flashWarnings]
  const passed =
    audioReport.passed && (frameAudit ? frameAudit.passed : true) && flashWarnings.length === 0
  if (!passed) process.exitCode = 1

  if (opts.json) {
    printSuccess(
      {
        mediaFile,
        ...audioReport,
        passed,
        warnings: allWarnings,
        ...(frameAudit ? { frameAudit } : {}),
        ...(pace
          ? { pace: { score: pace.score, profile: pace.profile, passed: pace.passed } }
          : {}),
        ...(voice ? { voice } : {}),
      },
      true,
    )
    return
  }

  if (passed) {
    const frameSummary = frameAudit ? `, ${frameAudit.sampledCount} sampled frames verified` : ''
    ok(
      `Checks passed (${audioReport.integratedLufs} LUFS, peak ${audioReport.truePeakDbtp} dBTP, ${sfxEvents.length} SFX cues${frameSummary})`,
    )
  } else {
    warn(`Checks reported ${allWarnings.length} issue(s) on ${mediaFile}:`)
    for (const w of allWarnings) info(`  - ${w}`)
  }
  if (pace) {
    const weak = pace.weakMoments.length
    info(
      `  Pace ${pace.score}/100 (${pace.profile}), ${weak} weak moment${weak === 1 ? '' : 's'}. Details: shotbook pace`,
    )
  }
  if (voice) printVoiceCheck(voice)
}
