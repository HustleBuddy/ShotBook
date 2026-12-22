import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { storyOf, voicedStory } from '../../engine/test/helpers.ts'
import { resolveHyperframesCommand } from '../src/project.ts'

const CLI_ENTRY = resolve(import.meta.dir, '..', 'src', 'main.ts')
const LINES: Array<[string, ...string[]]> = [
  ['hook', 'The code is torn', 'it still scans'],
  ['why', 'Spare data hides inside'],
]

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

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
