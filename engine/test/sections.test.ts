import { describe, expect, test } from 'bun:test'
import {
  type BrandDesign,
  DEFAULT_BRAND,
  type SceneInput,
  type SectionInput,
} from '@shotbook/shared'
import { AlignError, resolveScenes } from '../src/align.ts'
import { computeContrastRatio } from '../src/brand.ts'
import { themeBrand } from '../src/palette.ts'
import { resolveSections } from '../src/sections.ts'
import { transcriptOf } from './helpers.ts'

const SCRIPT = 'one two three four five six seven eight nine ten'

function sectionsFor(scenes: SceneInput[], inputs?: SectionInput[], brand = DEFAULT_BRAND) {
  return resolveSections(resolveScenes(scenes, transcriptOf(SCRIPT)), brand, inputs)
}

function codeOf(run: () => unknown): string | undefined {
  try {
    run()
  } catch (err) {
    return err instanceof AlignError ? err.code : String(err)
  }
  return undefined
}

describe('sections', () => {
  test('treats a video without sections as one, in the brand colours', () => {
    const sections = sectionsFor([
      { at: 'one', kind: 'headline' },
      { at: 'five', kind: 'headline' },
    ])
    expect(sections).toHaveLength(1)
    expect(sections[0]?.brand).toBe(DEFAULT_BRAND)
    expect(sections[0]?.sceneIds).toEqual(['scene-01', 'scene-02'])
    expect(sections[0]?.wipeSec).toBe(0)
  })

  test('carries a section forward until a scene names the next one', () => {
    const sections = sectionsFor(
      [
        { at: 'one', kind: 'headline' },
        { at: 'three', kind: 'headline' },
        { at: 'five', kind: 'headline', section: 'proof' },
        { at: 'eight', kind: 'headline' },
      ],
      [{ id: 'hook' }, { id: 'proof', theme: 'accent', label: 'Proof', count: 2 }],
    )
    expect(sections.map((s) => [s.id, s.sceneIds])).toEqual([
      ['hook', ['scene-01', 'scene-02']],
      ['proof', ['scene-03', 'scene-04']],
    ])
    expect(sections[0]?.endSec).toBe(sections[1]?.startSec as number)
    expect(sections[1]).toMatchObject({ label: 'Proof', count: 2, wipe: 'halftone', wipeSec: 0.4 })
  })

  test('only wipes when the background changes and the scene before is long enough', () => {
    const scenes: SceneInput[] = [
      { at: 'one', kind: 'headline', section: 'a' },
      { at: 'five', kind: 'headline', section: 'b' },
    ]
    expect(sectionsFor(scenes, [{ id: 'a' }, { id: 'b' }])[1]?.wipe).toBe('cut')
    const slide = [{ id: 'a' }, { id: 'b', theme: 'accent', wipe: 'slide' }] as SectionInput[]
    expect(sectionsFor(scenes, slide)[1]?.wipe).toBe('slide')

    // The scene before is 0.2s long, so a wipe would hide all of it
    const quick = resolveSections(
      resolveScenes(scenes, transcriptOf(SCRIPT, 0, 0.05)),
      DEFAULT_BRAND,
      slide,
    )
    expect(quick[1]).toMatchObject({ wipe: 'cut', wipeSec: 0 })
  })

  test('explains unknown, repeated, and misspelled section settings', () => {
    const scene: SceneInput = { at: 'one', kind: 'headline' }
    expect(codeOf(() => sectionsFor([{ ...scene, section: 'x' }], [{ id: 'a' }]))).toBe(
      'UNKNOWN_SECTION',
    )
    expect(codeOf(() => sectionsFor([scene], [{ id: 'a' }, { id: 'a' }]))).toBe(
      'DUPLICATE_SECTION_ID',
    )
    const bad = (value: object) => value as never
    expect(codeOf(() => sectionsFor([scene], [bad({ id: 'a', theme: 'neon' })]))).toBe(
      'INVALID_CHOICE',
    )
    expect(codeOf(() => sectionsFor([scene], [bad({ id: 'a', wipe: 'star' })]))).toBe(
      'INVALID_CHOICE',
    )
    expect(codeOf(() => sectionsFor([bad({ ...scene, exit: 'spin' })]))).toBe('INVALID_CHOICE')
  })
})

describe('section themes', () => {
  const brandWith = (colors: Partial<BrandDesign['colors']>): BrandDesign => ({
    ...DEFAULT_BRAND,
    theme: undefined,
    colors: { ...DEFAULT_BRAND.colors, ...colors },
  })
  const brands: Record<string, BrandDesign> = {
    default: DEFAULT_BRAND,
    light: brandWith({ background: '#FFFFFF', text: '#101010', accent: '#2563EB' }),
    pale: brandWith({ background: '#0B0B0F', text: '#FFFFFF', accent: '#FDE68A' }),
    midtone: brandWith({ background: '#111111', text: '#EEEEEE', accent: '#808080' }),
  }

  for (const [name, brand] of Object.entries(brands)) {
    for (const theme of ['light', 'dark', 'accent'] as const) {
      test(`${theme} section stays readable for the ${name} brand`, () => {
        const { colors } = themeBrand(brand, theme)
        const contrast = (color: string) => computeContrastRatio(color, colors.background) ?? 0
        expect(contrast(colors.text)).toBeGreaterThanOrEqual(4.5)
        if (themeBrand(brand, theme) === brand) return
        expect(contrast(colors.muted)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(colors.secondaryAccent)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(colors.accent)).toBeGreaterThanOrEqual(3)
      })
    }
  }

  test('uses the brand accent itself as the accent background', () => {
    const themed = themeBrand(DEFAULT_BRAND, 'accent')
    expect(themed.colors.background).toBe(DEFAULT_BRAND.colors.accent)
    expect(themed.fonts).toBe(DEFAULT_BRAND.fonts)
  })
})
