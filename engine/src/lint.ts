import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type {
  AssetScanReport,
  BrandDesign,
  ResolvedScene,
  SceneInput,
  TranscriptDocument,
} from '@shotbook/shared'
import { flattenWords } from './align.ts'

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

function resolveMediaExists(projectDir: string, rawSrc: string): boolean {
  const normalized = rawSrc.trim().replaceAll('\\', '/')
  if (!normalized || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalized) || normalized.startsWith('//')) {
    return false
  }
  if (normalized.startsWith('../assets/')) {
    const parentAssets = resolve(dirname(resolve(projectDir)), 'assets')
    return existsSync(resolve(parentAssets, normalized.slice('../assets/'.length)))
  }
  return existsSync(resolve(projectDir, normalized))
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
  return refs
}

/** Validate scene pacing, media refs, transcript gaps, and asset usage before storyboard/render. */
export function lintProject(opts: {
  projectDir: string
  resolved: ResolvedScene[]
  transcript: TranscriptDocument
  brand: BrandDesign
  assets?: AssetScanReport
}): ProjectLintReport {
  const issues: ProjectLintIssue[] = []
  const maxHold = opts.brand.pace.maxHoldSec
  const hasScreenshots = Boolean(opts.assets?.assets.some((a) => a.kind === 'screenshot'))

  for (const scene of opts.resolved) {
    if (scene.durationSec > maxHold + 0.25) {
      issues.push({
        severity: 'warning',
        code: 'LONG_HOLD',
        sceneId: scene.id,
        message: `${scene.id} (${scene.kind}) holds ${scene.durationSec.toFixed(2)}s (> ${maxHold}s maxHoldSec).`,
        hint: 'Split long narration spans with a second visual beat (split, callout, or broll).',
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
      if (!resolveMediaExists(opts.projectDir, src)) {
        issues.push({
          severity: 'error',
          code: 'MISSING_MEDIA',
          sceneId: scene.id,
          message: `${scene.id} references missing media file "${src}".`,
          hint: 'Fix the path in shots.json or place the asset inside assets/.',
        })
      }
    }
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
