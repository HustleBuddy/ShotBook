import type { BrandDesign, ResolvedScene } from '@shotbook/shared'
import { inferBrandTheme } from '../brand.ts'
import { escapeHtml, finiteNumber, roundMs, sanitizeColor, VIDEO_EXT_RE } from '../html.ts'
import { resolveSceneMediaSrc } from '../media.ts'
import {
  headlineLines,
  renderLetters,
  renderLiveWords,
  renderRollingNumber,
  splitDisplayWords,
} from './words.ts'

/** How a scene with a motion plan is marked up. */
export interface LiveMarkup {
  trails: boolean
  headlineFontPx: number
  codeFontPx: number
}

function renderSplitSide(
  videoId: string,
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
      ? `<video id="${videoId}" class="sb-panel-media" src="${escapeHtml(src)}" muted playsinline data-start="0" data-duration="${durationSec}"></video>`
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
  live: boolean,
): string {
  const input = scene.input
  const src = resolveSceneMediaSrc(input.src, projectDir, htmlSubdir, mediaDir)
  const highlightBox = input.highlight
    ? `<div class="sb-focus-box" style="left:${finiteNumber(input.highlight.x, 0, 0, 4096)}px;top:${finiteNumber(input.highlight.y, 0, 0, 4096)}px;width:${finiteNumber(input.highlight.width, 100, 1, 4096)}px;height:${finiteNumber(input.highlight.height, 100, 1, 4096)}px"></div>`
    : ''
  let mediaTag = `<div class="sb-placeholder-msg">${escapeHtml(input.title ?? scene.at)}</div>`
  if (src) {
    mediaTag = VIDEO_EXT_RE.test(src)
      ? `<video id="${escapeHtml(scene.id)}-video" src="${escapeHtml(src)}" muted playsinline data-start="0" data-duration="${durationSec}"></video>`
      : `<img src="${escapeHtml(src)}" alt="" />`
  }
  // Media and its highlight move together when the camera pushes in
  return live
    ? `<div class="sb-media-cam">${mediaTag}${highlightBox}</div>`
    : `${mediaTag}${highlightBox}`
}

