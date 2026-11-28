import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { ProjectConfig } from '@shotbook/shared'
import { CliError, info, ok, printSuccess } from '../output.ts'
import { repoAssetPath } from '../project.ts'

export interface InitOptions {
  starter?: string
  dir?: string
  json: boolean
}

export function listStarters(): string[] {
  const startersRoot = repoAssetPath('starters')
  if (!startersRoot) return []
  return readdirSync(startersRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
}

export function initCommand(opts: InitOptions): void {
  const startersRoot = repoAssetPath('starters')
  if (!startersRoot) {
    throw new CliError(
      'NO_STARTERS',
      "Couldn't find bundled starter templates.",
      'Run Shotbook from the repository or reinstall the CLI.',
    )
  }

  const available = listStarters()
  const defaultStarter = available.includes('saas-demo') ? 'saas-demo' : available[0]
  const starterName = opts.starter ?? defaultStarter
  if (!starterName || !available.includes(starterName)) {
    throw new CliError(
      'UNKNOWN_STARTER',
      `Unknown starter "${opts.starter ?? ''}". Available starters: ${available.join(', ')}.`,
      `Run: shotbook init ${defaultStarter ?? 'saas-demo'} my-video`,
    )
  }

  const targetDir = resolve(opts.dir ?? starterName)
  if (
    existsSync(join(targetDir, 'shotbook.json')) ||
    existsSync(join(targetDir, 'shots.json')) ||
    existsSync(join(targetDir, 'script.txt'))
  ) {
    throw new CliError(
      'PROJECT_EXISTS',
      `A Shotbook project or script already exists in ${targetDir}.`,
      'Pick a new folder name, e.g. `shotbook init saas-demo my-next-video`.',
    )
  }

  mkdirSync(targetDir, { recursive: true })
  cpSync(join(startersRoot, starterName), targetDir, { recursive: true })

  // Ensure standard empty work folders exist for immediate creator use
  for (const sub of ['audio', 'assets', 'sfx']) {
    mkdirSync(join(targetDir, sub), { recursive: true })
  }

  const cfgPath = join(targetDir, 'shotbook.json')
  if (existsSync(cfgPath)) {
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as ProjectConfig
    cfg.name = basename(targetDir)
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8')
  }

  if (opts.json) {
    printSuccess({ starter: starterName, projectDir: targetDir }, true)
    return
  }

  ok(`Created ${starterName} project in ${targetDir}`)
  info('\n  Next:')
  info(
    '    1. Drop your recorded voiceover at audio/voice.mp3 (or edit script.txt for `shotbook tts`)',
  )
  info('    2. Run `shotbook transcribe audio/voice.mp3`')
  info('    3. Run `shotbook build && shotbook storyboard`')
}
