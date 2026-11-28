import { mkdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  type BrandDesign,
  DEFAULT_BRAND,
  type PlannedSfxEvent,
  type ResolvedScene,
} from '@shotbook/shared'

export interface CompileOptions {
  projectDir: string
  title: string
  width: number
  height: number
  fps: number
  brand: BrandDesign
  scenes: ResolvedScene[]
  sfxEvents: PlannedSfxEvent[]
  voiceFile?: string
}

export interface CompileResult {
  hyperframesDir: string
  storyboardDir: string
  storyboardHtml: string
  manifestPath: string
  sceneFiles: string[]
  totalDurationSec: number
}

const SAFE_CSS_COLOR =
  /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\([^;{}<>()'"\\]+\)|[a-zA-Z]{3,24})$/
const SAFE_CSS_FONT = /^[a-zA-Z0-9\s,'"_-]+$/
const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function sanitizeColor(value: string | undefined, fallback: string): string {
  if (!value) return fallback
  const trimmed = value.trim()
  return SAFE_CSS_COLOR.test(trimmed) ? trimmed : fallback
}

function sanitizeFont(value: string | undefined, fallback: string): string {
  if (!value) return fallback
  const trimmed = value.trim()
  if (
    !SAFE_CSS_FONT.test(trimmed) ||
    trimmed.toLowerCase().includes('url(') ||
    trimmed.includes('</style')
  ) {
    return fallback
  }
  return trimmed
}

function finiteNumber(value: unknown, fallback: number, min = -10000, max = 10000): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback
}

/** Confine output paths inside `baseDir` to prevent traversal outside project folders. */
export function confinePath(baseDir: string, childName: string): string {
  const baseResolved = resolve(baseDir)
  const targetResolved = resolve(baseResolved, childName)
  const prefix = baseResolved.endsWith(sep) ? baseResolved : `${baseResolved}${sep}`
  if (targetResolved !== baseResolved && !targetResolved.startsWith(prefix)) {
    throw new Error(`Path "${childName}" escapes base directory "${baseResolved}".`)
  }
  return targetResolved
}

/** Validate media `src` as a safe relative project asset path and rebase for `project/*.html`. */
export function resolveSceneMediaSrc(
  rawSrc: string | undefined,
  projectDir: string,
  htmlSubdir: string,
): string {
  if (!rawSrc || rawSrc.trim().length === 0) return ''
  const trimmed = rawSrc.trim()
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || trimmed.startsWith('//')) {
    throw new Error(
      `Unsafe media URL scheme in "${trimmed}". Use a local relative asset path inside the project folder.`,
    )
  }
  if (isAbsolute(trimmed)) {
    throw new Error(
      `Absolute media path "${trimmed}" is not allowed in scenes. Use a relative path inside the project.`,
    )
  }
  if (/\.svg(?:$|\?)/i.test(trimmed)) {
    throw new Error(
      `SVG media "${trimmed}" is disallowed in scene media tags; use PNG, JPG, WebP, or MP4.`,
    )
  }
  const absAsset = confinePath(projectDir, trimmed)
  const rebased = relative(htmlSubdir, absAsset).replaceAll('\\', '/')
  return rebased
}

/** Generate sanitized CSS custom properties from a Shotbook brand design object. */
export function brandCssVars(brand: BrandDesign): string {
  const c = brand.colors
  const d = DEFAULT_BRAND.colors
  const f = brand.fonts
  const df = DEFAULT_BRAND.fonts
  return `:root {
  --sb-bg: ${sanitizeColor(c.background, d.background)};
  --sb-surface: ${sanitizeColor(c.surface, d.surface)};
  --sb-border: ${sanitizeColor(c.border, d.border)};
  --sb-text: ${sanitizeColor(c.text, d.text)};
  --sb-muted: ${sanitizeColor(c.muted, d.muted)};
  --sb-accent: ${sanitizeColor(c.accent, d.accent)};
  --sb-accent-2: ${sanitizeColor(c.secondaryAccent, d.secondaryAccent)};
  --sb-positive: ${sanitizeColor(c.positive, d.positive)};
  --sb-danger: ${sanitizeColor(c.danger, d.danger)};
  --sb-font-display: ${sanitizeFont(f.display, df.display)};
  --sb-font-body: ${sanitizeFont(f.body, df.body)};
  --sb-font-mono: ${sanitizeFont(f.mono, df.mono)};
}`
}

function renderSceneInnerHtml(
  scene: ResolvedScene,
  projectDir: string,
  htmlSubdir: string,
): string {
  const input = scene.input
  const accentSet = new Set((input.accentWords ?? []).map((w) => w.toLowerCase()))

  const highlightText = (line: string) =>
    line
      .split(/\s+/)
      .map((word) => {
        const bare = word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
        return accentSet.has(bare)
          ? `<span class="sb-accent">${escapeHtml(word)}</span>`
          : escapeHtml(word)
      })
      .join(' ')

  switch (scene.kind) {
    case 'headline': {
      const lines = input.lines ?? (input.title ? [input.title] : [scene.at])
      return `<div class="sb-center sb-headline">${lines.map((l) => `<div class="sb-line">${highlightText(l)}</div>`).join('')}</div>`
    }
    case 'chapter':
      return `<div class="sb-center sb-card sb-chapter">
        <div class="sb-eyebrow">${escapeHtml(input.label ?? `Chapter ${scene.index + 1}`)}</div>
        <h1 class="sb-title">${escapeHtml(input.title ?? scene.at)}</h1>
        ${input.subtitle ? `<p class="sb-sub">${escapeHtml(input.subtitle)}</p>` : ''}
      </div>`
    case 'callout':
    case 'list': {
      const items = input.items ?? []
      return `<div class="sb-center sb-stack">
        ${input.title ? `<h2 class="sb-h2">${escapeHtml(input.title)}</h2>` : ''}
        <div class="sb-list">${items
          .map(
            (item) =>
              `<div class="sb-pill">${escapeHtml(String(item.text ?? item.label ?? ''))}</div>`,
          )
          .join('')}</div>
      </div>`
    }
    case 'comparison':
    case 'split': {
      const leftTitle = String(input.left?.title ?? input.left?.label ?? 'Before')
      const leftBody = String(input.left?.body ?? input.left?.src ?? '')
      const rightTitle = String(input.right?.title ?? input.right?.label ?? 'After')
      const rightBody = String(input.right?.body ?? input.right?.src ?? '')
      return `<div class="sb-split">
        <div class="sb-panel"><div class="sb-tag">${escapeHtml(leftTitle)}</div><div class="sb-panel-body">${escapeHtml(leftBody)}</div></div>
        <div class="sb-panel sb-panel-accent"><div class="sb-tag">${escapeHtml(rightTitle)}</div><div class="sb-panel-body">${escapeHtml(rightBody)}</div></div>
      </div>`
    }
    case 'barchart':
    case 'progress':
    case 'gauge': {
      const val = finiteNumber(input.value, 75, -1e6, 1e6)
      const min = finiteNumber(input.min, 0, -1e6, 1e6)
      const max = finiteNumber(input.max, 100, min + 1e-6, 1e6)
      const pct = Math.max(0, Math.min(100, Math.round(((val - min) / (max - min)) * 100)))
      return `<div class="sb-center sb-card">
        <div class="sb-eyebrow">${escapeHtml(input.label ?? scene.kind)}</div>
        <div class="sb-metric">${escapeHtml(`${val}${input.unit ?? '%'}`)}</div>
        <div class="sb-bar-track"><div class="sb-bar-fill" style="width:${pct}%"></div></div>
      </div>`
    }
    case 'flow':
    case 'graph': {
      const items = input.items ?? []
      return `<div class="sb-flow">${items
        .map(
          (item, i) =>
            `${i > 0 ? '<div class="sb-arrow">-&gt;</div>' : ''}<div class="sb-node">${escapeHtml(String(item.label ?? item.text ?? `Step ${i + 1}`))}</div>`,
        )
        .join('')}</div>`
    }
    case 'broll': {
      const src = resolveSceneMediaSrc(input.src, projectDir, htmlSubdir)
      if (/\.(mp4|webm|mov)$/i.test(src)) {
        return `<video class="sb-full" src="${escapeHtml(src)}" muted autoplay playsinline></video>`
      }
      return src
        ? `<img class="sb-full" src="${escapeHtml(src)}" alt="" />`
        : '<div class="sb-full sb-empty-media"></div>'
    }
    case 'screen':
    case 'browser':
    case 'clip': {
      const src = resolveSceneMediaSrc(input.src, projectDir, htmlSubdir)
      const box = input.highlight
        ? `<div class="sb-focus-box" style="left:${finiteNumber(input.highlight.x, 0, 0, 4096)}px;top:${finiteNumber(input.highlight.y, 0, 0, 4096)}px;width:${finiteNumber(input.highlight.width, 100, 1, 4096)}px;height:${finiteNumber(input.highlight.height, 100, 1, 4096)}px"></div>`
        : ''
      return `<div class="sb-window">
        <div class="sb-chrome"><span></span><span></span><span></span><em>${escapeHtml(input.label ?? scene.kind)}</em></div>
        <div class="sb-viewport">${src ? `<img src="${escapeHtml(src)}" alt="" />` : `<div class="sb-placeholder-msg">${escapeHtml(input.title ?? scene.at)}</div>`}${box}</div>
      </div>`
    }
    case 'terminal':
    case 'code': {
      const lines = input.lines ?? (input.code ? input.code.split('\n') : [scene.at])
      const highlights = new Set(input.highlightLines ?? [])
      return `<div class="sb-window sb-mono-win">
        <div class="sb-chrome"><span></span><span></span><span></span><em>${escapeHtml(input.label ?? scene.kind)}</em></div>
        <pre class="sb-code">${lines
          .map(
            (l, i) =>
              `<div class="${highlights.has(i + 1) ? 'sb-code-hl' : ''}">${escapeHtml(l)}</div>`,
          )
          .join('')}</pre>
      </div>`
    }
    case 'chat': {
      const items = input.items ?? []
      return `<div class="sb-window">
        <div class="sb-chrome"><span></span><span></span><span></span><em>${escapeHtml(input.title ?? 'Chat')}</em></div>
        <div class="sb-chat">${items
          .map(
            (m) =>
              `<div class="sb-msg sb-msg-${escapeHtml(String(m.role ?? 'user').replace(/[^a-zA-Z0-9_-]/g, ''))}"><strong>${escapeHtml(String(m.role ?? 'user'))}</strong><span>${escapeHtml(String(m.text ?? ''))}</span></div>`,
          )
          .join('')}</div>
      </div>`
    }
    case 'placeholder':
      return `<div class="sb-center sb-card sb-placeholder">
        <div class="sb-eyebrow">RECORDING NEEDED</div>
        <h2 class="sb-h2">${escapeHtml(input.label ?? scene.id)}</h2>
        <p class="sb-sub">${escapeHtml(input.note ?? input.title ?? scene.at)}</p>
      </div>`
  }
}

const SCENE_BASE_CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: 100%; height: 100%; overflow: hidden; background: var(--sb-bg); color: var(--sb-text); font-family: var(--sb-font-body); }
.sb-stage { position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; padding: 64px; }
.sb-center { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 20px; max-width: 1400px; }
.sb-headline .sb-line { font-family: var(--sb-font-display); font-size: 112px; font-weight: 800; line-height: 1.04; letter-spacing: -0.02em; }
.sb-accent { color: var(--sb-accent); }
.sb-eyebrow { font-family: var(--sb-font-mono); font-size: 20px; text-transform: uppercase; letter-spacing: 0.14em; color: var(--sb-accent); }
.sb-title { font-family: var(--sb-font-display); font-size: 72px; font-weight: 800; line-height: 1.1; }
.sb-h2 { font-family: var(--sb-font-display); font-size: 48px; font-weight: 700; }
.sb-sub { font-size: 28px; color: var(--sb-muted); max-width: 960px; }
.sb-card { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 20px; padding: 48px 64px; }
.sb-list { display: flex; flex-wrap: wrap; gap: 16px; justify-content: center; }
.sb-pill { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 999px; padding: 16px 32px; font-size: 30px; font-weight: 600; }
.sb-split { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; width: 100%; height: 76%; }
.sb-panel { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 20px; padding: 36px; display: flex; flex-direction: column; gap: 18px; }
.sb-panel-accent { border-color: var(--sb-accent); }
.sb-tag { font-family: var(--sb-font-mono); font-size: 20px; color: var(--sb-muted); text-transform: uppercase; }
.sb-panel-body { font-size: 32px; font-weight: 600; }
.sb-metric { font-family: var(--sb-font-display); font-size: 96px; font-weight: 800; color: var(--sb-accent); }
.sb-bar-track { width: 680px; height: 24px; border-radius: 999px; background: rgba(255,255,255,0.08); overflow: hidden; }
.sb-bar-fill { height: 100%; background: var(--sb-accent); border-radius: 999px; }
.sb-flow { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; justify-content: center; }
.sb-node { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 14px; padding: 22px 32px; font-size: 28px; font-weight: 600; }
.sb-arrow { font-family: var(--sb-font-mono); font-size: 28px; color: var(--sb-accent); }
.sb-full { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.sb-window { width: 100%; height: 100%; background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; }
.sb-chrome { height: 44px; padding: 0 18px; display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--sb-border); }
.sb-chrome span { width: 11px; height: 11px; border-radius: 50%; background: rgba(255,255,255,0.2); }
.sb-chrome em { margin-left: 12px; font-style: normal; font-family: var(--sb-font-mono); font-size: 16px; color: var(--sb-muted); }
.sb-viewport { position: relative; flex: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; }
.sb-viewport img { width: 100%; height: 100%; object-fit: contain; }
.sb-focus-box { position: absolute; border: 3px solid var(--sb-accent); border-radius: 8px; box-shadow: 0 0 0 9999px rgba(0,0,0,0.35); }
.sb-code { padding: 32px; font-family: var(--sb-font-mono); font-size: 26px; line-height: 1.6; overflow: hidden; }
.sb-code-hl { background: rgba(34, 197, 94, 0.16); border-left: 4px solid var(--sb-accent); padding-left: 12px; }
.sb-chat { padding: 28px; display: flex; flex-direction: column; gap: 16px; }
.sb-msg { display: flex; gap: 16px; font-size: 26px; padding: 14px 18px; border-radius: 12px; background: rgba(255,255,255,0.04); }
.sb-msg strong { font-family: var(--sb-font-mono); color: var(--sb-accent); min-width: 96px; }
`

/** Render a standalone HTML document for one resolved Shotbook scene. */
export function renderSceneHtml(
  scene: ResolvedScene,
  brand: BrandDesign,
  width: number,
  height: number,
  projectDir = process.cwd(),
  htmlSubdir = join(projectDir, 'project'),
): string {
  const safeW = finiteNumber(width, 1920, 128, 7680)
  const safeH = finiteNumber(height, 1080, 128, 7680)
  const safeDur = finiteNumber(scene.durationSec, 1, 0.01, 36000)

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${safeW}, height=${safeH}" />
  <title>${escapeHtml(scene.id)} (${escapeHtml(scene.kind)})</title>
  <style>${brandCssVars(brand)}\n${SCENE_BASE_CSS}</style>
</head>
<body>
  <main class="sb-stage" data-scene-id="${escapeHtml(scene.id)}" data-scene-kind="${escapeHtml(scene.kind)}" data-duration="${safeDur}">
    ${renderSceneInnerHtml(scene, projectDir, htmlSubdir)}
  </main>
</body>
</html>
`
}

