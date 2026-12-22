import type { BrandDesign } from '@shotbook/shared'
import { roundMs } from '../html.ts'
import type { MotionFeel, MotionStep } from '../motion.ts'
import type { ResolvedSection } from '../sections.ts'
import { type LayerPage, renderLayerDocument, sectionPaletteCss } from './document.ts'

const TEXTURE_TILE_PX = 54

/** Render the colour behind every scene, one panel per section. */
export function renderBackdropHtml(
  page: LayerPage,
  brand: BrandDesign,
  sections: ResolvedSection[],
  feel: MotionFeel,
): string {
  const steps: MotionStep[] = []
  const panels = sections.map((section, i) => {
    const id = `backdrop-${i + 1}`
    const startSec = i === 0 ? 0 : section.startSec
    const endSec = sections[i + 1]?.startSec ?? page.totalDurationSec
    const durationSec = roundMs(endSec - startSec)
    let texture = ''
    if (feel.texturePxPerSec > 0) {
      const travelPx = Math.ceil(feel.texturePxPerSec * durationSec)
      // Oversize the pattern by its own travel, so it covers the frame edge throughout
      const size = `calc(100% + ${travelPx + TEXTURE_TILE_PX}px)`
      texture = `<div class="sb-bd-texture" data-layout-ignore style="width:${size};height:${size}"></div>`
      steps.push({
        verb: 'drift',
        target: `#${id} .sb-bd-texture`,
        from: { x: 0, y: 0 },
        to: { x: -Math.round(travelPx / 2), y: -travelPx },
        at: startSec,
        dur: durationSec,
        ease: 'none',
      })
    }
    return `<div id="${id}" class="clip sb-bd sb-sec-${i}" data-start="${startSec}" data-duration="${durationSec}" data-layout-allow-overlap data-layout-allow-overflow>${texture}</div>`
  })

  const css = `${sectionPaletteCss(sections)}
.sb-bd { position: absolute; inset: 0; width: 100%; height: 100%; overflow: hidden; background: var(--sb-bg); }
.sb-bd-texture { position: absolute; left: 0; top: 0; background-image: radial-gradient(circle, var(--sb-text) 0 4px, transparent 5px); background-size: ${TEXTURE_TILE_PX}px ${TEXTURE_TILE_PX}px; opacity: 0.1; }`

  return renderLayerDocument(
    page,
    { id: 'sb-backdrop', title: 'Backdrop', brand, css, body: panels.join('\n    ') },
    steps,
  )
}
