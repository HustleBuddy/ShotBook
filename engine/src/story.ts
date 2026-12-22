import type {
  StoryDocument,
  StoryLine,
  StoryPart,
  StorySource,
  StoryVoice,
  TimedLine,
  TranscriptDocument,
  TtsProviderName,
} from '@shotbook/shared'
import { AlignError } from './align.ts'
import { SAFE_ID_PATTERN } from './html.ts'
import type { ProjectLintIssue } from './lint.ts'

const PROVIDERS: TtsProviderName[] = ['edge', 'sarvam', 'custom']
const DEFAULT_GAP_SEC = 0.15

type Fields = Record<string, unknown>

/** Check a raw `story.json` and fill in its defaults. */
export function parseStory(raw: unknown): StoryDocument {
  const story = asFields(raw, 'story.json')
  const voices = parseVoices(story.voices)
  const gapSec = optionalNumber(story.gapSec, 'gapSec', 0, 5) ?? DEFAULT_GAP_SEC
  if (!Array.isArray(story.lines) || story.lines.length === 0) {
    throw storyError(
      'story.json has no lines.',
      'Add `lines`, for example [{ "id": "hook", "speaker": "host", "say": "..." }].',
    )
  }

  const seen = new Set<string>()
  const lines = story.lines.map((entry, index) => {
    const line = parseLine(entry, index, voices, gapSec)
    if (seen.has(line.id)) {
      throw storyError(`Two lines share the id "${line.id}".`, 'Give every line its own `id`.')
    }
    seen.add(line.id)
    return line
  })

  return {
    ...optionalText('title', story.title),
    ...optionalText('language', story.language),
    leadSec: optionalNumber(story.leadSec, 'leadSec', 0, 10) ?? 0.1,
    outroSec: optionalNumber(story.outroSec, 'outroSec', 0, 10) ?? 0.8,
    maxPauseSec: optionalNumber(story.maxPauseSec, 'maxPauseSec', 0.05, 5) ?? 0.35,
    voices,
    lines,
    sources: parseSources(story.sources),
  }
}

function parseVoices(raw: unknown): Record<string, StoryVoice> {
  const entries = Object.entries(raw === undefined ? {} : asFields(raw, '`voices`'))
  if (entries.length === 0) {
    throw storyError(
      'story.json has no voices.',
      'Add `voices`, for example { "host": { "provider": "edge", "voice": "en-US-AndrewNeural" } }.',
    )
  }
  return Object.fromEntries(
    entries.map(([name, value]) => {
      const where = `Voice "${name}"`
      const voice = asFields(value, where)
      const provider = (voice.provider ?? 'edge') as TtsProviderName
      if (!PROVIDERS.includes(provider)) {
        throw storyError(
          `${where} has an unknown provider: ${JSON.stringify(provider)}.`,
          `Use one of: ${PROVIDERS.join(', ')}.`,
        )
      }
      const temperature = optionalNumber(voice.temperature, `${where} temperature`, 0.01, 2)
      return [
        name,
        {
          provider,
          pace: optionalNumber(voice.pace, `${where} pace`, 0.5, 2) ?? 1,
          ...optionalText('voice', voice.voice),
          ...optionalText('model', voice.model),
          ...optionalText('language', voice.language),
          ...(temperature === undefined ? {} : { temperature }),
        },
      ]
    }),
  )
}

function parseLine(
  raw: unknown,
  index: number,
  voices: Record<string, StoryVoice>,
  defaultGapSec: number,
): StoryLine {
  const line = asFields(raw, `Line ${index + 1}`)
  const id = typeof line.id === 'string' ? line.id : ''
  if (!SAFE_ID_PATTERN.test(id)) {
    throw storyError(
      `Line ${index + 1} needs an \`id\` made of letters, digits, "-" or "_".`,
      'Pick a short name, such as "hook" or "answer". Scenes and sounds use it.',
    )
  }
  const where = `Line "${id}"`
  const names = Object.keys(voices)
  const speaker = line.speaker ?? (names.length === 1 ? names[0] : undefined)
  if (typeof speaker !== 'string' || !voices[speaker]) {
    throw storyError(
      `${where} has ${speaker === undefined ? 'no speaker' : `an unknown speaker: ${JSON.stringify(speaker)}`}.`,
      `Use one of the names in \`voices\`: ${names.join(', ')}.`,
    )
  }

  const rawParts = line.parts ?? [{ say: line.say, caption: line.caption }]
  if (!Array.isArray(rawParts) || rawParts.length === 0) {
    throw storyError(
      `${where} has no \`parts\`.`,
      'Add `say`, or a `parts` list with at least one.',
    )
  }
  const parts = rawParts.map((part, i) => parsePart(part, `${where}, part ${i}`))
  const starts = line.starts
  if (starts !== undefined && !areStarts(starts, parts.length)) {
    throw storyError(
      `${where} has \`starts\` that don't fit its ${parts.length} part(s).`,
      'Give one rising number of seconds per part, starting at 0.',
    )
  }

  return {
    id,
    speaker,
    parts,
    ...optionalText('language', line.language),
    gapSec: optionalNumber(line.gapSec, `${where} gapSec`, 0, 10) ?? defaultGapSec,
    captions: line.captions !== false,
    ...(starts === undefined ? {} : { starts: starts as number[] }),
  }
}

