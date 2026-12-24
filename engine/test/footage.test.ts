import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type BrandDesign, DEFAULT_BRAND, type SceneInput } from '@shotbook/shared'
import { resolveScenes } from '../src/align.ts'
import type { ClipInfo } from '../src/clips.ts'
import { compileProject } from '../src/compiler.ts'
import { lintProject } from '../src/lint.ts'
import { transcriptOf } from './helpers.ts'

const dir = mkdtempSync(join(tmpdir(), 'shotbook-footage-'))
mkdirSync(join(dir, 'assets'))
for (const file of ['take.mp4', 'photo.png']) writeFileSync(join(dir, 'assets', file), 'not-real')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

// One word every 0.4 s. The voiceover is 4.32 s long
const transcript = transcriptOf('one two three four five six seven eight nine ten')
const TAKE = { src: 'assets/take.mp4', syncToVoice: true } as const
const LIVE: BrandDesign = { ...DEFAULT_BRAND, pace: { maxHoldSec: 3.5, profile: 'punchy' } }

type Scene = SceneInput & { at: string }

function build(scenes: Scene[], brand = DEFAULT_BRAND, size = { width: 1920, height: 1080 }) {
  const built = compileProject({
    ...{ projectDir: dir, title: 'Footage', ...size, fps: 30, brand },
    ...{ scenes: resolveScenes(scenes, transcript), sfxEvents: [] },
  })
  return (file: string) => {
    const path = join(built.compositionsDir, `${file}.html`)
    return existsSync(path) ? readFileSync(path, 'utf8') : ''
  }
}

function lint(scenes: Scene[], info: Partial<ClipInfo> = {}) {
  const clips = new Map([[TAKE.src, { durationSec: 4.32, hasAudio: true, ...info }]])
  return lintProject({
    ...{ projectDir: dir, resolved: resolveScenes(scenes, transcript), transcript },
    ...{ brand: DEFAULT_BRAND, width: 1920, height: 1080, clips },
  }).issues
}

const codes = (scenes: Scene[], info?: Partial<ClipInfo>) => lint(scenes, info).map((i) => i.code)

describe('syncToVoice', () => {
  test('starts the take at the moment its scene appears', () => {
    const page = build([
      { at: 'one', kind: 'broll', ...TAKE },
      { at: 'four', kind: 'split', left: TAKE, right: { title: 'Notes' } },
    ])
    expect(page('scene-01')).not.toContain('data-media-start')
    expect(page('scene-02')).toContain('data-media-start="1.2"')
  })

  test('warns once when the take was not cut with this voiceover', () => {
    const scenes: Scene[] = [
      { at: 'one', kind: 'broll', ...TAKE },
      { at: 'four', kind: 'clip', ...TAKE },
    ]
    expect(codes(scenes)).toEqual([])
    const issues = lint(scenes, { durationSec: 9 })
    expect(issues.map((i) => i.code)).toEqual(['CLIP_OUT_OF_SYNC'])
    expect(issues[0]?.hint).toContain('shotbook tighten')
  })

  test('warns when the voice would play twice', () => {
    expect(codes([{ at: 'one', kind: 'broll', ...TAKE, clipVolume: 1 }])).toContain(
      'CLIP_DOUBLES_VOICE',
    )
  })

  test('cannot be mixed with startOffsetSec', () => {
    const scene: Scene = { at: 'one', kind: 'broll', ...TAKE, startOffsetSec: 2 }
    expect(() => build([scene])).toThrow('sets both')
  })
})

