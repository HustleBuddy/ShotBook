import type { ResolvedScene, SceneInput, SceneKind } from '@shotbook/shared'
import { AlignError } from './align.ts'
import { monoGain } from './audio.ts'
import { escapeHtml, roundMs, VIDEO_EXT_RE } from './html.ts'
import type { ProjectLintIssue } from './lint.ts'

/** What FFprobe found in a video file. */
export interface ClipInfo {
  durationSec?: number
  hasAudio: boolean
  audioChannels?: number
}

/** Facts about each video, by its path as written in shots.json. */
export type ClipInfoMap = ReadonlyMap<string, ClipInfo>

/** Which part of a video to show, and how loud its own sound is. */
export interface Clip {
  src: string
  startOffsetSec: number
  volume: number
}

const FULL_MEDIA_KINDS: ReadonlySet<SceneKind> = new Set(['screen', 'browser', 'clip', 'broll'])
const TWO_SIDED_KINDS: ReadonlySet<SceneKind> = new Set(['split', 'comparison'])

/** The loudest gain HyperFrames accepts, about +12 dB. */
const MAX_CLIP_VOLUME = 3.98
/** Short enough not to hear, long enough to stop a click where the sound is cut. */
const CLIP_FADE_SEC = 0.02
/** A frame or two short is invisible, and FFprobe rounds durations. */
const END_TOLERANCE_SEC = 0.1

/** Read the video fields of a scene, or of one side of a split. */
export function readClip(fields: object, where: string): Clip {
  const { src, startOffsetSec, clipVolume } = fields as Record<string, unknown>
  return {
    src: typeof src === 'string' ? src.trim() : '',
    startOffsetSec: readNumber(startOffsetSec, 'startOffsetSec', where, {
      max: Number.MAX_VALUE,
      hint: 'Use the number of seconds to skip at the start of the video, such as 12.5.',
    }),
    volume: readNumber(clipVolume, 'clipVolume', where, {
      max: MAX_CLIP_VOLUME,
      hint: `Use 0 for silent, 1 for the recorded level, and up to ${MAX_CLIP_VOLUME} to boost a quiet clip.`,
    }),
  }
}

function readNumber(
  value: unknown,
  field: string,
  where: string,
  rule: { max: number; hint: string },
): number {
  if (value === undefined) return 0
  if (typeof value === 'number' && value >= 0 && value <= rule.max) return value
  throw new AlignError(
    'INVALID_CLIP',
    `${where} has a \`${field}\` of ${JSON.stringify(value)}, which can't be used.`,
    rule.hint,
  )
}

/** List the videos a scene shows. */
export function listClips(input: SceneInput, id: string): Array<Clip & { where: string }> {
  return mediaFields(input, id)
    .filter((slot) => slot.shown)
    .map(({ fields, where }) => ({ ...readClip(fields, where), where }))
    .filter((clip) => VIDEO_EXT_RE.test(clip.src))
}

function mediaFields(input: SceneInput, id: string) {
  const sides = TWO_SIDED_KINDS.has(input.kind)
  return [
    { where: id, fields: input as object, shown: FULL_MEDIA_KINDS.has(input.kind) },
    { where: `${id} (left)`, fields: input.left ?? {}, shown: sides },
    { where: `${id} (right)`, fields: input.right ?? {}, shown: sides },
  ]
}

/** Write the `<video>` tag for a clip. Without `clipVolume` it stays silent. */
export function renderClipVideo(opts: {
  id: string
  className?: string
  /** Path to the staged file, relative to the scene's page. */
  file: string
  durationSec: number
  clip: Clip
  info?: ClipInfo
}): string {
  const { clip, info } = opts
  const volume = roundMs(clip.volume * monoGain(info?.audioChannels))
  const sound =
    volume > 0 && info?.hasAudio !== false
      ? `data-has-audio="true" data-volume="${volume}" data-fade-in="${CLIP_FADE_SEC}" data-fade-out="${CLIP_FADE_SEC}"`
      : 'muted'
  const trim = clip.startOffsetSec > 0 ? ` data-media-start="${roundMs(clip.startOffsetSec)}"` : ''
  const className = opts.className ? ` class="${opts.className}"` : ''
  return `<video id="${escapeHtml(opts.id)}"${className} src="${escapeHtml(opts.file)}" ${sound} playsinline data-start="0" data-duration="${opts.durationSec}"${trim}></video>`
}

/** Find clips that run out, have no sound to play, or have settings that do nothing. */
export function lintClips(
  scene: ResolvedScene,
  shownSec: number,
  infos: ClipInfoMap | undefined,
): ProjectLintIssue[] {
  const issues = listClips(scene.input, scene.id).flatMap((clip) => {
    const info = infos?.get(clip.src)
    return info ? lintClip(scene.id, clip, shownSec, info) : []
  })
  for (const { where, fields, shown } of mediaFields(scene.input, scene.id)) {
    const clip = readClip(fields, where)
    const unused = ['startOffsetSec', 'clipVolume'].filter((field) => field in fields)
    if (unused.length === 0 || (shown && VIDEO_EXT_RE.test(clip.src))) continue
    issues.push({
      severity: 'warning',
      code: 'CLIP_SETTING_IGNORED',
      sceneId: scene.id,
      message: `${where} sets \`${unused.join('` and `')}\`, but shows no video there.`,
      hint: 'Point `src` at an .mp4, .webm, or .mov in a clip, broll, screen, browser, split, or comparison scene.',
    })
  }
  return issues
}

function lintClip(
  sceneId: string,
  clip: Clip & { where: string },
  shownSec: number,
  info: ClipInfo,
): ProjectLintIssue[] {
  const issues: ProjectLintIssue[] = []
  const leftSec = (info.durationSec ?? Number.POSITIVE_INFINITY) - clip.startOffsetSec
  if (leftSec <= 0) {
    issues.push({
      severity: 'error',
      code: 'CLIP_STARTS_PAST_END',
      sceneId,
      message: `${clip.where} starts ${clip.src} at ${clip.startOffsetSec}s, but it is only ${info.durationSec?.toFixed(1)}s long.`,
      hint: 'Lower `startOffsetSec`.',
    })
  } else if (leftSec < shownSec - END_TOLERANCE_SEC) {
    issues.push({
      severity: 'warning',
      code: 'CLIP_TOO_SHORT',
      sceneId,
      message: `${clip.where} shows ${clip.src} for ${shownSec.toFixed(1)}s, but only ${leftSec.toFixed(1)}s is left. It then freezes on its last frame.`,
      hint: 'Lower `startOffsetSec`, use a longer clip, or start the next scene sooner.',
    })
  }
  if (clip.volume > 0 && !info.hasAudio) {
    issues.push({
      severity: 'warning',
      code: 'CLIP_HAS_NO_SOUND',
      sceneId,
      message: `${clip.where} sets \`clipVolume\`, but ${clip.src} has no sound.`,
      hint: 'Remove `clipVolume`, or export the clip again with its sound.',
    })
  }
  return issues
}
