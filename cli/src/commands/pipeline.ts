import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  analyzeRgb24Frame,
  compileProject,
  computeSampleTimestamps,
  computeSpeechMusicHeadroomDb,
  confinePath,
  evaluateAudioMix,
  evaluateFrameAudit,
  flattenWords,
  planSfxEvents,
  resolveScenes,
  writeStoryboardHtml,
} from '@shotbook/engine'
import type { FrameAuditReport, FrameAuditSample, PlannedSfxEvent } from '@shotbook/shared'
import { CliError, info, ok, printSuccess, warn } from '../output.ts'
import {
  aspectToDimensions,
  loadBrandDesign,
  loadProjectConfig,
  loadSfxManifest,
  loadShots,
  loadTranscript,
  probeAudioInfo,
  probeMediaDurationSec,
  probeVideoInfo,
  resolveHyperframesCommand,
  resolveMusicPath,
  resolveProjectDir,
  resolveVoicePath,
  runBinaryCommand,
  runCommand,
} from '../project.ts'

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

export function buildCommand(opts: { projectDir?: string; json: boolean }): void {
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
  const sfxEvents = planSfxEvents(resolved, sfxManifest)
  const dims = aspectToDimensions(cfg.aspectRatio)

  const compiled = compileProject({
    projectDir,
    title: shots.title ?? cfg.name,
    width: shots.width ?? dims.width,
    height: shots.height ?? dims.height,
    fps: shots.fps ?? cfg.fps,
    brand,
    scenes: resolved,
    sfxEvents,
    captionWords: flattenWords(transcript),
    voiceFile,
    voiceDurationSec,
    voiceChannels: voiceInfo.channels,
    music: musicConfig,
  })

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
  }

  if (opts.json) {
    printSuccess(payload, true)
    return
  }

  if (!brandFound) {
    warn('No brand/design.json found; building with neutral default tokens')
  }
  ok(
    `Matched ${resolved.length} scenes (${compiled.totalDurationSec.toFixed(1)} s) and built HyperFrames project`,
  )
  info(`\n  Storyboard preview: ${compiled.storyboardHtml}`)
  info('  Next: shotbook storyboard')
}

export function storyboardCommand(opts: { projectDir?: string; json: boolean }): void {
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
    scenes: Array<{
      id: string
      kind: string
      at: string
      startSec: number
      endSec: number
      durationSec: number
      sfxEvent?: { name: string; align: string }
    }>
  }
  const storyboardDir = join(projectDir, 'storyboard')
  mkdirSync(storyboardDir, { recursive: true })

  const hf = resolveHyperframesCommand()
  let renderedStills = 0
  let contactSheet: string | undefined

  if (hf && manifest.scenes.length > 0) {
    const projectHtmlDir = join(projectDir, 'project')
    const snapshotTmpDir = join(storyboardDir, '.hf-snapshots')
    rmSync(snapshotTmpDir, { recursive: true, force: true })

    // Remove previous scene stills so removed shots never linger in storyboard/
    for (const entry of readdirSync(storyboardDir)) {
      if (entry.toLowerCase().endsWith('.png')) {
        rmSync(join(storyboardDir, entry), { force: true })
      }
    }

    const usedTimes = new Set<string>()
    const maxAtSec = Math.max(0, round3(manifest.totalDurationSec - 0.02))
    const captureTimes = manifest.scenes.map((scene) => {
      let t = round3(Math.min(maxAtSec, Math.max(0, scene.startSec + scene.durationSec * 0.5)))
      while (usedTimes.has(t.toFixed(3))) {
        t = round3(Math.min(maxAtSec, t + 0.002))
        if (usedTimes.has(t.toFixed(3))) break
      }
      usedTimes.add(t.toFixed(3))
      return String(t)
    })

    const cap = runCommand(
      hf.cmd,
      [
        ...hf.prefixArgs,
        'snapshot',
        '.',
        `--at=${captureTimes.join(',')}`,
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

      manifest.scenes.forEach((scene, idx) => {
        const srcFrame = framePaths[idx]
        if (!srcFrame || !existsSync(srcFrame)) return
        const stillPath = confinePath(storyboardDir, `${scene.id}.png`)
        renameSync(srcFrame, stillPath)
        if (existsSync(stillPath)) renderedStills++
      })

      const sheetSrc = parsed?.contactSheets?.[0]
      if (sheetSrc && existsSync(sheetSrc)) {
        const sheetDst = join(storyboardDir, 'contact-sheet.jpg')
        copyFileSync(sheetSrc, sheetDst)
        contactSheet = sheetDst
      }
    } finally {
      try {
        rmSync(snapshotTmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      } catch {
        // Ignore transient Windows handle locks on temp snapshot folder
      }
    }

    if (cap.status !== 0 || renderedStills === 0) {
      throw new CliError(
        'STORYBOARD_CAPTURE_FAILED',
        'HyperFrames is installed, but capturing storyboard stills failed.',
        cap.stderr.trim() ||
          cap.stdout.trim() ||
          'Inspect `project/index.html` or run `hyperframes check` inside `project/`.',
      )
    }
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
        ...(contactSheet ? { contactSheet } : {}),
        hyperframesAvailable: Boolean(hf),
      },
      true,
    )
    return
  }

  if (renderedStills > 0) {
    ok(`Rendered ${renderedStills} storyboard PNG stills into ${storyboardDir}`)
  } else {
    ok(`Prepared interactive storyboard sheet at ${storyboardHtml}`)
    warn(
      'HyperFrames CLI not detected for PNG frame capture; open storyboard/index.html or run `shotbook doctor`',
    )
  }
  info('\n  Next: review the storyboard, then run `shotbook render`')
}

