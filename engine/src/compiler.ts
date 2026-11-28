import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  type BrandDesign,
  DEFAULT_BRAND,
  type PlannedSfxEvent,
  type ResolvedScene,
} from '@shotbook/shared'

export interface CompileMusicInput {
  src: string
  volume: number
  startSec: number
  durationSec?: number
}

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
  voiceDurationSec?: number
  voiceChannels?: number
  music?: CompileMusicInput
}

export interface CompileResult {
  hyperframesDir: string
  compositionsDir: string
  storyboardDir: string
  storyboardHtml: string
  manifestPath: string
  sceneFiles: string[]
  totalDurationSec: number
}

const GSAP_CDN_URL = 'https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js'
const SAFE_CSS_COLOR =
  /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\([^;{}<>()'"\\]+\)|[a-zA-Z]{3,24})$/
const SAFE_CSS_FONT = /^[a-zA-Z0-9\s,'"_-]+$/
const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/
const VIDEO_EXT_RE = /\.(mp4|webm|mov)$/i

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

function roundMs(sec: number): number {
  return Math.round(sec * 1000) / 1000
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

function copyIfChanged(srcPath: string, dstPath: string): void {
  mkdirSync(dirname(dstPath), { recursive: true })
  const srcStat = statSync(srcPath)
  if (existsSync(dstPath)) {
    const dstStat = statSync(dstPath)
    if (
      srcStat.size === dstStat.size &&
      Math.floor(srcStat.mtimeMs) === Math.floor(dstStat.mtimeMs)
    ) {
      return
    }
  }
  copyFileSync(srcPath, dstPath)
  try {
    utimesSync(dstPath, srcStat.atime, srcStat.mtime)
  } catch {
    // Ignore timestamp preservation failure on restricted filesystems
  }
}

/** Stage an existing file inside `project/media/` so HyperFrames never sees `../` escapes. */
function stageMediaFile(
  absSrcPath: string,
  projectDir: string,
  mediaDir: string,
  fallbackSubdir: string,
): string {
  const projectResolved = resolve(projectDir)
  const srcResolved = resolve(absSrcPath)
  const relFromProject = relative(projectResolved, srcResolved)
  const insideProject =
    relFromProject.length > 0 && !relFromProject.startsWith('..') && !isAbsolute(relFromProject)

  const stagedPath = insideProject
    ? confinePath(mediaDir, relFromProject)
    : confinePath(join(mediaDir, fallbackSubdir), basename(srcResolved))

  if (existsSync(srcResolved)) {
    copyIfChanged(srcResolved, stagedPath)
  }
  return stagedPath
}

/** Validate media `src` as a safe relative project asset path and stage inside `project/media/`. */
export function resolveSceneMediaSrc(
  rawSrc: string | undefined,
  projectDir: string,
  htmlSubdir: string,
  mediaDir = join(resolve(projectDir), 'project', 'media'),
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
  const relFromProject = relative(resolve(projectDir), absAsset)
  const stagedDest = confinePath(mediaDir, relFromProject)
  if (existsSync(absAsset)) {
    copyIfChanged(absAsset, stagedDest)
  }
  return relative(htmlSubdir, stagedDest).replaceAll('\\', '/')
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

function renderSplitSide(
  side: Record<string, unknown> | undefined,
  defaultLabel: string,
  accent: boolean,
  durationSec: number,
  projectDir: string,
  htmlSubdir: string,
  mediaDir: string,
): string {
  const title = String(side?.title ?? side?.label ?? defaultLabel)
  const rawSrc = typeof side?.src === 'string' ? side.src : undefined
  const body = typeof side?.body === 'string' ? side.body : ''
  const src = resolveSceneMediaSrc(rawSrc, projectDir, htmlSubdir, mediaDir)
  let mediaHtml = ''
  if (src) {
    mediaHtml = VIDEO_EXT_RE.test(src)
      ? `<video class="sb-panel-media" src="${escapeHtml(src)}" muted playsinline data-start="0" data-duration="${durationSec}"></video>`
      : `<img class="sb-panel-media" src="${escapeHtml(src)}" alt="" />`
  }
  return `<div class="sb-panel${accent ? ' sb-panel-accent' : ''}"><div class="sb-tag">${escapeHtml(title)}</div>${mediaHtml}${body ? `<div class="sb-panel-body">${escapeHtml(body)}</div>` : ''}</div>`
}

function renderSceneInnerHtml(
  scene: ResolvedScene,
  durationSec: number,
  projectDir: string,
  htmlSubdir: string,
  mediaDir: string,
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
    case 'split':
      return `<div class="sb-split">
        ${renderSplitSide(input.left, 'Before', false, durationSec, projectDir, htmlSubdir, mediaDir)}
        ${renderSplitSide(input.right, 'After', true, durationSec, projectDir, htmlSubdir, mediaDir)}
      </div>`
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
      const src = resolveSceneMediaSrc(input.src, projectDir, htmlSubdir, mediaDir)
      if (VIDEO_EXT_RE.test(src)) {
        return `<video class="sb-full" src="${escapeHtml(src)}" muted playsinline data-start="0" data-duration="${durationSec}"></video>`
      }
      return src
        ? `<img class="sb-full" src="${escapeHtml(src)}" alt="" />`
        : '<div class="sb-full sb-empty-media"></div>'
    }
    case 'screen':
    case 'browser':
    case 'clip': {
      const src = resolveSceneMediaSrc(input.src, projectDir, htmlSubdir, mediaDir)
      const box = input.highlight
        ? `<div class="sb-focus-box" style="left:${finiteNumber(input.highlight.x, 0, 0, 4096)}px;top:${finiteNumber(input.highlight.y, 0, 0, 4096)}px;width:${finiteNumber(input.highlight.width, 100, 1, 4096)}px;height:${finiteNumber(input.highlight.height, 100, 1, 4096)}px"></div>`
        : ''
      let mediaTag = `<div class="sb-placeholder-msg">${escapeHtml(input.title ?? scene.at)}</div>`
      if (src) {
        mediaTag = VIDEO_EXT_RE.test(src)
          ? `<video src="${escapeHtml(src)}" muted playsinline data-start="0" data-duration="${durationSec}"></video>`
          : `<img src="${escapeHtml(src)}" alt="" />`
      }
      return `<div class="sb-window">
        <div class="sb-chrome"><span></span><span></span><span></span><em data-layout-ignore>${escapeHtml(input.label ?? scene.kind)}</em></div>
        <div class="sb-viewport">${mediaTag}${box}</div>
      </div>`
    }
    case 'terminal':
    case 'code': {
      const lines = input.lines ?? (input.code ? input.code.split('\n') : [scene.at])
      const highlights = new Set(input.highlightLines ?? [])
      return `<div class="sb-window sb-mono-win">
        <div class="sb-chrome"><span></span><span></span><span></span><em data-layout-ignore>${escapeHtml(input.label ?? scene.kind)}</em></div>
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
        <div class="sb-chrome"><span></span><span></span><span></span><em data-layout-ignore>${escapeHtml(input.title ?? 'Chat')}</em></div>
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

function buildSceneCss(width: number, height: number): string {
  const shortEdge = Math.min(width, height)
  const isPortrait = height > width
  const pad = Math.round(shortEdge * 0.055)
  const centerMax = Math.round(width * 0.86)
  const headlineSize = Math.round(shortEdge * (isPortrait ? 0.072 : 0.096))
  const titleSize = Math.round(shortEdge * (isPortrait ? 0.052 : 0.066))
  const h2Size = Math.round(shortEdge * 0.044)
  const subSize = Math.round(shortEdge * 0.026)
  const metricSize = Math.round(shortEdge * 0.088)
  const splitCols = isPortrait ? '1fr' : '1fr 1fr'
  const splitHeight = isPortrait ? '74%' : '76%'
  const flowDir = isPortrait ? 'column' : 'row'
  const codeSize = Math.max(28, Math.round(shortEdge * (isPortrait ? 0.026 : 0.028)))

  return `
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: var(--sb-bg); color: var(--sb-text); font-family: var(--sb-font-body); }
#root { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; background: var(--sb-bg); }
.sb-stage { position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; padding: ${pad}px; }
.sb-center { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 20px; max-width: ${centerMax}px; }
.sb-headline .sb-line { font-family: var(--sb-font-display); font-size: ${headlineSize}px; font-weight: 800; line-height: 1.06; letter-spacing: -0.02em; }
.sb-accent { color: var(--sb-accent); }
.sb-eyebrow { font-family: var(--sb-font-mono); font-size: 20px; text-transform: uppercase; letter-spacing: 0.14em; color: var(--sb-accent); }
.sb-title { font-family: var(--sb-font-display); font-size: ${titleSize}px; font-weight: 800; line-height: 1.1; }
.sb-h2 { font-family: var(--sb-font-display); font-size: ${h2Size}px; font-weight: 700; }
.sb-sub { font-size: ${subSize}px; color: var(--sb-muted); max-width: ${Math.round(width * 0.72)}px; }
.sb-card { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 20px; padding: 48px 56px; max-width: 100%; }
.sb-list { display: flex; flex-wrap: wrap; gap: 16px; justify-content: center; }
.sb-pill { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 999px; padding: 16px 32px; font-size: 28px; font-weight: 600; }
.sb-split { display: grid; grid-template-columns: ${splitCols}; gap: 28px; width: 100%; height: ${splitHeight}; }
.sb-panel { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 20px; padding: 32px; display: flex; flex-direction: column; gap: 16px; overflow: hidden; }
.sb-panel-accent { border-color: var(--sb-accent); }
.sb-tag { font-family: var(--sb-font-mono); font-size: 20px; color: var(--sb-muted); text-transform: uppercase; }
.sb-panel-body { font-size: 30px; font-weight: 600; }
.sb-panel-media { width: 100%; flex: 1; min-height: 0; object-fit: contain; border-radius: 12px; }
.sb-metric { font-family: var(--sb-font-display); font-size: ${metricSize}px; font-weight: 800; color: var(--sb-accent); }
.sb-bar-track { width: min(680px, 78vw); height: 24px; border-radius: 999px; background: rgba(128,128,128,0.22); overflow: hidden; }
.sb-bar-fill { height: 100%; background: var(--sb-accent); border-radius: 999px; }
.sb-flow { display: flex; flex-direction: ${flowDir}; align-items: center; gap: 20px; flex-wrap: wrap; justify-content: center; }
.sb-node { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 14px; padding: 22px 32px; font-size: 28px; font-weight: 600; }
.sb-arrow { font-family: var(--sb-font-mono); font-size: 28px; color: var(--sb-accent); }
.sb-full { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.sb-window { width: 100%; height: 100%; background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; }
.sb-chrome { height: 44px; padding: 0 18px; display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--sb-border); flex-shrink: 0; }
.sb-chrome span { width: 11px; height: 11px; border-radius: 50%; background: rgba(128,128,128,0.35); }
.sb-chrome em { margin-left: 12px; font-style: normal; font-family: var(--sb-font-mono); font-size: 16px; color: var(--sb-muted); }
.sb-viewport { position: relative; flex: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; }
.sb-viewport img, .sb-viewport video { width: 100%; height: 100%; object-fit: contain; }
.sb-placeholder-msg { font-size: 30px; color: var(--sb-muted); padding: 32px; text-align: center; }
.sb-focus-box { position: absolute; border: 3px solid var(--sb-accent); border-radius: 8px; box-shadow: 0 0 0 9999px rgba(0,0,0,0.35); }
.sb-code { padding: 32px; font-family: var(--sb-font-mono); font-size: ${codeSize}px; line-height: 1.6; overflow: hidden; white-space: pre-wrap; word-break: break-word; }
.sb-code-hl { background: rgba(34, 197, 94, 0.16); border-left: 4px solid var(--sb-accent); padding-left: 12px; }
.sb-chat { padding: 28px; display: flex; flex-direction: column; gap: 16px; }
.sb-msg { display: flex; gap: 16px; font-size: 26px; padding: 14px 18px; border-radius: 12px; background: rgba(128,128,128,0.1); }
.sb-msg strong { font-family: var(--sb-font-mono); color: var(--sb-accent); min-width: 96px; }
`
}

function buildSceneMotionScript(scene: ResolvedScene, durationSec: number): string {
  const idLit = JSON.stringify(scene.id)
  const selectorPrefix = `[data-composition-id=${idLit}]`
  const stageSel = JSON.stringify(`${selectorPrefix} .sb-stage > *`)
  const fullSel = JSON.stringify(`${selectorPrefix} .sb-full`)
  const barSel = JSON.stringify(`${selectorPrefix} .sb-bar-fill`)
  const focusSel = JSON.stringify(`${selectorPrefix} .sb-focus-box`)
  const settleDur = Math.min(0.32, Math.max(0.12, roundMs(durationSec * 0.25)))
  const lines: string[] = ['const tl = gsap.timeline({ paused: true });']

  if (scene.kind === 'broll') {
    const moveDur = Math.min(durationSec, 3.0)
    lines.push(
      `tl.fromTo(${fullSel}, { scale: 1.04 }, { scale: 1, duration: ${moveDur}, ease: "power1.out" }, 0);`,
    )
  } else {
    // Keep opacity visible on frame 0 so sandboxed iframes and video thumbnails never look blank
    lines.push(
      `tl.from(${stageSel}, { y: 14, scale: 0.985, duration: ${settleDur}, ease: "power2.out" }, 0);`,
    )
  }

  if (scene.kind === 'barchart' || scene.kind === 'progress' || scene.kind === 'gauge') {
    const barDur = Math.min(0.45, Math.max(0.15, roundMs(durationSec * 0.4)))
    lines.push(
      `tl.from(${barSel}, { scaleX: 0, transformOrigin: "left center", duration: ${barDur}, ease: "power2.out" }, 0);`,
    )
  }

  if (scene.input.highlight) {
    lines.push(
      `tl.from(${focusSel}, { scale: 1.08, opacity: 0.4, duration: 0.24, ease: "power2.out" }, 0.12);`,
    )
  }

  lines.push('window.__timelines = window.__timelines || {};', `window.__timelines[${idLit}] = tl;`)
  return `(function () {\n      ${lines.join('\n      ')}\n    })();`
}

/** Render a standalone HyperFrames-compatible HTML document for one resolved Shotbook scene. */
export function renderSceneHtml(
  scene: ResolvedScene,
  brand: BrandDesign,
  width: number,
  height: number,
  projectDir = process.cwd(),
  htmlSubdir = join(projectDir, 'project', 'compositions'),
  mediaDir = join(resolve(projectDir), 'project', 'media'),
  visualDurationSec?: number,
): string {
  const safeW = finiteNumber(width, 1920, 128, 7680)
  const safeH = finiteNumber(height, 1080, 128, 7680)
  const safeDur = finiteNumber(visualDurationSec ?? scene.durationSec, 1, 0.01, 36000)
  const escapedId = escapeHtml(scene.id)

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${safeW}, height=${safeH}" />
  <title>${escapedId} (${escapeHtml(scene.kind)})</title>
  <script src="${GSAP_CDN_URL}"></script>
  <style>${brandCssVars(brand)}\n${buildSceneCss(safeW, safeH)}</style>
</head>
<body>
  <div id="root" data-composition-id="${escapedId}" data-width="${safeW}" data-height="${safeH}" data-start="0" data-duration="${safeDur}">
    <main id="${escapedId}-stage" class="sb-stage clip" data-start="0" data-duration="${safeDur}" data-scene-id="${escapedId}" data-scene-kind="${escapeHtml(scene.kind)}">
      ${renderSceneInnerHtml(scene, safeDur, projectDir, htmlSubdir, mediaDir)}
    </main>
    <script>
    ${buildSceneMotionScript(scene, safeDur)}
    </script>
  </div>
</body>
</html>
`
}

function cleanStaleProjectHtml(hyperframesDir: string, compositionsDir: string): void {
  if (existsSync(compositionsDir)) {
    for (const entry of readdirSync(compositionsDir)) {
      if (entry.toLowerCase().endsWith('.html')) {
        rmSync(join(compositionsDir, entry), { force: true })
      }
    }
  }
  if (existsSync(hyperframesDir)) {
    for (const entry of readdirSync(hyperframesDir)) {
      if (entry.toLowerCase().endsWith('.html') && entry.toLowerCase() !== 'index.html') {
        rmSync(join(hyperframesDir, entry), { force: true })
      }
    }
  }
}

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
}): string {
  const storyboardHtml = join(opts.storyboardDir, 'index.html')
  mkdirSync(opts.storyboardDir, { recursive: true })

  const cards = opts.scenes
    .map((s, i) => {
      const stillName = `${s.id}.png`
      const hasStill = existsSync(confinePath(opts.storyboardDir, stillName))
      const preview = hasStill
        ? `<img class="frame" src="${escapeHtml(stillName)}" alt="${escapeHtml(s.id)}" loading="lazy" />`
        : `<iframe sandbox="" src="../project/compositions/${escapeHtml(s.id)}.html" loading="lazy"></iframe>`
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

/** Compile resolved Shotbook scenes into a HyperFrames-ready project + sandboxed storyboard viewer. */
export function compileProject(opts: CompileOptions): CompileResult {
  const projectDir = resolve(opts.projectDir)
  const hyperframesDir = join(projectDir, 'project')
  const compositionsDir = join(hyperframesDir, 'compositions')
  const mediaDir = join(hyperframesDir, 'media')
  const storyboardDir = join(projectDir, 'storyboard')

  cleanStaleProjectHtml(hyperframesDir, compositionsDir)
  mkdirSync(compositionsDir, { recursive: true })
  mkdirSync(mediaDir, { recursive: true })
  mkdirSync(storyboardDir, { recursive: true })

  const safeW = finiteNumber(opts.width, 1920, 128, 7680)
  const safeH = finiteNumber(opts.height, 1080, 128, 7680)
  const safeFps = finiteNumber(opts.fps, 30, 1, 120)
  const totalDurationSec = roundMs(opts.scenes.reduce((acc, s) => Math.max(acc, s.endSec), 0))

  const sceneFiles: string[] = []
  const sceneTimelineSlots: Array<{
    id: string
    fileName: string
    startSec: number
    durationSec: number
  }> = []
  const seenIds = new Set<string>()

  for (let idx = 0; idx < opts.scenes.length; idx++) {
    const scene = opts.scenes[idx]
    if (!scene) continue
    if (!SAFE_ID_PATTERN.test(scene.id) || scene.id.toLowerCase() === 'index') {
      throw new Error(`Unsafe scene ID "${scene.id}".`)
    }
    if (seenIds.has(scene.id)) {
      throw new Error(`Duplicate scene ID "${scene.id}".`)
    }
    seenIds.add(scene.id)

    // Start scene 0 at t=0 when speech begins near 0s so frame 0 renders immediately (no blank thumbnail)
    const visualStart =
      idx === 0 && scene.startSec > 0 && scene.startSec <= 0.35 ? 0 : scene.startSec
    const visualDur = roundMs(Math.max(0.05, scene.endSec - visualStart))

    const fileName = `${scene.id}.html`
    const filePath = confinePath(compositionsDir, fileName)
    writeFileSync(
      filePath,
      renderSceneHtml(
        scene,
        opts.brand,
        safeW,
        safeH,
        projectDir,
        compositionsDir,
        mediaDir,
        visualDur,
      ),
      'utf8',
    )
    sceneFiles.push(fileName)
    sceneTimelineSlots.push({
      id: scene.id,
      fileName,
      startSec: visualStart,
      durationSec: visualDur,
    })
  }

  const audioTags: string[] = []
  let stagedVoicePath: string | undefined
  if (opts.voiceFile) {
    const staged = stageMediaFile(opts.voiceFile, projectDir, mediaDir, 'audio')
    stagedVoicePath = relative(hyperframesDir, staged).replaceAll('\\', '/')
    const voiceDur = roundMs(
      Math.max(0.05, Math.min(totalDurationSec, opts.voiceDurationSec ?? totalDurationSec)),
    )
    // Apply -3 dB pan-law gain for 1-channel mono sources so HyperFrames stereo mixdown keeps LUFS accurate
    const voiceVol = opts.voiceChannels === 1 ? roundMs(Math.SQRT1_2) : 1
    audioTags.push(
      `<audio id="voiceover" src="./${escapeHtml(stagedVoicePath)}" data-start="0" data-duration="${voiceDur}" data-volume="${voiceVol}" data-track-index="1"></audio>`,
    )
  }

  for (let i = 0; i < opts.sfxEvents.length; i++) {
    const ev = opts.sfxEvents[i]
    if (!ev?.filePath || ev.startAtSec >= totalDurationSec) continue
    const staged = stageMediaFile(ev.filePath, projectDir, mediaDir, 'sfx')
    const relSfx = relative(hyperframesDir, staged).replaceAll('\\', '/')
    const remaining = Math.max(0.05, totalDurationSec - ev.startAtSec)
    const sfxDur = roundMs(Math.min(remaining, ev.durationSec ?? 0.5))
    const vol = finiteNumber(ev.volume, 0.25, 0, 3.98)
    audioTags.push(
      `<audio id="sfx-${i + 1}" src="./${escapeHtml(relSfx)}" data-start="${ev.startAtSec}" data-duration="${sfxDur}" data-volume="${vol}" data-track-index="2"></audio>`,
    )
  }

  let stagedMusicPath: string | undefined
  if (opts.music) {
    const staged = stageMediaFile(opts.music.src, projectDir, mediaDir, 'audio')
    stagedMusicPath = relative(hyperframesDir, staged).replaceAll('\\', '/')
    const musicStart = finiteNumber(opts.music.startSec, 0, 0, totalDurationSec)
    const remaining = Math.max(0.05, totalDurationSec - musicStart)
    const musicDur = roundMs(Math.min(remaining, opts.music.durationSec ?? remaining))
    const musicVol = finiteNumber(opts.music.volume, opts.brand.audio.musicVolume, 0, 1)
    audioTags.push(
      `<audio id="bg-music" src="./${escapeHtml(stagedMusicPath)}" data-start="${musicStart}" data-duration="${musicDur}" data-volume="${musicVol}" data-fade-in="0.5" data-fade-out="1" data-track-index="3"></audio>`,
    )
  }

  writeFileSync(
    join(hyperframesDir, 'hyperframes.json'),
    JSON.stringify(
      {
        paths: {
          blocks: 'compositions',
          assets: 'media',
        },
        media: {
          autoProxy: true,
        },
      },
      null,
      2,
    ),
    'utf8',
  )

  const sceneMountTags = sceneTimelineSlots
    .map(
      (slot) =>
        `<div id="${escapeHtml(slot.id)}" class="clip" data-composition-id="${escapeHtml(slot.id)}" data-composition-src="./compositions/${escapeHtml(slot.fileName)}" data-start="${slot.startSec}" data-duration="${slot.durationSec}" data-track-index="0"></div>`,
    )
    .join('\n    ')

  const indexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${safeW}, height=${safeH}" />
  <title>${escapeHtml(opts.title)}</title>
  <script src="${GSAP_CDN_URL}"></script>
  <style>${brandCssVars(opts.brand)}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${safeW}px; height: ${safeH}px; overflow: hidden; background: var(--sb-bg); color: var(--sb-text); font-family: var(--sb-font-body); }
#root { position: relative; width: ${safeW}px; height: ${safeH}px; overflow: hidden; }
.clip { position: absolute; inset: 0; width: 100%; height: 100%; }
  </style>
</head>
<body>
  <div id="root" data-composition-id="main" data-width="${safeW}" data-height="${safeH}" data-fps="${safeFps}" data-start="0" data-duration="${totalDurationSec}">
    ${sceneMountTags}${audioTags.length > 0 ? `\n    ${audioTags.join('\n    ')}` : ''}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    window.__timelines = window.__timelines || {};
    window.__timelines["main"] = tl;
  </script>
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
        ...(stagedVoicePath ? { voiceFile: stagedVoicePath } : {}),
        ...(stagedMusicPath ? { musicFile: stagedMusicPath } : {}),
      },
      null,
      2,
    ),
    'utf8',
  )

  const storyboardHtml = writeStoryboardHtml({
    storyboardDir,
    title: opts.title,
    width: safeW,
    height: safeH,
    totalDurationSec,
    scenes: opts.scenes,
  })

  return {
    hyperframesDir,
    compositionsDir,
    storyboardDir,
    storyboardHtml,
    manifestPath,
    sceneFiles,
    totalDurationSec,
  }
}
