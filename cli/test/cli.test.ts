import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const REPO_ROOT = resolve(import.meta.dir, '..', '..')
const CLI_ENTRY = join(REPO_ROOT, 'cli', 'src', 'main.ts')

function runCli(args: string[], cwd = REPO_ROOT) {
  return spawnSync('bun', [CLI_ENTRY, ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  })
}

describe('shotbook CLI', () => {
  test('prints version in JSON envelope', () => {
    const res = runCli(['--version', '--json'])
    expect(res.status).toBe(0)
    const parsed = JSON.parse(res.stdout) as { ok: boolean; data: { version: string } }
    expect(parsed.ok).toBe(true)
    expect(parsed.data.version).toBe('0.1.0')
  })

  test('returns structured JSON error for unknown command', () => {
    const res = runCli(['nonexistent', '--json'])
    expect(res.status).toBe(1)
    const parsed = JSON.parse(res.stdout) as { ok: boolean; error: { code: string; hint?: string } }
    expect(parsed.ok).toBe(false)
    expect(parsed.error.code).toBe('UNKNOWN_COMMAND')
    expect(parsed.error.hint).toBeTruthy()
  })

  test('init + build compiles starter project cleanly', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'shotbook-cli-'))
    const proj = join(tmp, 'my-demo')
    try {
      const initRes = runCli(['init', 'saas-demo', proj, '--json'])
      expect(initRes.status).toBe(0)
      expect(existsSync(join(proj, 'shotbook.json'))).toBe(true)

      const buildRes = runCli(['build', '--project', proj, '--json'])
      expect(buildRes.status).toBe(0)
      const built = JSON.parse(buildRes.stdout) as {
        ok: boolean
        data: { sceneCount: number; storyboardHtml: string }
      }
      expect(built.ok).toBe(true)
      expect(built.data.sceneCount).toBe(3)
      expect(existsSync(built.data.storyboardHtml)).toBe(true)

      // Ensure dist/shotbook.mjs is freshly built, then verify import has no side effect and direct node run works
      const buildDist = spawnSync('bun', ['run', 'build'], {
        cwd: join(REPO_ROOT, 'cli'),
        encoding: 'utf8',
        windowsHide: true,
      })
      expect(buildDist.status).toBe(0)

      const distFile = join(REPO_ROOT, 'cli', 'dist', 'shotbook.mjs')
      const importTest = spawnSync(
        'node',
        ['-e', `import(${JSON.stringify(`file://${distFile.replaceAll('\\', '/')}`)})`],
        { encoding: 'utf8', windowsHide: true },
      )
      expect(importTest.status).toBe(0)
      expect(importTest.stdout.trim()).toBe('')

      const nodeVersionRes = spawnSync('node', [distFile, '--version', '--json'], {
        encoding: 'utf8',
        windowsHide: true,
      })
      expect(nodeVersionRes.status).toBe(0)
      expect(JSON.parse(nodeVersionRes.stdout).data.version).toBe('0.1.0')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  test('check exits non-zero when audio fails LUFS target', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'shotbook-chk-'))
    const wav = join(tmp, 'quiet.wav')
    try {
      spawnSync(
        'ffmpeg',
        ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-af', 'volume=-15dB', wav],
        { windowsHide: true },
      )
      const res = runCli(['check', wav, '--json'])
      expect(res.status).toBe(1)
      const parsed = JSON.parse(res.stdout) as { ok: boolean; data: { passed: boolean } }
      expect(parsed.ok).toBe(true)
      expect(parsed.data.passed).toBe(false)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
