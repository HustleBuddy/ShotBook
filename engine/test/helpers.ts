import type { TranscriptDocument, TranscriptWord } from '@shotbook/shared'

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
