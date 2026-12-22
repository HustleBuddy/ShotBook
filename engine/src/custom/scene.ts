import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import {
  type BrandDesign,
  DEFAULT_BRAND,
  type PlannedSfxEvent,
  type ResolvedScene,
  type TimedLine,
} from '@shotbook/shared'
import { AlignError } from '../align.ts'
import { VOICE_LEVELS_PER_SEC } from '../audio.ts'
import { escapeHtml, roundMs, sanitizeFont } from '../html.ts'
import { resolveSceneMediaSrc } from '../media.ts'
import { STAGE_RUNTIME_JS } from './stage-runtime.ts'

/** Copy the project's `scenes/` folder and the drawing runtime into the build. Returns a code hash. */
export function stageCustomScenes(projectDir: string, mediaDir: string): string {
  const stagedDir = join(mediaDir, 'scenes')
  rmSync(stagedDir, { recursive: true, force: true })
  const sourceDir = join(projectDir, 'scenes')
  const hash = createHash('sha256').update(STAGE_RUNTIME_JS)
  if (existsSync(sourceDir)) {
    cpSync(sourceDir, stagedDir, {
      recursive: true,
      filter: (path) => !basename(path).startsWith('.'),
    })
    for (const name of readdirSync(stagedDir, { recursive: true, encoding: 'utf8' }).sort()) {
      if (/\.(?:m?js|json)$/i.test(name)) hash.update(readFileSync(join(stagedDir, name)))
    }
  }
  mkdirSync(join(mediaDir, 'shotbook'), { recursive: true })
  writeFileSync(join(mediaDir, 'shotbook', 'stage.js'), STAGE_RUNTIME_JS, 'utf8')
  return hash.digest('hex').slice(0, 16)
}

export interface CustomSceneOptions {
  brand: BrandDesign
  width: number
  height: number
  projectDir: string
  mediaDir: string
  startSec: number
  durationSec: number
  gsapUrl: string
  fontLinkTags: string
  css: string
  codeHash: string
  lines: TimedLine[]
  sfxEvents: PlannedSfxEvent[]
  /** Voice loudness from 0 to 1, `VOICE_LEVELS_PER_SEC` times a second. */
  voiceLevels: number[]
}

/** Render the page for a scene the creator draws on a canvas. */
export function renderCustomSceneHtml(scene: ResolvedScene, opts: CustomSceneOptions): string {
  const { brand, width, height, startSec, durationSec } = opts
  const id = escapeHtml(scene.id)
  const src = checkSceneSrc(scene)
  const endSec = roundMs(startSec + durationSec)
  const font = (stack: string) => sanitizeFont(stack, DEFAULT_BRAND.fonts.body)
  const levelFrom = Math.floor(startSec * VOICE_LEVELS_PER_SEC)
  const data = {
    src,
    code: opts.codeHash,
    width,
    height,
    scene: { id: scene.id, start: startSec, end: endSec, duration: durationSec },
    params: scene.input.params ?? {},
    lines: opts.lines.map((line) => ({
      id: line.id,
      speaker: line.speaker,
      start: line.startSec,
      end: line.endSec,
      parts: line.parts.map((part) => ({ start: part.startSec, end: part.endSec })),
    })),
    cues: Object.fromEntries(
      opts.sfxEvents.flatMap((event) => (event.id ? [[event.id, event.triggerSec]] : [])),
    ),
    levels: {
      perSec: VOICE_LEVELS_PER_SEC,
      from: levelFrom,
      values: opts.voiceLevels
        .slice(levelFrom, Math.ceil(endSec * VOICE_LEVELS_PER_SEC) + 2)
        .map((level) => Math.round(level * 100) / 100),
    },
    colors: brand.colors,
    fonts: {
      display: font(brand.fonts.display),
      body: font(brand.fonts.body),
      mono: font(brand.fonts.mono),
      accent: font(brand.fonts.accent ?? brand.fonts.display),
    },
    sampleText: sampleText(scene, opts.lines),
    images: Object.fromEntries(
      (scene.input.images ?? []).map((image) => [
        image,
        resolveSceneMediaSrc(image, opts.projectDir, opts.mediaDir, opts.mediaDir),
      ]),
    ),
  }
  const json = JSON.stringify(data).replaceAll('<', '\\u003c')

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${width}, height=${height}" />
  <title>${id} (custom)</title>
  ${opts.fontLinkTags ? `${opts.fontLinkTags}\n  ` : ''}<script src="${escapeHtml(opts.gsapUrl)}"></script>
  <style>${opts.css}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body, #root { width: ${width}px; height: ${height}px; overflow: hidden; background: transparent; }
#root { position: relative; }
.sb-canvas { position: absolute; inset: 0; width: ${width}px; height: ${height}px; }</style>
</head>
<body>
  <div id="root" data-composition-id="${id}" data-width="${width}" data-height="${height}" data-start="0" data-duration="${durationSec}">
    <canvas id="${id}-canvas" class="sb-canvas" width="${width}" height="${height}" data-scene-id="${id}" data-scene-kind="custom"></canvas>
    <script type="application/json" id="${id}-data">${json}</script>
    <script>
    window.__timelines = window.__timelines || {};
    window.__timelines["${id}"] = gsap.timeline({ paused: true });
    window.__hf = window.__hf || {};
    window.__hf.buildReady = window.__hf.buildReady || {};
    window.__hf.buildReady["${id}"] = import("../media/shotbook/stage.js").then((stage) => stage.mountScene("${id}"));
    </script>
  </div>
</body>
</html>
`
}

function checkSceneSrc(scene: ResolvedScene): string {
  const src = (scene.input.src ?? '').trim().replaceAll('\\', '/')
  if (/^scenes\/[\w./-]+\.m?js$/.test(src) && !src.includes('..')) return src
  throw new AlignError(
    'INVALID_CUSTOM_SCENE',
    `${scene.id} needs a \`src\` that points to a .js file in the project's scenes/ folder.`,
    'Set it to something like "scenes/why.js". That file exports `draw(t, api)`.',
  )
}

/** Fonts load in pieces by script, so name every character the scene might draw. */
function sampleText(scene: ResolvedScene, lines: TimedLine[]): string {
  const said = lines.flatMap((line) => line.parts.flatMap((part) => [part.say, part.caption]))
  const all = [...said, JSON.stringify(scene.input.params ?? {}), 'AZaz09']
  return [...new Set(all.join(''))].sort().join('')
}