describe('punchIn', () => {
  const punchIn = [
    { atWord: 'two', scale: 1.4 },
    { atWord: 'four', scale: 1 },
  ]
  const moves = (html: string) => html.match(/tl\.fromTo\([^\n]*\.sb-punch[^\n]*/g) ?? []

  test('jumps on each word, with and without a pace profile', () => {
    for (const brand of [DEFAULT_BRAND, LIVE]) {
      for (const kind of ['broll', 'clip', 'screen', 'browser'] as const) {
        const html = build([{ at: 'one', kind, ...TAKE, punchIn }], brand)('scene-01')
        const [closer, back] = moves(html)
        expect(html).toContain('<div class="sb-punch">')
        // Done 10 ms before the words at 0.4 s and 1.2 s, so their first frames are already closer
        expect(closer).toContain('"scale":1.4')
        expect(closer).toEndWith(', 0.39);')
        expect(back).toContain('{"scale":1.4,"transformOrigin":"50% 40%"}, {"scale":1,')
        expect(back).toEndWith(', 1.19);')
      }
    }
  })

  test('opens closer when it lands on the first word', () => {
    const scene: Scene = { at: 'one', kind: 'broll', ...TAKE, punchIn: { atWord: 'one' } }
    const [first] = moves(build([scene])('scene-01'))
    expect(first?.match(/"scale":1\.15/g)).toHaveLength(2)
    expect(first).not.toContain('immediateRender')
  })

  test('counts as a cut when checking how long a scene holds', () => {
    const long: Scene = { at: 'one', kind: 'broll', ...TAKE }
    expect(codes([long])).toEqual(['LONG_HOLD'])
    expect(codes([{ ...long, punchIn: { atWord: 'five' } }])).toEqual([])
  })

  test('reports words nobody says and scenes with nothing to move closer to', () => {
    const hold = 'test'
    expect(
      codes([{ at: 'one', kind: 'broll', ...TAKE, hold, punchIn: { atWord: 'zebra' } }]),
    ).toEqual(['UNSPOKEN_CUE'])
    expect(
      codes([{ at: 'one', kind: 'headline', lines: ['one'], hold, punchIn: { atWord: 'two' } }]),
    ).toEqual(['PUNCH_IN_IGNORED'])
  })

  test("explains values it can't use", () => {
    for (const bad of [{ scale: 0.5 }, { scale: 9 }, { x: 40 }, { atWord: '' }]) {
      const scene: Scene = {
        ...{ at: 'one', kind: 'broll', ...TAKE },
        punchIn: { atWord: 'two', ...bad },
      }
      expect(() => build([scene])).toThrow('The `punchIn` in scene-01')
    }
  })
})

describe('pip', () => {
  const card = (at: string, pip?: SceneInput['pip']): Scene => ({
    ...{ at, kind: 'headline', lines: [at] },
    ...(pip ? { pip } : {}),
  })
  const videos = (html: string) => html.match(/<video[^>]*>/g) ?? []
  const box = (html: string) => html.match(/class="sb-pip [^"]*" style="([^"]*)"/)?.[1]

  test('plays one video through neighbouring scenes instead of restarting it', () => {
    const page = build([card('one'), card('three', TAKE), card('five', TAKE), card('eight')])
    const [video, ...others] = videos(page('sb-pip'))
    expect(others).toEqual([])
    expect(video).toContain('data-start="0.8" data-duration="2" data-media-start="0.8"')
  })

  test('starts a new video when the clip jumps or its look changes', () => {
    const restarted = { src: TAKE.src }
    expect(videos(build([card('one', restarted), card('five', restarted)])('sb-pip'))).toHaveLength(
      2,
    )
    const round = { ...TAKE, shape: 'circle' } as const
    expect(videos(build([card('one', TAKE), card('five', round)])('sb-pip'))).toHaveLength(2)
  })

  test('sits above captions on wide frames and below the words on tall ones', () => {
    const scenes = [card('one', TAKE)]
    expect(box(build(scenes)('sb-pip'))).toMatch(
      /^bottom:2\d\dpx;right:59px;width:346px;height:260px$/,
    )
    const tall = box(build(scenes, DEFAULT_BRAND, { width: 1080, height: 1920 })('sb-pip'))
    expect(Number(tall?.match(/^top:(\d+)px/)?.[1])).toBeGreaterThan(1248)
    expect(tall).toContain('right:300px;width:346px;height:461px')
  })

  test('leaves projects without one as they were', () => {
    build([card('one', TAKE)])
    const page = build([card('one')])
    expect(page('sb-pip')).toBe('')
  })

  test('checks its video and settings', () => {
    expect(codes([card('one', { src: 'assets/gone.mp4' })])).toContain('MISSING_MEDIA')
    expect(() => build([card('one', { src: 'assets/photo.png' })])).toThrow('needs a video')
    expect(() => build([card('one', { ...TAKE, size: 5 })])).toThrow('`size` of 5')
    const middle = { ...TAKE, corner: 'middle' } as unknown as SceneInput['pip']
    expect(() => build([card('one', middle)])).toThrow('unknown `corner`')
  })
})
