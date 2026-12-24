import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_BRAND, type SceneInput } from '@shotbook/shared'
import { STAGE_RUNTIME_JS } from '../src/custom/stage-runtime.ts'
import {
  type CustomSceneMeasurement,
  compileProject,
  evaluateCustomScenes,
  measureVoiceLevels,
  resolveScenes,
} from '../src/index.ts'
import { voicedStory } from './helpers.ts'

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

const TRANSCRIPT = voicedStory(['hook', 'It is torn', 'it still scans'], ['why', 'Spare data'])

const CUE = {
  ...{ name: 'pop', triggerSec: 0, startAtSec: 0, peakOffsetSec: 0 },
  ...{ align: 'onset' as const, volume: 0.25 },
}

function build(scenes: SceneInput[], opts: { profile?: 'punchy' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'shotbook-custom-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'scenes'))
  writeFileSync(join(dir, 'scenes', 'why.js'), 'export function draw() {}')
  writeFileSync(join(dir, 'scenes', '.env'), 'SECRET=1')
  const result = compileProject({
    projectDir: dir,
    title: 'Custom',
    width: 1080,
    height: 1920,
    fps: 30,
    brand: { ...DEFAULT_BRAND, pace: { ...DEFAULT_BRAND.pace, ...opts } },
    scenes: resolveScenes(scenes, TRANSCRIPT),
    sfxEvents: [{ ...CUE, id: 'scan', triggerSec: 1.4 }, CUE],
    lines: TRANSCRIPT.lines,
    voiceLevels: Array.from({ length: 100 }, (_, i) => i / 100),
  })
  const html = (id: string) => readFileSync(join(result.compositionsDir, `${id}.html`), 'utf8')
  const data = (id: string) => {
    const json = new RegExp(`id="${id}-data">(.*?)</script>`).exec(html(id))?.[1]
    return JSON.parse(json ?? 'null')
  }
  return { result, html, data, mediaDir: join(result.hyperframesDir, 'media') }
}

describe('custom scenes', () => {
  test('get their timing, values, and voice loudness beside normal scenes', () => {
    const { data, html, mediaDir } = build([
      { line: 'hook', kind: 'headline', title: 'Torn' },
      { line: 'why', kind: 'custom', src: 'scenes/why.js', params: { note: '</script><b>' } },
    ])
    expect(html('scene-01')).toContain('sb-stage')
    const scene = data('scene-02')
    expect(scene.scene).toEqual({ id: 'scene-02', start: 2, end: 3, duration: 1 })
    expect(scene.params.note).toBe('</script><b>')
    expect(scene.lines[0].parts[1]).toEqual({ start: 1, end: 2 })
    expect(scene.cues).toEqual({ scan: 1.4 })
    expect(scene.levels).toMatchObject({ perSec: 30, from: 60 })
    expect(scene.levels.values[0]).toBe(0.6)
    expect(existsSync(join(mediaDir, 'scenes', 'why.js'))).toBe(true)
    expect(existsSync(join(mediaDir, 'scenes', '.env'))).toBe(false)
  })

  test('work with a motion profile', () => {
    const { data } = build([{ line: 'hook', kind: 'custom', src: 'scenes/why.js' }], {
      profile: 'punchy',
    })
    expect(data('scene-01').scene.start).toBe(0)
  })

  test.each([
    undefined,
    'why.js',
    'scenes/../brand/x.js',
    'https://example.com/x.js',
    'scenes/x.png',
  ])('refuse %p as their code', (src) => {
    expect(() => build([{ line: 'hook', kind: 'custom', src }])).toThrow(/scenes\/ folder/)
  })
})

describe('drawing helpers', () => {
  const data = {
    width: 1080,
    height: 1920,
    scene: { id: 's', start: 0, end: 3, duration: 3 },
    params: {},
    colors: {},
    fonts: {},
    lines: [
      {
        id: 'a',
        speaker: 'ravi',
        start: 0,
        end: 1,
        parts: [
          { start: 0, end: 0.4 },
          { start: 0.4, end: 1 },
        ],
      },
      { id: 'b', speaker: 'asha', start: 1.2, end: 2, parts: [{ start: 1.2, end: 2 }] },
    ],
    cues: { scan: 1.4 },
    levels: { perSec: 30, from: 0, values: Array.from({ length: 100 }, () => 1) },
  }
  const load = async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shotbook-stage-'))
    dirs.push(dir)
    writeFileSync(join(dir, 'stage.mjs'), STAGE_RUNTIME_JS)
    const { createApi } = await import(join(dir, 'stage.mjs'))
    return createApi({}, data)
  }

  test('answer from the current time only', async () => {
    const { api, at } = await load()
    expect([api.start('a'), api.start('a', 1), api.end('b')]).toEqual([0, 0.4, 2])
    expect(api.cue('scan')).toBe(1.4)
    at(0.5)
    expect([api.speaker(), api.mouth('ravi'), api.mouth('asha')]).toEqual(['ravi', 1, 0])
    at(1.1)
    expect([api.speaker(), api.mouth('ravi')]).toEqual([null, 0])
    at(1.5)
    expect(api.mouth('asha')).toBe(1)
    expect(api.random('star 1')).toBe(api.random('star 1'))
    expect(api.random('star 1')).not.toBe(api.random('star 2'))
    expect(api.random(3)).toBeWithin(0, 1)
  })

  test('explain wrong names', async () => {
    const { api } = await load()
    expect(() => api.start('c')).toThrow('no story line called "c". Known: a, b')
    expect(() => api.start('a', 5)).toThrow('no part 5')
    expect(() => api.mouth('bob')).toThrow('Known: ravi, asha')
    expect(() => api.cue('boom')).toThrow('no sound called "boom". Known: scan')
    expect(() => api.image('x.png')).toThrow('Known: none')
  })
})

