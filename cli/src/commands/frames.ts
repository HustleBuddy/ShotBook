import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  compileProject,
  type ProjectLintIssue,
  planSfxEvents,
  resolveScenes,
} from '@shotbook/engine'
import type { ResolvedScene, ShotsDocument } from '@shotbook/shared'
import { CliError, info, ok, printSuccess, warn } from '../output.ts'
import {
  aspectToDimensions,
  loadBrandDesign,
  loadProjectConfig,
  loadSfxManifest,
  loadShots,
  loadTranscript,
  resolveHyperframesCommand,
  resolveHyperframesGsapPath,
  resolveProjectDir,
} from '../project.ts'
import { checkCustomScenes } from '../scene-check.ts'
import { snapshotFrames } from '../snapshot.ts'

const MAX_FRAMES = 300
/** Covers are drawn this far into a short scene, so entrances have finished. */
const COVER_SCENE_SEC = 3
const COVER_AT_SEC = 1.5

type Hyperframes = NonNullable<ReturnType<typeof resolveHyperframesCommand>>

/** Save stills of the built video at exact times, or draw its cover. */
export async function framesCommand(opts: {
  at?: string
  every?: string
  cover: boolean
  projectDir?: string
  json: boolean
}): Promise<void> {
  if (opts.at === undefined && opts.every === undefined && !opts.cover) {
    throw new CliError(
      'MISSING_FLAG',
      'Say which frames you want.',
      'Use `--at 1.2,8.4`, `--every 1`, or `--cover`.',
    )
  }
  const projectDir = resolveProjectDir(opts.projectDir)
  const hf = resolveHyperframesCommand()
  if (!hf) {
    throw new CliError(
      'NO_HYPERFRAMES',
      "HyperFrames isn't installed, so Shotbook can't draw frames.",
      'Install HyperFrames (npm i -g hyperframes) and verify with `shotbook doctor`.',
    )
  }

  const stills =
    opts.at !== undefined || opts.every !== undefined
      ? captureStills(hf, projectDir, opts)
      : undefined
  const cover = opts.cover ? await drawCover(hf, projectDir) : undefined
  if (cover?.issues.some((issue) => issue.severity === 'error')) process.exitCode = 1

  if (opts.json) {
    printSuccess(
      {
        projectDir,
        ...(stills ?? {}),
        ...(cover ? { cover: cover.file, coverIssues: cover.issues } : {}),
      },
      true,
    )
    return
  }
  if (stills) {
    ok(`Saved ${stills.frames.length} frame${stills.frames.length === 1 ? '' : 's'}`)
    for (const path of stills.contactSheets) info(`  Contact sheet: ${path}`)
    if (stills.contactSheets.length === 0) for (const f of stills.frames) info(`  ${f.path}`)
  }
  if (cover) {
    for (const issue of cover.issues) warn(`${issue.message} ${issue.hint}`)
    ok(`Drew the cover -> ${cover.file}`)
  }
}

function captureStills(
  hf: Hyperframes,
  projectDir: string,
  opts: { at?: string; every?: string },
): {
  framesDir: string
  frames: Array<{ timeSec: number; path: string }>
  contactSheets: string[]
} {
  const buildDir = join(projectDir, 'project')
  const manifestPath = join(buildDir, 'shotbook-build.json')
  if (!existsSync(manifestPath)) {
    throw new CliError(
      'NOT_BUILT',
      'Project has not been compiled yet.',
      'Run `shotbook build` first.',
    )
  }
  const { totalDurationSec } = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    totalDurationSec: number
  }
  const times = listFrameTimes(totalDurationSec, opts)
  const framesDir = join(projectDir, 'renders', 'frames')
  mkdirSync(framesDir, { recursive: true })
  for (const name of readdirSync(framesDir)) {
    if (/^(?:frame-.+\.png|contact-sheet.*\.jpg)$/.test(name)) rmSync(join(framesDir, name))
  }
  const shot = snapshotFrames(hf, buildDir, times.map(String), framesDir)
  if (!shot.ok || shot.framePaths.length !== times.length) {
    throw new CliError(
      'FRAME_CAPTURE_FAILED',
      "HyperFrames couldn't save every frame.",
      shot.output || 'Run `shotbook build` again, then retry.',
    )
  }
  return {
    framesDir,
    frames: times.map((timeSec, i) => ({ timeSec, path: shot.framePaths[i] as string })),
    // One frame needs no sheet
    contactSheets: times.length > 1 ? shot.contactSheets : [],
  }
}

