import type { BrandDesign, ResolvedScene, SectionInput, SectionWipe } from '@shotbook/shared'
import { AlignError } from './align.ts'
import { roundMs } from './html.ts'
import { themeBrand } from './palette.ts'

/** How long a wipe takes to cover the frame. Short sections get half their length at most. */
const WIPE_SEC = 0.4
const MIN_WIPE_SEC = 0.15

/** A run of neighbouring scenes that share one background, label, and count. */
export interface ResolvedSection {
  id: string
  label?: string
  count?: number
  wipe: SectionWipe
  /** Seconds before `startSec` when the wipe begins. 0 for a plain cut. */
  wipeSec: number
  startSec: number
  endSec: number
  /** The brand recoloured for this section. */
  brand: BrandDesign
  sceneIds: string[]
}

/**
 * When a scene appears. The first one takes frame 0, which is the video's thumbnail. Without a
 * motion profile it only does so when speech starts right away, as it always has.
 */
export function visualStartSec(scene: ResolvedScene, index: number, live: boolean): number {
  return index === 0 && (live || scene.startSec <= 0.35) ? 0 : scene.startSec
}

/** Group scenes into sections. Without any `sections`, the whole video is one in the brand's theme. */
export function resolveSections(
  scenes: ResolvedScene[],
  brand: BrandDesign,
  inputs: SectionInput[] = [],
): ResolvedSection[] {
  const byId = new Map(inputs.map((s) => [s.id, s]))
  if (byId.size !== inputs.length) {
    throw new AlignError(
      'DUPLICATE_SECTION_ID',
      'Two sections in shots.json share the same `id`.',
      'Give every section its own `id`.',
    )
  }

  for (const section of inputs) {
    checkChoice('theme', section.theme, ['light', 'dark', 'accent'], `Section "${section.id}"`)
    checkChoice('wipe', section.wipe, ['halftone', 'slide', 'cut'], `Section "${section.id}"`)
  }

  const out: ResolvedSection[] = []
  let currentId = inputs[0]?.id
  scenes.forEach((scene, index) => {
    const wantedId = scene.input.section
    checkChoice('exit', scene.input.exit, ['rise', 'slide', 'fade', 'toss', 'cut'], scene.id)
    if (wantedId !== undefined && !byId.has(wantedId)) {
      throw new AlignError(
        'UNKNOWN_SECTION',
        `Scene ${scene.id} uses section "${wantedId}", which isn't in \`sections\`.`,
        inputs.length > 0
          ? `Use one of: ${inputs.map((s) => s.id).join(', ')}.`
          : 'Add a `sections` list to shots.json, or remove `section` from the scene.',
      )
    }
    currentId = wantedId ?? currentId
    const open = out.at(-1)
    if (open && open.id === (currentId ?? 'main')) {
      open.endSec = scene.endSec
      open.sceneIds.push(scene.id)
      return
    }

    const input = currentId === undefined ? undefined : byId.get(currentId)
    const sectionBrand = themeBrand(brand, input?.theme)
    const sameColour = open?.brand.colors.background === sectionBrand.colors.background
    const startSec = visualStartSec(scene, index, true)
    if (open) open.endSec = startSec
    const wipe = !open || sameColour ? 'cut' : (input?.wipe ?? 'halftone')
    const lastSceneSec = open ? startSec - (scenes[index - 1]?.startSec ?? 0) : 0
    const wipeSec = roundMs(Math.min(WIPE_SEC, lastSceneSec * 0.5))
    const wipes = wipe !== 'cut' && wipeSec >= MIN_WIPE_SEC
    out.push({
      id: currentId ?? 'main',
      ...(input?.label ? { label: input.label } : {}),
      ...(typeof input?.count === 'number' ? { count: input.count } : {}),
      wipe: wipes ? wipe : 'cut',
      wipeSec: wipes ? wipeSec : 0,
      startSec,
      endSec: scene.endSec,
      brand: sectionBrand,
      sceneIds: [scene.id],
    })
  })
  return out
}

/** Reject a setting that isn't one of the values it can take. */
export function checkChoice(field: string, value: unknown, choices: string[], where: string): void {
  if (value === undefined || choices.includes(value as string)) return
  throw new AlignError(
    'INVALID_CHOICE',
    `${where} has an unknown \`${field}\`: ${JSON.stringify(value)}.`,
    `Use one of: ${choices.join(', ')}.`,
  )
}