function parsePart(raw: unknown, where: string): StoryPart {
  const part = typeof raw === 'string' ? { say: raw } : asFields(raw, where)
  const say = typeof part.say === 'string' ? part.say.trim() : ''
  if (!/[\p{L}\p{N}]/u.test(say)) {
    throw storyError(`${where} has nothing to say.`, 'Set `say` to the spoken words.')
  }
  const caption = 'caption' in part ? part.caption : undefined
  if (caption !== undefined && typeof caption !== 'string') {
    throw storyError(`${where} has a \`caption\` that isn't text.`, 'Use text, or "" for none.')
  }
  return { say, caption: caption?.trim() ?? say }
}

function parseSources(raw: unknown): StorySource[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    throw storyError(
      '`sources` in story.json must be a list.',
      'Use [{ "claim": "...", "url": "..." }].',
    )
  }
  return raw.map((entry, i) => {
    const source = asFields(entry, `Source ${i + 1}`)
    const url = typeof source.url === 'string' ? source.url.trim() : ''
    if (!/^https?:\/\/\S+$/.test(url)) {
      throw storyError(`Source ${i + 1} has no web address.`, 'Set `url` to the page you checked.')
    }
    return { claim: String(source.claim ?? '').trim(), url }
  })
}

/** Warn about unsourced facts and about a voice made from an older version of the story. */
export function lintStory(
  story: StoryDocument,
  transcript: TranscriptDocument,
): ProjectLintIssue[] {
  const issues: ProjectLintIssue[] = []
  if (story.sources.length === 0) {
    issues.push({
      severity: 'warning',
      code: 'STORY_NO_SOURCES',
      message: 'story.json has no `sources`, so nobody can check its facts.',
      hint: 'Add { "claim", "url" } for every fact the story states.',
    })
  }
  const spoken = transcript.lines?.map(spokenText)
  const written = story.lines.map(spokenText)
  const changed = written.filter((text, i) => text !== spoken?.[i])
  if (changed.length > 0 || spoken?.length !== written.length) {
    issues.push({
      severity: 'warning',
      code: 'STORY_CHANGED',
      message: "story.json doesn't match the voiceover on disk.",
      hint: 'Run `shotbook tts story.json`. Lines you left alone are reused.',
    })
  }
  return issues
}

function spokenText(line: StoryLine | TimedLine): string {
  const captions = line.parts.map((part) => part.caption.replaceAll('*', ''))
  return JSON.stringify([line.id, line.speaker, line.parts.map((part) => part.say), captions])
}

function storyError(message: string, hint: string): AlignError {
  return new AlignError('INVALID_STORY', message, hint)
}

function asFields(value: unknown, where: string): Fields {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value as Fields
  throw storyError(
    `${where} must be an object.`,
    'Check the format in docs, or `shotbook init story-reel`.',
  )
}

function optionalText<K extends string>(key: K, value: unknown): Partial<Record<K, string>> {
  const text = typeof value === 'string' ? value.trim() : ''
  return text ? ({ [key]: text } as Record<K, string>) : {}
}

function optionalNumber(
  value: unknown,
  where: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'number' && value >= min && value <= max) return value
  throw storyError(
    `${where} is ${JSON.stringify(value)}, which isn't allowed.`,
    `Use a number from ${min} to ${max}.`,
  )
}

function areStarts(value: unknown, count: number): boolean {
  return (
    Array.isArray(value) &&
    value.length === count &&
    value.every((sec, i) => typeof sec === 'number' && (i === 0 ? sec === 0 : sec > value[i - 1]))
  )
}
