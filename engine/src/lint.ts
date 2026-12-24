import type {
  AssetScanReport,
  BrandDesign,
  ResolvedScene,
  SceneInput,
  SectionInput,
  StoryDocument,
  TranscriptDocument,
} from '@shotbook/shared'
import { findCueWordSec, flattenWords } from './align.ts'
import { listSfxCues } from './audio.ts'
import { resolveCaptionLayout } from './captions.ts'
import { type ClipInfoMap, lintClips, lintTakes } from './clips.ts'
import { findMediaFile } from './media.ts'
import { PACE_TARGETS } from './pace.ts'
import { lintPunchIns, longestShotSec, readPunchIns } from './punch-in.ts'
import { planSceneMotion, resolvePaceProfile, sceneMotionContext } from './scenes/plan.ts'
import { resolveSections, visualStartSec } from './sections.ts'
import { lintStory } from './story.ts'

export interface ProjectLintIssue {
  severity: 'error' | 'warning'
  code: string
  sceneId?: string
  message: string
  hint: string
}

export interface ProjectLintReport {
  passed: boolean
  errorCount: number
  warningCount: number
  issues: ProjectLintIssue[]
  warnings: string[]
}

function collectSceneMediaRefs(scene: SceneInput): string[] {
  const refs: string[] = []
  if (typeof scene.src === 'string' && scene.src.trim()) refs.push(scene.src.trim())
  if (typeof scene.left?.src === 'string' && scene.left.src.trim()) {
    refs.push(scene.left.src.trim())
  }
  if (typeof scene.right?.src === 'string' && scene.right.src.trim()) {
    refs.push(scene.right.src.trim())
  }
  if (typeof scene.pip?.src === 'string' && scene.pip.src.trim()) refs.push(scene.pip.src.trim())
  refs.push(...(scene.images ?? []))
  return refs
}

/** Find planned sounds with no file, which would otherwise be left out without a word. */
function lintMissingSounds(scenes: ResolvedScene[]): ProjectLintIssue[] {
  return scenes.flatMap((scene) =>
    (scene.sfxEvents ?? [])
      .filter((event) => !event.filePath)
      .map((event) => ({
        severity: 'warning' as const,
        code: 'MISSING_SOUND',
        sceneId: scene.id,
        message: `${scene.id} plays "${event.name}", but sfx/ has no ${event.name}.wav.`,
        hint: 'Run `shotbook sfx init` for a starter sound pack, or add the file.',
      })),
  )
}

/** Find cues that name a word nobody says in that scene, which leaves them on default timing. */
function lintUnspokenCues(scenes: ResolvedScene[]): ProjectLintIssue[] {
  return scenes.flatMap((scene) => {
    const cues = [
      ...(scene.input.items ?? []).map((item) => item.atWord),
      scene.input.highlight?.atWord,
      ...listSfxCues(scene.input.sfx).map((cue) => cue.atWord),
      ...readPunchIns(scene).map((punch) => punch.atWord),
    ].filter((cue): cue is string => typeof cue === 'string' && cue.length > 0)
    return cues
      .filter((cue) => findCueWordSec(scene.words, cue) === undefined)
      .map((cue) => ({
        severity: 'warning' as const,
        code: 'UNSPOKEN_CUE',
        sceneId: scene.id,
        message: `${scene.id} has an \`atWord\` of "${cue}", which isn't spoken in that scene.`,
        hint: 'Use a word from this scene, or start the scene earlier.',
      }))
  })
}

/** Find planned gaps with no change on screen, before spending time on a render. */
function lintFlatStretches(opts: {
  resolved: ResolvedScene[]
  brand: BrandDesign
  width: number
  height: number
  sections?: SectionInput[]
}): ProjectLintIssue[] {
  const profile = resolvePaceProfile(opts.brand, opts.sections)
  if (!profile) return []
  const limitSec = PACE_TARGETS[profile].changeGapSec
  const sections = resolveSections(opts.resolved, opts.brand, opts.sections)
  return opts.resolved.flatMap((scene, index) => {
    // Custom scenes draw their own motion, which only a render can measure
    if (scene.kind === 'custom' || scene.input.hold) return []
    const context = sceneMotionContext(opts.resolved, index, { ...opts, profile, sections })
    const changes = [...planSceneMotion(scene, context).changeSecs, context.durationSec]
    let fromSec = 0
    let gapSec = 0
    changes.slice(1).forEach((sec, i) => {
      const before = changes[i] as number
      if (sec - before <= gapSec) return
      gapSec = sec - before
      fromSec = context.startSec + before
    })
    if (gapSec <= limitSec + 0.05) return []
    return [
      {
        severity: 'warning' as const,
        code: 'FLAT_STRETCH',
        sceneId: scene.id,
        message: `${scene.id} has nothing new for ${gapSec.toFixed(1)}s from ${fromSec.toFixed(1)}s (the ${profile} limit is ${limitSec}s).`,
        hint: 'Add an item with `atWord`, or split the scene in two. If viewers need the time, say why in `hold`.',
      },
    ]
  })
}

