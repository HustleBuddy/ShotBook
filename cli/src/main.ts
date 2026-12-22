#!/usr/bin/env node
import { existsSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { SHOTBOOK_VERSION } from '@shotbook/shared'
import { assetsCommand, brandCommand } from './commands/brand.ts'
import { doctorCommand } from './commands/doctor.ts'
import { framesCommand } from './commands/frames.ts'
import { initCommand } from './commands/init.ts'
import {
  captionsCommand,
  stockCommand,
  tightenCommand,
  transcribeCommand,
  ttsCommand,
} from './commands/media.ts'
import { paceCommand } from './commands/pace.ts'
import {
  buildCommand,
  checkCommand,
  lintCommand,
  renderCommand,
  storyboardCommand,
} from './commands/pipeline.ts'
import { sfxCommand } from './commands/sfx.ts'
import { skillCommand } from './commands/skill.ts'
import { updateCommand } from './commands/update.ts'
import { COMMAND_HELP } from './help.ts'
import { CliError, c, printError, printSuccess } from './output.ts'
import { readBuildInfo } from './project.ts'

const HELP = `${c.bold('shotbook')} — edit videos in code from voiceover to verified MP4

${c.bold('Usage')}
  shotbook <command> [options]

${c.bold('Setup & project')}
  doctor                   Check FFmpeg, HyperFrames, Python, Whisper, Edge TTS, and skill sync
  update [--check]         Update Shotbook (npm or source checkout) and sync agent skills
  init [starter] [dir]     Create a project (saas-demo, short-reel, explainer; --brand-only)
  brand [check|preview|init] Validate WCAG contrast, preview brand/preview.html, or scaffold brand/
  assets                   Scan assets/ dimensions, alpha, roles, and update assets/README.md
  skill [--off]            Install or remove the Shotbook skill for coding agents

${c.bold('Voice & media')}
  tts [script|story.json]  Voiceover with free Edge TTS, Sarvam, or your own endpoint
  transcribe [audio]       Generate word-level timestamps (audio/words.json)
  tighten [audio]          Trim long pauses, normalize loudness, remap word timings
  captions [transcript]    Export .srt and styled .ass captions from word timestamps
  stock "<query>"          Fetch license-safe B-roll (Pexels -> Wikimedia -> AI prompt)
  sfx init                 Add a small pack of starter sound effects to sfx/

${c.bold('Build, storyboard & render')}
  lint                     Validate shots.json media, holds, and transcript gaps before rendering
  build                    Match shots.json against words and compile HyperFrames scenes
  storyboard               Render one still per scene + storyboard/index.html review sheet
  frames                   Save stills at exact times, a contact sheet, or the cover
  render                   Render final MP4 via HyperFrames + FFmpeg
  check [file]             Audit loudness (-14 LUFS), true peak, SFX spacing, and frames
  pace [file]              Score how much the video moves and list its weak moments

${c.bold('Global options')}
  --project <dir>          Project folder (default: nearest shotbook.json or cwd)
  --json                   Emit one parseable JSON object on stdout
  --verbose                Show stack traces on error
  --version                Print version
  --help                   Show this help`

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const json = argv.includes('--json')
  const verbose = argv.includes('--verbose')

  try {
    const parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: false,
      options: {
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
        json: { type: 'boolean', default: false },
        verbose: { type: 'boolean', default: false },
        quiet: { type: 'boolean', default: false },
        off: { type: 'boolean', default: false },
        check: { type: 'boolean', default: false },
        force: { type: 'boolean', default: false },
        'brand-only': { type: 'boolean', default: false },
        'update-readme': { type: 'boolean', default: false },
        name: { type: 'string' },
        theme: { type: 'string' },
        website: { type: 'string' },
        instagram: { type: 'string' },
        youtube: { type: 'string' },
        project: { type: 'string', short: 'p' },
        out: { type: 'string', short: 'o' },
        provider: { type: 'string', default: 'edge' },
        // `tts --voice <id>` takes a name, but `check --voice` is a switch
        voice: { type: argv.includes('check') ? 'boolean' : 'string' },
        rate: { type: 'string' },
        words: { type: 'string' },
        'no-words': { type: 'boolean', default: false },
        model: { type: 'string' },
        language: { type: 'string' },
        device: { type: 'string' },
        threads: { type: 'string' },
        orientation: { type: 'string', default: 'landscape' },
        transcript: { type: 'string' },
        format: { type: 'string', default: 'both' },
        'max-words': { type: 'string' },
        'save-frames': { type: 'boolean', default: false },
        quality: { type: 'string' },
        gpu: { type: 'boolean', default: false },
        'browser-gpu': { type: 'boolean', default: false },
        'no-browser-gpu': { type: 'boolean', default: false },
        'fast-capture': { type: 'boolean', default: false },
        workers: { type: 'string' },
        'ass-captions': { type: 'boolean', default: false },
        profile: { type: 'string' },
        at: { type: 'string' },
        every: { type: 'string' },
        cover: { type: 'boolean', default: false },
      },
    })

    const [cmd, ...rest] = parsed.positionals
    if (parsed.values.version) {
      const buildInfo = readBuildInfo()
      if (json) {
        printSuccess(
          {
            version: SHOTBOOK_VERSION,
            ...(buildInfo?.commit ? { commit: buildInfo.commit } : {}),
            ...(buildInfo?.builtAt ? { builtAt: buildInfo.builtAt } : {}),
          },
          true,
        )
        return
      }
      console.log(
        buildInfo?.commit
          ? `shotbook ${SHOTBOOK_VERSION} (${buildInfo.commit})`
          : `shotbook ${SHOTBOOK_VERSION}`,
      )
      return
    }
    if (!cmd || parsed.values.help) {
      const commandHelp = cmd ? COMMAND_HELP[cmd] : undefined
      console.log(
        commandHelp ? `${commandHelp}\n\nRun \`shotbook --help\` for all commands.` : HELP,
      )
      return
    }

    const projectDir = typeof parsed.values.project === 'string' ? parsed.values.project : undefined
    const outPath = typeof parsed.values.out === 'string' ? parsed.values.out : undefined

    switch (cmd) {
      case 'doctor':
        doctorCommand(json)
        break
      case 'init': {
        const brandOnly = Boolean(parsed.values['brand-only'])
        const hasStarterFlag =
          rest[0] === 'saas-demo' || rest[0] === 'short-reel' || rest[0] === 'explainer'
        const starter = brandOnly && !hasStarterFlag ? undefined : rest[0]
        const dir = brandOnly && !hasStarterFlag ? rest[0] : rest[1]
        initCommand({ starter, dir, brandOnly, json })
        break
      }
      case 'brand':
        brandCommand({
          action: rest[0],
          projectDir,
          outPath,
          name: typeof parsed.values.name === 'string' ? parsed.values.name : undefined,
          theme: typeof parsed.values.theme === 'string' ? parsed.values.theme : undefined,
          website: typeof parsed.values.website === 'string' ? parsed.values.website : undefined,
          instagram:
            typeof parsed.values.instagram === 'string' ? parsed.values.instagram : undefined,
          youtube: typeof parsed.values.youtube === 'string' ? parsed.values.youtube : undefined,
          force: Boolean(parsed.values.force),
          json,
        })
        break
      case 'assets':
        assetsCommand({
          updateReadme: Boolean(parsed.values['update-readme']),
          projectDir,
          json,
        })
        break
      case 'tts':
        ttsCommand({
          scriptPath: rest[0],
          outPath,
          wordsOutPath: typeof parsed.values.words === 'string' ? parsed.values.words : undefined,
          noWords: Boolean(parsed.values['no-words']),
          provider: String(parsed.values.provider ?? 'edge'),
          voice: typeof parsed.values.voice === 'string' ? parsed.values.voice : undefined,
          rate: typeof parsed.values.rate === 'string' ? parsed.values.rate : undefined,
          model: typeof parsed.values.model === 'string' ? parsed.values.model : undefined,
          language: typeof parsed.values.language === 'string' ? parsed.values.language : undefined,
          projectDir,
          json,
        })
        break
      case 'transcribe': {
        const rawThreads = parsed.values.threads
        let threads: number | undefined
        if (typeof rawThreads === 'string' && rawThreads.trim().length > 0) {
          const parsedThreads = Number.parseInt(rawThreads, 10)
          if (!Number.isFinite(parsedThreads) || parsedThreads < 1) {
            throw new CliError(
              'INVALID_FLAG',
              `Invalid --threads value "${rawThreads}".`,
              'Pass a positive integer like `--threads 4`.',
            )
          }
          threads = parsedThreads
        }
        transcribeCommand({
          audioPath: rest[0],
          outPath,
          model: typeof parsed.values.model === 'string' ? parsed.values.model : undefined,
          language: typeof parsed.values.language === 'string' ? parsed.values.language : undefined,
          device: typeof parsed.values.device === 'string' ? parsed.values.device : undefined,
          threads,
          projectDir,
          json,
        })
        break
      }
      case 'tighten':
        tightenCommand({
          audioPath: rest[0],
          transcriptPath:
            typeof parsed.values.transcript === 'string' ? parsed.values.transcript : undefined,
          projectDir,
          json,
        })
        break
      case 'captions': {
        const rawMaxWords = parsed.values['max-words']
        let maxWords: number | undefined
        if (typeof rawMaxWords === 'string' && rawMaxWords.trim().length > 0) {
          const parsedMax = Number.parseInt(rawMaxWords, 10)
          if (!Number.isFinite(parsedMax) || parsedMax < 1) {
            throw new CliError(
              'INVALID_FLAG',
              `Invalid --max-words value "${rawMaxWords}".`,
              'Pass a positive integer like `--max-words 5`.',
            )
          }
          maxWords = parsedMax
        }
        captionsCommand({
          transcriptPath: rest[0],
          outPath,
          format: String(parsed.values.format ?? 'both'),
          maxWords,
          projectDir,
          json,
        })
        break
      }
      case 'stock': {
        const query = rest.join(' ').trim()
        if (!query) {
          throw new CliError(
            'MISSING_QUERY',
            'Missing stock query.',
            'Usage: shotbook stock "laptop dark desk"',
          )
        }
        stockCommand({
          query,
          outDir: outPath,
          orientation: String(parsed.values.orientation ?? 'landscape'),
          projectDir,
          json,
        })
        break
      }
      case 'sfx':
        sfxCommand({ action: rest[0], force: Boolean(parsed.values.force), projectDir, json })
        break
      case 'lint':
        lintCommand({ projectDir, json })
        break
      case 'build':
        await buildCommand({ projectDir, json })
        break
      case 'storyboard':
        storyboardCommand({
          projectDir,
          force: Boolean(parsed.values.force),
          json,
        })
        break
      case 'frames':
        await framesCommand({
          at: typeof parsed.values.at === 'string' ? parsed.values.at : undefined,
          every: typeof parsed.values.every === 'string' ? parsed.values.every : undefined,
          cover: Boolean(parsed.values.cover),
          projectDir,
          json,
        })
        break
      case 'render':
        renderCommand({
          outPath,
          projectDir,
          quality: typeof parsed.values.quality === 'string' ? parsed.values.quality : undefined,
          gpu: Boolean(parsed.values.gpu),
          browserGpu: Boolean(parsed.values['browser-gpu']),
          noBrowserGpu: Boolean(parsed.values['no-browser-gpu']),
          fastCapture: Boolean(parsed.values['fast-capture']),
          workers: typeof parsed.values.workers === 'string' ? parsed.values.workers : undefined,
          assCaptions: Boolean(parsed.values['ass-captions']),
          json,
        })
        break
      case 'check':
        await checkCommand({
          targetPath: rest[0],
          saveFrames: Boolean(parsed.values['save-frames']),
          voice: parsed.values.voice
            ? {
                model: typeof parsed.values.model === 'string' ? parsed.values.model : undefined,
                language:
                  typeof parsed.values.language === 'string' ? parsed.values.language : undefined,
              }
            : undefined,
          projectDir,
          json,
        })
        break
      case 'pace':
        await paceCommand({
          targetPath: rest[0],
          profile: typeof parsed.values.profile === 'string' ? parsed.values.profile : undefined,
          projectDir,
          json,
        })
        break
      case 'skill':
        skillCommand({
          off: Boolean(parsed.values.off),
          quiet: Boolean(parsed.values.quiet),
          json,
        })
        break
      case 'update':
        updateCommand({
          check: Boolean(parsed.values.check),
          force: Boolean(parsed.values.force),
          json,
        })
        break
      default:
        throw new CliError(
          'UNKNOWN_COMMAND',
          `Unknown command "${cmd}".`,
          'Run `shotbook --help` to see available commands.',
        )
    }
  } catch (err) {
    printError(err, json, verbose)
    process.exitCode = 1
  }
}

function isExecutedDirectly(): boolean {
  const argv1 = process.argv[1]
  if (!argv1 || !existsSync(argv1)) return false
  try {
    return realpathSync(resolve(argv1)) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isExecutedDirectly()) {
  void main()
}
