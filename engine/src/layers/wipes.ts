import type { BrandDesign } from '@shotbook/shared'
import { roundMs } from '../html.ts'
import type { MotionStep } from '../motion.ts'
import type { ResolvedSection } from '../sections.ts'
import { type LayerPage, renderLayerDocument, sectionPaletteCss } from './document.ts'

export function hasWipes(sections: ResolvedSection[]): boolean {
  return sections.some((s) => s.wipeSec > 0)
}

/**
 * Render the colour that swallows each section's last scene. It sits above the scenes and vanishes
 * on the cut, when the backdrop underneath already has the new colour.
 */
export function renderWipesHtml(
  page: LayerPage,
  brand: BrandDesign,
  sections: ResolvedSection[],
): string {
  const steps: MotionStep[] = []
  const clips = sections.flatMap((section, i) => {
    if (section.wipeSec <= 0) return []
    const id = `wipe-${i + 1}`
    const at = roundMs(section.startSec - section.wipeSec)
    // Reach full cover two frames early, so the old scene never shows on the last one
    const coverSec = Math.max(0.05, section.wipeSec - 2 / 30)
    let inner = '<div class="sb-wipe-panel"></div>'
    if (section.wipe === 'halftone') {
      const rows = halftoneRows(page.width, page.height)
      const growSec = coverSec * 0.55
      const rowGap = (coverSec - growSec) / Math.max(1, rows.length - 1)
      inner = rows.map((html, r) => `<div class="sb-dot-row-${r}">${html}</div>`).join('')
      rows.forEach((_, r) => {
        steps.push({
          verb: 'wipe',
          target: `#${id} .sb-dot-row-${r} i`,
          from: { scale: 0 },
          to: { scale: 1 },
          // Bottom row first, so the colour climbs the frame
          at: at + (rows.length - 1 - r) * rowGap,
          dur: growSec,
          ease: 'power1.in',
        })
      })
    } else {
      steps.push({
        verb: 'wipe',
        target: `#${id} .sb-wipe-panel`,
        from: { yPercent: 100 },
        to: { yPercent: 0 },
        at,
        dur: coverSec,
        ease: 'power3.inOut',
      })
    }
    return [
      `<div id="${id}" class="clip sb-wipe sb-sec-${i}" data-start="${at}" data-duration="${section.wipeSec}" data-layout-allow-overlap data-layout-allow-overflow data-layout-ignore>${inner}</div>`,
    ]
  })

  const css = `${sectionPaletteCss(sections)}
.sb-wipe { position: absolute; inset: 0; width: 100%; height: 100%; overflow: hidden; }
.sb-wipe-panel { position: absolute; inset: 0; background: var(--sb-bg); }
.sb-wipe i { position: absolute; display: block; border-radius: 50%; background: var(--sb-bg); }`

  return renderLayerDocument(
    page,
    { id: 'sb-wipes', title: 'Section wipes', brand, css, body: clips.join('\n    ') },
    steps,
  )
}

/** Lay out dots in a honeycomb. At full size they overlap enough to hide everything below. */
function halftoneRows(width: number, height: number): string[] {
  const pitch = Math.round(Math.min(width, height) / 9)
  const rowPitch = Math.round(pitch * 0.866)
  const size = Math.round(pitch * 1.32)
  const cols = Math.ceil(width / pitch) + 2
  const rowCount = Math.ceil(height / rowPitch) + 1
  return Array.from({ length: rowCount }, (_, r) =>
    Array.from({ length: cols }, (_, col) => {
      const x = Math.round((col - 0.5) * pitch + (r % 2 ? pitch / 2 : 0) - size / 2)
      const y = Math.round(r * rowPitch - size / 2)
      return `<i style="left:${x}px;top:${y}px;width:${size}px;height:${size}px"></i>`
    }).join(''),
  )
}
