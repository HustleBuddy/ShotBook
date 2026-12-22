import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { type resolveHyperframesCommand, runCommand } from './project.ts'

export interface SnapshotResult {
  ok: boolean
  /** One full-size PNG per requested time, in the same order. */
  framePaths: string[]
  contactSheets: string[]
  /** What HyperFrames said, for error messages. */
  output: string
}

/** Ask HyperFrames for stills of a compiled project at exact times, in seconds. */
export function snapshotFrames(
  hf: NonNullable<ReturnType<typeof resolveHyperframesCommand>>,
  buildDir: string,
  times: string[],
  outDir: string,
): SnapshotResult {
  const res = runCommand(
    hf.cmd,
    [
      ...[...hf.prefixArgs, 'snapshot', '.', `--at=${times.join(',')}`],
      ...['--no-end', '-o', outDir, '--json'],
    ],
    buildDir,
  )
  const parsed = parseTrailingJson<{
    frames?: Array<{ path?: string }>
    contactSheets?: string[]
  }>(res.stdout)
  const listPngs = () =>
    existsSync(outDir)
      ? readdirSync(outDir)
          .filter((name) => name.toLowerCase().endsWith('.png'))
          .sort()
          .map((name) => join(outDir, name))
      : []
  return {
    ok: res.status === 0,
    framePaths:
      parsed?.frames?.map((f) => f.path).filter((p): p is string => Boolean(p)) ?? listPngs(),
    contactSheets: (parsed?.contactSheets ?? []).filter((path) => existsSync(path)),
    output: res.stderr.trim() || res.stdout.trim(),
  }
}

/** Read the JSON that a command prints after its status lines. */
function parseTrailingJson<T>(raw: string): T | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as T
    } catch {
      // Fall through to scan for a trailing JSON block after status output
    }
  }
  const matches = trimmed.matchAll(/(?:^|\r?\n)\{/g)
  for (const m of matches) {
    const idx = m.index === undefined ? -1 : m.index + (m[0].startsWith('{') ? 0 : m[0].length - 1)
    if (idx < 0) continue
    try {
      return JSON.parse(trimmed.slice(idx)) as T
    } catch {
      // Try next opening brace at line start
    }
  }
  return null
}
