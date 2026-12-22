import type {
  ResolvedScene,
  SceneInput,
  TranscriptDocument,
  TranscriptWord,
} from '@shotbook/shared'

const NUMBER_WORDS: Record<string, string> = {
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  fifteen: '15',
  twenty: '20',
  thirty: '30',
}

const VALID_SCENE_ID = /^[a-zA-Z0-9_-]+$/

export class AlignError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly hint: string,
  ) {
    super(message)
  }
}

/** Normalize a spoken or scripted word (preserving Unicode letters/digits) for cue matching. */
export function normalizeToken(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  return NUMBER_WORDS[cleaned] ?? cleaned
}

function tokenizeForMatch(raw: string): string[] {
  return raw
    .split(/[\s./:\-—–]+/)
    .map(normalizeToken)
    .filter((t) => t.length > 0)
}

function buildNormalizedIndex(words: TranscriptWord[]): Array<{ token: string; origIdx: number }> {
  const out: Array<{ token: string; origIdx: number }> = []
  for (let origIdx = 0; origIdx < words.length; origIdx++) {
    const w = words[origIdx]
    if (!w) continue
    for (const token of tokenizeForMatch(w.word)) {
      out.push({ token, origIdx })
    }
  }
  return out
}

const NUMBER_HEAD_RE = /\d$/
const NUMBER_TAIL_RE = /^(?:[.,:]\d|%)/

/** Join numbers a transcriber split in two, such as `72` + `,000,` or `3` + `.5`. */
export function joinSplitNumbers(words: TranscriptWord[]): TranscriptWord[] {
  const out: TranscriptWord[] = []
  for (const word of words) {
    const prev = out.at(-1)
    if (prev && NUMBER_HEAD_RE.test(prev.word.trim()) && NUMBER_TAIL_RE.test(word.word.trim())) {
      out[out.length - 1] = {
        word: `${prev.word.trim()}${word.word.trim()}`,
        startSec: prev.startSec,
        endSec: Math.max(prev.endSec, word.endSec),
      }
    } else {
      out.push(word)
    }
  }
  return out
}

/** List every timed word in order, with split numbers joined back together. */
export function flattenWords(transcript: TranscriptDocument): TranscriptWord[] {
  const spoken = transcript.segments.flatMap((segment) =>
    segment.words.filter((word) => word.word.trim().length > 0),
  )
  return joinSplitNumbers(spoken)
}

function nearbyTranscriptSnippet(words: TranscriptWord[], fromIndex: number): string {
  const slice = words.slice(fromIndex, Math.min(words.length, fromIndex + 14))
  if (slice.length === 0) return '(end of transcript)'
  const atSec = slice[0]?.startSec.toFixed(1) ?? '0.0'
  return `around ${atSec} s: "${slice.map((w) => w.word).join(' ')}"`
}

/** Find the first sequential token match of `phrase` in `words` starting at or after `startIndex`. */
export function findPhraseIndex(
  words: TranscriptWord[],
  phrase: string,
  startIndex = 0,
  preNormalized?: Array<{ token: string; origIdx: number }>,
): number {
  const wantTokens = tokenizeForMatch(phrase)
  if (wantTokens.length === 0) {
    throw new AlignError(
      'EMPTY_ANCHOR',
      'Scene anchor phrase `at` cannot be empty.',
      'Set `at` to the exact spoken words where this scene begins.',
    )
  }

  const allNormalized = preNormalized ?? buildNormalizedIndex(words)

  let scanStart = 0
  if (startIndex > 0) {
    while (
      scanStart < allNormalized.length &&
      (allNormalized[scanStart]?.origIdx ?? 0) < startIndex
    ) {
      scanStart++
    }
  }

  for (let i = scanStart; i <= allNormalized.length - wantTokens.length; i++) {
    let matched = true
    for (let k = 0; k < wantTokens.length; k++) {
      if (allNormalized[i + k]?.token !== wantTokens[k]) {
        matched = false
        break
      }
    }
    if (matched) {
      return allNormalized[i]?.origIdx ?? startIndex
    }
  }

  throw new AlignError(
    'PHRASE_NOT_FOUND',
    `Couldn't find "${phrase}" in the transcript after word #${startIndex}.`,
    `Nearest transcript text ${nearbyTranscriptSnippet(words, startIndex)}. Copy the exact phrase from words_tight.json.`,
  )
}

