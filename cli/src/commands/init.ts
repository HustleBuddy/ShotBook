import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { ProjectConfig } from '@shotbook/shared'
import { CliError, info, ok, printSuccess, warn } from '../output.ts'
import { repoAssetPath } from '../project.ts'
import { writeSfxPack } from './sfx.ts'

export interface InitOptions {
  starter?: string
  dir?: string
  brandOnly?: boolean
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

  const targetDir = resolve(opts.dir ?? (opts.brandOnly ? '.' : starterName))
  const starterDir = join(startersRoot, starterName)

  if (opts.brandOnly) {
    mkdirSync(targetDir, { recursive: true })
    for (const sub of ['audio', 'assets', 'sfx', 'brand']) {
      mkdirSync(join(targetDir, sub), { recursive: true })
    }

    const cfgPath = join(targetDir, 'shotbook.json')
    if (!existsSync(cfgPath)) {
      const starterCfg = join(starterDir, 'shotbook.json')
      if (existsSync(starterCfg)) {
        const cfg = JSON.parse(readFileSync(starterCfg, 'utf8')) as ProjectConfig
        cfg.name = basename(targetDir)
        writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8')
      }
    }

    const designPath = join(targetDir, 'brand', 'design.json')
    const starterDesign = join(starterDir, 'brand', 'design.json')
    if (!existsSync(designPath) && existsSync(starterDesign)) {
      cpSync(starterDesign, designPath)
    }

    const staleFiles = ['script.txt', 'shots.json', join('audio', 'words.json')].filter((rel) =>
      existsSync(join(targetDir, rel)),
    )

    if (opts.json) {
      printSuccess(
        {
          starter: starterName,
          projectDir: targetDir,
          brandOnly: true,
          existingVideoFiles: staleFiles,
        },
        true,
      )
      return
    }

    ok(`Prepared Shotbook workspace & brand scaffold in ${targetDir}`)
    if (staleFiles.length > 0) {
      warn(
        `Existing video files found (${staleFiles.join(', ')}); verify they match your brand before building`,
      )
    }
    info('\n  Next:')
    info('    1. Run `shotbook assets` to inspect existing product images')
    info('    2. Run `shotbook brand init` / `shotbook brand check` / `shotbook brand preview`')
    return
  }

  const projectFiles = ['shotbook.json', 'shots.json', 'script.txt', 'story.json']
  if (projectFiles.some((name) => existsSync(join(targetDir, name)))) {
    throw new CliError(
      'PROJECT_EXISTS',
      `A Shotbook project or script already exists in ${targetDir}.`,
      'Pick a new folder name (`shotbook init saas-demo my-next-video`), or pass `--brand-only` to scaffold brand/config around existing files.',
    )
  }

  mkdirSync(targetDir, { recursive: true })
  cpSync(starterDir, targetDir, { recursive: true })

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

  // Starters ship without audio, so make the sounds this one plays
  const isStory = existsSync(join(targetDir, 'story.json'))
  if (isStory) writeSfxPack(join(targetDir, 'sfx'))

  if (opts.json) {
    printSuccess({ starter: starterName, projectDir: targetDir }, true)
    return
  }

  ok(`Created ${starterName} project in ${targetDir}`)
  info('\n  Next:')
  if (isStory) {
    info('    1. Run `shotbook tts story.json` to voice the example, or write your own story first')
    info('    2. Run `shotbook build && shotbook storyboard`')
    info('    3. Change the people, moods, and props in scenes/kit.js')
    return
  }
  info(
    '    1. Drop your recorded voiceover at audio/voice.mp3 (or edit script.txt for `shotbook tts`)',
  )
  info('    2. Run `shotbook transcribe audio/voice.mp3`')
  info('    3. Run `shotbook build && shotbook storyboard`')
}
