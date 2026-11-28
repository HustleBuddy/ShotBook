import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  compileProject,
  confinePath,
  evaluateAudioMix,
  planSfxEvents,
  resolveScenes,
} from '@shotbook/engine'
import type { PlannedSfxEvent } from '@shotbook/shared'
import { CliError, info, ok, printSuccess, warn } from '../output.ts'
import {
  aspectToDimensions,
  loadBrandDesign,
  loadProjectConfig,
  loadSfxManifest,
  loadShots,
  loadTranscript,
  resolveHyperframesCommand,
  resolveProjectDir,
  resolveVoicePath,
  runCommand,
} from '../project.ts'

function safeSlug(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '')
  return cleaned || 'video'
}

export function buildCommand(opts: { projectDir?: string; json: boolean }): void {
  const projectDir = resolveProjectDir(opts.projectDir)
  const cfg = loadProjectConfig(projectDir)
  const { brand, found: brandFound } = loadBrandDesign(projectDir)
  const shots = loadShots(projectDir)
  const { transcript, path: transcriptPath } = loadTranscript(projectDir, cfg.transcript)
  const voiceFile = resolveVoicePath(projectDir, cfg.voice)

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
    voiceFile,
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
    scenes: Array<{ id: string; startSec: number; durationSec: number }>
  }
  const storyboardDir = join(projectDir, 'storyboard')
  const storyboardHtml = join(storyboardDir, 'index.html')

  const hf = resolveHyperframesCommand()
  let renderedStills = 0

  if (hf) {
    const projectHtmlDir = join(projectDir, 'project')
    for (const scene of manifest.scenes) {
      const stillPath = confinePath(storyboardDir, `${scene.id}.png`)
      const midSec = (scene.startSec + scene.durationSec * 0.5).toFixed(2)
      const cap = runCommand(
        hf.cmd,
        [...hf.prefixArgs, 'render', '.', '--frame', midSec, '-o', stillPath],
        projectHtmlDir,
      )
      if (cap.status === 0 && existsSync(stillPath)) renderedStills++
    }
    if (manifest.scenes.length > 0 && renderedStills === 0) {
      throw new CliError(
        'STORYBOARD_CAPTURE_FAILED',
        'HyperFrames is installed, but rendering storyboard stills produced zero images.',
        'Inspect `project/index.html` or run `hyperframes render --help` to check supported flags.',
      )
    }
  }

  if (opts.json) {
    printSuccess(
      {
        storyboardDir,
        storyboardHtml,
        renderedStills,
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

export function checkCommand(opts: {
  targetPath?: string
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
  const buildManifestPath = join(projectDir, 'project', 'shotbook-build.json')
  if (existsSync(buildManifestPath)) {
    const parsed = JSON.parse(readFileSync(buildManifestPath, 'utf8')) as {
      sfxEvents?: PlannedSfxEvent[]
    }
    sfxEvents = parsed.sfxEvents ?? []
  }

  const report = evaluateAudioMix(ff.stderr, sfxEvents, brand.audio)
  if (!report.passed) process.exitCode = 1

  if (opts.json) {
    printSuccess({ mediaFile, ...report }, true)
    return
  }

  if (report.passed) {
    ok(
      `Audio passed (${report.integratedLufs} LUFS, peak ${report.truePeakDbtp} dBTP, ${sfxEvents.length} SFX cues verified)`,
    )
  } else {
    warn(`Audio checks reported ${report.warnings.length} issue(s) on ${mediaFile}:`)
    for (const w of report.warnings) info(`  - ${w}`)
  }
}
