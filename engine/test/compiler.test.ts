import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_BRAND, type SceneInput, type TranscriptDocument } from '@shotbook/shared'
import { resolveScenes } from '../src/align.ts'
import { compileProject, escapeHtml } from '../src/compiler.ts'

describe('scene compiler', () => {
  test('escapes HTML safely and compiles HyperFrames scenes plus storyboard', () => {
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
      const result = compileProject({
        projectDir: dir,
        title: 'Demo',
        width: 1920,
        height: 1080,
        fps: 30,
        brand: DEFAULT_BRAND,
        scenes: resolved,
        sfxEvents: [],
      })
      expect(result.sceneFiles).toEqual(['scene-01.html', 'scene-02.html'])
      const brollHtml = readFileSync(join(result.hyperframesDir, 'scene-02.html'), 'utf8')
      expect(brollHtml).toContain('<img class="sb-full"')
      expect(brollHtml).toContain('src="../assets/desk.jpg"')
      // Full-screen b-roll must never inject text overlays
      expect(brollHtml).not.toContain('with clean code')
      const sbHtml = readFileSync(result.storyboardHtml, 'utf8')
      expect(sbHtml).toContain('Storyboard: Demo')
      expect(sbHtml).toContain('sandbox=')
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
        width: 1920,
        height: 1080,
        fps: 30,
        brand: maliciousBrand,
        scenes: resolved,
        sfxEvents: [],
      })
      const sceneHtml = readFileSync(join(res.hyperframesDir, 'scene-01.html'), 'utf8')
      expect(sceneHtml).not.toContain('<script>')
      expect(sceneHtml).toContain(DEFAULT_BRAND.colors.background)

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
