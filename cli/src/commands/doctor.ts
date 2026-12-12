import { type DoctorReport, SHOTBOOK_VERSION, type ToolCheck } from '@shotbook/shared'
import { c, info, ok, printSuccess, table, warn } from '../output.ts'
import {
  findPythonCommand,
  readBuildInfo,
  resolveHyperframesCommand,
  resolveShotbookRepoRoot,
  runCommand,
} from '../project.ts'
import { checkSkillSync } from './skill.ts'

function firstLine(s: string): string {
  return s.trim().split(/\r?\n/)[0]?.trim() ?? ''
}

function checkCmd(
  name: string,
  required: boolean,
  cmd: string,
  args: string[],
  installHint: string,
): ToolCheck {
  const res = runCommand(cmd, args)
  if (res.status === 0) {
    return {
      name,
      required,
      installed: true,
      version: firstLine(res.stdout) || firstLine(res.stderr),
    }
  }
  return {
    name,
    required,
    installed: false,
    installHint,
  }
}

function probePythonBundle(py: { cmd: string; prefixArgs: string[] } | null): {
  pythonVersion?: string
  modules: Record<string, string | null>
} {
  if (!py) return { modules: {} }
  const code = `import importlib.metadata, importlib.util, json, sys
mods = {}
for m, d in [("faster_whisper", "faster-whisper"), ("edge_tts", "edge-tts")]:
    if importlib.util.find_spec(m):
        try:
            mods[m] = importlib.metadata.version(d)
        except Exception:
            mods[m] = "installed"
    else:
        mods[m] = None
print(json.dumps({"python": f"{sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]}", "modules": mods}))`
  const res = runCommand(py.cmd, [...py.prefixArgs, '-c', code])
  if (res.status === 0) {
    try {
      const parsed = JSON.parse(res.stdout.trim()) as {
        python?: string
        modules?: Record<string, string | null>
      }
      return {
        pythonVersion: parsed.python,
        modules: parsed.modules ?? {},
      }
    } catch {
      // Fallback to basic version call
    }
  }
  const ver = firstLine(runCommand(py.cmd, [...py.prefixArgs, '--version']).stdout)
  return { pythonVersion: ver || undefined, modules: {} }
}

/**
 * `fromSource` is true when running from a Shotbook source checkout (Bun is needed there to
 * build and test). npm installs run on Node alone, so Bun is not checked for them.
 */
export function collectDoctorReport(opts: { fromSource?: boolean } = {}): DoctorReport {
  const repo = resolveShotbookRepoRoot()
  const fromSource = opts.fromSource ?? repo !== null
  const py = findPythonCommand()
  const hf = resolveHyperframesCommand()
  const pyInfo = probePythonBundle(py)
  const isWin = process.platform === 'win32'

  const makePyModuleCheck = (name: string, moduleName: string, installHint: string): ToolCheck => {
    if (!py) {
      return { name, required: false, installed: false, installHint: 'Install Python 3.10+ first.' }
    }
    const ver = pyInfo.modules[moduleName]
    if (ver) return { name, required: false, installed: true, version: ver }
    return { name, required: false, installed: false, installHint }
  }

  const tools: ToolCheck[] = [
    ...(fromSource
      ? [
          checkCmd(
            'bun',
            true,
            'bun',
            ['--version'],
            'Install Bun: https://bun.sh (needed to run Shotbook from source)',
          ),
        ]
      : []),
    checkCmd('node', true, 'node', ['--version'], 'Install Node.js 22+: https://nodejs.org'),
    checkCmd(
      'ffmpeg',
      true,
      'ffmpeg',
      ['-version'],
      isWin
        ? 'Run: winget install Gyan.FFmpeg'
        : 'Run: brew install ffmpeg (or apt install ffmpeg)',
    ),
    checkCmd(
      'ffprobe',
      true,
      'ffprobe',
      ['-version'],
      isWin
        ? 'Run: winget install Gyan.FFmpeg'
        : 'Run: brew install ffmpeg (or apt install ffmpeg)',
    ),
    hf
      ? checkCmd(
          'hyperframes',
          true,
          hf.cmd,
          [...hf.prefixArgs, '--version'],
          'Install HyperFrames: npm i -g hyperframes (see https://github.com/heygen-com/hyperframes)',
        )
      : {
          name: 'hyperframes',
          required: true,
          installed: false,
          installHint:
            'Install HyperFrames: npm i -g hyperframes (see https://github.com/heygen-com/hyperframes)',
        },
    py
      ? {
          name: 'python',
          required: true,
          installed: true,
          version: pyInfo.pythonVersion ?? '3.10+',
        }
      : {
          name: 'python',
          required: true,
          installed: false,
          installHint: 'Install Python 3.10+: https://www.python.org/downloads/',
        },
    makePyModuleCheck(
      'faster-whisper',
      'faster_whisper',
      'Install local transcription: pip install faster-whisper',
    ),
    makePyModuleCheck(
      'edge-tts',
      'edge_tts',
      'Install free fallback TTS: pip install edge-tts (optional if recording your own voice)',
    ),
  ]

  const skillSync = checkSkillSync()
  if (skillSync.status === 'synced') {
    tools.push({
      name: 'shotbook-skill',
      required: false,
      installed: true,
      version: `synced v${SHOTBOOK_VERSION} (${skillSync.detectedAgents.join(', ')})`,
    })
  } else if (skillSync.status === 'outdated') {
    tools.push({
      name: 'shotbook-skill',
      required: false,
      installed: false,
      version: 'outdated',
      installHint: `Outdated in ${skillSync.outdatedAgents.join(', ')}; run: shotbook skill (or npx shotbook skill)`,
    })
  } else if (skillSync.status === 'missing') {
    tools.push({
      name: 'shotbook-skill',
      required: false,
      installed: false,
      installHint: `Not installed in ${skillSync.missingAgents.join(', ')}; run: shotbook skill (or npx shotbook skill)`,
    })
  }

  const buildInfo = readBuildInfo()
  if (repo?.hasGit && buildInfo?.commit) {
    const headRes = runCommand('git', ['rev-parse', '--short', 'HEAD'], repo.repoRoot)
    const headCommit = headRes.status === 0 ? headRes.stdout.trim() : ''
    if (headCommit && headCommit !== buildInfo.commit) {
      tools.push({
        name: 'shotbook-build',
        required: false,
        installed: false,
        installHint: `CLI dist (${buildInfo.commit}) differs from git HEAD (${headCommit}); run: bun run build`,
      })
    }
  }

  const ready = tools.filter((t) => t.required).every((t) => t.installed)
  return {
    ready,
    platform: `${process.platform}-${process.arch}`,
    tools,
  }
}

export function doctorCommand(json: boolean): void {
  const report = collectDoctorReport()
  if (json) {
    printSuccess({ ...report }, true)
    return
  }

  const rows = report.tools.map((t) => [
    t.installed ? c.green('✓') : t.required ? c.red('✗') : c.yellow('!'),
    t.name,
    t.version ?? (t.installed ? 'installed' : 'missing'),
    t.installed ? '' : (t.installHint ?? ''),
  ])

  info(table([['', 'Tool', 'Status', 'Fix'], ...rows]))
  info('')
  if (report.ready) {
    ok('All required dependencies are ready')
  } else {
    warn('Some required tools are missing; fix the items marked ✗ above')
  }
}
