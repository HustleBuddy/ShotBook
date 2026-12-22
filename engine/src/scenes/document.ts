import type { BrandDesign, ResolvedScene } from '@shotbook/shared'
import { escapeHtml } from '../html.ts'
import { renderTimelineScript } from '../motion.ts'
import { buildClassicMotionScript } from './classic-motion.ts'
import { renderSceneInnerHtml } from './markup.ts'
import { planSceneMotion, type SceneMotionContext, terminalLines } from './plan.ts'
import { fitCodeFontPx, fitHeadlineFontPx } from './styles.ts'
import { headlineLines } from './words.ts'

export const GSAP_CDN_URL = 'https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js'

export interface SceneRenderOptions {
  brand: BrandDesign
  width: number
  height: number
  projectDir: string
  htmlSubdir: string
  mediaDir: string
  /** Absolute time the scene appears, which can be earlier than its first word. */
  startSec: number
  durationSec: number
  gsapUrl: string
  fontLinkTags: string
  css: string
  /** Set for projects with a pace profile. Without it, scenes settle once and hold. */
  motion?: SceneMotionContext
}

/** Render a standalone HyperFrames-compatible HTML document for one resolved Shotbook scene. */
export function renderSceneHtml(scene: ResolvedScene, opts: SceneRenderOptions): string {
  const { brand, width, height, projectDir, htmlSubdir, mediaDir, durationSec, motion } = opts
  const id = escapeHtml(scene.id)
  const inner = renderSceneInnerHtml(
    scene,
    brand,
    durationSec,
    projectDir,
    htmlSubdir,
    mediaDir,
    motion
      ? {
          trails: motion.feel.trails,
          headlineFontPx: fitHeadlineFontPx(headlineLines(scene), width, height),
          codeFontPx: fitCodeFontPx(terminalLines(scene), width, height),
        }
      : undefined,
  )
  const script = motion
    ? renderTimelineScript(scene.id, planSceneMotion(scene, motion).steps)
    : buildClassicMotionScript(scene, opts.startSec, durationSec)

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${width}, height=${height}" />
  <title>${id} (${escapeHtml(scene.kind)})</title>
  ${opts.fontLinkTags ? `${opts.fontLinkTags}\n  ` : ''}<script src="${escapeHtml(opts.gsapUrl)}"></script>
  <style>${opts.css}</style>
</head>
<body>
  <div id="root" data-composition-id="${id}" data-width="${width}" data-height="${height}" data-start="0" data-duration="${durationSec}">
    <main id="${id}-stage" class="sb-stage${motion ? ' sb-live' : ''}" data-scene-id="${id}" data-scene-kind="${escapeHtml(scene.kind)}">
      ${motion ? `<div class="sb-exit"><div class="sb-cam"><div class="sb-drift">${inner}</div></div></div>` : inner}
    </main>
    <script>
    ${script}
    </script>
  </div>
</body>
</html>
`
}
