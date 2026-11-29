import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative } from 'node:path'
import { CliError, info, ok, printSuccess } from '../output.ts'
import { repoAssetPath } from '../project.ts'

const SKILL_NAME = 'shotbook'

interface AgentTarget {
  name: string
  home: string
  skills: string
}

export interface SkillSyncReport {
  status: 'synced' | 'outdated' | 'missing' | 'no-agents' | 'no-source'
  detectedAgents: string[]
  outdatedAgents: string[]
  missingAgents: string[]
}

export function detectAgents(home = homedir(), env = process.env): AgentTarget[] {
  const config = env.XDG_CONFIG_HOME || join(home, '.config')
  const shared = join(home, '.agents', 'skills')
  return [
    { name: 'Claude Code', home: join(home, '.claude'), skills: join(home, '.claude', 'skills') },
    { name: 'Codex', home: join(home, '.codex'), skills: join(home, '.codex', 'skills') },
    { name: 'Cursor', home: join(home, '.cursor'), skills: join(home, '.cursor', 'skills') },
    { name: 'Gemini CLI', home: join(home, '.gemini'), skills: join(home, '.gemini', 'skills') },
    {
      name: 'OpenCode',
      home: join(config, 'opencode'),
      skills: join(config, 'opencode', 'skills'),
    },
    { name: 'Other agents', home: join(home, '.agents'), skills: shared },
  ]
}

function listFilesRelative(root: string, dir = root, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) listFilesRelative(root, full, out)
    else out.push(relative(root, full).replaceAll('\\', '/'))
  }
  return out
}

/** Check whether installed agent copies of `skills/shotbook/` match the CLI's bundled skill files. */
export function checkSkillSync(home = homedir(), env = process.env): SkillSyncReport {
  const skillDir = repoAssetPath('skills', SKILL_NAME)
  if (!skillDir || !existsSync(join(skillDir, 'SKILL.md'))) {
    return {
      status: 'no-source',
      detectedAgents: [],
      outdatedAgents: [],
      missingAgents: [],
    }
  }
  const found = detectAgents(home, env).filter((a) => existsSync(a.home))
  if (found.length === 0) {
    return {
      status: 'no-agents',
      detectedAgents: [],
      outdatedAgents: [],
      missingAgents: [],
    }
  }

  const sourceFiles = listFilesRelative(skillDir)
  const outdatedAgents: string[] = []
  const missingAgents: string[] = []

  for (const target of found) {
    const label = target.name === 'Other agents' ? '.agents' : target.name
    const installedRoot = join(target.skills, SKILL_NAME)
    if (!existsSync(join(installedRoot, 'SKILL.md'))) {
      missingAgents.push(label)
      continue
    }
    const installedFiles = listFilesRelative(installedRoot)
    const sameList =
      installedFiles.length === sourceFiles.length &&
      sourceFiles.every((f, idx) => installedFiles[idx] === f)
    const sameContents =
      sameList &&
      sourceFiles.every(
        (rel) =>
          readFileSync(join(skillDir, rel), 'utf8') ===
          readFileSync(join(installedRoot, rel), 'utf8'),
      )
    if (!sameContents) outdatedAgents.push(label)
  }

  const status =
    outdatedAgents.length > 0 ? 'outdated' : missingAgents.length > 0 ? 'missing' : 'synced'

  return {
    status,
    detectedAgents: found.map((a) => (a.name === 'Other agents' ? '.agents' : a.name)),
    outdatedAgents,
    missingAgents,
  }
}

/** Mirror `skills/shotbook/` into all detected coding agent directories without printing output. */
export function syncSkillsQuiet(home = homedir()): { agents: string[]; folders: string[] } {
  const found = detectAgents(home).filter((a) => existsSync(a.home))
  const folders = [...new Set(found.map((a) => join(a.skills, SKILL_NAME)))]
  const names = found.map((a) => a.name).filter((n) => n !== 'Other agents')
  if (folders.length === 0) return { agents: [], folders: [] }

  const skillDir = repoAssetPath('skills', SKILL_NAME)
  if (!skillDir || !existsSync(join(skillDir, 'SKILL.md'))) {
    throw new CliError(
      'NO_SKILL',
      "This copy of shotbook doesn't include skills/shotbook/SKILL.md.",
      'Run Shotbook from the repository or reinstall the CLI.',
    )
  }

  for (const dir of folders) {
    // Replace cleanly so removed or renamed reference files never linger across upgrades
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    cpSync(skillDir, dir, { recursive: true })
  }
  return { agents: names, folders }
}

export function skillCommand(
  opts: { off: boolean; quiet: boolean; json: boolean },
  home = homedir(),
): void {
  const found = detectAgents(home).filter((a) => existsSync(a.home))
  const folders = [...new Set(found.map((a) => join(a.skills, SKILL_NAME)))]

  if (opts.off) {
    for (const dir of folders) rmSync(dir, { recursive: true, force: true })
    if (opts.json) {
      printSuccess({ removed: folders }, true)
      return
    }
    return void ok('Removed the Shotbook skill')
  }

  if (folders.length === 0) {
    if (opts.json) {
      printSuccess({ agents: [], folders: [] }, true)
      return
    }
    if (opts.quiet) return
    throw new CliError(
      'NO_AGENTS',
      "Couldn't find a coding agent home directory on this computer.",
      'Install directly via `npx skills add HustleBuddy/ShotBook` or copy skills/shotbook/.',
    )
  }

  const { agents: names, folders: syncedFolders } = syncSkillsQuiet(home)

  if (opts.json) {
    printSuccess({ agents: names, folders: syncedFolders }, true)
    return
  }
  const label = names.length > 0 ? names.join(', ') : 'your coding agents'
  if (opts.quiet) return void info(`  Taught ${label} to use Shotbook`)
  ok(`Installed Shotbook skill for ${label}`)
}
