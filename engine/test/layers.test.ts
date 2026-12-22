import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type BrandDesign,
  type CounterInput,
  DEFAULT_BRAND,
  type SceneInput,
  type SectionInput,
  type TranscriptDocument,
} from '@shotbook/shared'
import { flattenWords, resolveScenes } from '../src/align.ts'
import { compileProject } from '../src/compiler.ts'
import { planKineticCaptions } from '../src/layers/kinetic-captions.ts'
import { lintProject } from '../src/lint.ts'
import { SHORTS_SAFE_AREA } from '../src/safe-area.ts'
import { resolveSections } from '../src/sections.ts'
import { transcriptOf } from './helpers.ts'

const SCRIPT = 'Three words here now Every frame follows your voice today Captions land on time'
const SCENES: SceneInput[] = [
  { at: 'Three words', kind: 'headline', lines: ['THREE WORDS', 'HERE NOW'], section: 'hook' },
  {
    at: 'Every frame',
    kind: 'callout',
    items: [{ text: 'Your voice', atWord: 'voice' }],
    section: 'proof',
  },
  { at: 'Captions land', kind: 'placeholder', label: 'Captions' },
]
const PLAIN: SceneInput[] = SCENES.map(({ section: _section, ...scene }) => scene)
const SECTIONS: SectionInput[] = [
  { id: 'hook', label: 'Hook', count: 1 },
  { id: 'proof', label: 'Proof', count: 2, theme: 'accent' },
]
const COUNTER: CounterInput = { label: 'Part', total: 2 }

function brandWith(
  captions: Partial<BrandDesign['captions']>,
  pace: Partial<BrandDesign['pace']> = {},
): BrandDesign {
  return {
    ...DEFAULT_BRAND,
    captions: { ...DEFAULT_BRAND.captions, ...captions },
    pace: { ...DEFAULT_BRAND.pace, ...pace },
  }
}

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function build(
  opts: {
    brand?: BrandDesign
    sections?: SectionInput[]
    counter?: CounterInput
    scenes?: SceneInput[]
    transcript?: TranscriptDocument
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'shotbook-layers-'))
  dirs.push(dir)
  const transcript = opts.transcript ?? transcriptOf(SCRIPT)
  const result = compileProject({
    projectDir: dir,
    title: 'Layers',
    width: 1080,
    height: 1920,
    fps: 30,
    brand: opts.brand ?? DEFAULT_BRAND,
    scenes: resolveScenes(opts.scenes ?? SCENES, transcript),
    sfxEvents: [],
    captionWords: flattenWords(transcript),
    ...(opts.sections ? { sections: opts.sections } : {}),
    ...(opts.counter ? { counter: opts.counter } : {}),
  })
  const read = (name: string) => readFileSync(join(result.compositionsDir, name), 'utf8')
  return {
    result,
    read,
    index: readFileSync(join(result.hyperframesDir, 'index.html'), 'utf8'),
    files: readdirSync(result.compositionsDir).sort(),
  }
}

