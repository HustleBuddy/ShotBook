import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  evaluatePace,
  flattenWords,
  isPaceProfile,
  PACE_FPS,
  PACE_WIDTH,
  PaceAnalyzer,
  type PaceMeasurement,
} from '@shotbook/engine'
import type {
  BrandDesign,
  PaceCheck,
  PaceReport,
  ResolvedScene,
  TranscriptWord,
} from '@shotbook/shared'
import { CliError, c, info, ok, printSuccess, warn } from '../output.ts'
import {
  loadBrandDesign,
  loadProjectConfig,
  loadTranscript,
  probeVideoInfo,
  resolveProjectDir,
} from '../project.ts'

/** Find the newest numbered MP4 in `renders/`. */
export function latestRender(projectDir: string): string | undefined {
  const rendersDir = join(projectDir, 'renders')
  if (!existsSync(rendersDir)) return undefined
  const newest = readdirSync(rendersDir)
    .filter((f) => f.toLowerCase().endsWith('.mp4'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .at(-1)
  return newest ? join(rendersDir, newest) : undefined
}

/** Stream small grayscale frames out of FFmpeg and measure them one by one. */
function measurePace(file: string, width: number, height: number): Promise<PaceMeasurement> {
  const h = Math.max(2, Math.round((PACE_WIDTH * height) / width / 2) * 2)
  const frameBytes = PACE_WIDTH * h
  const analyzer = new PaceAnalyzer(PACE_WIDTH, h)
  return new Promise((done, fail) => {
    const child = spawn(
      'ffmpeg',
      [
        ...['-v', 'error', '-i', file, '-an'],
        ...['-vf', `fps=${PACE_FPS},scale=${PACE_WIDTH}:${h},format=gray`],
        ...['-f', 'rawvideo', '-'],
      ],
      { windowsHide: true },
    )
    let pending: Buffer = Buffer.alloc(0)
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => {
      pending = pending.length > 0 ? Buffer.concat([pending, chunk]) : chunk
      let offset = 0
      while (pending.length - offset >= frameBytes) {
        analyzer.push(pending.subarray(offset, offset + frameBytes))
        offset += frameBytes
      }
      pending = pending.subarray(offset)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', (err) => fail(err))
    child.on('close', (code) => {
      const measured = analyzer.finish()
      if (code === 0 && measured.motion.length > 1) done(measured)
      else fail(new Error(stderr.trim() || 'FFmpeg returned no video frames.'))
    })
  })
}

/** Load the words and scenes behind a render, but only when the file came from this project's build. */
function loadBuildContext(
  projectDir: string,
  durationSec: number,
): { words?: TranscriptWord[]; scenes?: ResolvedScene[] } {
  const manifestPath = join(projectDir, 'project', 'shotbook-build.json')
  if (!existsSync(manifestPath)) return {}
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    totalDurationSec?: number
    scenes?: ResolvedScene[]
  }
  if (Math.abs((manifest.totalDurationSec ?? 0) - durationSec) > 0.5) return {}
  try {
    const { transcript } = loadTranscript(projectDir, loadProjectConfig(projectDir).transcript)
    return { words: flattenWords(transcript), scenes: manifest.scenes }
  } catch {
    return { scenes: manifest.scenes }
  }
}

/** Score one video's motion against the brand's pace profile, or an explicit one. */
export async function scoreVideoPace(opts: {
  file: string
  projectDir: string
  brand: BrandDesign
  profile?: PaceReport['profile']
}): Promise<PaceReport> {
  const video = probeVideoInfo(opts.file)
  if (!video.hasVideo || !video.width || !video.height) {
    throw new CliError(
      'NO_VIDEO_STREAM',
      `${opts.file} has no video to score.`,
      'Pass a rendered MP4, for example `shotbook pace renders/video.mp4`.',
    )
  }
  let measured: PaceMeasurement
  try {
    measured = await measurePace(opts.file, video.width, video.height)
  } catch (err) {
    throw new CliError(
      'FFMPEG_PACE_FAILED',
      `FFmpeg couldn't read frames from ${opts.file}.`,
      err instanceof Error ? err.message : 'Verify FFmpeg with `shotbook doctor`.',
    )
  }
  return evaluatePace(measured, {
    profile: opts.profile ?? opts.brand.pace.profile ?? 'standard',
    ...loadBuildContext(opts.projectDir, measured.durationSec),
  })
}

export function describePaceCheck(pc: PaceCheck): string {
  const show = (n: number) =>
    pc.id === 'stillShare' ? `${Math.round(n * 100)}%` : `${n}${pc.unit}`
  const actual = pc.value === null ? 'never' : show(pc.value)
  return `${pc.label}: ${actual} (${pc.direction === 'min' ? 'at least' : 'at most'} ${show(pc.target)})`
}

export async function paceCommand(opts: {
  targetPath?: string
  profile?: string
  projectDir?: string
  json: boolean
}): Promise<void> {
  if (opts.profile !== undefined && !isPaceProfile(opts.profile)) {
    throw new CliError(
      'INVALID_FLAG',
      `Unknown --profile value "${opts.profile}".`,
      'Use calm, standard, or punchy.',
    )
  }
  const projectDir = resolveProjectDir(opts.projectDir)
  const { brand } = loadBrandDesign(projectDir)
  const mediaFile = opts.targetPath
    ? resolve(projectDir, opts.targetPath)
    : latestRender(projectDir)
  if (!mediaFile || !existsSync(mediaFile)) {
    throw new CliError(
      'NO_MEDIA_TO_CHECK',
      'No rendered MP4 found to score.',
      'Run `shotbook render --quality draft` first, or pass a video: `shotbook pace renders/video.mp4`.',
    )
  }

  const report = await scoreVideoPace({ file: mediaFile, projectDir, brand, profile: opts.profile })
  if (!report.passed) process.exitCode = 1
  if (opts.json) {
    printSuccess({ mediaFile, ...report }, true)
    return
  }

  const headline = `Pace ${report.score}/100 on the ${report.profile} profile`
  if (report.passed) ok(headline)
  else warn(headline)
  for (const pc of report.checks) {
    info(`  ${pc.passed ? c.green('✓') : c.red('✗')} ${describePaceCheck(pc)}`)
  }
  for (const hold of report.holds) {
    info(
      `  Held on purpose: ${hold.reason} (${hold.sceneId}, ${hold.startSec.toFixed(1)}-${hold.endSec.toFixed(1)}s), longest wait ${hold.longestWaitSec}s`,
    )
  }
  if (report.weakMoments.length > 0) {
    info('\n  Weak moments')
    for (const m of report.weakMoments) {
      const said = m.words ? ` "${m.words}"` : ''
      const where = m.sceneId ? ` (${m.sceneId})` : ''
      info(`  ${m.startSec.toFixed(1)}-${m.endSec.toFixed(1)}s${said}${where}: ${m.suggestion}`)
    }
  }
}
