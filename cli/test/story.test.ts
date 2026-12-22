import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { storyOf, voicedStory } from '../../engine/test/helpers.ts'
import { listFrameTimes } from '../src/commands/frames.ts'
import { CliError } from '../src/output.ts'
import { resolveHyperframesCommand } from '../src/project.ts'

const CLI_ENTRY = resolve(import.meta.dir, '..', 'src', 'main.ts')
const LINES: Array<[string, ...string[]]> = [
  ['hook', 'The code is torn', 'it still scans'],
  ['why', 'Spare data hides inside'],
]

const dirs: string[] = []
afterAll(async () => {
  for (const dir of dirs) await removeFolder(dir)
})

/** HyperFrames' browser keeps its folder locked on Windows for about a second after it closes. */
async function removeFolder(dir: string, attemptsLeft = 50): Promise<void> {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch (err) {
    if (attemptsLeft === 0) throw err
    await Bun.sleep(100)
    await removeFolder(dir, attemptsLeft - 1)
  }
}

/** Make a voiced story project from `{ file: content }`, writing objects as JSON. */
function storyProject(files: Record<string, unknown> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'shotbook-story-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'audio'))
  mkdirSync(join(dir, 'scenes'))
  mkdirSync(join(dir, 'sfx'))
  const all = {
    'shotbook.json': { schemaVersion: 1, name: 'story', aspectRatio: '9:16', fps: 30 },
    'story.json': storyOf(...LINES),
    'audio/words_tight.json': voicedStory(...LINES),
    'shots.json': {
      schemaVersion: 1,
      scenes: [
        { line: 'hook', kind: 'headline', title: 'Torn' },
        { line: 'why', kind: 'headline', title: 'Spare data' },
      ],
    },
    ...files,
  }
  for (const [name, content] of Object.entries(all)) {
    const text = typeof content === 'string' ? content : JSON.stringify(content)
    writeFileSync(join(dir, name), text, 'utf8')
  }
  return dir
}

function run(dir: string, ...args: string[]) {
  const res = spawnSync('bun', [CLI_ENTRY, ...args, '--project', dir, '--json'], {
    encoding: 'utf8',
    windowsHide: true,
  })
  return { status: res.status, body: JSON.parse(res.stdout || res.stderr) }
}

describe('story projects', () => {
  test('tts explains a broken story before calling any voice', () => {
    const dir = storyProject({ 'story.json': storyOf(['a', 'Hi'], ['a', 'Again']) })
    const { status, body } = run(dir, 'tts', 'story.json')
    expect(status).not.toBe(0)
    expect(body.error).toMatchObject({ code: 'INVALID_STORY' })
    expect(body.error.hint).toContain('own `id`')
  })

  test('build places scenes on story lines', () => {
    const dir = storyProject()
    expect(run(dir, 'build').status).toBe(0)
    const built = JSON.parse(readFileSync(join(dir, 'project', 'shotbook-build.json'), 'utf8'))
    expect(built.scenes.map((s: { startSec: number }) => s.startSec)).toEqual([0, 2])
  })

  test('lint warns when the story changed after it was voiced', () => {
    const codes = (dir: string) =>
      run(dir, 'lint').body.data.issues.map((i: { code: string }) => i.code)
    expect(codes(storyProject())).not.toContain('STORY_CHANGED')
    const edited = storyProject({ 'story.json': storyOf(['hook', 'Something else']) })
    expect(codes(edited)).toContain('STORY_CHANGED')
  })

  test('a story.json in a project voiced another way changes nothing', () => {
    const { lines: _lines, ...plain } = voicedStory(...LINES)
    const dir = storyProject({
      'story.json': '{ "unrelated": true }',
      'audio/words_tight.json': plain,
      'shots.json': { schemaVersion: 1, scenes: [{ at: 'The code', kind: 'headline' }] },
    })
    expect(run(dir, 'build').status).toBe(0)
  })
})

describe('custom scenes', () => {
  const customProject = (code: string) =>
    storyProject({
      'scenes/why.js': code,
      'shots.json': {
        schemaVersion: 1,
        scenes: [{ line: 'hook', kind: 'custom', src: 'scenes/why.js' }],
      },
    })

  // Draws in HyperFrames' own browser, so it needs HyperFrames
  test.skipIf(!resolveHyperframesCommand())(
    'build draws them and reports crashes and cut-off text',
    () => {
      const wide = `ctx.font = '700 120px sans-serif'; ctx.fillText('Far too long to fit here', 300, 800)`
      const cut = run(customProject(`export function draw(t, { ctx }) { ${wide} }`), 'build')
      expect(cut.status).toBe(0)
      expect(cut.body.data.sceneIssues.map((i: { code: string }) => i.code)).toEqual([
        'TEXT_CUT_OFF',
      ])
      const crash = run(
        customProject('export function draw(t, api) { api.start("nope") }'),
        'build',
      )
      expect(crash.status).toBe(1)
      expect(crash.body.data.sceneIssues[0]).toMatchObject({ code: 'CUSTOM_SCENE_CRASHED' })
    },
    60_000,
  )

  test('build names a missing scene file', () => {
    const dir = storyProject({
      'shots.json': {
        schemaVersion: 1,
        scenes: [{ line: 'hook', kind: 'custom', src: 'scenes/gone.js' }],
      },
    })
    expect(run(dir, 'build').body.data.warnings.join()).toContain('scenes/gone.js')
  }, 60_000)
})

