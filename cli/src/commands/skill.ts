import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CliError, info, ok, printSuccess } from '../output.ts'
import { repoAssetPath } from '../project.ts'

const SKILL_NAME = 'shotbook'

interface AgentTarget {
  name: string
  home: string
  skills: string
}

export function detectAgents(home = homedir(), env = process.env): AgentTarget[] {
  const config = env.XDG_CONFIG_HOME || join(home, '.config')
  const shared = join(home, '.agents', 'skills')
  return [
    { name: 'Claude Code', home: join(home, '.claude'), skills: join(home, '.claude', 'skills') },
    { name: 'Codex', home: join(home, '.codex'), skills: shared },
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

export function skillCommand(
  opts: { off: boolean; quiet: boolean; json: boolean },
  home = homedir(),
): void {
  const found = detectAgents(home).filter((a) => existsSync(a.home))
  const folders = [...new Set(found.map((a) => join(a.skills, SKILL_NAME)))]
  const names = found.map((a) => a.name).filter((n) => n !== 'Other agents')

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

  if (opts.json) {
    printSuccess({ agents: names, folders }, true)
    return
  }
  const label = names.length > 0 ? names.join(', ') : 'your coding agents'
  if (opts.quiet) return void info(`  Taught ${label} to use Shotbook`)
  ok(`Installed Shotbook skill for ${label}`)
}
