import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_BRAND, type SceneInput } from '@shotbook/shared'
import { resolveScenes } from '../src/align.ts'
import type { ClipInfo } from '../src/clips.ts'
import { compileProject } from '../src/compiler.ts'
import { lintProject } from '../src/lint.ts'
import { transcriptOf } from './helpers.ts'

const dir = mkdtempSync(join(tmpdir(), 'shotbook-clips-'))
mkdirSync(join(dir, 'assets'))
for (const file of ['take.mp4', 'silent.mp4', 'photo.png']) {
  writeFileSync(join(dir, 'assets', file), 'not-real-media')
}
afterAll(() => rmSync(dir, { recursive: true, force: true }))

// Scenes start at 0 s and 2 s, and the transcript ends at 4.32 s
const transcript = transcriptOf('one two three four five six seven eight nine ten')
const TAKE = 'assets/take.mp4'

function clips(info: Partial<ClipInfo> = {}) {
  return new Map<string, ClipInfo>([
    [TAKE, { durationSec: 20, hasAudio: true, audioChannels: 2, ...info }],
    ['assets/silent.mp4', { durationSec: 20, hasAudio: false }],
  ])
}

function resolve(scene: Omit<SceneInput, 'at'>) {
  return resolveScenes(
    [
      { at: 'one', kind: 'headline', lines: ['one'] },
      { at: 'six', ...scene },
    ],
    transcript,
  )
}

/** Build a project whose second scene is `scene`, and return that scene's `<video>` tags. */
function videoTags(scene: Omit<SceneInput, 'at'>, info?: Partial<ClipInfo>): string[] {
  const built = compileProject({
    ...{ projectDir: dir, title: 'Clips', width: 1920, height: 1080, fps: 30 },
    ...{ brand: DEFAULT_BRAND, scenes: resolve(scene), sfxEvents: [], clips: clips(info) },
  })
  const html = readFileSync(join(built.compositionsDir, 'scene-02.html'), 'utf8')
  return html.match(/<video[^>]*>/g) ?? []
}

function lint(scene: Omit<SceneInput, 'at'>, infos = clips()) {
  const report = lintProject({
    ...{ projectDir: dir, resolved: resolve(scene), transcript, brand: DEFAULT_BRAND },
    ...{ width: 1920, height: 1080, clips: infos },
  })
  return report.issues.filter((issue) => issue.code.startsWith('CLIP'))
}

describe('clips', () => {
  test('plays from the start and silently by default', () => {
    const [video] = videoTags({ kind: 'broll', src: TAKE })
    expect(video).toContain(' muted ')
    expect(video).not.toContain('data-media-start')
    expect(video).not.toContain('data-has-audio')
  })

  test('starts partway in and plays its own sound, in every scene kind that shows video', () => {
    for (const kind of ['clip', 'broll', 'screen', 'browser'] as const) {
      const [video] = videoTags({ kind, src: TAKE, startOffsetSec: 12.5, clipVolume: 0.8 })
      expect(video).toContain('data-media-start="12.5"')
      expect(video).toContain('data-has-audio="true" data-volume="0.8"')
      expect(video).not.toContain('muted')
    }
  })

  test('trims each side of a split on its own', () => {
    const [left, right] = videoTags({
      kind: 'split',
      left: { src: TAKE, startOffsetSec: 3 },
      right: { src: TAKE, startOffsetSec: 7, clipVolume: 1 },
    })
    expect(left).toContain('data-media-start="3"')
    expect(left).toContain(' muted ')
    expect(right).toContain('data-media-start="7"')
    expect(right).toContain('data-volume="1"')
  })

  test('lowers mono clips by 3 dB, because HyperFrames plays them louder', () => {
    const scene = { kind: 'clip', src: TAKE, clipVolume: 1 } as const
    expect(videoTags(scene, { audioChannels: 1 })[0]).toContain('data-volume="0.707"')
  })

  test('stays silent when the file has no sound, and says so', () => {
    const scene = { kind: 'clip', src: 'assets/silent.mp4', clipVolume: 1 } as const
    expect(videoTags(scene)[0]).toContain(' muted ')
    expect(lint(scene).map((i) => i.code)).toEqual(['CLIP_HAS_NO_SOUND'])
  })

  test('reports clips that run out before the scene ends', () => {
    expect(lint({ kind: 'clip', src: TAKE, startOffsetSec: 17 })).toEqual([])
    const [short] = lint({ kind: 'clip', src: TAKE, startOffsetSec: 19 })
    expect(short).toMatchObject({ code: 'CLIP_TOO_SHORT', severity: 'warning' })
    expect(short?.message).toContain('only 1.0s is left')
    const [past] = lint({ kind: 'split', right: { src: TAKE, startOffsetSec: 20 } })
    expect(past).toMatchObject({ code: 'CLIP_STARTS_PAST_END', severity: 'error' })
    expect(past?.message).toContain('scene-02 (right)')
  })

  test('warns when a clip setting has no video to act on', () => {
    const ignored: Array<Omit<SceneInput, 'at'>> = [
      { kind: 'broll', src: 'assets/photo.png', startOffsetSec: 2 },
      { kind: 'headline', lines: ['six'], src: TAKE, clipVolume: 1 },
      { kind: 'clip', src: TAKE, left: { src: TAKE, startOffsetSec: 2 } },
    ]
    for (const scene of ignored) {
      expect(lint(scene).map((i) => i.code)).toEqual(['CLIP_SETTING_IGNORED'])
    }
  })

  test("explains values it can't use", () => {
    const bad = [{ startOffsetSec: -1 }, { startOffsetSec: '3' }, { clipVolume: 80 }]
    for (const fields of bad) {
      const scene = { kind: 'clip', src: TAKE, ...fields } as unknown as SceneInput
      expect(() => lint(scene)).toThrow("which can't be used")
    }
  })

  test('leaves clips alone when their files could not be read', () => {
    const scene = { kind: 'clip', src: TAKE, startOffsetSec: 99, clipVolume: 1 } as const
    expect(lint(scene, new Map())).toEqual([])
  })
})