/** Find the timestamp of a cue word inside a resolved scene's words, or undefined if absent. */
export function findCueWordSec(words: TranscriptWord[], cueWord: string): number | undefined {
  const target = normalizeToken(cueWord)
  if (!target) return undefined
  const hit = words.find((w) => normalizeToken(w.word) === target)
  return hit?.startSec
}

function validateSceneId(rawId: string | undefined, idx: number, seen: Set<string>): string {
  const id = rawId ?? `scene-${String(idx + 1).padStart(2, '0')}`
  if (!VALID_SCENE_ID.test(id) || id.toLowerCase() === 'index') {
    throw new AlignError(
      'INVALID_SCENE_ID',
      `Invalid scene ID "${id}".`,
      'Scene IDs may only contain letters, digits, "-" or "_", and cannot be "index".',
    )
  }
  if (seen.has(id)) {
    throw new AlignError(
      'DUPLICATE_SCENE_ID',
      `Duplicate scene ID "${id}" at scene #${idx + 1}.`,
      'Ensure every scene has a unique ID (or omit `id` for automatic numbering).',
    )
  }
  seen.add(id)
  return id
}

/** Resolve all declarative scenes sequentially against word-level transcript timings. */
export function resolveScenes(
  scenes: SceneInput[],
  transcript: TranscriptDocument,
  tailPadSec = 0.8,
): ResolvedScene[] {
  if (scenes.length === 0) {
    throw new AlignError(
      'NO_SCENES',
      'Shots file has zero scenes.',
      'Add at least one scene with `at` and `kind` in shots.json.',
    )
  }
  const words = flattenWords(transcript)
  if (words.length === 0) {
    throw new AlignError(
      'EMPTY_TRANSCRIPT',
      'Transcript contains no timed words.',
      'Run `shotbook transcribe` on a non-empty voiceover first.',
    )
  }

  const normalizedWords = buildNormalizedIndex(words)

  const resolved: ResolvedScene[] = []
  const seenIds = new Set<string>()
  let cursor = 0

  for (let idx = 0; idx < scenes.length; idx++) {
    const scene = scenes[idx]
    if (!scene) continue
    const id = validateSceneId(scene.id, idx, seenIds)
    const wordIdx = findPhraseIndex(words, scene.at, cursor, normalizedWords)
    const startWord = words[wordIdx]
    if (!startWord) continue
    cursor = wordIdx + 1

    resolved.push({
      index: idx,
      id,
      kind: scene.kind,
      at: scene.at,
      wordIndex: wordIdx,
      startSec: roundMs(startWord.startSec),
      endSec: roundMs(startWord.endSec),
      durationSec: 0,
      words: [],
      input: scene,
    })
  }

  const lastWordEnd = words.at(-1)?.endSec ?? 0
  const videoEnd = Math.max(transcript.durationSec ?? 0, lastWordEnd + tailPadSec)

  for (let i = 0; i < resolved.length; i++) {
    const current = resolved[i]
    if (!current) continue
    const next = resolved[i + 1]
    const nextWordIdx = next ? next.wordIndex : words.length
    current.endSec = roundMs(next ? Math.max(current.startSec, next.startSec) : videoEnd)
    current.words = words.slice(current.wordIndex, nextWordIdx)
  }

  // Headline scenes appear right when their first displayed keyword is spoken,
  // avoiding dead air before a punchy statement lands.
  for (let i = 0; i < resolved.length; i++) {
    const curr = resolved[i]
    const prev = i > 0 ? resolved[i - 1] : undefined
    if (!curr) continue
    if (curr.kind === 'headline' && curr.input.lines && curr.input.lines.length > 0) {
      const firstLine = curr.input.lines[0] ?? ''
      const firstToken = firstLine.trim().split(/\s+/)[0] ?? ''
      const spokenAt = findCueWordSec(curr.words, firstToken)
      if (spokenAt !== undefined && spokenAt - curr.startSec > 0.35) {
        const snapped = roundMs(Math.min(spokenAt - 0.05, curr.endSec - 0.2))
        if (snapped > curr.startSec) {
          if (prev) prev.endSec = snapped
          curr.startSec = snapped
        }
      }
    }
  }

  for (const scene of resolved) {
    scene.durationSec = roundMs(Math.max(0.05, scene.endSec - scene.startSec))
  }

  return resolved
}

function roundMs(sec: number): number {
  return Math.round(sec * 1000) / 1000
}