export function renderCommand(opts: {
  outPath?: string
  projectDir?: string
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

  const res = runCommand(hf.cmd, [...hf.prefixArgs, 'render', '.', '-o', outMp4], hfDir)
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

function sampleRenderFrames(opts: {
  mediaFile: string
  projectDir: string
  videoWidth: number
  videoHeight: number
  durationSec: number
  scenes?: Array<{ startSec: number; endSec: number; durationSec: number }>
  saveFrames?: boolean
}): FrameAuditSample[] {
  const timestamps = computeSampleTimestamps(opts.durationSec, opts.scenes)
  if (timestamps.length === 0) return []

  const sampleW = opts.videoWidth >= opts.videoHeight ? 160 : 90
  const sampleH = Math.max(16, Math.round((sampleW * opts.videoHeight) / opts.videoWidth) & ~1)
  const samples: FrameAuditSample[] = []
  const qcDir = opts.saveFrames ? join(opts.projectDir, 'renders', 'qc') : null
  if (qcDir) mkdirSync(qcDir, { recursive: true })

  for (let i = 0; i < timestamps.length; i++) {
    const t = timestamps[i]
    if (t === undefined) continue
    const rawRes = runBinaryCommand('ffmpeg', [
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
    ])
    if (rawRes.status === 0 && rawRes.stdout.byteLength >= sampleW * sampleH * 3) {
      samples.push(analyzeRgb24Frame(new Uint8Array(rawRes.stdout), sampleW, sampleH, t))
    }

    if (qcDir) {
      const pngPath = join(qcDir, `sample-${String(i + 1).padStart(2, '0')}-${t.toFixed(2)}s.png`)
      runCommand('ffmpeg', [
        '-y',
        '-v',
        'error',
        '-ss',
        String(t),
        '-i',
        opts.mediaFile,
        '-frames:v',
        '1',
        pngPath,
      ])
    }
  }
  return samples
}

export function checkCommand(opts: {
  targetPath?: string
  saveFrames?: boolean
  projectDir?: string
  json: boolean
}): void {
  const projectDir = resolveProjectDir(opts.projectDir)
  const { brand } = loadBrandDesign(projectDir)

  let mediaFile = opts.targetPath ? resolve(projectDir, opts.targetPath) : undefined
  if (!mediaFile) {
    const rendersDir = join(projectDir, 'renders')
    if (existsSync(rendersDir)) {
      const mp4s = readdirSync(rendersDir)
        .filter((f) => f.toLowerCase().endsWith('.mp4'))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      if (mp4s.length > 0) mediaFile = join(rendersDir, mp4s.at(-1) as string)
    }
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
      const voiceMean = probeMeanVolumeDbfs(voicePath)
      const musicMean = probeMeanVolumeDbfs(musicPath)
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
  if (videoInfo.hasVideo && videoInfo.width && videoInfo.height && videoInfo.durationSec) {
    const samples = sampleRenderFrames({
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
  }

  const allWarnings = [...audioReport.warnings, ...(frameAudit?.warnings ?? [])]
  const passed = audioReport.passed && (frameAudit ? frameAudit.passed : true)
  if (!passed) process.exitCode = 1

  if (opts.json) {
    printSuccess(
      {
        mediaFile,
        ...audioReport,
        passed,
        warnings: allWarnings,
        ...(frameAudit ? { frameAudit } : {}),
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
}
