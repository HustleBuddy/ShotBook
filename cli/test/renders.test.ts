import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { resolveScenes } from '@shotbook/engine'
import type { SceneInput, TranscriptDocument } from '@shotbook/shared'
import { loadClipInfo } from '../src/project.ts'
import { latestRender, nextRenderPath } from '../src/renders.ts'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'shotbook-renders-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function addRenders(...names: string[]): void {
  mkdirSync(join(dir, 'renders'), { recursive: true })
  for (const name of names) writeFileSync(join(dir, 'renders', name), name)
}

describe('render numbers', () => {
  test('starts at 01 and counts up from the highest number', () => {
    expect(basename(nextRenderPath(dir, 'launch'))).toBe('launch_v01.mp4')
    addRenders('launch_v01.mp4', 'launch_v03.mp4')
    expect(basename(nextRenderPath(dir, 'launch'))).toBe('launch_v04.mp4')
  })

  test('ignores other videos, and keeps counting past 99', () => {
    addRenders('launch_v02_edited.mp4', 'teaser_v08.mp4', 'cover.png')
    expect(basename(nextRenderPath(dir, 'launch'))).toBe('launch_v01.mp4')
    addRenders('launch_v09.mp4', 'launch_v99.mp4', 'launch_v100.mp4')
    expect(basename(nextRenderPath(dir, 'launch'))).toBe('launch_v101.mp4')
  })

  test('the latest render is the one with the highest number', () => {
    expect(latestRender(dir)).toBeUndefined()
    addRenders('launch_v99.mp4', 'launch_v100.mp4', 'launch_v02.mp4')
    expect(basename(latestRender(dir) ?? '')).toBe('launch_v100.mp4')
    expect(readFileSync(latestRender(dir) ?? '', 'utf8')).toBe('launch_v100.mp4')
  })
})

describe('clip info', () => {
  test('reads length and sound from real videos, and skips files it cannot read', () => {
    mkdirSync(join(dir, 'assets'))
    const make = (name: string, ...sound: string[]) =>
      spawnSync(
        'ffmpeg',
        [
          ...['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=64x64:d=2'],
          ...[...sound, '-t', '2', '-pix_fmt', 'yuv420p', join(dir, 'assets', name)],
        ],
        { windowsHide: true },
      )
    expect(make('mono.mp4', '-f', 'lavfi', '-i', 'sine=d=2', '-ac', '1').status).toBe(0)
    expect(make('silent.mp4').status).toBe(0)
    writeFileSync(join(dir, 'assets', 'broken.mp4'), 'not a video')

    const word = (text: string, startSec: number) => ({
      ...{ word: text, startSec, endSec: startSec + 0.4 },
    })
    const transcript: TranscriptDocument = {
      segments: [
        { startSec: 0, endSec: 3, text: '', words: [word('a', 0), word('b', 1), word('c', 2)] },
      ],
    }
    const scenes: SceneInput[] = [
      { at: 'a', kind: 'clip', src: 'assets/mono.mp4' },
      { at: 'b', kind: 'split', left: { src: 'assets/silent.mp4' }, right: {} },
      { at: 'c', kind: 'broll', src: 'assets/broken.mp4' },
    ]
    const infos = loadClipInfo(dir, resolveScenes(scenes, transcript))
    expect([...infos.keys()]).toEqual(['assets/mono.mp4', 'assets/silent.mp4'])
    expect(infos.get('assets/mono.mp4')).toMatchObject({ hasAudio: true, audioChannels: 1 })
    expect(infos.get('assets/mono.mp4')?.durationSec).toBeCloseTo(2, 1)
    expect(infos.get('assets/silent.mp4')).toMatchObject({ hasAudio: false })
  })
})