describe('layer stack', () => {
  test('leaves projects without a profile or sections as they were', () => {
    const { files, read, index } = build({ scenes: PLAIN })
    expect(files).toEqual(['captions.html', 'scene-01.html', 'scene-02.html', 'scene-03.html'])
    expect(index).not.toContain('sb-backdrop')
    expect(read('scene-01.html')).not.toContain('sb-live')
    expect(read('scene-01.html')).not.toContain('sb-drift')
  })

  test('stacks backdrop, scenes, labels, wipes, and captions in that order', () => {
    const { files, index, read } = build({ sections: SECTIONS, counter: COUNTER })
    expect(files).toContain('sb-backdrop.html')
    expect(files).toContain('sb-chrome.html')
    expect(files).toContain('sb-wipes.html')
    const depth = (id: string) =>
      Number(new RegExp(`id="${id}"[^>]*z-index:\\s*(\\d+)`).exec(index)?.[1] ?? Number.NaN)
    const order = ['sb-backdrop', 'scene-01', 'sb-chrome', 'sb-wipes', 'captions'].map(depth)
    expect(order.every(Number.isFinite)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))

    // Letters are split up for typing, so compare the text without its tags
    const labels = read('sb-chrome.html').replace(/<[^>]+>/g, '')
    expect(labels).toContain('Hook')
    expect(labels).toContain('Proof')
    // A section repaints its scenes without touching the brand file
    expect(read('scene-02.html')).toContain(DEFAULT_BRAND.colors.accent)
  })

  test('skips layers with nothing to show', () => {
    const { files } = build({ scenes: PLAIN, brand: brandWith({}, { profile: 'standard' }) })
    expect(files).toContain('sb-backdrop.html')
    expect(files).not.toContain('sb-chrome.html')
    expect(files).not.toContain('sb-wipes.html')
  })

  test('escapes section labels and refuses scene ids used by layers', () => {
    const { read } = build({ sections: [{ id: 'hook', label: '<b>x' }, { id: 'proof' }] })
    expect(read('sb-chrome.html')).not.toContain('<b>x')
    for (const id of ['captions', 'sb-wipes', 'SB-Chrome']) {
      const scenes = [{ ...(PLAIN[0] as SceneInput), id }]
      expect(() => build({ scenes })).toThrow('Unsafe scene ID')
    }
  })

  test('records a still time inside every scene', () => {
    const { result } = build({ sections: SECTIONS })
    const manifest = JSON.parse(readFileSync(result.manifestPath, 'utf8')) as {
      profile: string
      stillSecs: Record<string, number>
      scenes: { id: string; startSec: number; endSec: number }[]
    }
    expect(manifest.profile).toBe('standard')
    for (const scene of manifest.scenes) {
      expect(manifest.stillSecs[scene.id]).toBeGreaterThanOrEqual(scene.startSec)
      expect(manifest.stillSecs[scene.id]).toBeLessThan(scene.endSec)
    }
    expect(existsSync(result.storyboardHtml)).toBe(true)
  })
})

