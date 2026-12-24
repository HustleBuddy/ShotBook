import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { transcriptOf } from '../../engine/test/helpers.ts'

const CLI_ENTRY = resolve(import.meta.dir, '..', 'src', 'main.ts')
const root = mkdtempSync(join(tmpdir(), 'shotbook-voice-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

// Stand-ins for the speech packages, so these tests need no network and no Whisper model.
// Edge "speaks" the script as plain bytes, and Whisper "hears" whatever bytes are in the file.
const speech = join(root, 'speech')
mkdirSync(speech)
writeFileSync(
  join(speech, 'edge_tts.py'),
  `class Communicate:
    def __init__(self, text, **_):
        self.text = text

    async def stream(self):
        yield {"type": "audio", "data": self.text.encode()}
        for i, word in enumerate(self.text.split()):
            yield {"type": "WordBoundary", "offset": i * 5_000_000, "duration": 4_000_000, "text": word}
`,
)
writeFileSync(
  join(speech, 'faster_whisper.py'),
  `from types import SimpleNamespace as Obj


class WhisperModel:
    def __init__(self, *_, **__):
        pass

    def transcribe(self, path, **_):
        text = open(path, encoding="utf8").read()
        words = [Obj(word=w, start=i / 2, end=i / 2 + 0.4) for i, w in enumerate(text.split())]
        segment = Obj(start=0, end=len(words) / 2, text=text, words=words)
        return [segment], Obj(language="en", duration=len(words) / 2)
`,
)

function run(dir: string, ...args: string[]) {
  const res = spawnSync('bun', [CLI_ENTRY, ...args, '--project', dir, '--json'], {
    encoding: 'utf8',
    env: { ...process.env, PYTHONPATH: speech },
    windowsHide: true,
  })
  return { status: res.status, body: JSON.parse(res.stdout || res.stderr) }
}

let made = 0
/** Make a project whose tightened voice says "old take", plus any extra files under it. */
function tightenedProject(files: Record<string, unknown> = {}): string {
  const dir = join(root, `project-${++made}`)
  mkdirSync(join(dir, 'audio'), { recursive: true })
  const all = {
    'shotbook.json': { schemaVersion: 1, name: 'voice', aspectRatio: '16:9', fps: 30 },
    'script.txt': 'new take',
    'shots.json': { schemaVersion: 1, scenes: [{ at: 'new take', kind: 'headline' }] },
    'audio/voice.mp3': 'old take',
    'audio/words.json': transcriptOf('old take'),
    'audio/voice_tight.wav': 'old take',
    'audio/words_tight.json': transcriptOf('old take'),
    ...files,
  }
  for (const [name, content] of Object.entries(all)) {
    writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content))
  }
  return dir
}

const read = (dir: string, file: string) => readFileSync(join(dir, file), 'utf8')

/** Build the project and return what its video would say. The build fails if the words are old. */
function builtVoice(dir: string): string {
  const { status, body } = run(dir, 'build')
  expect(body.error).toBeUndefined()
  expect(status).toBe(0)
  const { voiceFile } = JSON.parse(read(dir, 'project/shotbook-build.json'))
  return read(dir, join('project', voiceFile))
}

