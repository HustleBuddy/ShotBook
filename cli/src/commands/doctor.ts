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

function checkPythonModule(
  name: string,
  required: boolean,
  py: { cmd: string; prefixArgs: string[] } | null,
  moduleName: string,
  installHint: string,
): ToolCheck {
  if (!py) {
    return { name, required, installed: false, installHint: 'Install Python 3.10+ first.' }
  }
  const distName = moduleName.replaceAll('_', '-')
  const code = `import importlib.util, importlib.metadata; spec = importlib.util.find_spec('${moduleName}'); ver = 'installed'
if spec:
    try: ver = importlib.metadata.version('${distName}')
    except Exception: pass
print(ver if spec else '')`
  const res = runCommand(py.cmd, [...py.prefixArgs, '-c', code])
  const ver = firstLine(res.stdout)
  if (res.status === 0 && ver.length > 0) {
    return { name, required, installed: true, version: ver }
  }
  return { name, required, installed: false, installHint }
}

export function collectDoctorReport(): DoctorReport {
  const py = findPythonCommand()
  const hf = resolveHyperframesCommand()
  const isWin = process.platform === 'win32'

  const tools: ToolCheck[] = [
    checkCmd('bun', true, 'bun', ['--version'], 'Install Bun: https://bun.sh'),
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
          version: firstLine(runCommand(py.cmd, [...py.prefixArgs, '--version']).stdout),
        }
      : {
          name: 'python',
          required: true,
          installed: false,
          installHint: 'Install Python 3.10+: https://www.python.org/downloads/',
        },
    checkPythonModule(
      'faster-whisper',
      false,
      py,
      'faster_whisper',
      'Install local transcription: pip install faster-whisper',
    ),
    checkPythonModule(
      'edge-tts',
      false,
      py,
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
      installHint: `Outdated in ${skillSync.outdatedAgents.join(', ')}; run: shotbook skill`,
    })
  } else if (skillSync.status === 'missing') {
    tools.push({
      name: 'shotbook-skill',
      required: false,
      installed: false,
      installHint: `Missing in ${skillSync.missingAgents.join(', ')}; run: shotbook skill`,
    })
  }

  const repo = resolveShotbookRepoRoot()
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
    t.installed ? (t.version ?? 'installed') : 'missing',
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