/** Compile resolved Shotbook scenes into a HyperFrames-ready project + sandboxed storyboard viewer. */
export function compileProject(opts: CompileOptions): CompileResult {
  const projectDir = resolve(opts.projectDir)
  const hyperframesDir = join(projectDir, 'project')
  const storyboardDir = join(projectDir, 'storyboard')
  mkdirSync(hyperframesDir, { recursive: true })
  mkdirSync(storyboardDir, { recursive: true })

  const safeW = finiteNumber(opts.width, 1920, 128, 7680)
  const safeH = finiteNumber(opts.height, 1080, 128, 7680)
  const safeFps = finiteNumber(opts.fps, 30, 1, 120)

  const sceneFiles: string[] = []
  const seenIds = new Set<string>()
  for (const scene of opts.scenes) {
    if (!SAFE_ID_PATTERN.test(scene.id) || scene.id.toLowerCase() === 'index') {
      throw new Error(`Unsafe scene ID "${scene.id}".`)
    }
    if (seenIds.has(scene.id)) {
      throw new Error(`Duplicate scene ID "${scene.id}".`)
    }
    seenIds.add(scene.id)

    const fileName = `${scene.id}.html`
    const filePath = confinePath(hyperframesDir, fileName)
    writeFileSync(
      filePath,
      renderSceneHtml(scene, opts.brand, safeW, safeH, projectDir, hyperframesDir),
      'utf8',
    )
    sceneFiles.push(fileName)
  }

  const totalDurationSec = opts.scenes.reduce((acc, s) => Math.max(acc, s.endSec), 0)
  const rebasedVoice = opts.voiceFile
    ? relative(hyperframesDir, resolve(opts.voiceFile)).replaceAll('\\', '/')
    : undefined

  const hyperframesConfig = {
    name: opts.title,
    width: safeW,
    height: safeH,
    fps: safeFps,
    duration: totalDurationSec,
    scenes: opts.scenes.map((s, idx) => ({
      id: s.id,
      src: sceneFiles[idx],
      start: s.startSec,
      duration: s.durationSec,
    })),
    ...(rebasedVoice ? { audio: [{ src: rebasedVoice, start: 0 }] } : {}),
  }
  writeFileSync(
    join(hyperframesDir, 'hyperframes.json'),
    JSON.stringify(hyperframesConfig, null, 2),
    'utf8',
  )

  const sceneManifestItems = opts.scenes
    .map(
      (s, i) =>
        `<section class="sb-composition-scene" data-scene-id="${escapeHtml(s.id)}" data-start="${s.startSec}" data-duration="${s.durationSec}" data-src="${escapeHtml(sceneFiles[i] ?? '')}"></section>`,
    )
    .join('\n    ')

  const indexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(opts.title)}</title>
  <style>${brandCssVars(opts.brand)}\nbody{margin:0;background:var(--sb-bg);color:var(--sb-text);font-family:var(--sb-font-body);}</style>
