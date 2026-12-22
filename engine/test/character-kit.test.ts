import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { STAGE_RUNTIME_JS } from '../src/custom/stage-runtime.ts'

const KIT = resolve(import.meta.dirname, '../../starters/story-reel/scenes/kit.js')
const HAIR = ['short', 'bun', 'curly', 'long', 'none']
const MOODS = ['calm', 'happy', 'surprised', 'worried', 'sad', 'thinking']
const POSES = ['rest', 'point', 'shrug', 'cheer', 'think', 'hold']

const dir = mkdtempSync(join(tmpdir(), 'shotbook-kit-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

// biome-ignore lint/suspicious/noExplicitAny: the kit is plain JavaScript that runs in a browser
let kit: any
// biome-ignore lint/suspicious/noExplicitAny: same for the runtime
let runtime: any
beforeAll(async () => {
  writeFileSync(join(dir, 'stage.mjs'), STAGE_RUNTIME_JS)
  runtime = await import(pathToFileURL(join(dir, 'stage.mjs')).href)
  kit = await import(pathToFileURL(KIT).href)
})

/** A stand-in canvas that writes down every call and colour. */
function recorder() {
  const calls: string[] = []
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, name: string) {
      if (name in target) return target[name]
      return (...args: unknown[]) => {
        calls.push(`${name}(${args.map((a) => (typeof a === 'number' ? a.toFixed(3) : a)).join()})`)
        return { width: 100 }
      }
    },
    set(target, name: string, value) {
      target[name] = value
      calls.push(`${name}=${value}`)
      return true
    },
  })
  ctx.globalAlpha = 1
  return { ctx, calls }
}

/** Ravi talks from 0 to 2 s and gets louder after 1 s. Asha never talks at the same time. */
function drawPerson(t: number, options: Record<string, unknown> = {}) {
  const { ctx, calls } = recorder()
  const line = (id: string, speaker: string, start: number, end: number) => {
    return { id, speaker, start, end, parts: [{ start, end }] }
  }
  const { api, at } = runtime.createApi(ctx, {
    ...{ width: 1080, height: 1920, params: {}, fonts: {}, colors: {}, cues: {} },
    scene: { id: 'scene-01', start: 0, end: 20 },
    lines: [line('a', 'ravi', 0, 2), line('b', 'asha', 2, 3)],
    levels: { perSec: 10, from: 0, values: Array.from({ length: 30 }, (_, i) => (i < 10 ? 0 : 1)) },
  })
  at(t)
  kit.person(api, t, { speaker: 'ravi', x: 500, y: 1000, ...options })
  return calls
}

describe('character kit', () => {
  test('draws every mood, pose, and hairstyle, each one different', () => {
    const style = kit.LOOKS.ravi
    const looks = [
      ...MOODS.map((mood) => drawPerson(0.2, { mood })),
      ...POSES.slice(1).map((pose) => drawPerson(0.2, { pose })),
      ...HAIR.slice(1).map((hair) => drawPerson(0.2, { style: { ...style, hair } })),
      drawPerson(0.2, { style: { ...style, glasses: true } }),
    ]
    expect(new Set(looks.map((calls) => calls.join())).size).toBe(looks.length)
  })

  test('draws the same picture for the same time, in any order', () => {
    const options = {
      mood: [
        [0, 'calm'],
        [1, 'surprised'],
      ],
    }
    const first = drawPerson(1.1, options)
    drawPerson(7, options)
    expect(drawPerson(1.1, options)).toEqual(first)
    expect(drawPerson(1.9, options)).toEqual(drawPerson(1.9, { mood: 'surprised' }))
  })

  test('opens the mouth with that voice only', () => {
    const mouth = (t: number, speaker: string) =>
      drawPerson(t, { speaker, style: kit.LOOKS.ravi, mood: 'calm' }).includes('fillStyle=#6B1E2E')
    expect(mouth(0.5, 'ravi')).toBe(false)
    expect(mouth(1.5, 'ravi')).toBe(true)
    expect(mouth(1.5, 'asha')).toBe(false)
    expect(mouth(2.5, 'asha')).toBe(true)
  })

  test('blinks now and then, not in step with other people', () => {
    const closedAt = (speaker: string) =>
      Array.from({ length: 600 }, (_, i) => i / 50).filter(
        (t) => !drawPerson(t, { speaker }).includes('fillStyle=#FFFFFF'),
      )
    const [ravi, asha] = [closedAt('ravi'), closedAt('asha')]
    for (const times of [ravi, asha]) {
      expect(times.length).toBeGreaterThan(4)
      expect(times.length).toBeLessThan(60)
    }
    expect(ravi).not.toEqual(asha)
  })

  test('names the choices when a mood, pose, hair, or person is misspelled', () => {
    expect(() => drawPerson(0, { mood: 'hapy' })).toThrow(/no mood "hapy".*happy/)
    expect(() => drawPerson(0, { pose: 'wave' })).toThrow(/no pose "wave".*point/)
    expect(() => drawPerson(0, { style: { ...kit.LOOKS.ravi, hair: 'mohawk' } })).toThrow(/curly/)
    expect(() => drawPerson(0, { speaker: 'meera' })).toThrow(/LOOKS in scenes\/kit.js/)
  })
})
