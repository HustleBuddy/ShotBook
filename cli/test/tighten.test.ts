import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const CLI = resolve(import.meta.dirname, '..', 'src', 'main.ts')
const FPS = 30
const dir = mkdtempSync(join(tmpdir(), 'shotbook-tighten-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function ffmpeg(...args: string[]): Buffer {
  const res = spawnSync('ffmpeg', ['-y', '-v', 'error', ...args], { maxBuffer: 1 << 28 })
  if (res.status !== 0) throw new Error(res.stderr.toString())
  return res.stdout
}

function tighten(file: string) {
  const args = [CLI, 'tighten', file, '--project', dir, '--json']
  const res = spawnSync(process.execPath, args, { encoding: 'utf8' })
  return JSON.parse(res.stdout || res.stderr)
}

/** Seconds where a list of on/off samples switches on. */
function starts(on: boolean[], perSec: number): number[] {
  return on.flatMap((now, i) => (now && i > 0 && !on[i - 1] ? [i / perSec] : []))
}

describe('tighten with a video', () => {
  test('cuts picture and sound at the same points, and leaves the take alone', () => {
    // White picture and a tone for 0.7 s, then a pause, 10 times. Nothing lines up with a frame
    const talking = 'between(mod(t\\,1.737)\\,0.313\\,1.01)'
    mkdirSync(join(dir, 'assets'))
    mkdirSync(join(dir, 'audio'))
    const take = join(dir, 'assets', 'take.mp4')
    ffmpeg(
      ...['-f', 'lavfi', '-i', `color=c=black:s=160x90:r=${FPS}:d=17.3`],
      ...['-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*440*t)*${talking}':s=44100:d=17.3`],
      ...['-vf', `drawbox=c=white:t=fill:enable='${talking}'`],
      ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', take],
    )
    const words = [{ word: 'last', startSec: 9 * 1.737 + 0.313, endSec: 9 * 1.737 + 1 }]
    const segments = [{ startSec: 0, endSec: 17, text: 'last', words }]
    writeFileSync(join(dir, 'audio', 'words.json'), JSON.stringify({ durationSec: 17.3, segments }))
    const original = readFileSync(take)

    const { ok, data } = tighten('assets/take.mp4')
    expect(ok).toBe(true)
    expect(data.outVideo).toEndWith('take_tight.mp4')
    expect(data.cutCount).toBeGreaterThanOrEqual(10)
    expect(readFileSync(take).equals(original)).toBe(true)

    const picture = ffmpeg(
      ...['-i', data.outVideo, '-vf', 'scale=1:1', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'],
    )
    const sound = ffmpeg('-i', data.outAudio, '-ac', '1', '-ar', '8000', '-f', 's16le', '-')
    const samples = new Int16Array(new Uint8Array(sound).buffer)
    const loud = Array.from({ length: Math.floor(samples.length / 40) }, (_, i) =>
      samples.subarray(i * 40, i * 40 + 40).some((s) => Math.abs(s) > 600),
    )
    const flashes = starts(
      [...picture].map((level) => level > 128),
      FPS,
    )
    const tones = starts(loud, 200)
    expect(picture.length / FPS).toBeCloseTo(data.finalDurationSec, 2)
    expect(flashes).toHaveLength(10)
    expect(tones).toHaveLength(10)
    for (const [i, flash] of flashes.entries()) {
      expect(Math.abs(flash - (tones[i] as number))).toBeLessThan(1.5 / FPS)
    }
    const tight = JSON.parse(readFileSync(data.outWords, 'utf8'))
    expect(Math.abs(tight.segments[0].words[0].startSec - (tones[9] as number))).toBeLessThan(0.02)
  }, 60_000)

  test('explains a take with no sound', () => {
    const silent = join(dir, 'silent.mp4')
    ffmpeg('-f', 'lavfi', '-i', 'color=s=160x90:d=1', '-pix_fmt', 'yuv420p', silent)
    const { ok, error } = tighten('silent.mp4')
    expect(ok).toBe(false)
    expect(error.code).toBe('TAKE_HAS_NO_SOUND')
    expect(existsSync(join(dir, 'assets', 'silent_tight.mp4'))).toBe(false)
  }, 30_000)
})