describe('sounds and the voice check', () => {
  test('sfx init adds sounds once and keeps your own', () => {
    const dir = storyProject({ 'sfx/pop.wav': 'mine' })
    const first = run(dir, 'sfx', 'init').body.data
    expect(first.kept).toEqual(['pop'])
    expect(first.created.map((s: { name: string }) => s.name)).toContain('whoosh')
    expect(readFileSync(join(dir, 'sfx', 'pop.wav'), 'utf8')).toBe('mine')
    expect(run(dir, 'sfx', 'init', '--force').body.data.kept).toEqual([])
    expect(run(dir, 'sfx').body.error.code).toBe('UNKNOWN_SFX_ACTION')
  })

  test('check --voice is a switch, so it leaves the file name alone', () => {
    const { body } = run(storyProject({}), 'check', '--voice', 'renders/gone.mp4')
    expect(body.error.code).toBe('NO_MEDIA_TO_CHECK')
  })
})

describe('frames', () => {
  test('times are sorted, unique, and inside the video', () => {
    expect(listFrameTimes(4, { at: '2.5, 0,2.5' })).toEqual([0, 2.5])
    expect(listFrameTimes(2.5, { at: '2.5', every: '1' })).toEqual([0, 1, 2, 2.48])
    for (const bad of [
      { at: '9' },
      { at: 'soon' },
      { at: '' },
      { every: '0' },
      { every: '0.001' },
    ]) {
      expect(() => listFrameTimes(4, bad)).toThrow(CliError)
    }
  })

  test.skipIf(!resolveHyperframesCommand())(
    'saves exact stills, and a cover that stays out of the video',
    () => {
      const dir = storyProject({
        'shots.json': {
          schemaVersion: 1,
          scenes: [{ line: 'hook', kind: 'headline', title: 'Torn' }],
          cover: { kind: 'headline', title: 'Why it still scans' },
        },
      })
      expect(run(dir, 'frames', '--at', '1').body.error.code).toBe('NOT_BUILT')
      run(dir, 'build')
      const { data } = run(dir, 'frames', '--at', '0.5,1.5', '--cover').body
      expect(data.frames.map((f: { timeSec: number }) => f.timeSec)).toEqual([0.5, 1.5])
      const files = [...data.frames.map((f: { path: string }) => f.path), data.cover]
      for (const file of [...files, ...data.contactSheets]) expect(existsSync(file)).toBe(true)
      expect(data.contactSheets).toHaveLength(1)
      expect(existsSync(join(dir, 'project', 'compositions', 'cover.html'))).toBe(false)
      expect(readFileSync(join(dir, 'project', 'index.html'), 'utf8')).not.toContain('still scans')
    },
    90_000,
  )

  test('explains what is missing', () => {
    const dir = storyProject({})
    expect(run(dir, 'frames').body.error.code).toBe('MISSING_FLAG')
  })
})

describe('story-reel starter', () => {
  test('starts with sounds, timings that match its story, and nothing to fix', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'shotbook-story-')), 'reel')
    dirs.push(join(dir, '..'))
    expect(run(tmpdir(), 'init', 'story-reel', dir).status).toBe(0)
    expect(existsSync(join(dir, 'sfx', 'ding.wav'))).toBe(true)
    expect(run(dir, 'lint').body.data.issues).toEqual([])
    const { status, body } = run(dir, 'build')
    expect(status).toBe(0)
    expect(body.data.sceneIssues).toBeUndefined()
    expect(run(tmpdir(), 'init', 'story-reel', dir).body.error.code).toBe('PROJECT_EXISTS')
  }, 60_000)

  test('--brand-only takes it as a starter, not as a folder name', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'shotbook-story-')), 'brand')
    dirs.push(join(dir, '..'))
    const { body } = run(tmpdir(), 'init', 'story-reel', dir, '--brand-only')
    expect(body.data).toMatchObject({ starter: 'story-reel', projectDir: dir })
    expect(readFileSync(join(dir, 'brand', 'design.json'), 'utf8')).toContain('Paper Story')
    expect(existsSync(join(dir, 'story.json'))).toBe(false)
  })
})
