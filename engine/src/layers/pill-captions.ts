import { join, resolve } from 'node:path'
import type { BrandDesign, TranscriptWord } from '@shotbook/shared'
import { buildCaptionGroups, fitFontToLongestWord, resolveCaptionLayout } from '../captions.ts'
import { escapeHtml, finiteNumber, roundMs } from '../html.ts'
import { buildBrandFontHead } from '../media.ts'
import { GSAP_CDN_URL } from '../scenes/document.ts'
import { brandCssVars } from '../theme.ts'

/** Render captions as one phrase at a time in a dark pill. */
export function renderPillCaptionsHtml(
  words: TranscriptWord[],
  brand: BrandDesign,
  width: number,
  height: number,
  totalDurationSec: number,
  projectDir = process.cwd(),
  htmlSubdir = join(projectDir, 'project', 'compositions'),
  mediaDir = join(resolve(projectDir), 'project', 'media'),
  renderCache?: { gsapUrl?: string; fontHead?: { linkTags: string; fontFacesCss: string } },
): string | null {
  const maxWordsPerCue = height > width ? 4 : 6
  const cues = buildCaptionGroups(words, { maxWordsPerCue })
  if (cues.length === 0) return null

  const safeW = finiteNumber(width, 1920, 128, 7680)
  const safeH = finiteNumber(height, 1080, 128, 7680)
  const safeDur = roundMs(Math.max(0.05, totalDurationSec))
  const layout = resolveCaptionLayout(brand, safeW, safeH)
  const safeFontPx = Math.max(28, Math.min(72, layout.fontSizePx))
  const bottomPx = Math.max(40, layout.marginBottomPx)
  const sidePad = layout.insideAppSafeArea
    ? Math.floor((safeW - layout.maxWidthPx) / 2)
    : Math.max(48, Math.round(safeW * 0.1))
  const maxPillWidth = layout.maxWidthPx
  const pillPadX = 24
  const { linkTags, fontFacesCss } =
    renderCache?.fontHead ?? buildBrandFontHead(brand, projectDir, htmlSubdir, mediaDir)
  const gsapUrl = renderCache?.gsapUrl ?? GSAP_CDN_URL

  const cueElements: string[] = []
  const tweenLines: string[] = ['const tl = gsap.timeline({ paused: true });']

  for (const cue of cues) {
    if (cue.startSec >= safeDur) continue
    const clampedEnd = roundMs(Math.min(safeDur, cue.endSec))
    const cueDur = roundMs(Math.max(0.05, clampedEnd - cue.startSec))
    const pillId = `cap-${cue.index}-pill`
    const fitPx = fitFontToLongestWord(cue.text, safeFontPx, maxPillWidth - pillPadX * 2 - 2)
    const fitStyle = fitPx < safeFontPx ? ` style="font-size:${fitPx}px"` : ''
    cueElements.push(
      `<div id="cap-${cue.index}" class="clip sb-cap-clip" data-start="${cue.startSec}" data-duration="${cueDur}" data-layout-allow-overlap><div class="sb-cap-slot"><span id="${pillId}" class="sb-cap-pill"${fitStyle}>${escapeHtml(cue.text)}</span></div></div>`,
    )
    const fadeDur = Math.min(0.08, roundMs(cueDur * 0.25))
    tweenLines.push(
      `tl.fromTo("#${pillId}", { y: 6 }, { y: 0, duration: ${fadeDur}, ease: "power2.out" }, ${cue.startSec});`,
    )
  }

  if (cueElements.length === 0) return null

  tweenLines.push('window.__timelines = window.__timelines || {};')
  tweenLines.push('window.__timelines["captions"] = tl;')

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${safeW}, height=${safeH}" />
  <title>Captions</title>
  ${linkTags ? `${linkTags}\n  ` : ''}<script src="${escapeHtml(gsapUrl)}"></script>
  <style>${fontFacesCss ? `${fontFacesCss}\n` : ''}${brandCssVars(brand)}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${safeW}px; height: ${safeH}px; overflow: hidden; background: transparent; pointer-events: none; font-family: var(--sb-font-body); }
#root { position: relative; width: ${safeW}px; height: ${safeH}px; overflow: hidden; background: transparent; pointer-events: none; }
.sb-cap-clip { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.sb-cap-slot { position: absolute; left: 0; right: 0; bottom: ${bottomPx}px; padding: 0 ${sidePad}px; text-align: center; pointer-events: none; }
.sb-cap-pill { display: inline-block; max-width: ${maxPillWidth}px; background: rgba(12, 14, 20, 0.88); color: #F9FAFB; border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 14px; padding: 12px ${pillPadX}px; font-family: var(--sb-font-body); font-size: ${safeFontPx}px; font-weight: 700; line-height: 1.24; box-shadow: 0 8px 24px rgba(0,0,0,0.32); }
  </style>
</head>
<body>
  <div id="root" data-composition-id="captions" data-width="${safeW}" data-height="${safeH}" data-start="0" data-duration="${safeDur}">
    ${cueElements.join('\n    ')}
  </div>
  <script>
  (function () {
    ${tweenLines.join('\n    ')}
  })();
  </script>
</body>
</html>
`
}