/** Validate scene pacing, media refs, transcript gaps, and asset usage before storyboard/render. */
export function lintProject(opts: {
  projectDir: string
  resolved: ResolvedScene[]
  transcript: TranscriptDocument
  brand: BrandDesign
  assets?: AssetScanReport
  width: number
  height: number
  sections?: SectionInput[]
  story?: StoryDocument
  /** Lengths and sound of the videos in `resolved`. Without it, clips aren't checked against them. */
  clips?: ClipInfoMap
}): ProjectLintReport {
  const issues: ProjectLintIssue[] = []
  const maxHold = opts.brand.pace.maxHoldSec
  const live = resolvePaceProfile(opts.brand, opts.sections) !== undefined
  const hasScreenshots = Boolean(opts.assets?.assets.some((a) => a.kind === 'screenshot'))

  for (const [index, scene] of opts.resolved.entries()) {
    const mayHold = scene.kind === 'custom' || scene.input.hold
    const shotSec = longestShotSec(scene)
    if (shotSec > maxHold + 0.25 && !mayHold) {
      issues.push({
        severity: 'warning',
        code: 'LONG_HOLD',
        sceneId: scene.id,
        message: `${scene.id} (${scene.kind}) holds ${shotSec.toFixed(2)}s (> ${maxHold}s maxHoldSec).`,
        hint: 'Split long narration spans with a second visual beat (split, callout, or broll). If viewers need the time, say why in `hold`.',
      })
    }

    if (scene.kind === 'placeholder') {
      issues.push({
        severity: 'warning',
        code: 'PLACEHOLDER_SCENE',
        sceneId: scene.id,
        message: `${scene.id} is still a placeholder scene.`,
        hint: 'Replace placeholder scenes with real assets or recorded clips before rendering.',
      })
    }

    if (scene.kind === 'code' && hasScreenshots) {
      issues.push({
        severity: 'warning',
        code: 'CODE_CARD_WITH_SCREENSHOTS',
        sceneId: scene.id,
        message: `${scene.id} uses a synthetic code card while real product screenshots exist in assets/.`,
        hint: 'Use a real UI screenshot in split/screen unless intentionally showing exact code.',
      })
    }

    for (const src of collectSceneMediaRefs(scene.input)) {
      if (!findMediaFile(opts.projectDir, src)) {
        issues.push({
          severity: 'error',
          code: 'MISSING_MEDIA',
          sceneId: scene.id,
          message: `${scene.id} references missing media file "${src}".`,
          hint: 'Fix the path in shots.json, or add the file there.',
        })
      }
    }
    const startSec = visualStartSec(scene, index, live)
    const shown = { startSec, durationSec: scene.endSec - startSec }
    issues.push(...lintClips(scene, shown, opts.clips), ...lintPunchIns(scene))
  }

  issues.push(
    ...lintUnspokenCues(opts.resolved),
    ...lintMissingSounds(opts.resolved),
    ...lintTakes(opts.resolved, opts.clips, opts.transcript.durationSec),
    ...lintFlatStretches(opts),
  )
  if (opts.story) issues.push(...lintStory(opts.story, opts.transcript))

  const { captions } = opts.brand
  if (
    captions.enabled &&
    opts.height > opts.width &&
    !resolveCaptionLayout(opts.brand, opts.width, opts.height).insideAppSafeArea
  ) {
    issues.push({
      severity: 'warning',
      code: 'CAPTIONS_UNDER_APP_BUTTONS',
      message: 'Captions sit where TikTok, Reels, and Shorts put their own buttons and text.',
      hint: 'Lower `captions.byAspect["9:16"].maxBottomY` in brand/design.json, or remove it.',
    })
  }

  const words = flattenWords(opts.transcript)
  for (let i = 1; i < words.length; i++) {
    const prev = words[i - 1]
    const curr = words[i]
    if (!prev || !curr) continue
    const gap = curr.startSec - prev.endSec
    if (gap > 4.0) {
      issues.push({
        severity: 'warning',
        code: 'TRANSCRIPT_GAP',
        message: `Transcript has a ${gap.toFixed(2)}s gap before "${curr.word}" at ${curr.startSec.toFixed(2)}s.`,
        hint: 'Check audio/words.json for skipped speech or tighten long silences.',
      })
    }
  }

  const totalDur = opts.transcript.durationSec ?? words.at(-1)?.endSec ?? 0
  const lastEnd = words.at(-1)?.endSec ?? 0
  if (totalDur > 0 && lastEnd > 0 && totalDur - lastEnd > 5.0) {
    issues.push({
      severity: 'warning',
      code: 'TRANSCRIPT_TAIL_GAP',
      message: `Transcript ends ${(totalDur - lastEnd).toFixed(2)}s before audio finishes.`,
      hint: 'Verify the closing line wasn’t truncated during transcription.',
    })
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length
  const warningCount = issues.filter((i) => i.severity === 'warning').length
  return {
    passed: errorCount === 0,
    errorCount,
    warningCount,
    issues,
    warnings: issues.map((i) => i.message),
  }
}
