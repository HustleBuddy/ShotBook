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
  /** Plays in step with the voiceover, so `startOffsetSec` is the scene's own start time. */
  synced: boolean
}

const FULL_MEDIA_KINDS: ReadonlySet<SceneKind> = new Set(['screen', 'browser', 'clip', 'broll'])
const TWO_SIDED_KINDS: ReadonlySet<SceneKind> = new Set(['split', 'comparison'])

/** The loudest gain HyperFrames accepts, about +12 dB. */
const MAX_CLIP_VOLUME = 3.98
/** Short enough not to hear, long enough to stop a click where the sound is cut. */
const CLIP_FADE_SEC = 0.02
/** A frame or two short is invisible, and FFprobe rounds durations. */
const END_TOLERANCE_SEC = 0.1
/** A take this much longer or shorter than the voiceover was not cut with it. */
const SYNC_TOLERANCE_SEC = 0.25
const CLIP_SETTINGS = ['startOffsetSec', 'clipVolume', 'syncToVoice'] as const

/** Whether a scene kind shows one picture or video on its own. */
export function showsFullMedia(kind: SceneKind): boolean {
  return FULL_MEDIA_KINDS.has(kind)
}

/** Read the video fields of a scene, one side of a split, or a `pip`. */
export function readClip(fields: object, where: string, sceneStartSec = 0): Clip {
  const { src, startOffsetSec, clipVolume, syncToVoice } = fields as Record<string, unknown>
  if (syncToVoice !== undefined && typeof syncToVoice !== 'boolean') {
    throw new AlignError(
      'INVALID_CLIP',
      `${where} has a \`syncToVoice\` of ${JSON.stringify(syncToVoice)}, which can't be used.`,
      'Use true or false.',
    )
  }
  if (syncToVoice && startOffsetSec !== undefined) {
    throw new AlignError(
      'INVALID_CLIP',
      `${where} sets both \`syncToVoice\` and \`startOffsetSec\`.`,
      'Keep `syncToVoice` for the take your voiceover came from, or `startOffsetSec` for any other clip.',
    )
  }
  const offsetSec = readNumber(startOffsetSec, 'startOffsetSec', where, {
    max: Number.MAX_VALUE,
    hint: 'Use the number of seconds to skip at the start of the video, such as 12.5.',
  })
  return {
    src: typeof src === 'string' ? src.trim() : '',
    startOffsetSec: syncToVoice ? sceneStartSec : offsetSec,
    synced: syncToVoice === true,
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
export function listClips(
  input: SceneInput,
  id: string,
  sceneStartSec = 0,
): Array<Clip & { where: string }> {
  return mediaFields(input, id)
    .filter((slot) => slot.shown)
    .map(({ fields, where }) => ({ ...readClip(fields, where, sceneStartSec), where }))
    .filter((clip) => VIDEO_EXT_RE.test(clip.src))
}

function mediaFields(input: SceneInput, id: string) {
  const sides = TWO_SIDED_KINDS.has(input.kind)
  return [
    { where: id, fields: input as object, shown: FULL_MEDIA_KINDS.has(input.kind) },
    { where: `${id} (left)`, fields: input.left ?? {}, shown: sides },
    { where: `${id} (right)`, fields: input.right ?? {}, shown: sides },
    { where: `${id} (pip)`, fields: input.pip ?? {}, shown: input.pip !== undefined },
  ]
}

/** Write the `<video>` tag for a clip. Without `clipVolume` it stays silent. */
export function renderClipVideo(opts: {
  id: string
  className?: string
  /** Path to the staged file, relative to the scene's page. */
  file: string
  /** When it appears, in the page's own time. */
  startSec?: number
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
  return `<video id="${escapeHtml(opts.id)}"${className} src="${escapeHtml(opts.file)}" ${sound} playsinline data-start="${opts.startSec ?? 0}" data-duration="${opts.durationSec}"${trim}></video>`
}

/** Find clips that run out, have no sound to play, or have settings that do nothing. */
export function lintClips(
  scene: ResolvedScene,
  /** When the scene is on screen, which can be earlier than its first word. */
  shown: { startSec: number; durationSec: number },
  infos: ClipInfoMap | undefined,
): ProjectLintIssue[] {
  const issues = listClips(scene.input, scene.id, shown.startSec).flatMap((clip) => {
    const info = infos?.get(clip.src)
    return info ? lintClip(scene.id, clip, shown.durationSec, info) : []
  })
  for (const { where, fields, shown: isShown } of mediaFields(scene.input, scene.id)) {
    const clip = readClip(fields, where)
    const unused = CLIP_SETTINGS.filter((field) => field in fields)
    if (unused.length === 0 || (isShown && VIDEO_EXT_RE.test(clip.src))) continue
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
  if (clip.synced) {
    // `lintTakes` checks its length against the whole voiceover
    if (clip.volume > 0) {
      issues.push({
        severity: 'warning',
        code: 'CLIP_DOUBLES_VOICE',
        sceneId,
        message: `${clip.where} sets \`clipVolume\` on the take the voiceover came from, so the voice plays twice.`,
        hint: 'Remove `clipVolume`. The voiceover already carries this sound.',
      })
    }
    return issues
  }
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

/** Find takes that don't match the voiceover they should be in step with. One warning per video. */
export function lintTakes(
  scenes: ResolvedScene[],
  infos: ClipInfoMap | undefined,
  voiceSec: number | undefined,
): ProjectLintIssue[] {
  const takes = new Set(
    scenes.flatMap((scene) =>
      listClips(scene.input, scene.id)
        .filter((clip) => clip.synced)
        .map((clip) => clip.src),
    ),
  )
  return [...takes].flatMap((src) => {
    const takeSec = infos?.get(src)?.durationSec
    if (!takeSec || !voiceSec || Math.abs(takeSec - voiceSec) <= SYNC_TOLERANCE_SEC) return []
    return [
      {
        severity: 'warning' as const,
        code: 'CLIP_OUT_OF_SYNC',
        message: `${src} is ${takeSec.toFixed(1)}s long, but the voiceover it plays in step with is ${voiceSec.toFixed(1)}s. Lips won't match the words.`,
        hint: 'Run `shotbook tighten` on the original take, and use the `_tight.mp4` it writes.',
      },
    ]
  })
}
