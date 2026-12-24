import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import {
  type Dirent,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { collectDoctorReport } from '../src/commands/doctor.ts'
import { checkSkillSync, skillCommand } from '../src/commands/skill.ts'
import {
  loadBrandDesign,
  resolveHyperframesCommand,
  resolveShotbookRepoRoot,
} from '../src/project.ts'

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
  test('doctor requires Bun only when running from source', () => {
    const npmReport = collectDoctorReport({ fromSource: false })
    expect(npmReport.tools.find((t) => t.name === 'bun')).toBeUndefined()
    const sourceReport = collectDoctorReport({ fromSource: true })
    expect(sourceReport.tools.find((t) => t.name === 'bun')?.required).toBe(true)
    // Each report probes FFmpeg, Python, and HyperFrames, which can take several seconds
  }, 60_000)

  test('prints version in JSON envelope', () => {
    const res = runCli(['--version', '--json'])
    expect(res.status).toBe(0)
    const parsed = JSON.parse(res.stdout) as { ok: boolean; data: { version: string } }
    expect(parsed.ok).toBe(true)
    expect(parsed.data.version).toBe('0.1.1')
  })

  test('npm package and Claude Code plugin versions match SHOTBOOK_VERSION', () => {
    const res = runCli(['--version', '--json'])
    const { version } = (JSON.parse(res.stdout) as { data: { version: string } }).data
    const readJson = (...p: string[]) =>
      JSON.parse(readFileSync(join(REPO_ROOT, ...p), 'utf8')) as {
        version?: string
        plugins?: { version: string }[]
      }
    expect(readJson('cli', 'package.json').version).toBe(version)
    expect(readJson('plugins', 'shotbook', '.claude-plugin', 'plugin.json').version).toBe(version)
    expect(readJson('.claude-plugin', 'marketplace.json').plugins?.[0]?.version).toBe(version)
  })

  test('npm package and READMEs carry the plugin description and keywords', () => {
    const readJson = (...p: string[]) =>
      JSON.parse(readFileSync(join(REPO_ROOT, ...p), 'utf8')) as {
        description: string
        keywords: string[]
      }
    const plugin = readJson('plugins', 'shotbook', '.claude-plugin', 'plugin.json')
    const npm = readJson('cli', 'package.json')
    // Shared pitch: the plugin description up to its install note
    const pitch = plugin.description.split(' Runs locally')[0] ?? ''
    expect(pitch.length).toBeGreaterThan(100)
    expect(npm.description.startsWith(pitch)).toBe(true)
    for (const kw of plugin.keywords) expect(npm.keywords).toContain(kw)

    const tagline = pitch.split('. ')[0] ?? ''
    for (const readme of [join(REPO_ROOT, 'README.md'), join(REPO_ROOT, 'cli', 'README.md')]) {
      expect(readFileSync(readme, 'utf8')).toContain(`**${tagline}.**`)
    }
  })

  test('Claude Code plugin skill copy matches skills/shotbook (run `bun run sync:plugin`)', () => {
    const src = join(REPO_ROOT, 'skills', 'shotbook')
    const copy = join(REPO_ROOT, 'plugins', 'shotbook', 'skills', 'shotbook')
    const list = (root: string): string[] =>
      (readdirSync(root, { recursive: true, withFileTypes: true }) as Dirent[])
        .filter((e) => e.isFile())
        .map((e) => relative(root, join(e.parentPath, e.name)).replaceAll('\\', '/'))
        .sort()
    const read = (p: string) => readFileSync(p, 'utf8').replaceAll('\r\n', '\n')
    expect(list(copy)).toEqual(list(src))
    for (const rel of list(src)) {
      expect(read(join(copy, rel))).toBe(read(join(src, rel)))
    }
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
      expect(built.data.sceneCount).toBe(4)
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
      const versionData = JSON.parse(nodeVersionRes.stdout).data as {
        version: string
        commit?: string
        builtAt?: string
      }
      expect(versionData.version).toBe('0.1.1')
      expect(versionData.commit).toBeTruthy()
      expect(existsSync(join(REPO_ROOT, 'cli', 'dist', 'build-info.json'))).toBe(true)
      expect(
        existsSync(
          join(REPO_ROOT, 'cli', 'dist', 'skills', 'shotbook', 'references', 'brand-onboarding.md'),
        ),
      ).toBe(true)

      expect(resolveShotbookRepoRoot()?.repoRoot).toBe(REPO_ROOT)
      const updateCheck = runCli(['update', '--check', '--json'])
      expect(updateCheck.status).toBe(0)
      const updateJson = JSON.parse(updateCheck.stdout) as {
        ok: boolean
        data: { mode: string; localCommit: string; distMatchesHead: boolean }
      }
      expect(updateJson.ok).toBe(true)
      expect(updateJson.data.mode).toBe('git')
      expect(updateJson.data.localCommit).toBeTruthy()
      expect(updateJson.data.distMatchesHead).toBe(true)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 15_000)

  test('check exits non-zero when audio fails LUFS target or frames are solid blank', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'shotbook-chk-'))
    const wav = join(tmp, 'quiet.wav')
    const blankMp4 = join(tmp, 'blank.mp4')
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

      spawnSync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=640x360:d=2',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=2',
          '-af',
          'loudnorm=I=-14:TP=-2:LRA=7',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-shortest',
          blankMp4,
        ],
        { windowsHide: true },
      )
      const blankRes = runCli(['check', blankMp4, '--json'])
      expect(blankRes.status).toBe(1)
      const blankParsed = JSON.parse(blankRes.stdout) as {
        ok: boolean
        data: { passed: boolean; frameAudit?: { passed: boolean; blankFrames: number } }
      }
      expect(blankParsed.ok).toBe(true)
      expect(blankParsed.data.passed).toBe(false)
      expect(blankParsed.data.frameAudit?.passed).toBe(false)
      expect(blankParsed.data.frameAudit?.blankFrames).toBeGreaterThan(0)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 15_000)

  test('check explains a video with no sound', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'shotbook-mute-'))
    const video = join(tmp, 'mute.mp4')
    try {
      spawnSync(
        'ffmpeg',
        ['-y', '-f', 'lavfi', '-i', 'testsrc=s=640x360:d=1', '-pix_fmt', 'yuv420p', video],
        { windowsHide: true },
      )
      const res = runCli(['check', video, '--json'])
      expect(res.status).toBe(1)
      const { error } = JSON.parse(res.stdout) as {
        error: { code: string; message: string; hint: string }
      }
      expect(error.code).toBe('NO_AUDIO_STREAM')
      expect(error.message).toContain('has no sound')
      expect(error.hint).toContain('shotbook build')
      expect(res.stdout).not.toContain('ffmpeg version')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 15_000)

  test('pace scores movement and exits non-zero when a video falls short', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'shotbook-pace-'))
    const makeVideo = (name: string, source: string) => {
      const file = join(tmp, name)
      const res = spawnSync(
        'ffmpeg',
        ['-y', '-v', 'error', '-f', 'lavfi', '-i', source, '-pix_fmt', 'yuv420p', file],
        { windowsHide: true },
      )
      expect(res.status).toBe(0)
      return file
    }
    type Report = {
      ok: boolean
      data: { passed: boolean; score: number; profile: string; checks: { id: string }[] }
      error: { code: string }
    }
    const pace = (...args: string[]) => {
      const res = runCli(['pace', ...args, '--json'])
      return { status: res.status, report: JSON.parse(res.stdout) as Report }
    }
    try {
      const still = pace(makeVideo('still.mp4', 'color=c=navy:s=320x180:r=30:d=3'))
      expect(still.status).toBe(1)
      expect(still.report.data.passed).toBe(false)
      expect(still.report.data.profile).toBe('standard')

      const busyFile = makeVideo('busy.mp4', 'testsrc2=size=320x180:rate=30:duration=3')
      const busy = pace(busyFile, '--profile', 'calm')
      expect(busy.report.data.score).toBeGreaterThan(still.report.data.score)
      expect(busy.report.data.checks.map((pc) => pc.id)).toContain('flashes')

      const badProfile = pace(busyFile, '--profile', 'frantic')
      expect(badProfile.status).toBe(1)
      expect(badProfile.report.error.code).toBe('INVALID_FLAG')
      expect(pace(join(tmp, 'missing.mp4')).report.error.code).toBe('NO_MEDIA_TO_CHECK')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 30_000)

  test("explains pace profiles and caption modes it can't use", () => {
    const tmp = mkdtempSync(join(tmpdir(), 'shotbook-motion-'))
    const proj = join(tmp, 'reel')
    const errorOf = (args: string[]) =>
      (
        JSON.parse(runCli([...args, '--project', proj, '--json']).stdout) as {
          error?: { code: string }
        }
      ).error?.code
    try {
      expect(runCli(['init', 'short-reel', proj, '--json']).status).toBe(0)
      expect(runCli(['build', '--project', proj, '--json']).status).toBe(0)
      // The starter ships with kinetic captions, which FFmpeg subtitles can't draw
      expect(errorOf(['render', '--ass-captions'])).toBe('INVALID_FLAG')

      const brandFile = join(proj, 'brand', 'design.json')
      const saved = readFileSync(brandFile, 'utf8')
      type Brand = { pace: { profile: string }; captions: { mode: string; position?: string } }
      const buildWith = (edit: (brand: Brand) => void) => {
        const brand = JSON.parse(saved) as Brand
        edit(brand)
        writeFileSync(brandFile, JSON.stringify(brand))
        return errorOf(['build'])
      }
      expect(buildWith((b) => Object.assign(b.pace, { profile: 'frantic' }))).toBe('INVALID_BRAND')
      expect(buildWith((b) => Object.assign(b.captions, { mode: 'karaoke' }))).toBe('INVALID_BRAND')
      expect(buildWith((b) => Object.assign(b.captions, { position: 'left' }))).toBe(
        'INVALID_BRAND',
      )
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 30_000)

  test('captions generates .srt and .ass files synchronized with brand tokens', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'shotbook-cap-'))
    const proj = join(tmp, 'cap-demo')
    try {
      expect(runCli(['init', 'short-reel', proj, '--json']).status).toBe(0)
      const res = runCli(['captions', '--project', proj, '--json'])
      expect(res.status).toBe(0)
      const parsed = JSON.parse(res.stdout) as {
        ok: boolean
        data: { cueCount: number; files: string[] }
      }
      expect(parsed.ok).toBe(true)
      expect(parsed.data.cueCount).toBeGreaterThan(0)
      expect(existsSync(join(proj, 'audio', 'captions.srt'))).toBe(true)
      expect(existsSync(join(proj, 'audio', 'captions.ass'))).toBe(true)
      expect(readFileSync(join(proj, 'audio', 'captions.ass'), 'utf8')).toContain('PlayResY: 1920')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 15_000)

  test('skillCommand installs SKILL.md and references recursively and removes stale files', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'shotbook-skill-'))
    try {
      const claudeSkillDir = join(tmp, '.claude', 'skills', 'shotbook')
      const codexSkillDir = join(tmp, '.codex', 'skills', 'shotbook')
      mkdirSync(claudeSkillDir, { recursive: true })
      mkdirSync(join(tmp, '.codex'), { recursive: true })
      mkdirSync(join(tmp, '.agents'), { recursive: true })
      writeFileSync(join(claudeSkillDir, 'stale.md'), 'obsolete')
      expect(checkSkillSync(tmp).status).toBe('missing')

      writeFileSync(join(claudeSkillDir, 'SKILL.md'), 'outdated-skill')
      expect(checkSkillSync(tmp).status).toBe('outdated')

      skillCommand({ off: false, quiet: true, json: false }, tmp)

      expect(checkSkillSync(tmp).status).toBe('synced')
      expect(existsSync(join(claudeSkillDir, 'stale.md'))).toBe(false)
      const expectedFiles = [
        'SKILL.md',
        join('references', 'creator-interview.md'),
        join('references', 'brand-onboarding.md'),
        join('references', 'script-and-audio.md'),
        join('references', 'scene-catalog.md'),
        join('references', 'render-qc.md'),
      ]
      for (const dir of [
        claudeSkillDir,
        codexSkillDir,
        join(tmp, '.agents', 'skills', 'shotbook'),
      ]) {
        for (const rel of expectedFiles) {
          expect(existsSync(join(dir, rel))).toBe(true)
        }
      }

      skillCommand({ off: true, quiet: true, json: false }, tmp)
      expect(existsSync(claudeSkillDir)).toBe(false)
      expect(existsSync(codexSkillDir)).toBe(false)
      expect(existsSync(join(tmp, '.agents', 'skills', 'shotbook'))).toBe(false)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 15_000)

  test('loadBrandDesign normalizes optional brand sources metadata', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'shotbook-brand-'))
    try {
      mkdirSync(join(tmp, 'brand'), { recursive: true })
      writeFileSync(
        join(tmp, 'brand', 'design.json'),
        JSON.stringify({
          name: 'Acme Studio',
          sources: {
            website: ' https://acme.example ',
            localRefs: ['./apps/web', '  '],
            youtube: ' @acme ',
            instagram: '@acme.ig',
            references: ['https://ref.example'],
          },
          rules: ['Keep captions clean', 42],
        }),
      )

      const { found, brand } = loadBrandDesign(tmp)
      expect(found).toBe(true)
      expect(brand.name).toBe('Acme Studio')
      expect(brand.sources).toEqual({
        website: 'https://acme.example',
        localRefs: ['./apps/web'],
        youtube: '@acme',
        instagram: '@acme.ig',
        references: ['https://ref.example'],
      })
      expect(brand.rules).toEqual(['Keep captions clean'])
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  test('init --brand-only, assets, brand check, and brand preview work around existing assets', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'shotbook-brand-cli-'))
    try {
      mkdirSync(join(tmp, 'assets'), { recursive: true })
      const tinyPng = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x03, 0x78, 0x00, 0x00, 0x00, 0xde, 0x08, 0x06,
      ])
      writeFileSync(join(tmp, 'assets', 'logo-horizontal-dark.png'), tinyPng)
      writeFileSync(join(tmp, 'script.txt'), 'Old starter copy')

      const initRes = runCli(['init', '--brand-only', tmp, '--json'])
      expect(initRes.status).toBe(0)
      const initJson = JSON.parse(initRes.stdout) as {
        ok: boolean
        data: { brandOnly: boolean; existingVideoFiles: string[] }
      }
      expect(initJson.ok).toBe(true)
      expect(initJson.data.brandOnly).toBe(true)
      expect(initJson.data.existingVideoFiles).toContain('script.txt')

      const assetsRes = runCli(['assets', '--update-readme', '--project', tmp, '--json'])
      expect(assetsRes.status).toBe(0)
      const assetsJson = JSON.parse(assetsRes.stdout) as {
        ok: boolean
        data: { readmeUpdated: boolean; assets: Array<{ kind: string }> }
      }
      expect(assetsJson.ok).toBe(true)
      expect(assetsJson.data.readmeUpdated).toBe(true)
      expect(assetsJson.data.assets[0]?.kind).toBe('logo-dark')

      const brandInitRes = runCli([
        'brand',
        'init',
        '--name',
        'DemoBrand',
        '--theme',
        'dark',
        '--website',
        'https://demo.example',
        '--instagram',
        '@demo.ig',
        '--force',
        '--project',
        tmp,
        '--json',
      ])
      expect(brandInitRes.status).toBe(0)
      expect(existsSync(join(tmp, 'brand', 'preview.html'))).toBe(true)
      const designRaw = JSON.parse(readFileSync(join(tmp, 'brand', 'design.json'), 'utf8')) as {
        logos?: { dark?: string }
        sources?: { instagram?: string }
      }
      expect(designRaw.logos?.dark).toBe('assets/logo-horizontal-dark.png')
      expect(designRaw.sources?.instagram).toBe('@demo.ig')

      const checkRes = runCli(['brand', 'check', '--project', tmp, '--json'])
      expect(checkRes.status).toBe(0)
      const checkJson = JSON.parse(checkRes.stdout) as { ok: boolean; data: { passed: boolean } }
      expect(checkJson.ok).toBe(true)
      expect(checkJson.data.passed).toBe(true)

      const previewRes = runCli(['brand', 'preview', '--project', tmp, '--json'])
      expect(previewRes.status).toBe(0)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 15_000)

  test('init -> build -> storyboard -> render -> check works end-to-end with HyperFrames', () => {
    const hf = resolveHyperframesCommand()
    if (!hf) return

    const tmp = mkdtempSync(join(tmpdir(), 'shotbook-e2e-'))
    const proj = join(tmp, 'launch-demo')
    try {
      const initRes = runCli(['init', 'saas-demo', proj, '--json'])
      expect(initRes.status).toBe(0)

      const voiceWav = join(proj, 'audio', 'voice.wav')
      const ffVoice = spawnSync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=220:duration=8.5',
          '-af',
          'loudnorm=I=-14:TP=-2:LRA=7',
          voiceWav,
        ],
        { windowsHide: true },
      )
      expect(ffVoice.status).toBe(0)

      const capRes = runCli(['captions', '--project', proj, '--json'])
      expect(capRes.status).toBe(0)
      expect(existsSync(join(proj, 'audio', 'captions.srt'))).toBe(true)

      const buildRes = runCli(['build', '--project', proj, '--json'])
      expect(buildRes.status).toBe(0)

      const hfLint = spawnSync(hf.cmd, [...hf.prefixArgs, 'lint', '.', '--json'], {
        cwd: join(proj, 'project'),
        encoding: 'utf8',
        windowsHide: true,
      })
      if (hfLint.status !== 0) {
        throw new Error(`hyperframes lint failed:\n${hfLint.stdout}\n${hfLint.stderr}`)
      }

      const sbRes = runCli(['storyboard', '--project', proj, '--json'])
      expect(sbRes.status).toBe(0)
      const sb = JSON.parse(sbRes.stdout) as {
        ok: boolean
        data: {
          renderedStills: number
          cachedStills?: number
          capturedStills?: number
          storyboardHtml: string
          contactSheet?: string
        }
      }
      expect(sb.ok).toBe(true)
      expect(sb.data.renderedStills).toBe(4)
      expect(sb.data.capturedStills).toBe(4)
      expect(existsSync(join(proj, 'storyboard', 'scene-01.png'))).toBe(true)
      expect(existsSync(join(proj, 'storyboard', 'scene-02.png'))).toBe(true)
      expect(existsSync(join(proj, 'storyboard', 'scene-03.png'))).toBe(true)
      expect(readFileSync(sb.data.storyboardHtml, 'utf8')).toContain('src="scene-01.png"')

      // Second storyboard run without edits should hit the per-scene cache with zero captures
      const sbCachedRes = runCli(['storyboard', '--project', proj, '--json'])
      expect(sbCachedRes.status).toBe(0)
      const sbCached = JSON.parse(sbCachedRes.stdout) as {
        ok: boolean
        data: { renderedStills: number; cachedStills: number; capturedStills: number }
      }
      expect(sbCached.ok).toBe(true)
      expect(sbCached.data.renderedStills).toBe(4)
      expect(sbCached.data.cachedStills).toBe(4)
      expect(sbCached.data.capturedStills).toBe(0)

      const lintRes = runCli(['lint', '--project', proj, '--json'])
      expect(lintRes.status).toBe(0)
      const lintJson = JSON.parse(lintRes.stdout) as { ok: boolean; data: { passed: boolean } }
      expect(lintJson.ok).toBe(true)
      expect(lintJson.data.passed).toBe(true)

      const renderRes = runCli(['render', '--project', proj, '--json'])
      expect(renderRes.status).toBe(0)
      const rendered = JSON.parse(renderRes.stdout) as { ok: boolean; data: { outMp4: string } }
      expect(rendered.ok).toBe(true)
      expect(existsSync(rendered.data.outMp4)).toBe(true)

      const probe = spawnSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'stream=codec_type,width,height',
          '-of',
          'json',
          rendered.data.outMp4,
        ],
        { encoding: 'utf8', windowsHide: true },
      )
      expect(probe.status).toBe(0)
      const streams = (
        JSON.parse(probe.stdout) as {
          streams: Array<{ codec_type: string; width?: number; height?: number }>
        }
      ).streams
      const videoStream = streams.find((s) => s.codec_type === 'video')
      const audioStream = streams.find((s) => s.codec_type === 'audio')
      expect(videoStream?.width).toBe(1920)
      expect(videoStream?.height).toBe(1080)
      expect(audioStream).toBeDefined()

      const checkRes = runCli(['check', '--project', proj, '--json'])
      if (checkRes.status !== 0) {
        throw new Error(`shotbook check failed:\n${checkRes.stdout}\n${checkRes.stderr}`)
      }
      const checked = JSON.parse(checkRes.stdout) as {
        ok: boolean
        data: {
          passed: boolean
          frameAudit?: { passed: boolean; sampledCount: number; blankFrames: number }
          pace?: { score: number; profile: string; passed: boolean }
        }
      }
      expect(checked.ok).toBe(true)
      expect(checked.data.passed).toBe(true)
      expect(checked.data.frameAudit?.passed).toBe(true)
      expect(checked.data.frameAudit?.sampledCount).toBe(4)
      expect(checked.data.frameAudit?.blankFrames).toBe(0)
      expect(checked.data.pace).toMatchObject({ profile: 'standard', passed: true })
    } finally {
      try {
        rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {
        // Windows may briefly retain a handle on Chromium/FFmpeg temp artifacts
      }
    }
  }, 240_000)
})

describe('per-command help', () => {
  test('`<command> --help` prints that command and its flags', () => {
    const res = runCli(['transcribe', '--help'])
    expect(res.status).toBe(0)
    expect(res.stdout).toContain('Usage: shotbook transcribe')
    expect(res.stdout).toContain('--language')
  })

  test('every dispatched command has help text', () => {
    const main = readFileSync(CLI_ENTRY, 'utf8')
    const commands = [...main.matchAll(/case '([a-z-]+)':/g)].map((m) => m[1] ?? '')
    expect(commands.length).toBeGreaterThan(10)
    const missing = commands.filter((cmd) => {
      const out = runCli([cmd, '--help']).stdout
      return !out.includes(`Usage: shotbook ${cmd}`)
    })
    expect(missing).toEqual([])
    // Starts the CLI once per command, which can take several seconds on Windows
  }, 60_000)

  test('unknown command with --help falls back to global help', () => {
    const res = runCli(['nope', '--help'])
    expect(res.stdout).toContain('Setup & project')
  })
})
