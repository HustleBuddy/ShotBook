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
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  type BrandDesign,
  DEFAULT_BRAND,
  type PlannedSfxEvent,
  type ResolvedScene,
  type TranscriptWord,
} from '@shotbook/shared'
import { findCueWordSec } from './align.ts'
import { buildGoogleFontsLinks, inferBrandTheme, pickOnAccentColor } from './brand.ts'
import { buildCaptionGroups, resolveCaptionLayout } from './captions.ts'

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
  captionWords?: TranscriptWord[]
  voiceFile?: string
  voiceDurationSec?: number
  voiceChannels?: number
  music?: CompileMusicInput
  gsapPath?: string
}

export interface CompileResult {
  hyperframesDir: string
  compositionsDir: string
  storyboardDir: string
  storyboardHtml: string
  manifestPath: string
  sceneFiles: string[]
  captionsFile?: string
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

/** Validate media `src` as a safe relative project (or sibling `../assets/`) path and stage inside `project/media/`. */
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

  const projectResolved = resolve(projectDir)
  const normalizedSlashes = trimmed.replaceAll('\\', '/')
  if (normalizedSlashes.startsWith('../assets/')) {
    const parentAssetsRoot = resolve(dirname(projectResolved), 'assets')
    const relInsideAssets = normalizedSlashes.slice('../assets/'.length)
    const absShared = confinePath(parentAssetsRoot, relInsideAssets)
    const stagedDest = confinePath(join(mediaDir, 'shared-assets'), relInsideAssets)
    if (existsSync(absShared)) {
      copyIfChanged(absShared, stagedDest)
    }
    return relative(htmlSubdir, stagedDest).replaceAll('\\', '/')
  }

  const absAsset = confinePath(projectDir, trimmed)
  const relFromProject = relative(projectResolved, absAsset)
  const stagedDest = confinePath(mediaDir, relFromProject)
  if (existsSync(absAsset)) {
    copyIfChanged(absAsset, stagedDest)
  }
  return relative(htmlSubdir, stagedDest).replaceAll('\\', '/')
}

const LOCAL_FONT_EXTS = new Set(['.woff2', '.woff', '.ttf', '.otf'])