describe('a new voice after `shotbook tighten`', () => {
  test('tts puts the new voice in the video and keeps the older one', () => {
    const dir = tightenedProject()
    const { warnings } = run(dir, 'tts', 'script.txt').body.data
    expect(builtVoice(dir)).toBe('new take')
    expect(read(dir, 'audio/voice_tight.old-1.wav')).toBe('old take')
    expect(read(dir, 'audio/words_tight.old-1.json')).toContain('old')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('audio/voice_tight.old-1.wav')

    // A later round must not write over the copy from the first one
    writeFileSync(join(dir, 'audio', 'voice_tight.wav'), 'second take')
    run(dir, 'tts', 'script.txt')
    expect(read(dir, 'audio/voice_tight.old-1.wav')).toBe('old take')
    expect(read(dir, 'audio/voice_tight.old-2.wav')).toBe('second take')
  }, 60_000)

  test('transcribe reads a replaced recording, with or without its path', () => {
    for (const path of [[], ['audio/voice.mp3']]) {
      const dir = tightenedProject({ 'audio/voice.mp3': 'new take' })
      expect(run(dir, 'transcribe', ...path).body.data.warnings).toHaveLength(1)
      expect(builtVoice(dir)).toBe('new take')
      expect(read(dir, 'audio/voice_tight.old-1.wav')).toBe('old take')
    }
  }, 60_000)

  test('files the video does not use leave the tightened voice alone', () => {
    const dir = tightenedProject({ 'audio/draft.txt': 'draft' })
    const draft = run(dir, 'tts', 'script.txt', '--out', 'audio/draft.mp3', '--no-words')
    expect(draft.body.data.warnings).toBeUndefined()
    run(dir, 'transcribe', 'audio/voice.mp3', '--out', 'audio/check.json')
    run(dir, 'transcribe', 'audio/draft.txt', '--out', 'audio/words_tight.json')
    expect(read(dir, 'audio/voice_tight.wav')).toBe('old take')
    expect(read(dir, 'audio/words_tight.json')).toContain('draft')
  }, 60_000)

  test('a tightened voice still waiting for its words is the one transcribed', () => {
    const dir = tightenedProject({ 'audio/voice_tight.wav': 'new take' })
    rmSync(join(dir, 'audio', 'words_tight.json'))
    expect(run(dir, 'transcribe').body.data.warnings).toBeUndefined()
    expect(builtVoice(dir)).toBe('new take')
    expect(existsSync(join(dir, 'audio', 'voice_tight.wav'))).toBe(true)
  }, 60_000)

  test('words for a tightened voice never replace the ones for its recording', () => {
    const dir = tightenedProject({ 'audio/voice_tight.wav': 'new take' })
    rmSync(join(dir, 'audio', 'words_tight.json'))
    const recorded = read(dir, 'audio/words.json')
    run(dir, 'transcribe')
    expect(read(dir, 'audio/words_tight.json')).toContain('new')
    expect(read(dir, 'audio/words.json')).toBe(recorded)
  }, 60_000)

  test('transcribe asks for the recording when only a finished tightened voice is left', () => {
    // What a filmed take leaves behind: its sound is in assets/take.mp4, not audio/voice.mp3
    const dir = tightenedProject()
    rmSync(join(dir, 'audio', 'voice.mp3'))
    const recorded = read(dir, 'audio/words.json')
    for (const path of [[], ['audio/voice_tight.wav']]) {
      const { status, body } = run(dir, 'transcribe', ...path)
      expect(status).toBe(1)
      expect(body.error.code).toBe('ALREADY_TIGHTENED')
      expect(body.error.hint).toContain('assets/take.mp4')
      expect(read(dir, 'audio/words.json')).toBe(recorded)
    }
    const again = run(dir, 'transcribe', 'audio/voice_tight.wav', '--out', 'audio/words_tight.json')
    expect(again.status).toBe(0)
  }, 60_000)

  test('a story voice stays when transcribe gets no path', () => {
    const dir = tightenedProject({ 'story.json': '{}' })
    expect(run(dir, 'transcribe').status).toBe(0)
    expect(read(dir, 'audio/voice_tight.wav')).toBe('old take')
  }, 60_000)

  test('files named in shotbook.json stay, with a warning', () => {
    const dir = tightenedProject({
      'shotbook.json': { schemaVersion: 1, name: 'voice', voice: 'audio/voice_tight.wav' },
    })
    const { warnings } = run(dir, 'tts', 'script.txt').body.data
    expect(warnings[0]).toContain('shotbook.json')
    expect(read(dir, 'audio/voice_tight.wav')).toBe('old take')
  }, 60_000)
})
