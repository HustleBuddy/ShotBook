import type { TimedLine, TranscriptDocument, TranscriptWord } from '@shotbook/shared'

/** Space words evenly, so tests can point at a spoken word without hand-written timings. */
export function speak(text: string, startSec = 0, stepSec = 0.4): TranscriptWord[] {
  return text.split(/\s+/).map((word, i) => ({
    word,
    startSec: Math.round((startSec + i * stepSec) * 1000) / 1000,
    endSec: Math.round((startSec + i * stepSec + stepSec * 0.8) * 1000) / 1000,
  }))
}

export function transcriptOf(text: string, startSec = 0, stepSec = 0.4): TranscriptDocument {
  const words = speak(text, startSec, stepSec)
  const endSec = (words.at(-1)?.endSec ?? 0) + 0.4
  return { durationSec: endSec, segments: [{ startSec, endSec, text, words }] }
}

/** A raw story with one voice and one line per `[id, ...parts]` entry. */
export function storyOf(...lines: Array<[string, ...string[]]>) {
  return {
    voices: { host: { provider: 'edge' } },
    sources: [{ claim: 'Checked', url: 'https://example.com/fact' }],
    lines: lines.map(([id, ...parts]) => ({ id, speaker: 'host', parts })),
  }
}

/** The transcript `shotbook tts` would write for `storyOf`, with one second per part. */
export function voicedStory(...lines: Array<[string, ...string[]]>): TranscriptDocument {
  let clock = 0
  const segments = []
  const timed: TimedLine[] = []
  for (const [id, ...parts] of lines) {
    const startSec = clock
    const words = parts.flatMap((text, i) =>
      speak(text, startSec + i, 1 / text.split(' ').length).map((w) => ({ ...w, line: id })),
    )
    clock += parts.length
    segments.push({ startSec, endSec: clock, text: parts.join(' '), words })
    timed.push({
      id,
      speaker: 'host',
      startSec,
      endSec: clock,
      parts: parts.map((text, i) => ({
        startSec: startSec + i,
        endSec: startSec + i + 1,
        say: text,
        caption: text,
      })),
    })
  }
  return { durationSec: clock, segments, lines: timed }
}
