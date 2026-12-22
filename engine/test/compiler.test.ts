import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_BRAND, type SceneInput, type TranscriptDocument } from '@shotbook/shared'
import { resolveScenes } from '../src/align.ts'
import { compileProject } from '../src/compiler.ts'
import { escapeHtml } from '../src/html.ts'
import { lintProject } from '../src/lint.ts'

describe('scene compiler', () => {
  test('escapes HTML safely, stages assets inside project/media, and compiles HyperFrames compositions', () => {
    expect(escapeHtml('<script>"alert"</script>')).toBe(
      '&lt;script&gt;&quot;alert&quot;&lt;/script&gt;',
    )

    const transcript: TranscriptDocument = {
      durationSec: 4.0,
      segments: [
        {
          startSec: 0,
          endSec: 4.0,
          text: 'Ship fast with clean code',
          words: [
            { word: 'Ship', startSec: 0.0, endSec: 0.4 },
            { word: 'fast', startSec: 0.45, endSec: 0.9 },
            { word: 'with', startSec: 1.0, endSec: 1.3 },
            { word: 'clean', startSec: 1.4, endSec: 1.8 },
            { word: 'code', startSec: 1.85, endSec: 2.3 },
          ],
        },
      ],
    }

    const scenes: SceneInput[] = [
      { at: 'Ship fast', kind: 'headline', lines: ['SHIP FAST'], accentWords: ['FAST'] },
      { at: 'with clean code', kind: 'broll', src: 'assets/desk.jpg' },
    ]
    const resolved = resolveScenes(scenes, transcript)

    const dir = mkdtempSync(join(tmpdir(), 'shotbook-compile-'))
    try {
      mkdirSync(join(dir, 'assets'), { recursive: true })
      mkdirSync(join(dir, 'audio'), { recursive: true })
      mkdirSync(join(dir, 'project', 'compositions'), { recursive: true })
      writeFileSync(join(dir, 'assets', 'desk.jpg'), 'fake-jpeg-bytes')
      writeFileSync(join(dir, 'audio', 'voice.wav'), 'RIFF')
      // Stale files from previous builds must be removed on compile
      writeFileSync(join(dir, 'project', 'scene-99.html'), '<html/>')
      writeFileSync(join(dir, 'project', 'compositions', 'scene-99.html'), '<html/>')

      const result = compileProject({
        projectDir: dir,
        title: 'Demo',
        width: 1920,
        height: 1080,
        fps: 30,
        brand: DEFAULT_BRAND,
        scenes: resolved,
        sfxEvents: [],
        voiceFile: join(dir, 'audio', 'voice.wav'),
        voiceDurationSec: 2.5,
      })

      expect(result.sceneFiles).toEqual(['scene-01.html', 'scene-02.html'])
      expect(existsSync(join(result.hyperframesDir, 'scene-99.html'))).toBe(false)
      expect(existsSync(join(result.compositionsDir, 'scene-99.html'))).toBe(false)

      const brollHtml = readFileSync(join(result.compositionsDir, 'scene-02.html'), 'utf8')
      expect(brollHtml).toContain('<img class="sb-full"')
      expect(brollHtml).toContain('src="../media/assets/desk.jpg"')
      expect(brollHtml).toContain('data-composition-id="scene-02"')
      expect(brollHtml).toContain('window.__timelines["scene-02"]')
      expect(existsSync(join(result.hyperframesDir, 'media', 'assets', 'desk.jpg'))).toBe(true)
      // Full-screen b-roll must never inject text overlays
      expect(brollHtml).not.toContain('with clean code')

      const rootHtml = readFileSync(join(result.hyperframesDir, 'index.html'), 'utf8')
      expect(rootHtml).toContain('data-composition-id="main"')
      expect(rootHtml).toContain('data-width="1920"')
      expect(rootHtml).toContain('data-height="1080"')
      expect(rootHtml).toContain('data-composition-src="./compositions/scene-01.html"')
      expect(rootHtml).toContain('data-composition-src="./compositions/captions.html"')
      expect(rootHtml).toContain('<audio id="voiceover" src="./media/audio/voice.wav"')
      expect(rootHtml).toContain('window.__timelines["main"]')

      expect(result.captionsFile).toBe('captions.html')
      const capHtml = readFileSync(join(result.compositionsDir, 'captions.html'), 'utf8')
      expect(capHtml).toContain('data-composition-id="captions"')
      expect(capHtml).toContain('Ship fast with clean code')
      expect(capHtml).toContain('window.__timelines["captions"]')

      const sbHtml = readFileSync(result.storyboardHtml, 'utf8')
      expect(sbHtml).toContain('Storyboard: Demo')
      expect(sbHtml).toContain('sandbox=')
      expect(sbHtml).toContain('src="../project/compositions/scene-01.html"')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('renders distinct data-viz/code/browser scenes and wires word cues + stopDownSec', () => {
    const transcript: TranscriptDocument = {
      durationSec: 10.0,
      segments: [
        {
          startSec: 0,
          endSec: 10.0,
          text: 'Check latency gauge then inspect dashboard highlight button and ship clean code',
          words: [
            { word: 'Check', startSec: 0.1, endSec: 0.4 },
            { word: 'latency', startSec: 0.5, endSec: 0.9 },
            { word: 'gauge', startSec: 1.0, endSec: 1.5 },
            { word: 'then', startSec: 2.0, endSec: 2.3 },
            { word: 'inspect', startSec: 2.4, endSec: 2.9 },
            { word: 'dashboard', startSec: 3.0, endSec: 3.6 },
            { word: 'highlight', startSec: 3.7, endSec: 4.2 },
            { word: 'button', startSec: 4.3, endSec: 4.8 },
            { word: 'and', startSec: 6.0, endSec: 6.3 },
            { word: 'ship', startSec: 6.4, endSec: 6.8 },
            { word: 'clean', startSec: 6.9, endSec: 7.4 },
            { word: 'code', startSec: 7.5, endSec: 8.2 },
          ],
        },
      ],
    }

    const dir = mkdtempSync(join(tmpdir(), 'shotbook-kinds-'))
    try {
      mkdirSync(join(dir, 'assets'), { recursive: true })
      mkdirSync(join(dir, 'audio'), { recursive: true })
      writeFileSync(join(dir, 'assets', 'app.png'), 'png')
      writeFileSync(join(dir, 'audio', 'music.wav'), 'RIFF')

      const resolved = resolveScenes(
        [
          {
            at: 'Check latency gauge',
            kind: 'gauge',
            label: 'Cache Hit',
            value: 92,
            min: 0,
            max: 100,
            unit: '%',
          },
          {
            at: 'then inspect dashboard',
            kind: 'browser',
            label: 'https://shotbook.dev',
            src: 'assets/app.png',
            highlight: { x: 100, y: 80, width: 200, height: 60, atWord: 'button' },
            stopDownSec: 1.2,
          },
          {
            at: 'and ship clean code',
            kind: 'code',
            language: 'typescript',
            lines: ['const ready = true', 'export { ready }'],
            highlightLines: [2],
          },
          {
            at: 'code',
            kind: 'endcard',
            title: 'Ship cleanly',
            cta: 'Try free',
          },
        ],
        transcript,
      )

      const compiled = compileProject({
        projectDir: dir,
        title: 'Kinds Test',
        width: 1920,
        height: 1080,
        fps: 30,
        brand: {
          ...DEFAULT_BRAND,
          fonts: {
            display: 'Poppins, Inter, sans-serif',
            body: 'Poppins, sans-serif',
            mono: 'JetBrains Mono, monospace',
          },
          logos: { dark: 'assets/app.png' },
          captions: { ...DEFAULT_BRAND.captions, enabled: false },
        },
        scenes: resolved,
        sfxEvents: [],
        music: { src: join(dir, 'audio', 'music.wav'), volume: 0.12, startSec: 0, durationSec: 10 },
      })

      expect(compiled.captionsFile).toBeUndefined()
      expect(existsSync(join(compiled.compositionsDir, 'captions.html'))).toBe(false)

      const gaugeHtml = readFileSync(join(compiled.compositionsDir, 'scene-01.html'), 'utf8')
      expect(gaugeHtml).toContain('sb-gauge-arc')
      expect(gaugeHtml).toContain('stroke-dashoffset="8"')
      expect(gaugeHtml).toContain('fonts.googleapis.com/css2?family=Poppins')
      expect(gaugeHtml).toContain('--sb-accent-2')

      const browserHtml = readFileSync(join(compiled.compositionsDir, 'scene-02.html'), 'utf8')
      expect(browserHtml).toContain('https://shotbook.dev')
      expect(browserHtml).toContain('sb-focus-box')
      // "button" speaks at 4.3s, scene starts at 2.0s -> offset 2.3s
      expect(browserHtml).toContain('2.3);')

      const codeHtml = readFileSync(join(compiled.compositionsDir, 'scene-03.html'), 'utf8')
      expect(codeHtml).toContain('sb-ln')
      expect(codeHtml).toContain('typescript')
      expect(codeHtml).toContain('sb-code-hl')
      expect(codeHtml).toContain('color-mix(in srgb, var(--sb-accent)')

      const endcardHtml = readFileSync(join(compiled.compositionsDir, 'scene-04.html'), 'utf8')
      expect(endcardHtml).toContain('sb-endcard-logo')
      expect(endcardHtml).toContain('sb-endcard-cta')
      expect(endcardHtml).toContain('Try free')

      const rootHtml = readFileSync(join(compiled.hyperframesDir, 'index.html'), 'utf8')
      // stopDownSec (1.2s at t=2.0s) splits bg-music into two segments with media-start resume
      expect(rootHtml).toContain('id="bg-music-1"')
      expect(rootHtml).toContain('id="bg-music-2"')
      expect(rootHtml).toContain('data-media-start="3.2"')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('blocks CSS/HTML injection in brand tokens, unsafe media URLs, and path traversal IDs', () => {
    const transcript: TranscriptDocument = {
      durationSec: 2.0,
      segments: [
        {
          startSec: 0,
          endSec: 2.0,
          text: 'Hello world',
          words: [
            { word: 'Hello', startSec: 0.1, endSec: 0.5 },
            { word: 'world', startSec: 0.6, endSec: 1.0 },
          ],
        },
      ],
    }

    const maliciousBrand = {
      ...DEFAULT_BRAND,
      colors: {
        ...DEFAULT_BRAND.colors,
        background: '#111318;}</style><script>alert(1)</script>',
      },
    }
    const resolved = resolveScenes(
      [{ at: 'Hello', kind: 'headline', lines: ['HELLO'] }],
      transcript,
    )
    const dir = mkdtempSync(join(tmpdir(), 'shotbook-sec-'))
    try {
      const res = compileProject({
        projectDir: dir,
        title: 'Safe',
        width: 1080,
        height: 1920,
        fps: 30,
        brand: maliciousBrand,
        scenes: resolved,
        sfxEvents: [],
      })
      const sceneHtml = readFileSync(join(res.compositionsDir, 'scene-01.html'), 'utf8')
      expect(sceneHtml).not.toContain('alert(1)')
      expect(sceneHtml).not.toContain('</style><script>')
      expect(sceneHtml).toContain(DEFAULT_BRAND.colors.background)
      expect(sceneHtml).toContain('grid-template-columns: 1fr;')

      const unsafeScenes = resolveScenes(
        [{ at: 'Hello', kind: 'broll', src: 'javascript:alert(1)' }],
        transcript,
      )
      expect(() =>
        compileProject({
          projectDir: dir,
          title: 'Safe',
          width: 1920,
          height: 1080,
          fps: 30,
          brand: DEFAULT_BRAND,
          scenes: unsafeScenes,
          sfxEvents: [],
        }),
      ).toThrow()

      const escapeScenes = resolveScenes(
        [{ at: 'Hello', kind: 'broll', src: '../outside-secret.png' }],
        transcript,
      )
      expect(() =>
        compileProject({
          projectDir: dir,
          title: 'Safe',
          width: 1920,
          height: 1080,
          fps: 30,
          brand: DEFAULT_BRAND,
          scenes: escapeScenes,
          sfxEvents: [],
        }),
      ).toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('stages local GSAP, keeps split tags optional, reserves caption clearance, and lints issues', () => {
    const transcript: TranscriptDocument = {
      durationSec: 6.0,
      segments: [
        {
          startSec: 0,
          endSec: 6.0,
          text: 'Compare two views then inspect screen',
          words: [
            { word: 'Compare', startSec: 0.1, endSec: 0.5 },
            { word: 'two', startSec: 0.55, endSec: 0.8 },
            { word: 'views', startSec: 0.85, endSec: 1.2 },
            { word: 'then', startSec: 1.4, endSec: 1.7 },
            { word: 'inspect', startSec: 1.8, endSec: 2.3 },
            { word: 'screen', startSec: 2.4, endSec: 2.9 },
          ],
        },
      ],
    }

    const dir = mkdtempSync(join(tmpdir(), 'shotbook-opt-'))
    try {
      mkdirSync(join(dir, 'assets'), { recursive: true })
      writeFileSync(join(dir, 'assets', 'ui.png'), 'png-bytes')
      const fakeGsap = join(dir, 'gsap.min.js')
      writeFileSync(fakeGsap, 'window.gsap={};')

      const resolved = resolveScenes(
        [
          {
            at: 'Compare two views',
            kind: 'split',
            left: { title: 'Left panel', body: 'Details' },
            right: { src: 'assets/ui.png' },
          },
          {
            at: 'then inspect screen',
            kind: 'screen',
            src: 'assets/missing.png',
          },
        ],
        transcript,
      )

      const res = compileProject({
        projectDir: dir,
        title: 'Optimized',
        width: 1920,
        height: 1080,
        fps: 30,
        brand: DEFAULT_BRAND,
        scenes: resolved,
        sfxEvents: [],
        gsapPath: fakeGsap,
      })

      expect(existsSync(join(res.hyperframesDir, 'media', 'vendor', 'gsap.min.js'))).toBe(true)
      const rootHtml = readFileSync(join(res.hyperframesDir, 'index.html'), 'utf8')
      expect(rootHtml).toContain('src="./media/vendor/gsap.min.js"')
      expect(rootHtml).not.toContain('cdn.jsdelivr.net')

      const splitHtml = readFileSync(join(res.compositionsDir, 'scene-01.html'), 'utf8')
      expect(splitHtml).toContain('src="../media/vendor/gsap.min.js"')
      expect(splitHtml).not.toContain('>After<')
      expect(splitHtml).not.toContain('>Before<')
      // Captions enabled reserves bottom safe clearance inside .sb-stage (223px on 1080p)
      expect(splitHtml).toContain('padding: 59px 59px 223px 59px;')

      const hfJson = JSON.parse(
        readFileSync(join(res.hyperframesDir, 'hyperframes.json'), 'utf8'),
      ) as {
        media?: { autoProxy?: boolean }
      }
      expect(hfJson.media?.autoProxy).toBe(false)

      const lint = lintProject({
        projectDir: dir,
        resolved,
        transcript,
        brand: DEFAULT_BRAND,
        width: 1920,
        height: 1080,
      })
      expect(lint.passed).toBe(false)
      expect(lint.issues.some((i) => i.code === 'MISSING_MEDIA' && i.sceneId === 'scene-02')).toBe(
        true,
      )
      expect(lint.issues.some((i) => i.code === 'LONG_HOLD' && i.sceneId === 'scene-02')).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