describe('kinetic captions', () => {
  const frame = { width: 1080, height: 1920, topOffsetPx: 300 }

  function plan(brand: BrandDesign, scenes = SCENES, script = SCRIPT) {
    const transcript = transcriptOf(script)
    const resolved = resolveScenes(scenes, transcript)
    const sections = resolveSections(resolved, brand, SECTIONS)
    const end = Math.max(...resolved.map((s) => s.endSec))
    const planned = planKineticCaptions(
      flattenWords(transcript),
      resolved,
      brand,
      frame,
      sections,
      end,
    )
    if (!planned) throw new Error('Expected captions')
    return { planned, sections }
  }

  test('skips a headline that already shows every spoken word', () => {
    const { planned } = plan(brandWith({ mode: 'kinetic' }))
    const text = planned.cues.map((c) => c.text).join(' ')
    expect(text).toBe('Every frame follows your voice today Captions land on time')
  })

  test('never leaves one word alone or runs a phrase across a section', () => {
    const { planned, sections } = plan(brandWith({ mode: 'kinetic' }))
    for (const cue of planned.cues) expect(cue.words.length).toBeGreaterThan(1)
    for (const section of sections.slice(1)) {
      const crossing = planned.cues.filter(
        (c) => c.startSec < section.startSec - 0.02 && c.endSec > section.startSec,
      )
      expect(crossing).toEqual([])
    }
    planned.cues.slice(1).forEach((cue, i) => {
      expect(cue.startSec).toBeGreaterThanOrEqual(planned.cues[i]?.endSec as number)
    })
  })

  test('stays inside the app safe area and three lines tall in both positions', () => {
    const long = `${SCRIPT} extraordinarily straightforward responsibilities notwithstanding`
    for (const position of ['top', 'bottom'] as const) {
      const { planned } = plan(brandWith({ mode: 'kinetic', position }), SCENES, long)
      expect(planned.leftPx).toBeGreaterThanOrEqual(1080 * SHORTS_SAFE_AREA.left)
      expect(planned.leftPx + planned.widthPx).toBeLessThanOrEqual(1080 * SHORTS_SAFE_AREA.right)
      expect(planned.blockHeightPx).toBeLessThanOrEqual(Math.ceil(planned.fontSizePx * 1.12 * 3))
      if (position === 'top') expect(planned.topPx).toBe(300)
      else expect(planned.bottomPx).toBeGreaterThanOrEqual(1920 * (1 - SHORTS_SAFE_AREA.bottom))
    }
  })

  test('shows every caption word verbatim, timed to speech', () => {
    const { read } = build({
      brand: brandWith({ mode: 'kinetic' }, { profile: 'punchy' }),
      sections: SECTIONS,
    })
    const html = read('captions.html')
    const words = [...html.matchAll(/<span id="cap-[^"]+"[^>]*>([^<]+)<\/span>/g)].map((m) => m[1])
    expect(words.join(' ')).toBe('Every frame follows your voice today Captions land on time')
    expect(html).toContain('window.__timelines["captions"]')
  })

  test('colours words starred in a story caption', () => {
    const transcript = transcriptOf('Codes keep spare data')
    for (const word of transcript.segments[0]?.words ?? []) word.accent = word.word === 'spare'
    const { read } = build({
      brand: brandWith({ mode: 'kinetic' }, { profile: 'punchy' }),
      scenes: [{ at: 'Codes', kind: 'callout', title: 'Codes' }],
      transcript,
    })
    const accents = [...read('captions.html').matchAll(/class="sb-kin-accent"[^>]*>([^<]+)</g)]
    expect(accents.map((m) => m[1])).toEqual(['spare'])
  })
})

describe('motion lint', () => {
  function codes(
    scenes: SceneInput[],
    brand: BrandDesign,
    size = { width: 1920, height: 1080 },
  ): string[] {
    const transcript = transcriptOf(SCRIPT, 0, 0.6)
    return lintProject({
      projectDir: tmpdir(),
      resolved: resolveScenes(scenes, transcript),
      transcript,
      brand,
      ...size,
    }).issues.map((i) => i.code)
  }

  test('flags a cue word nobody says in that scene', () => {
    const scene: SceneInput = { at: 'Three', kind: 'callout' }
    const spoken = codes([{ ...scene, items: [{ text: 'Now', atWord: 'now' }] }], DEFAULT_BRAND)
    const unspoken = codes([{ ...scene, items: [{ text: 'Now', atWord: 'soon' }] }], DEFAULT_BRAND)
    expect(spoken).not.toContain('UNSPOKEN_CUE')
    expect(unspoken).toContain('UNSPOKEN_CUE')
  })

  test('only checks for flat stretches once a profile is set', () => {
    // Calm has no camera pushes, so one unbroken scene goes past its limit
    const scenes: SceneInput[] = [{ at: 'Three', kind: 'placeholder', label: 'Hold' }]
    expect(codes(scenes, DEFAULT_BRAND)).not.toContain('FLAT_STRETCH')
    expect(codes(scenes, brandWith({}, { profile: 'calm' }))).toContain('FLAT_STRETCH')
    expect(codes(scenes, brandWith({}, { profile: 'punchy' }))).not.toContain('FLAT_STRETCH')
  })

  test('accepts a long scene that says why it holds', () => {
    const calm = brandWith({}, { profile: 'calm', maxHoldSec: 1 })
    const card: SceneInput = { at: 'Three', kind: 'placeholder', label: 'Hold' }
    expect(codes([card], calm)).toContain('LONG_HOLD')
    const held = codes([{ ...card, hold: 'answer card' }], calm)
    expect(held).not.toContain('LONG_HOLD')
    expect(held).not.toContain('FLAT_STRETCH')
  })

  test('flags 9:16 captions that sit under app buttons', () => {
    const tall = { width: 1080, height: 1920 }
    const low = brandWith({ byAspect: { '9:16': { maxBottomY: 1800 } } })
    expect(codes(SCENES, low, tall)).toContain('CAPTIONS_UNDER_APP_BUTTONS')
    expect(codes(SCENES, DEFAULT_BRAND, tall)).not.toContain('CAPTIONS_UNDER_APP_BUTTONS')
    expect(codes(SCENES, low)).not.toContain('CAPTIONS_UNDER_APP_BUTTONS')
  })
})