</head>
<body>
  <div id="composition" data-shotbook-project="${escapeHtml(opts.title)}" data-scenes="${opts.scenes.length}" data-duration="${totalDurationSec}">
    ${sceneManifestItems}
  </div>
</body>
</html>
`
  writeFileSync(join(hyperframesDir, 'index.html'), indexHtml, 'utf8')

  const manifestPath = join(hyperframesDir, 'shotbook-build.json')
  writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        title: opts.title,
        width: safeW,
        height: safeH,
        fps: safeFps,
        totalDurationSec,
        scenes: opts.scenes,
        sfxEvents: opts.sfxEvents,
      },
      null,
      2,
    ),
    'utf8',
  )

  const storyboardHtml = join(storyboardDir, 'index.html')
  const cards = opts.scenes
    .map(
      (s, i) => `<article class="card">
        <header><span>#${i + 1} · ${escapeHtml(s.kind)}</span><span>${s.startSec.toFixed(2)}s - ${s.endSec.toFixed(2)}s (${s.durationSec.toFixed(2)}s)</span></header>
        <iframe sandbox="" src="../project/${escapeHtml(sceneFiles[i] ?? '')}" loading="lazy"></iframe>
        <footer><strong>at:</strong> "${escapeHtml(s.at)}"${s.sfxEvent ? ` · <em>sfx: ${escapeHtml(s.sfxEvent.name)} (${escapeHtml(s.sfxEvent.align)})</em>` : ''}</footer>
      </article>`,
    )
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
    iframe { width: 100%; aspect-ratio: ${safeW} / ${safeH}; border: 0; background: #000; display: block; }
  </style>
</head>
<body>
  <h1>Storyboard: ${escapeHtml(opts.title)} (${opts.scenes.length} scenes · ${totalDurationSec.toFixed(1)}s)</h1>
  <div class="grid">${cards}</div>
</body>
</html>
`,
    'utf8',
  )

  return {
    hyperframesDir,
    storyboardDir,
    storyboardHtml,
    manifestPath,
    sceneFiles,
    totalDurationSec,
  }
}