describe('custom scene check', () => {
  const frame = { width: 1080, height: 1920, captionBottomPx: 0 }
  const box = (left: number, top: number, right: number, bottom: number, extra = {}) => ({
    ...{ text: 'Spare data', left, top, right, bottom, alpha: 1, sizePx: 60 },
    ...extra,
  })
  const scene = (text: ReturnType<typeof box>, seconds = 1, rest = {}): CustomSceneMeasurement => ({
    id: 'scene-02',
    src: 'scenes/why.js',
    frames: Array.from({ length: seconds * 10 }, (_, i) => ({ t: 5 + i / 10, text: [text] })),
    repeatable: true,
    ...rest,
  })
  const codes = (measured: CustomSceneMeasurement, in_ = frame) =>
    evaluateCustomScenes([measured], in_).map((i) => i.code)

  test('reports text past the edge or under app buttons, with when and how far', () => {
    const [cut] = evaluateCustomScenes([scene(box(500, 800, 1200, 880))], frame)
    expect(cut).toMatchObject({ code: 'TEXT_CUT_OFF', severity: 'warning', sceneId: 'scene-02' })
    expect(cut?.message).toContain('from 5.0s to 5.9s (120px past the right edge)')
    expect(codes(scene(box(300, 1500, 800, 1580)))).toEqual(['TEXT_UNDER_APP_BUTTONS'])
    expect(codes(scene(box(300, 100, 800, 180)))).toEqual(['TEXT_UNDER_APP_BUTTONS'])
    expect(codes(scene(box(300, 800, 800, 880)))).toEqual([])
  })

  test('allows lower text when the brand does, and has no app buttons on wide video', () => {
    const low = scene(box(300, 1300, 800, 1380))
    expect(codes(low, { ...frame, captionBottomPx: 1420 })).toEqual([])
    expect(codes(low, { ...frame, width: 1920, height: 1440 })).toEqual([])
  })

  test('ignores entrances, faint or tiny texture, and text parked off screen', () => {
    expect(codes(scene(box(500, 800, 1200, 880), 0.2))).toEqual([])
    expect(codes(scene(box(500, 800, 1200, 880, { alpha: 0.1 })))).toEqual([])
    expect(codes(scene(box(500, 800, 1200, 880, { sizePx: 9 })))).toEqual([])
    expect(codes(scene(box(1100, 800, 1500, 880)))).toEqual([])
  })

  test('reports crashes, frames that change, and empty scenes', () => {
    const ok = box(300, 800, 800, 880)
    const error = { t: 6.5, message: 'x is not defined', stack: 'at draw (http://h/why.js:12:3)' }
    const [crash] = evaluateCustomScenes([scene(ok, 1, { error })], frame)
    expect(crash).toMatchObject({ code: 'CUSTOM_SCENE_CRASHED', severity: 'error' })
    expect(crash?.message).toContain('scenes/why.js line 12 stopped at 6.50s')
    expect(codes(scene(ok, 1, { repeatable: false }))).toEqual(['CUSTOM_SCENE_NOT_REPEATABLE'])
    expect(codes(scene(ok, 1, { impure: ['Math.random()'] }))).toEqual([
      'CUSTOM_SCENE_NOT_REPEATABLE',
    ])
    expect(codes(scene(ok, 1, { empty: true }))).toEqual(['CUSTOM_SCENE_EMPTY'])
  })
})

test('voice loudness runs from silent to loud, whatever the recording level', () => {
  const samples = new Int16Array(12_000)
  for (let i = 6000; i < samples.length; i++) samples[i] = i % 2 ? 900 : -900
  const levels = measureVoiceLevels(samples, 12_000)
  expect(levels).toHaveLength(30)
  expect([levels[3], levels[25]]).toEqual([0, 1])
  expect(measureVoiceLevels(new Int16Array(800), 12_000)).toEqual([0, 0])
})
