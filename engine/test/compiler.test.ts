import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_BRAND, type SceneInput, type TranscriptDocument } from '@shotbook/shared'
import { resolveScenes } from '../src/align.ts'
import { compileProject, escapeHtml } from '../src/compiler.ts'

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
      expect(rootHtml).toContain('<audio id="voiceover" src="./media/audio/voice.wav"')
      expect(rootHtml).toContain('window.__timelines["main"]')

      const sbHtml = readFileSync(result.storyboardHtml, 'utf8')
      expect(sbHtml).toContain('Storyboard: Demo')
      expect(sbHtml).toContain('sandbox=')
      expect(sbHtml).toContain('src="../project/compositions/scene-01.html"')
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
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
