/**
 * Build every starter plus one project with real video, then run `hyperframes check` on each.
 * Exits 1 on any HyperFrames error. Run with `bun run check:compositions`.
 */
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { resolveHyperframesCommand } from '../cli/src/project.ts'

const REPO_ROOT = resolve(import.meta.dirname, '..')
const CLI = join(REPO_ROOT, 'cli', 'src', 'main.ts')

interface Finding {
  code?: string
  severity?: string
  message?: string
  selector?: string
}

function run(cmd: string, args: string[], cwd?: string) {
  return spawnSync(cmd, args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 })
}

/** Collect every finding in a `hyperframes check --json` report, wherever it is nested. */
function collectFindings(node: unknown, out: Finding[] = []): Finding[] {
  if (Array.isArray(node)) {
    for (const item of node) collectFindings(item, out)
  } else if (node && typeof node === 'object') {
    const rec = node as Finding & Record<string, unknown>
    if (typeof rec.code === 'string' && typeof rec.severity === 'string') out.push(rec)
    for (const value of Object.values(rec)) collectFindings(value, out)
  }
  return out
}

function makeVideoProject(dir: string): void {
  cpSync(join(REPO_ROOT, 'starters', 'short-reel'), dir, { recursive: true })
  mkdirSync(join(dir, 'assets'), { recursive: true })
  const made = run('ffmpeg', [
    ...['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=540x960:rate=30:duration=5'],
    ...['-f', 'lavfi', '-i', 'sine=frequency=220:duration=5', '-pix_fmt', 'yuv420p'],
    join(dir, 'assets', 'take.mp4'),
  ])
  if (made.status !== 0) throw new Error(`FFmpeg could not make the test clip:\n${made.stderr}`)
  const shotsPath = join(dir, 'shots.json')
  const shots = JSON.parse(readFileSync(shotsPath, 'utf8')) as { scenes: unknown[] }
  shots.scenes = [
    {
      at: 'Three seconds to hook',
      kind: 'broll',
      src: 'assets/take.mp4',
      startOffsetSec: 1.5,
      clipVolume: 0.3,
      punchIn: { atWord: 'seconds' },
    },
    {
      at: 'Every frame locked',
      kind: 'split',
      left: { title: 'Before', src: 'assets/take.mp4' },
      right: { title: 'After', src: 'assets/take.mp4' },
      pip: { src: 'assets/take.mp4', startOffsetSec: 1 },
    },
  ]
  writeFileSync(shotsPath, JSON.stringify(shots, null, 2), 'utf8')
}

const hf = resolveHyperframesCommand()
if (!hf) {
  console.error('HyperFrames is not installed. Run `npm install -g hyperframes`.')
  process.exit(1)
}

const tmp = mkdtempSync(join(tmpdir(), 'shotbook-compositions-'))
let failed = false
try {
  for (const name of ['saas-demo', 'short-reel', 'explainer', 'story-reel', 'video-scenes']) {
    const dir = join(tmp, name)
    if (name === 'video-scenes') makeVideoProject(dir)
    else cpSync(join(REPO_ROOT, 'starters', name), dir, { recursive: true })

    const built = run(process.execPath, [CLI, 'build', '--project', dir, '--json'])
    if (built.status !== 0) {
      failed = true
      console.error(`✗ ${name}: build failed\n${built.stdout}${built.stderr}`)
      continue
    }
    const checked = run(hf.cmd, [...hf.prefixArgs, 'check', '.', '--json'], join(dir, 'project'))
    const jsonStart = checked.stdout.indexOf('{')
    let findings: Finding[]
    try {
      findings = collectFindings(JSON.parse(checked.stdout.slice(jsonStart)))
    } catch {
      failed = true
      console.error(
        `✗ ${name}: no report from hyperframes check\n${checked.stdout}${checked.stderr}`,
      )
      continue
    }
    const errors = findings.filter((f) => f.severity === 'error')
    const warnings = [
      ...new Set(findings.filter((f) => f.severity === 'warning').map((f) => f.code)),
    ]
    if (errors.length > 0) failed = true
    console.log(
      `${errors.length > 0 ? '✗' : '✓'} ${name}: ${errors.length} errors${warnings.length > 0 ? `, warnings: ${warnings.join(', ')}` : ''}`,
    )
    for (const e of errors) console.log(`    [${e.code}] ${e.message ?? ''}`)
    if (process.env.VERBOSE) {
      for (const w of findings.filter((f) => f.severity === 'warning')) {
        console.log(`    (${w.code}) ${w.selector ?? ''} ${w.message ?? ''}`)
      }
    }
  }
} finally {
  try {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch {
    // Windows can hold a Chromium file handle for a moment; the OS clears its temp folder later
  }
}
process.exit(failed ? 1 : 0)