function buildBrandFontHead(
  brand: BrandDesign,
  projectDir: string,
  htmlSubdir: string,
  mediaDir: string,
): { linkTags: string; fontFacesCss: string } {
  const linkTags = buildGoogleFontsLinks(brand)
  const fontDirs = [
    join(resolve(projectDir), 'brand', 'fonts'),
    join(dirname(resolve(projectDir)), 'brand', 'fonts'),
  ]
  const fontDir = fontDirs.find((d) => existsSync(d))
  if (!fontDir) return { linkTags, fontFacesCss: '' }

  const primaryDisplay =
    brand.fonts.display
      .split(',')[0]
      ?.trim()
      .replace(/^['"]|['"]$/g, '') || 'BrandDisplay'
  const faces: string[] = []
  for (const entry of readdirSync(fontDir).sort()) {
    const ext = extname(entry).toLowerCase()
    if (!LOCAL_FONT_EXTS.has(ext)) continue
    const absFont = join(fontDir, entry)
    const staged = confinePath(join(mediaDir, 'fonts'), entry)
    copyIfChanged(absFont, staged)
    const relUrl = relative(htmlSubdir, staged).replaceAll('\\', '/')
    const format =
      ext === '.woff2'
        ? 'woff2'
        : ext === '.woff'
          ? 'woff'
          : ext === '.otf'
            ? 'opentype'
            : 'truetype'
    const stem = entry.slice(0, -ext.length)
    const family =
      stem.replace(/[-_](?:regular|medium|semibold|bold|extrabold|\d{3})$/i, '') || primaryDisplay
    const weight = /extrabold|800/i.test(stem)
      ? 800
      : /bold|700/i.test(stem)
        ? 700
        : /semibold|600/i.test(stem)
          ? 600
          : /medium|500/i.test(stem)
            ? 500
            : 400
    faces.push(
      `@font-face { font-family: '${family.replaceAll("'", '')}'; src: url('${escapeHtml(relUrl)}') format('${format}'); font-weight: ${weight}; font-display: swap; }`,
    )
  }
  return { linkTags, fontFacesCss: faces.join('\n') }
}

/** Generate sanitized CSS custom properties from a Shotbook brand design object. */
export function brandCssVars(brand: BrandDesign): string {
  const c = brand.colors
  const d = DEFAULT_BRAND.colors
  const f = brand.fonts
  const df = DEFAULT_BRAND.fonts
  const onAccent = pickOnAccentColor(brand)
  return `:root {
  --sb-bg: ${sanitizeColor(c.background, d.background)};
  --sb-surface: ${sanitizeColor(c.surface, d.surface)};
  --sb-border: ${sanitizeColor(c.border, d.border)};
  --sb-text: ${sanitizeColor(c.text, d.text)};
  --sb-muted: ${sanitizeColor(c.muted, d.muted)};
  --sb-accent: ${sanitizeColor(c.accent, d.accent)};
  --sb-accent-2: ${sanitizeColor(c.secondaryAccent, d.secondaryAccent)};
  --sb-on-accent: ${sanitizeColor(onAccent, '#0B1118')};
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
  const title = String(side?.title ?? side?.label ?? defaultLabel).trim()
  const rawSrc = typeof side?.src === 'string' ? side.src : undefined
  const body = typeof side?.body === 'string' ? side.body : ''
  const src = resolveSceneMediaSrc(rawSrc, projectDir, htmlSubdir, mediaDir)
  let mediaHtml = ''
  if (src) {
    mediaHtml = VIDEO_EXT_RE.test(src)
      ? `<video class="sb-panel-media" src="${escapeHtml(src)}" muted playsinline data-start="0" data-duration="${durationSec}"></video>`
      : `<img class="sb-panel-media" src="${escapeHtml(src)}" alt="" />`
  }
  const tagHtml = title ? `<div class="sb-tag">${escapeHtml(title)}</div>` : ''
  return `<div class="sb-panel${accent ? ' sb-panel-accent' : ''}${mediaHtml ? '' : ' sb-panel-text-only'}">${tagHtml}${mediaHtml}${body ? `<div class="sb-panel-body">${escapeHtml(body)}</div>` : ''}</div>`
}

function renderWindowMedia(
  scene: ResolvedScene,
  durationSec: number,
  projectDir: string,
  htmlSubdir: string,
  mediaDir: string,
): { mediaTag: string; highlightBox: string } {
  const input = scene.input
  const src = resolveSceneMediaSrc(input.src, projectDir, htmlSubdir, mediaDir)
  const highlightBox = input.highlight
    ? `<div class="sb-focus-box" style="left:${finiteNumber(input.highlight.x, 0, 0, 4096)}px;top:${finiteNumber(input.highlight.y, 0, 0, 4096)}px;width:${finiteNumber(input.highlight.width, 100, 1, 4096)}px;height:${finiteNumber(input.highlight.height, 100, 1, 4096)}px"></div>`
    : ''
  let mediaTag = `<div class="sb-placeholder-msg">${escapeHtml(input.title ?? scene.at)}</div>`
  if (src) {
    mediaTag = VIDEO_EXT_RE.test(src)
      ? `<video src="${escapeHtml(src)}" muted playsinline data-start="0" data-duration="${durationSec}"></video>`
      : `<img src="${escapeHtml(src)}" alt="" />`
  }
  return { mediaTag, highlightBox }
}

function renderSceneInnerHtml(
  scene: ResolvedScene,
  brand: BrandDesign,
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
    case 'callout': {
      const items = input.items ?? []
      return `<div class="sb-center sb-stack">
        ${input.title ? `<h2 class="sb-h2">${escapeHtml(input.title)}</h2>` : ''}
        <div class="sb-callout-grid">${items
          .map(
            (item, i) =>
              `<div class="sb-callout-card" data-cue-item="${i}"><span class="sb-callout-dot"></span><span>${escapeHtml(String(item.text ?? item.label ?? ''))}</span></div>`,
          )
          .join('')}</div>
      </div>`
    }
    case 'list': {
      const items = input.items ?? []
      return `<div class="sb-center sb-stack sb-list-wrap">
        ${input.title ? `<h2 class="sb-h2">${escapeHtml(input.title)}</h2>` : ''}
        <div class="sb-ordered-list">${items
          .map(
            (item, i) =>
              `<div class="sb-list-row" data-cue-item="${i}"><span class="sb-list-num">${String(i + 1).padStart(2, '0')}</span><span class="sb-list-copy">${escapeHtml(String(item.text ?? item.label ?? ''))}</span></div>`,
          )
          .join('')}</div>
      </div>`
    }
    case 'comparison':
      return `<div class="sb-split sb-comparison">
        ${renderSplitSide(input.left, 'Before', false, durationSec, projectDir, htmlSubdir, mediaDir)}
        <div class="sb-vs-badge" data-layout-ignore>VS</div>
        ${renderSplitSide(input.right, 'After', true, durationSec, projectDir, htmlSubdir, mediaDir)}
      </div>`
    case 'split':
      return `<div class="sb-split">
        ${renderSplitSide(input.left, '', false, durationSec, projectDir, htmlSubdir, mediaDir)}
        ${renderSplitSide(input.right, '', true, durationSec, projectDir, htmlSubdir, mediaDir)}
      </div>`
    case 'barchart': {
      const items = input.items ?? []
      if (items.length > 0) {
        const values = items.map((it) => finiteNumber(it.value, 50, 0, 1e6))
        const maxVal = finiteNumber(input.max, Math.max(1, ...values), 1e-6, 1e6)
        const unit = input.unit ?? '%'
        return `<div class="sb-center sb-card sb-chart-card">
          <div class="sb-eyebrow">${escapeHtml(input.label ?? 'Comparison')}</div>
          ${input.title ? `<h2 class="sb-h2">${escapeHtml(input.title)}</h2>` : ''}
          <div class="sb-barchart-rows">${items
            .map((item, i) => {
              const rowVal = finiteNumber(item.value, 50, 0, 1e6)
              const rowPct = Math.max(2, Math.min(100, Math.round((rowVal / maxVal) * 100)))
              const rowColor = sanitizeColor(
                typeof item.color === 'string' ? item.color : undefined,
                'var(--sb-accent)',
              )
              return `<div class="sb-bar-row" data-cue-item="${i}">
                <div class="sb-bar-row-meta"><span>${escapeHtml(String(item.label ?? item.text ?? `Item ${i + 1}`))}</span><strong>${escapeHtml(`${rowVal}${unit}`)}</strong></div>
                <div class="sb-bar-track"><div class="sb-bar-fill" style="width:${rowPct}%;background:${rowColor}"></div></div>
              </div>`
            })
            .join('')}</div>
        </div>`
      }
      const val = finiteNumber(input.value, 75, -1e6, 1e6)
      const min = finiteNumber(input.min, 0, -1e6, 1e6)
      const max = finiteNumber(input.max, 100, min + 1e-6, 1e6)
      const pct = Math.max(0, Math.min(100, Math.round(((val - min) / (max - min)) * 100)))
      return `<div class="sb-center sb-card sb-chart-card">
        <div class="sb-eyebrow">${escapeHtml(input.label ?? 'barchart')}</div>
        <div class="sb-metric">${escapeHtml(`${val}${input.unit ?? '%'}`)}</div>
        <div class="sb-bar-track"><div class="sb-bar-fill" style="width:${pct}%"></div></div>
        <div class="sb-scale-ticks"><span>${escapeHtml(`${min}${input.unit ?? '%'}`)}</span><span>${escapeHtml(`${Math.round((min + max) / 2)}${input.unit ?? '%'}`)}</span><span>${escapeHtml(`${max}${input.unit ?? '%'}`)}</span></div>
      </div>`
    }
    case 'gauge': {
      const val = finiteNumber(input.value, 75, -1e6, 1e6)
      const min = finiteNumber(input.min, 0, -1e6, 1e6)
      const max = finiteNumber(input.max, 100, min + 1e-6, 1e6)
      const pct = Math.max(0, Math.min(100, Math.round(((val - min) / (max - min)) * 100)))
      const dashOffset = roundMs(100 - pct)
      return `<div class="sb-center sb-card sb-gauge-card">
        <div class="sb-eyebrow">${escapeHtml(input.label ?? 'gauge')}</div>
        <div class="sb-gauge-wrap">
          <svg class="sb-gauge-svg" viewBox="0 0 260 148" aria-hidden="true">
            <path class="sb-gauge-bg" d="M 24 128 A 106 106 0 0 1 236 128" pathLength="100" />
            <path class="sb-gauge-arc" d="M 24 128 A 106 106 0 0 1 236 128" pathLength="100" stroke-dasharray="100" stroke-dashoffset="${dashOffset}" data-target-offset="${dashOffset}" />
          </svg>
          <div class="sb-gauge-readout">${escapeHtml(`${val}${input.unit ?? '%'}`)}</div>
        </div>
        <div class="sb-scale-ticks"><span>${escapeHtml(`${min}${input.unit ?? '%'}`)}</span><span>${escapeHtml(`${max}${input.unit ?? '%'}`)}</span></div>
      </div>`
    }
    case 'progress': {
      const val = finiteNumber(input.value, 65, -1e6, 1e6)
      const min = finiteNumber(input.min, 0, -1e6, 1e6)
      const max = finiteNumber(input.max, 100, min + 1e-6, 1e6)
      const pct = Math.max(0, Math.min(100, Math.round(((val - min) / (max - min)) * 100)))
      return `<div class="sb-center sb-card sb-progress-card">
        <div class="sb-progress-head"><span class="sb-eyebrow">${escapeHtml(input.label ?? 'Progress')}</span><strong class="sb-progress-val">${escapeHtml(`${val}${input.unit ?? '%'}`)}</strong></div>
        <div class="sb-bar-track sb-progress-track"><div class="sb-bar-fill" style="width:${pct}%"></div></div>
        <div class="sb-progress-steps"><span>Start</span><span>Halfway</span><span>Complete</span></div>
      </div>`
    }
    case 'flow': {
      const items = input.items ?? []
      return `<div class="sb-flow">${items
        .map(
          (item, i) =>
            `${i > 0 ? '<div class="sb-arrow">-&gt;</div>' : ''}<div class="sb-node" data-cue-item="${i}">${escapeHtml(String(item.label ?? item.text ?? `Step ${i + 1}`))}</div>`,
        )
        .join('')}</div>`
    }
    case 'graph': {
      const items = input.items ?? []
      return `<div class="sb-center sb-stack sb-graph-wrap">
        <div class="sb-eyebrow">${escapeHtml(input.title ?? input.label ?? 'System graph')}</div>
        <div class="sb-graph-grid">${items
          .map(
            (item, i) =>
              `<div class="sb-graph-node" data-cue-item="${i}"><div class="sb-graph-idx">${String(i + 1).padStart(2, '0')}</div><div class="sb-graph-label">${escapeHtml(String(item.label ?? item.text ?? `Node ${i + 1}`))}</div></div>`,
          )
          .join('')}</div>
      </div>`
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
    case 'screen': {
      const { mediaTag, highlightBox } = renderWindowMedia(
        scene,
        durationSec,
        projectDir,
        htmlSubdir,
        mediaDir,
      )
      return `<div class="sb-window">
        <div class="sb-chrome"><span></span><span></span><span></span><em data-layout-ignore>${escapeHtml(input.label ?? 'screen')}</em></div>
        <div class="sb-viewport">${mediaTag}${highlightBox}</div>
      </div>`
    }
    case 'browser': {
      const { mediaTag, highlightBox } = renderWindowMedia(
        scene,
        durationSec,
        projectDir,
        htmlSubdir,
        mediaDir,
      )
      return `<div class="sb-window">
        <div class="sb-chrome"><span></span><span></span><span></span><div class="sb-url-pill" data-layout-ignore>${escapeHtml(input.label ?? 'https://app.shotbook.local')}</div></div>
        <div class="sb-viewport">${mediaTag}${highlightBox}</div>
      </div>`
    }
    case 'clip': {
      const { mediaTag, highlightBox } = renderWindowMedia(
        scene,
        durationSec,
        projectDir,
        htmlSubdir,
        mediaDir,
      )
      return `<div class="sb-clip-frame">
        <div class="sb-viewport">${mediaTag}${highlightBox}</div>
      </div>`
    }
    case 'terminal': {
      const lines = input.lines ?? (input.code ? input.code.split('\n') : [scene.at])
      const highlights = new Set(input.highlightLines ?? [])
      return `<div class="sb-window sb-mono-win">
        <div class="sb-chrome"><span></span><span></span><span></span><em data-layout-ignore>${escapeHtml(input.label ?? 'Terminal')}</em></div>
        <pre class="sb-code">${lines
          .map(
            (l, i) =>
              `<div class="${highlights.has(i + 1) ? 'sb-code-hl' : ''}">${escapeHtml(l)}</div>`,
          )
          .join('')}</pre>
      </div>`
    }
    case 'code': {
      const lines = input.lines ?? (input.code ? input.code.split('\n') : [scene.at])
      const highlights = new Set(input.highlightLines ?? [])
      return `<div class="sb-window sb-mono-win sb-editor-win">
        <div class="sb-chrome sb-editor-chrome"><span></span><span></span><span></span><em data-layout-ignore>${escapeHtml(input.label ?? 'code')}</em><b class="sb-lang-badge" data-layout-ignore>${escapeHtml(input.language ?? 'ts')}</b></div>
        <div class="sb-code sb-code-lines">${lines
          .map(
            (l, i) =>
              `<div class="sb-code-row${highlights.has(i + 1) ? ' sb-code-hl' : ''}"><span class="sb-ln">${String(i + 1).padStart(2, '0')}</span><code>${escapeHtml(l)}</code></div>`,
          )
          .join('')}</div>
      </div>`
    }
    case 'chat': {
      const items = input.items ?? []
      return `<div class="sb-window">
        <div class="sb-chrome"><span></span><span></span><span></span><em data-layout-ignore>${escapeHtml(input.title ?? 'Chat')}</em></div>
        <div class="sb-chat">${items
          .map(
            (m, i) =>
              `<div class="sb-msg sb-msg-${escapeHtml(String(m.role ?? 'user').replace(/[^a-zA-Z0-9_-]/g, ''))}" data-cue-item="${i}"><strong>${escapeHtml(String(m.role ?? 'user'))}</strong><span>${escapeHtml(String(m.text ?? ''))}</span></div>`,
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
    case 'endcard': {
      const theme = inferBrandTheme(brand)
      const fallbackLogo =
        theme === 'light'
          ? (brand.logos?.light ?? brand.logos?.dark)
          : (brand.logos?.dark ?? brand.logos?.light)
      const rawLogoSrc = input.src ?? fallbackLogo
      const logoSrc = rawLogoSrc
        ? resolveSceneMediaSrc(rawLogoSrc, projectDir, htmlSubdir, mediaDir)
        : ''
      const ctaText = input.cta ?? input.label
      return `<div class="sb-center sb-endcard">
        ${logoSrc ? `<img class="sb-endcard-logo" src="${escapeHtml(logoSrc)}" alt="${escapeHtml(brand.name)}" />` : ''}
        ${input.title ? `<h1 class="sb-title">${highlightText(input.title)}</h1>` : ''}
        ${input.subtitle ? `<p class="sb-sub">${escapeHtml(input.subtitle)}</p>` : ''}
        ${ctaText ? `<div class="sb-endcard-cta">${escapeHtml(ctaText)}</div>` : ''}
      </div>`
    }
  }
}

function computeCaptionBottomClearancePx(
  brand: BrandDesign,
  width: number,
  height: number,
): number {
  if (!brand.captions.enabled) return 0
  const layout = resolveCaptionLayout(brand, width, height)
  return Math.max(0, height - layout.maxBottomY + Math.round(layout.fontSizePx * 1.9))
}

function buildSceneCss(width: number, height: number, captionClearancePx = 0): string {
  const shortEdge = Math.min(width, height)
  const isPortrait = height > width
  const pad = Math.round(shortEdge * 0.055)
  const bottomPad = Math.max(pad, captionClearancePx)
  const centerMax = Math.round(width * 0.86)
  const headlineSize = Math.round(shortEdge * (isPortrait ? 0.072 : 0.096))
  const titleSize = Math.round(shortEdge * (isPortrait ? 0.052 : 0.066))
  const h2Size = Math.round(shortEdge * 0.044)
  const subSize = Math.round(shortEdge * 0.026)
  const metricSize = Math.round(shortEdge * 0.088)
  const splitCols = isPortrait ? '1fr' : '1fr 1fr'
  const compCols = isPortrait ? '1fr' : '1fr auto 1fr'
  const splitHeight = isPortrait ? '74%' : captionClearancePx > pad ? '88%' : '76%'
  const flowDir = isPortrait ? 'column' : 'row'
  const codeSize = Math.max(28, Math.round(shortEdge * (isPortrait ? 0.026 : 0.028)))

  return `
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: var(--sb-bg); color: var(--sb-text); font-family: var(--sb-font-body); }
#root { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; background: var(--sb-bg); }
.sb-stage { position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; padding: ${pad}px ${pad}px ${bottomPad}px ${pad}px; }
.sb-center { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 20px; max-width: ${centerMax}px; }
.sb-headline .sb-line { font-family: var(--sb-font-display); font-size: ${headlineSize}px; font-weight: 800; line-height: 1.06; letter-spacing: -0.02em; }
.sb-accent { color: var(--sb-accent); }
.sb-eyebrow { font-family: var(--sb-font-mono); font-size: 20px; text-transform: uppercase; letter-spacing: 0.14em; color: var(--sb-accent-2); }
.sb-title { font-family: var(--sb-font-display); font-size: ${titleSize}px; font-weight: 800; line-height: 1.1; }
.sb-h2 { font-family: var(--sb-font-display); font-size: ${h2Size}px; font-weight: 700; }
.sb-sub { font-size: ${subSize}px; color: var(--sb-muted); max-width: ${Math.round(width * 0.72)}px; }
.sb-card { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 20px; padding: 48px 56px; max-width: 100%; }
.sb-stack { gap: 28px; width: 100%; }
.sb-callout-grid { display: flex; flex-wrap: wrap; gap: 18px; justify-content: center; }
.sb-callout-card { display: flex; align-items: center; gap: 14px; background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 999px; padding: 18px 34px; font-size: 28px; font-weight: 600; }
.sb-callout-dot { width: 12px; height: 12px; border-radius: 50%; background: var(--sb-accent); flex-shrink: 0; }
.sb-ordered-list { display: flex; flex-direction: column; gap: 16px; width: min(760px, 88%); text-align: left; }
.sb-list-row { display: flex; align-items: center; gap: 20px; background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 16px; padding: 20px 28px; font-size: 28px; font-weight: 600; }
.sb-list-num { font-family: var(--sb-font-mono); color: var(--sb-accent-2); font-size: 24px; font-weight: 700; }
.sb-split { display: grid; grid-template-columns: ${splitCols}; gap: 28px; width: 100%; height: ${splitHeight}; align-items: stretch; }
.sb-comparison { grid-template-columns: ${compCols}; }
.sb-vs-badge { align-self: center; justify-self: center; font-family: var(--sb-font-mono); font-size: 20px; font-weight: 800; color: var(--sb-accent); border: 1px solid var(--sb-border); background: var(--sb-surface); border-radius: 999px; padding: 10px 18px; }
.sb-panel { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 20px; padding: 32px; display: flex; flex-direction: column; gap: 16px; overflow: hidden; }
.sb-panel-text-only { justify-content: center; padding: 48px 56px; gap: 22px; }
.sb-panel-text-only .sb-panel-body { font-size: 38px; line-height: 1.3; }
.sb-panel-accent { border-color: var(--sb-accent); }
.sb-tag { font-family: var(--sb-font-mono); font-size: 20px; color: var(--sb-muted); text-transform: uppercase; }
.sb-panel-body { font-size: 30px; font-weight: 600; }
.sb-panel-media { width: 100%; flex: 1; min-height: 0; object-fit: contain; border-radius: 12px; }
.sb-metric { font-family: var(--sb-font-display); font-size: ${metricSize}px; font-weight: 800; color: var(--sb-accent); }
.sb-chart-card, .sb-progress-card, .sb-gauge-card { width: min(820px, 90%); }
.sb-barchart-rows { display: flex; flex-direction: column; gap: 20px; width: 100%; text-align: left; }
.sb-bar-row { display: flex; flex-direction: column; gap: 8px; }
.sb-bar-row-meta { display: flex; justify-content: space-between; font-size: 26px; font-weight: 600; }
.sb-bar-track { width: 100%; height: 24px; border-radius: 999px; background: rgba(128,128,128,0.22); overflow: hidden; }
.sb-bar-fill { height: 100%; background: var(--sb-accent); border-radius: 999px; }
.sb-scale-ticks { width: 100%; display: flex; justify-content: space-between; font-family: var(--sb-font-mono); font-size: 18px; color: var(--sb-muted); }
.sb-gauge-wrap { position: relative; width: 320px; height: 185px; display: flex; align-items: flex-end; justify-content: center; }
.sb-gauge-svg { width: 100%; height: 100%; }
.sb-gauge-bg { fill: none; stroke: rgba(128,128,128,0.25); stroke-width: 18; stroke-linecap: round; }
.sb-gauge-arc { fill: none; stroke: var(--sb-accent); stroke-width: 18; stroke-linecap: round; }
.sb-gauge-readout { position: absolute; bottom: 10px; font-family: var(--sb-font-display); font-size: ${Math.round(metricSize * 0.78)}px; font-weight: 800; color: var(--sb-text); }
.sb-progress-head { width: 100%; display: flex; justify-content: space-between; align-items: baseline; }
.sb-progress-val { font-family: var(--sb-font-display); font-size: ${h2Size}px; color: var(--sb-accent); }
.sb-progress-steps { width: 100%; display: flex; justify-content: space-between; font-size: 20px; color: var(--sb-muted); }
.sb-flow { display: flex; flex-direction: ${flowDir}; align-items: center; gap: 20px; flex-wrap: wrap; justify-content: center; }
.sb-node { background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 14px; padding: 22px 32px; font-size: 28px; font-weight: 600; }
.sb-arrow { font-family: var(--sb-font-mono); font-size: 28px; color: var(--sb-accent-2); }
.sb-graph-grid { display: flex; flex-wrap: wrap; gap: 20px; justify-content: center; }
.sb-graph-node { background: var(--sb-surface); border: 2px solid var(--sb-accent); border-radius: 16px; padding: 22px 30px; min-width: 210px; text-align: left; }
.sb-graph-idx { font-family: var(--sb-font-mono); font-size: 16px; color: var(--sb-accent-2); margin-bottom: 6px; }
.sb-graph-label { font-size: 26px; font-weight: 700; }
.sb-full { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.sb-window { width: 100%; height: 100%; background: var(--sb-surface); border: 1px solid var(--sb-border); border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; }
.sb-clip-frame { width: 100%; height: 100%; background: var(--sb-bg); border: 1px solid var(--sb-border); border-radius: 18px; display: flex; overflow: hidden; }
.sb-chrome { height: 48px; padding: 0 18px; display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--sb-border); flex-shrink: 0; }
.sb-chrome span { width: 11px; height: 11px; border-radius: 50%; background: rgba(128,128,128,0.35); }
.sb-chrome em { margin-left: 12px; font-style: normal; font-family: var(--sb-font-mono); font-size: 16px; color: var(--sb-muted); }
.sb-url-pill { margin-left: 14px; padding: 4px 16px; border-radius: 999px; background: rgba(128,128,128,0.14); font-family: var(--sb-font-mono); font-size: 16px; color: var(--sb-muted); }
.sb-lang-badge { margin-left: auto; font-family: var(--sb-font-mono); font-size: 14px; color: var(--sb-accent-2); text-transform: uppercase; }
.sb-viewport { position: relative; flex: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; }
.sb-viewport img, .sb-viewport video { width: 100%; height: 100%; object-fit: contain; }
.sb-placeholder-msg { font-size: 30px; color: var(--sb-muted); padding: 32px; text-align: center; }
.sb-focus-box { position: absolute; border: 3px solid var(--sb-accent); border-radius: 8px; box-shadow: 0 0 0 9999px rgba(0,0,0,0.35); }
.sb-code { padding: 32px; font-family: var(--sb-font-mono); font-size: ${codeSize}px; line-height: 1.6; overflow: hidden; white-space: pre-wrap; word-break: break-word; }
.sb-code-row { display: flex; gap: 18px; align-items: baseline; }
.sb-ln { color: var(--sb-muted); opacity: 0.6; user-select: none; min-width: 2ch; }
.sb-code-hl { background: color-mix(in srgb, var(--sb-accent) 16%, transparent); border-left: 4px solid var(--sb-accent); padding-left: 12px; }
.sb-chat { padding: 28px; display: flex; flex-direction: column; gap: 16px; }
.sb-msg { display: flex; gap: 16px; font-size: 26px; padding: 14px 18px; border-radius: 12px; background: rgba(128,128,128,0.1); }
.sb-msg strong { font-family: var(--sb-font-mono); color: var(--sb-accent); min-width: 96px; }
.sb-endcard { gap: 24px; }
.sb-endcard-logo { max-width: ${Math.round(width * 0.36)}px; max-height: ${Math.round(height * 0.16)}px; object-fit: contain; }
.sb-endcard-cta { display: inline-flex; align-items: center; justify-content: center; padding: 16px 36px; border-radius: 999px; background: var(--sb-accent); color: var(--sb-on-accent); font-family: var(--sb-font-display); font-size: 28px; font-weight: 800; }
`
}

function buildSceneMotionScript(
  scene: ResolvedScene,
  visualStart: number,
  durationSec: number,
): string {
  const idLit = JSON.stringify(scene.id)
  const selectorPrefix = `[data-composition-id=${idLit}]`
  const stageSel = JSON.stringify(`${selectorPrefix} .sb-stage > *`)
  const fullSel = JSON.stringify(`${selectorPrefix} .sb-full`)
  const barSel = JSON.stringify(`${selectorPrefix} .sb-bar-fill`)
  const gaugeArcSel = JSON.stringify(`${selectorPrefix} .sb-gauge-arc`)
  const focusSel = JSON.stringify(`${selectorPrefix} .sb-focus-box`)
  const settleDur = Math.min(0.32, Math.max(0.12, roundMs(durationSec * 0.25)))
  const lines: string[] = ['const tl = gsap.timeline({ paused: true });']

  if (scene.kind === 'broll') {
    const moveDur = Math.min(durationSec, 3.0)
    lines.push(
      `tl.fromTo(${fullSel}, { scale: 1.04 }, { scale: 1, duration: ${moveDur}, ease: "power1.out" }, 0);`,
    )
  } else {
    // Use fromTo so HyperFrames seek-back never drifts; keep opacity 1 for thumbnail safety
    lines.push(
      `tl.fromTo(${stageSel}, { y: 12, scale: 0.985 }, { y: 0, scale: 1, duration: ${settleDur}, ease: "power2.out" }, 0);`,
    )
  }

  if (scene.kind === 'barchart' || scene.kind === 'progress') {
    const barDur = Math.min(0.42, Math.max(0.15, roundMs(durationSec * 0.35)))
    lines.push(
      `tl.fromTo(${barSel}, { scaleX: 0, transformOrigin: "left center" }, { scaleX: 1, duration: ${barDur}, ease: "power2.out" }, 0);`,
    )
  } else if (scene.kind === 'gauge') {
    const gaugeDur = Math.min(0.45, Math.max(0.15, roundMs(durationSec * 0.38)))
    const val = finiteNumber(scene.input.value, 75, -1e6, 1e6)
    const min = finiteNumber(scene.input.min, 0, -1e6, 1e6)
    const max = finiteNumber(scene.input.max, 100, min + 1e-6, 1e6)
    const pct = Math.max(0, Math.min(100, Math.round(((val - min) / (max - min)) * 100)))
    const targetOffset = roundMs(100 - pct)
    lines.push(
      `tl.fromTo(${gaugeArcSel}, { strokeDashoffset: 100 }, { strokeDashoffset: ${targetOffset}, duration: ${gaugeDur}, ease: "power2.out" }, 0);`,
    )
  }

  // Cue item reveals: align to item.atWord if supplied, else quick sequential settle before midpoint
  const cueItems = scene.input.items ?? []
  for (let i = 0; i < cueItems.length; i++) {
    const item = cueItems[i]
    const atWord = typeof item?.atWord === 'string' ? item.atWord : undefined
    const spokenSec = atWord ? findCueWordSec(scene.words, atWord) : undefined
    if (spokenSec !== undefined) {
      const delay = roundMs(Math.max(0, Math.min(durationSec - 0.12, spokenSec - visualStart)))
      const itemSel = JSON.stringify(`${selectorPrefix} [data-cue-item="${i}"]`)
      lines.push(
        `tl.fromTo(${itemSel}, { y: 10, opacity: 0.25 }, { y: 0, opacity: 1, duration: 0.2, ease: "power2.out" }, ${delay});`,
      )
    }
  }

  if (scene.input.highlight) {
    const rawCueSec = scene.input.highlight.atWord
      ? findCueWordSec(scene.words, scene.input.highlight.atWord)
      : undefined
    const hlDelay =
      rawCueSec !== undefined
        ? roundMs(Math.max(0.05, Math.min(durationSec - 0.15, rawCueSec - visualStart)))
        : Math.min(0.12, roundMs(durationSec * 0.15))
    lines.push(
      `tl.fromTo(${focusSel}, { scale: 1.08, opacity: 0.35 }, { scale: 1, opacity: 1, duration: 0.24, ease: "power2.out" }, ${hlDelay});`,
    )
  }

  lines.push('window.__timelines = window.__timelines || {};', `window.__timelines[${idLit}] = tl;`)
  return `(function () {\n      ${lines.join('\n      ')}\n    })();`
}

export interface SceneHtmlRenderCache {
  gsapUrl?: string
  fontHead?: { linkTags: string; fontFacesCss: string }
  prebuiltCss?: string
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
  visualStartSec?: number,
  renderCache?: SceneHtmlRenderCache,
): string {
  const safeW = finiteNumber(width, 1920, 128, 7680)
  const safeH = finiteNumber(height, 1080, 128, 7680)
  const safeDur = finiteNumber(visualDurationSec ?? scene.durationSec, 1, 0.01, 36000)
  const safeStart = visualStartSec ?? scene.startSec
  const escapedId = escapeHtml(scene.id)
  const { linkTags, fontFacesCss } =
    renderCache?.fontHead ?? buildBrandFontHead(brand, projectDir, htmlSubdir, mediaDir)
  const gsapUrl = renderCache?.gsapUrl ?? GSAP_CDN_URL
  const styleBody =
    renderCache?.prebuiltCss ??
    `${fontFacesCss ? `${fontFacesCss}\n` : ''}${brandCssVars(brand)}\n${buildSceneCss(safeW, safeH, computeCaptionBottomClearancePx(brand, safeW, safeH))}`

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${safeW}, height=${safeH}" />
  <title>${escapedId} (${escapeHtml(scene.kind)})</title>
  ${linkTags ? `${linkTags}\n  ` : ''}<script src="${escapeHtml(gsapUrl)}"></script>
  <style>${styleBody}</style>
</head>
<body>
  <div id="root" data-composition-id="${escapedId}" data-width="${safeW}" data-height="${safeH}" data-start="0" data-duration="${safeDur}">
    <main id="${escapedId}-stage" class="sb-stage clip" data-start="0" data-duration="${safeDur}" data-scene-id="${escapedId}" data-scene-kind="${escapeHtml(scene.kind)}">
      ${renderSceneInnerHtml(scene, brand, safeDur, projectDir, htmlSubdir, mediaDir)}
    </main>
    <script>
    ${buildSceneMotionScript(scene, safeStart, safeDur)}
    </script>
  </div>
</body>
</html>
`
}

function renderCaptionsCompositionHtml(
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
  const sidePad = Math.max(48, Math.round(safeW * 0.1))
  const maxPillWidth = Math.round(safeW * 0.8)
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
    cueElements.push(
      `<div id="cap-${cue.index}" class="clip sb-cap-clip" data-start="${cue.startSec}" data-duration="${cueDur}" data-layout-allow-overlap><div class="sb-cap-slot"><span id="${pillId}" class="sb-cap-pill">${escapeHtml(cue.text)}</span></div></div>`,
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
.sb-cap-pill { display: inline-block; max-width: ${maxPillWidth}px; background: rgba(12, 14, 20, 0.88); color: #F9FAFB; border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 14px; padding: 12px 24px; font-family: var(--sb-font-body); font-size: ${safeFontPx}px; font-weight: 700; line-height: 1.24; box-shadow: 0 8px 24px rgba(0,0,0,0.32); }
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

interface MusicSegment {
  startSec: number
  durationSec: number
  mediaStartSec: number
}

function splitMusicSegments(
  musicStart: number,
  musicTotalDur: number,
  scenes: ResolvedScene[],
): MusicSegment[] {
  const musicEnd = roundMs(musicStart + musicTotalDur)
  const stopWindows = scenes
    .filter((s) => typeof s.input.stopDownSec === 'number' && s.input.stopDownSec > 0)
    .map((s) => ({
      start: Math.max(musicStart, s.startSec),
      end: Math.min(musicEnd, s.endSec, s.startSec + (s.input.stopDownSec ?? 0)),
    }))
    .filter((w) => w.end - w.start > 0.05)
    .sort((a, b) => a.start - b.start)

  if (stopWindows.length === 0) {
    return [{ startSec: musicStart, durationSec: roundMs(musicTotalDur), mediaStartSec: 0 }]
  }

  const merged: Array<{ start: number; end: number }> = []
  for (const w of stopWindows) {
    const prev = merged.at(-1)
    if (prev && w.start <= prev.end + 0.02) {
      prev.end = Math.max(prev.end, w.end)
    } else {
      merged.push({ ...w })
    }
  }

  const out: MusicSegment[] = []
  let cursor = musicStart
  for (const win of merged) {
    if (win.start > cursor + 0.05) {
      out.push({
        startSec: roundMs(cursor),
        durationSec: roundMs(win.start - cursor),
        mediaStartSec: roundMs(cursor - musicStart),
      })
    }
    cursor = Math.max(cursor, win.end)
  }
  if (musicEnd > cursor + 0.05) {
    out.push({
      startSec: roundMs(cursor),
      durationSec: roundMs(musicEnd - cursor),
      mediaStartSec: roundMs(cursor - musicStart),
    })
  }
  return out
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

  let compGsapUrl = GSAP_CDN_URL
  let rootGsapUrl = GSAP_CDN_URL
  if (opts.gsapPath && existsSync(opts.gsapPath)) {
    const stagedGsap = join(mediaDir, 'vendor', 'gsap.min.js')
    copyIfChanged(opts.gsapPath, stagedGsap)
    compGsapUrl = relative(compositionsDir, stagedGsap).replaceAll('\\', '/')
    rootGsapUrl = `./${relative(hyperframesDir, stagedGsap).replaceAll('\\', '/')}`
  }

  const fontHead = buildBrandFontHead(opts.brand, projectDir, compositionsDir, mediaDir)
  const captionClearancePx = computeCaptionBottomClearancePx(opts.brand, safeW, safeH)
  const prebuiltCss = `${fontHead.fontFacesCss ? `${fontHead.fontFacesCss}\n` : ''}${brandCssVars(opts.brand)}\n${buildSceneCss(safeW, safeH, captionClearancePx)}`
  const renderCache: SceneHtmlRenderCache = { gsapUrl: compGsapUrl, fontHead, prebuiltCss }

  let hasVideoAssets = false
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

    for (const ref of [scene.input.src, scene.input.left?.src, scene.input.right?.src]) {
      if (typeof ref === 'string' && VIDEO_EXT_RE.test(ref.trim())) {
        hasVideoAssets = true
      }
    }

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
        visualStart,
        renderCache,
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

  let captionsFile: string | undefined
  if (opts.brand.captions.enabled) {
    const capWords = opts.captionWords ?? opts.scenes.flatMap((s) => s.words)
    const capHtml = renderCaptionsCompositionHtml(
      capWords,
      opts.brand,
      safeW,
      safeH,
      totalDurationSec,
      projectDir,
      compositionsDir,
      mediaDir,
      { gsapUrl: compGsapUrl, fontHead },
    )
    if (capHtml) {
      const capPath = confinePath(compositionsDir, 'captions.html')
      writeFileSync(capPath, capHtml, 'utf8')
      captionsFile = 'captions.html'
    }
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
    const musicTotalDur = Math.min(remaining, opts.music.durationSec ?? remaining)
    const musicVol = finiteNumber(opts.music.volume, opts.brand.audio.musicVolume, 0, 1)
    const segments = splitMusicSegments(musicStart, musicTotalDur, opts.scenes)
    segments.forEach((seg, idx) => {
      const segId = segments.length === 1 ? 'bg-music' : `bg-music-${idx + 1}`
      const mediaStartAttr = seg.mediaStartSec > 0 ? ` data-media-start="${seg.mediaStartSec}"` : ''
      audioTags.push(
        `<audio id="${segId}" src="./${escapeHtml(stagedMusicPath as string)}" data-start="${seg.startSec}" data-duration="${seg.durationSec}"${mediaStartAttr} data-volume="${musicVol}" data-fade-in="0.4" data-fade-out="0.6" data-track-index="3"></audio>`,
      )
    })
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
          autoProxy: hasVideoAssets,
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
        `<div id="${escapeHtml(slot.id)}" class="clip" data-composition-id="${escapeHtml(slot.id)}" data-composition-src="./compositions/${escapeHtml(slot.fileName)}" data-start="${slot.startSec}" data-duration="${slot.durationSec}" data-track-index="0" data-track-kind="graphics"></div>`,
    )
    .join('\n    ')

  const captionMountTag = captionsFile
    ? `\n    <div id="captions" class="clip" data-composition-id="captions" data-composition-src="./compositions/${escapeHtml(captionsFile)}" data-start="0" data-duration="${totalDurationSec}" data-track-index="5" data-track-kind="captions" data-layout-allow-overlap style="z-index:20;"></div>`
    : ''

  const indexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${safeW}, height=${safeH}" />
  <title>${escapeHtml(opts.title)}</title>
  <script src="${escapeHtml(rootGsapUrl)}"></script>
  <style>${brandCssVars(opts.brand)}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${safeW}px; height: ${safeH}px; overflow: hidden; background: var(--sb-bg); color: var(--sb-text); font-family: var(--sb-font-body); }
#root { position: relative; width: ${safeW}px; height: ${safeH}px; overflow: hidden; }
.clip { position: absolute; inset: 0; width: 100%; height: 100%; }
  </style>
</head>
<body>
  <div id="root" data-composition-id="main" data-width="${safeW}" data-height="${safeH}" data-fps="${safeFps}" data-start="0" data-duration="${totalDurationSec}">
    ${sceneMountTags}${captionMountTag}${audioTags.length > 0 ? `\n    ${audioTags.join('\n    ')}` : ''}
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
        ...(opts.music ? { musicVolume: opts.music.volume } : {}),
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
    ...(captionsFile ? { captionsFile } : {}),
    totalDurationSec,
  }
}
