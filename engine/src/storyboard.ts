import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeHtml, sanitizeColor } from './html.ts'
import { confinePath } from './media.ts'

export interface StoryboardSceneMeta {
  id: string
  kind: string
  at: string
  startSec: number
  endSec: number
  durationSec: number
  sfxEvent?: { name: string; align: string }
}

/** Generate `storyboard/index.html` using captured PNG stills when present or sandboxed iframes. */
export function writeStoryboardHtml(opts: {
  storyboardDir: string
  title: string
  width: number
  height: number
  totalDurationSec: number
  scenes: StoryboardSceneMeta[]
  /** Section colour behind each transparent scene, used until stills are captured. */
  backgrounds?: Record<string, string>
}): string {
  const storyboardHtml = join(opts.storyboardDir, 'index.html')
  mkdirSync(opts.storyboardDir, { recursive: true })

  const cards = opts.scenes
    .map((s, i) => {
      const stillName = `${s.id}.png`
      const hasStill = existsSync(confinePath(opts.storyboardDir, stillName))
      const ground = sanitizeColor(opts.backgrounds?.[s.id], '')
      const preview = hasStill
        ? `<img class="frame" src="${escapeHtml(stillName)}" alt="${escapeHtml(s.id)}" loading="lazy" />`
        : `<iframe sandbox="" src="../project/compositions/${escapeHtml(s.id)}.html" loading="lazy"${ground ? ` style="background:${ground}"` : ''}></iframe>`
      return `<article class="card">
        <header><span>#${i + 1} · ${escapeHtml(s.kind)}</span><span>${s.startSec.toFixed(2)}s - ${s.endSec.toFixed(2)}s (${s.durationSec.toFixed(2)}s)</span></header>
        ${preview}
        <footer><strong>at:</strong> "${escapeHtml(s.at)}"${s.sfxEvent ? ` · <em>sfx: ${escapeHtml(s.sfxEvent.name)} (${escapeHtml(s.sfxEvent.align)})</em>` : ''}</footer>
      </article>`
    })
    .join('\n')

  writeFileSync(
    storyboardHtml,
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Storyboard — ${escapeHtml(opts.title)}</title>
  <style>
    body { margin: 0; padding: 32px; background: #0c0e13; color: #f3f4f6; font-family: system-ui, sans-serif; }
    h1 { font-size: 22px; margin: 0 0 20px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); gap: 20px; }
    .card { background: #151821; border: 1px solid rgba(255,255,255,0.12); border-radius: 12px; overflow: hidden; }
    header, footer { padding: 10px 14px; font-size: 12px; color: #9ca3af; display: flex; justify-content: space-between; gap: 8px; }
    footer { display: block; border-top: 1px solid rgba(255,255,255,0.08); }
    iframe, img.frame { width: 100%; aspect-ratio: ${opts.width} / ${opts.height}; border: 0; background: #000; display: block; object-fit: contain; }
  </style>
</head>
<body>
  <h1>Storyboard: ${escapeHtml(opts.title)} (${opts.scenes.length} scenes · ${opts.totalDurationSec.toFixed(1)}s)</h1>
  <div class="grid">${cards}</div>
</body>
</html>
`,
    'utf8',
  )
  return storyboardHtml
}