export function renderSceneInnerHtml(
  scene: ResolvedScene,
  brand: BrandDesign,
  durationSec: number,
  projectDir: string,
  htmlSubdir: string,
  mediaDir: string,
  live?: LiveMarkup,
): string {
  const input = scene.input
  const words = (text: string) =>
    live
      ? renderLiveWords(splitDisplayWords(scene, [text]), live.trails).join(' ')
      : escapeHtml(text)
  const letters = (text: string) => (live ? renderLetters(text) : escapeHtml(text))
  const number = (text: string) => (live ? renderRollingNumber(text) : escapeHtml(text))
  const codeStyle = live ? ` style="font-size:${live.codeFontPx}px"` : ''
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
      const lines = headlineLines(scene)
      if (live) {
        // Number words across lines, because each one lands on its own spoken word
        const all = splitDisplayWords(scene, lines)
        const marked = renderLiveWords(all, live.trails)
        const rows = lines.map(
          (_, line) =>
            `<div class="sb-line">${marked.filter((_, i) => all[i]?.line === line).join(' ')}</div>`,
        )
        return `<div class="sb-center sb-headline" style="font-size:${live.headlineFontPx}px">${rows.join('')}</div>`
      }
      return `<div class="sb-center sb-headline">${lines.map((l) => `<div class="sb-line">${highlightText(l)}</div>`).join('')}</div>`
    }
    case 'chapter':
      return `<div class="sb-center sb-card sb-chapter">
        <div class="sb-eyebrow">${letters(input.label ?? `Chapter ${scene.index + 1}`)}</div>
        <h1 class="sb-title">${words(input.title ?? scene.at)}</h1>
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
        ${renderSplitSide(`${escapeHtml(scene.id)}-left-video`, input.left, 'Before', false, durationSec, projectDir, htmlSubdir, mediaDir)}
        <div class="sb-vs-badge" data-layout-ignore>VS</div>
        ${renderSplitSide(`${escapeHtml(scene.id)}-right-video`, input.right, 'After', true, durationSec, projectDir, htmlSubdir, mediaDir)}
      </div>`
    case 'split':
      return `<div class="sb-split">
        ${renderSplitSide(`${escapeHtml(scene.id)}-left-video`, input.left, '', false, durationSec, projectDir, htmlSubdir, mediaDir)}
        ${renderSplitSide(`${escapeHtml(scene.id)}-right-video`, input.right, '', true, durationSec, projectDir, htmlSubdir, mediaDir)}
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
                <div class="sb-bar-row-meta"><span>${escapeHtml(String(item.label ?? item.text ?? `Item ${i + 1}`))}</span><strong>${number(`${rowVal}${unit}`)}</strong></div>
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
        <div class="sb-metric">${number(`${val}${input.unit ?? '%'}`)}</div>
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
          <div class="sb-gauge-readout">${number(`${val}${input.unit ?? '%'}`)}</div>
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
        <div class="sb-progress-head"><span class="sb-eyebrow">${escapeHtml(input.label ?? 'Progress')}</span><strong class="sb-progress-val">${number(`${val}${input.unit ?? '%'}`)}</strong></div>
        <div class="sb-bar-track sb-progress-track"><div class="sb-bar-fill" style="width:${pct}%"></div></div>
        <div class="sb-progress-steps"><span>Start</span><span>Halfway</span><span>Complete</span></div>
      </div>`
    }
    case 'flow': {
      const items = input.items ?? []
      return `<div class="sb-flow">${items
        .map(
          (item, i) =>
            `${i > 0 ? (live ? `<div class="sb-arrow" data-arrow="${i}"><span>-&gt;</span></div>` : '<div class="sb-arrow">-&gt;</div>') : ''}<div class="sb-node" data-cue-item="${i}">${escapeHtml(String(item.label ?? item.text ?? `Step ${i + 1}`))}</div>`,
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
      const wrap = (media: string) => (live ? `<div class="sb-full-wrap">${media}</div>` : media)
      if (VIDEO_EXT_RE.test(src)) {
        return wrap(
          `<video id="${escapeHtml(scene.id)}-video" class="sb-full" src="${escapeHtml(src)}" muted playsinline data-start="0" data-duration="${durationSec}"></video>`,
        )
      }
      return wrap(
        src
          ? `<img class="sb-full" src="${escapeHtml(src)}" alt="" />`
          : '<div class="sb-full sb-empty-media"></div>',
      )
    }
    case 'screen': {
      const media = renderWindowMedia(
        scene,
        durationSec,
        projectDir,
        htmlSubdir,
        mediaDir,
        Boolean(live),
      )
      return `<div class="sb-window">
        <div class="sb-chrome"><span></span><span></span><span></span><em data-layout-ignore>${escapeHtml(input.label ?? 'screen')}</em></div>
        <div class="sb-viewport">${media}</div>
      </div>`
    }
    case 'browser': {
      const media = renderWindowMedia(
        scene,
        durationSec,
        projectDir,
        htmlSubdir,
        mediaDir,
        Boolean(live),
      )
      return `<div class="sb-window">
        <div class="sb-chrome"><span></span><span></span><span></span><div class="sb-url-pill" data-layout-ignore>${escapeHtml(input.label ?? 'https://app.shotbook.local')}</div></div>
        <div class="sb-viewport">${media}</div>
      </div>`
    }
    case 'clip': {
      const media = renderWindowMedia(
        scene,
        durationSec,
        projectDir,
        htmlSubdir,
        mediaDir,
        Boolean(live),
      )
      return `<div class="sb-clip-frame">
        <div class="sb-viewport">${media}</div>
      </div>`
    }
    case 'terminal': {
      const lines = input.lines ?? (input.code ? input.code.split('\n') : [scene.at])
      const highlights = new Set(input.highlightLines ?? [])
      return `<div class="sb-window sb-mono-win">
        <div class="sb-chrome"><span></span><span></span><span></span><em data-layout-ignore>${escapeHtml(input.label ?? 'Terminal')}</em></div>
        <pre class="sb-code"${codeStyle}>${lines
          .map(
            (l, i) =>
              `<div class="${highlights.has(i + 1) ? 'sb-code-hl' : ''}"${live ? ` data-line="${i}"` : ''}>${letters(l)}</div>`,
          )
          .join('')}</pre>
      </div>`
    }
    case 'code': {
      const lines = input.lines ?? (input.code ? input.code.split('\n') : [scene.at])
      const highlights = new Set(input.highlightLines ?? [])
      return `<div class="sb-window sb-mono-win sb-editor-win">
        <div class="sb-chrome sb-editor-chrome"><span></span><span></span><span></span><em data-layout-ignore>${escapeHtml(input.label ?? 'code')}</em><b class="sb-lang-badge" data-layout-ignore>${escapeHtml(input.language ?? 'ts')}</b></div>
        <div class="sb-code sb-code-lines"${codeStyle}>${lines
          .map(
            (l, i) =>
              `<div class="sb-code-row${highlights.has(i + 1) ? ' sb-code-hl' : ''}"${live ? ` data-line="${i}"` : ''}><span class="sb-ln">${String(i + 1).padStart(2, '0')}</span><code>${escapeHtml(l)}</code></div>`,
          )
          .join('')}</div>
      </div>`
    }
    case 'chat': {
      const items = input.items ?? []
      return `<div class="sb-window${live ? ' sb-chat-win' : ''}">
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
    // Drawn on its own page by custom/scene.ts
    case 'custom':
      return ''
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
        ${input.title ? `<h1 class="sb-title">${live ? words(input.title) : highlightText(input.title)}</h1>` : ''}
        ${input.subtitle ? `<p class="sb-sub">${escapeHtml(input.subtitle)}</p>` : ''}
        ${ctaText ? `<div class="sb-endcard-cta">${escapeHtml(ctaText)}</div>` : ''}
      </div>`
    }
  }
}