/** Combine `--at` and `--every` into sorted times inside the video. */
export function listFrameTimes(
  durationSec: number,
  opts: { at?: string; every?: string },
): number[] {
  const round = (sec: number) => Math.round(sec * 1000) / 1000
  const times = (opts.at ?? '')
    .split(',')
    .filter((part) => part.trim() !== '')
    .map((part) => {
      const sec = Number(part)
      if (!(sec >= 0 && sec <= durationSec)) {
        throw new CliError(
          'INVALID_FLAG',
          `"${part.trim()}" isn't a time in this ${durationSec.toFixed(1)}s video.`,
          'Pass seconds separated by commas, such as `--at 1.2,8.4`.',
        )
      }
      return sec
    })
  if (opts.every !== undefined) {
    const step = Number(opts.every)
    if (!(step > 0) || durationSec / step > MAX_FRAMES) {
      throw new CliError(
        'INVALID_FLAG',
        `\`--every ${opts.every}\` doesn't work for a ${durationSec.toFixed(1)}s video.`,
        `Pass seconds between frames, such as \`--every 1\`. The limit is ${MAX_FRAMES} frames.`,
      )
    }
    for (let i = 0; i * step < durationSec; i++) times.push(i * step)
  }
  if (times.length === 0) {
    throw new CliError(
      'INVALID_FLAG',
      '`--at` has no times.',
      'Pass seconds separated by commas, such as `--at 1.2,8.4`.',
    )
  }
  // The very last instant has no frame
  const last = round(Math.max(0, durationSec - 0.02))
  return [...new Set(times.map((sec) => Math.min(last, round(sec))))].sort((a, b) => a - b)
}

/** Draw the `cover` entry of shots.json as its own one-scene project, so it never joins the video. */
async function drawCover(
  hf: Hyperframes,
  projectDir: string,
): Promise<{ file: string; issues: ProjectLintIssue[] }> {
  const shots = loadShots(projectDir)
  if (!shots.cover) {
    throw new CliError(
      'NO_COVER',
      'shots.json has no `cover`.',
      'Add one next to `scenes`: "cover": { "kind": "headline", "title": "Why it still scans" }.',
    )
  }
  const cfg = loadProjectConfig(projectDir)
  const { brand } = loadBrandDesign(projectDir)
  const { transcript } = loadTranscript(projectDir, cfg.transcript)
  const dims = aspectToDimensions(cfg.aspectRatio)
  const width = shots.width ?? dims.width
  const height = shots.height ?? dims.height
  const scene: ResolvedScene = {
    ...{ index: 0, id: 'cover', kind: shots.cover.kind, at: '', wordIndex: 0, words: [] },
    ...{ startSec: 0, endSec: COVER_SCENE_SEC, durationSec: COVER_SCENE_SEC },
    input: shots.cover,
  }
  // Shared drawing code may read the video's sound cues, so pass their times without their files
  const cues = planSfxEvents(
    resolveScenes(shots.scenes, transcript),
    loadSfxManifest(projectDir),
    undefined,
    transcript.lines,
  ).map(({ filePath: _filePath, ...event }) => event)

  const buildDir = join(projectDir, 'renders', '.cover')
  const compiled = compileProject({
    ...{ projectDir, buildDir, title: 'Cover', width, height, fps: cfg.fps },
    brand: { ...brand, captions: { ...brand.captions, enabled: false } },
    scenes: [scene],
    sfxEvents: cues,
    gsapPath: resolveHyperframesGsapPath(),
    sections: coverSection(shots),
    lines: transcript.lines,
  })
  const issues = await checkCustomScenes({
    buildDir,
    sceneIds: scene.kind === 'custom' ? [scene.id] : [],
    ...{ brand, width, height },
  })
  const manifest = JSON.parse(readFileSync(compiled.manifestPath, 'utf8')) as {
    stillSecs?: Record<string, number>
  }
  const stillDir = join(buildDir, 'still')
  const at = manifest.stillSecs?.[scene.id] ?? COVER_AT_SEC
  const shot = snapshotFrames(hf, buildDir, [String(at)], stillDir)
  const drawn = shot.framePaths[0]
  if (!shot.ok || !drawn) {
    throw new CliError(
      'COVER_FAILED',
      "HyperFrames couldn't draw the cover.",
      shot.output || 'Check the `cover` entry in shots.json.',
    )
  }
  const file = join(projectDir, 'renders', 'cover.png')
  copyFileSync(drawn, file)
  return {
    file,
    // Apps put no buttons over a cover
    issues: issues.filter((issue) => issue.code !== 'TEXT_UNDER_APP_BUTTONS'),
  }
}

/** Use a section's colours on the cover without its label or counter. */
function coverSection({ cover, sections }: ShotsDocument): ShotsDocument['sections'] {
  if (!cover?.section) return undefined
  return sections
    ?.filter((section) => section.id === cover.section)
    .map(({ id, theme }) => ({ id, theme }))
}
