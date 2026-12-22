import type { BrandDesign } from '@shotbook/shared'
import { escapeHtml } from '../html.ts'
import { type MotionStep, renderTimelineScript } from '../motion.ts'
import type { ResolvedSection } from '../sections.ts'
import { brandCssVars, paletteCssVars } from '../theme.ts'

export interface LayerPage {
  width: number
  height: number
  totalDurationSec: number
  gsapUrl: string
  fontHead: { linkTags: string; fontFacesCss: string }
}

/** One class per section, so a layer that spans the video can change palette at each boundary. */
export function sectionPaletteCss(sections: ResolvedSection[]): string {
  return sections.map((s, i) => `.sb-sec-${i} {\n${paletteCssVars(s.brand)}\n}`).join('\n')
}

/** Wrap a full-length transparent layer (backdrop, labels, captions) as a HyperFrames page. */
export function renderLayerDocument(
  page: LayerPage,
  layer: { id: string; title: string; brand: BrandDesign; css: string; body: string },
  steps: MotionStep[],
): string {
  const { width, height, fontHead } = page
  const fontCss = fontHead.fontFacesCss ? `${fontHead.fontFacesCss}\n` : ''
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${width}, height=${height}" />
  <title>${escapeHtml(layer.title)}</title>
  ${fontHead.linkTags ? `${fontHead.linkTags}\n  ` : ''}<script src="${escapeHtml(page.gsapUrl)}"></script>
  <style>${fontCss}${brandCssVars(layer.brand)}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: transparent; }
#root { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; background: transparent; }
${layer.css}
  </style>
</head>
<body>
  <div id="root" data-composition-id="${layer.id}" data-width="${width}" data-height="${height}" data-start="0" data-duration="${page.totalDurationSec}">
    ${layer.body}
  </div>
  <script>
  ${renderTimelineScript(layer.id, steps)}
  </script>
</body>
</html>
`
}
