import type { ResolvedScene } from '@shotbook/shared'
import { roundMs } from './html.ts'

export interface MusicSegment {
  startSec: number
  durationSec: number
  mediaStartSec: number
}

export function splitMusicSegments(
  musicStart: number,
  musicTotalDur: number,
  scenes: ResolvedScene[],
): MusicSegment[] {
  const musicEnd = roundMs(musicStart + musicTotalDur)
  const stopWindows = scenes
    .filter((s) => typeof s.input.stopDownSec === 'number' && s.input.stopDownSec > 0)
    .map((s) => ({
      start: Math.max(musicStart, s.startSec),
      end: Math.min(musicEnd, s.endSec, s.startSec + (s.input.stopDownSec ?? 0)),
    }))
    .filter((w) => w.end - w.start > 0.05)
    .sort((a, b) => a.start - b.start)

  if (stopWindows.length === 0) {
    return [{ startSec: musicStart, durationSec: roundMs(musicTotalDur), mediaStartSec: 0 }]
  }

  const merged: Array<{ start: number; end: number }> = []
  for (const w of stopWindows) {
    const prev = merged.at(-1)
    if (prev && w.start <= prev.end + 0.02) {
      prev.end = Math.max(prev.end, w.end)
    } else {
      merged.push({ ...w })
    }
  }

  const out: MusicSegment[] = []
  let cursor = musicStart
  for (const win of merged) {
    if (win.start > cursor + 0.05) {
      out.push({
        startSec: roundMs(cursor),
        durationSec: roundMs(win.start - cursor),
        mediaStartSec: roundMs(cursor - musicStart),
      })
    }
    cursor = Math.max(cursor, win.end)
  }
  if (musicEnd > cursor + 0.05) {
    out.push({
      startSec: roundMs(cursor),
      durationSec: roundMs(musicEnd - cursor),
      mediaStartSec: roundMs(cursor - musicStart),
    })
  }
  return out
}
