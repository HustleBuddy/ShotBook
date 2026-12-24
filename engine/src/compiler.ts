import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import type {
  BrandDesign,
  CounterInput,
  PlannedSfxEvent,
  ResolvedScene,
  SectionInput,
  TimedLine,
  TranscriptWord,
} from '@shotbook/shared'
import { monoGain } from './audio.ts'
import { resolveCaptionLayout } from './captions.ts'
import type { ClipInfoMap } from './clips.ts'
import { renderCustomSceneHtml, stageCustomScenes } from './custom/scene.ts'
import { escapeHtml, finiteNumber, roundMs, SAFE_ID_PATTERN, VIDEO_EXT_RE } from './html.ts'
import { renderBackdropHtml } from './layers/backdrop.ts'
import { hasChrome, renderChromeHtml, resolveChromeLayout } from './layers/chrome.ts'
import { resolveStageClearance } from './layers/clearance.ts'
import type { LayerPage } from './layers/document.ts'
import {
  isSpokenOnScreen,
  planKineticCaptions,
  renderKineticCaptionsHtml,
} from './layers/kinetic-captions.ts'
import { renderPillCaptionsHtml } from './layers/pill-captions.ts'
import { planPips, renderPipHtml } from './layers/pip.ts'
import { hasWipes, renderWipesHtml } from './layers/wipes.ts'
import {
  buildBrandFontHead,
  confinePath,
  copyIfChanged,
  resolveSceneMediaSrc,
  stageMediaFile,
} from './media.ts'
import { MOTION_FEELS } from './motion.ts'
import { splitMusicSegments } from './music.ts'
import { GSAP_CDN_URL, renderSceneHtml } from './scenes/document.ts'
import { planSceneMotion, resolvePaceProfile, sceneMotionContext } from './scenes/plan.ts'
import {
  buildLiveSceneCss,
  buildSceneCss,
  computeCaptionBottomClearancePx,
} from './scenes/styles.ts'
import { resolveSections, visualStartSec } from './sections.ts'
import { writeStoryboardHtml } from './storyboard.ts'
import { brandCssVars } from './theme.ts'

export interface CompileMusicInput {
  src: string
  volume: number
  startSec: number
  durationSec?: number
}

export interface CompileOptions {
  projectDir: string
  /** Where to write the HyperFrames project. Default: `project/`. */
  buildDir?: string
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
  /** Lengths and sound of the videos in `scenes`. */
  clips?: ClipInfoMap
  gsapPath?: string
  sections?: SectionInput[]
  counter?: CounterInput
  /** Story line timings, for custom scenes. */
  lines?: TimedLine[]
  /** From `measureVoiceLevels`, for mouths in custom scenes. */
  voiceLevels?: number[]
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

/** IDs the compiler uses for its own files. */
const RESERVED_IDS = new Set([
  'index',
  'captions',
  'sb-backdrop',
  'sb-chrome',
  'sb-wipes',
  'sb-pip',
])

/** Layer order, back to front. Paint order in HyperFrames comes from z-index, not track. */
const LAYER_Z = { backdrop: 0, scenes: 10, pip: 15, chrome: 18, wipes: 19, captions: 20 } as const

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

/** Compile resolved Shotbook scenes into a HyperFrames-ready project + sandboxed storyboard viewer. */
export function compileProject(opts: CompileOptions): CompileResult {
  const projectDir = resolve(opts.projectDir)
  const hyperframesDir = opts.buildDir ? resolve(opts.buildDir) : join(projectDir, 'project')
  const compositionsDir = join(hyperframesDir, 'compositions')
  const mediaDir = join(hyperframesDir, 'media')
  const storyboardDir = join(opts.buildDir ? hyperframesDir : projectDir, 'storyboard')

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
  const profile = resolvePaceProfile(opts.brand, opts.sections)
  const sections = resolveSections(opts.scenes, opts.brand, opts.sections)
  const showsChrome = profile !== undefined && hasChrome(sections, opts.counter)
  const page: LayerPage = {
    width: safeW,
    height: safeH,
    totalDurationSec,
    gsapUrl: compGsapUrl,
    fontHead,
  }

  const chromeLayout = resolveChromeLayout(safeW, safeH)
  const captionWords = opts.captionWords ?? opts.scenes.flatMap((s) => s.words)
  const kinetic =
    opts.brand.captions.enabled && opts.brand.captions.mode === 'kinetic'
      ? planKineticCaptions(
          captionWords,
          opts.scenes,
          opts.brand,
          {
            width: safeW,
            height: safeH,
            topOffsetPx: showsChrome ? chromeLayout.clearancePx : chromeLayout.topPx,
          },
          sections,
          totalDurationSec,
        )
      : null
  const clearance = resolveStageClearance({
    width: safeW,
    height: safeH,
    chrome: chromeLayout,
    showsChrome,
    live: profile !== undefined,
    kinetic,
    pillBottomPx: computeCaptionBottomClearancePx(opts.brand, safeW, safeH),
  })

  const fontFacesCss = fontHead.fontFacesCss ? `${fontHead.fontFacesCss}\n` : ''
  const sceneCss = buildSceneCss(
    safeW,
    safeH,
    clearance.captioned.bottomPx,
    clearance.captioned.topPx,
  )
  const sectionOf = new Map(sections.flatMap((s) => s.sceneIds.map((id) => [id, s] as const)))
  const stillSecs: Record<string, number> = {}

  const codeHash = opts.scenes.some((s) => s.kind === 'custom')
    ? stageCustomScenes(projectDir, mediaDir)
    : ''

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
    if (!SAFE_ID_PATTERN.test(scene.id) || RESERVED_IDS.has(scene.id.toLowerCase())) {
      throw new Error(`Unsafe scene ID "${scene.id}".`)
    }
    if (seenIds.has(scene.id)) {
      throw new Error(`Duplicate scene ID "${scene.id}".`)
    }
    seenIds.add(scene.id)

    const { src, left, right, pip } = scene.input
    for (const ref of [src, left?.src, right?.src, pip?.src]) {
      if (typeof ref === 'string' && VIDEO_EXT_RE.test(ref.trim())) {
        hasVideoAssets = true
      }
    }

    const sceneBrand = sectionOf.get(scene.id)?.brand ?? opts.brand
    const visualStart = visualStartSec(scene, idx, profile !== undefined)
    const motion = profile
      ? sceneMotionContext(opts.scenes, idx, {
          brand: opts.brand,
          profile,
          width: safeW,
          height: safeH,
          sections,
        })
      : undefined
    if (motion) {
      stillSecs[scene.id] = roundMs(visualStart + planSceneMotion(scene, motion).stillSec)
    }
    const visualDur = roundMs(Math.max(0.05, scene.endSec - visualStart))

    const fileName = `${scene.id}.html`
    const filePath = confinePath(compositionsDir, fileName)
    const pageOptions = {
      brand: sceneBrand,
      width: safeW,
      height: safeH,
      projectDir,
      mediaDir,
      startSec: visualStart,
      durationSec: visualDur,
      gsapUrl: compGsapUrl,
      fontLinkTags: fontHead.linkTags,
    }
    const brandCss = `${fontFacesCss}${brandCssVars(sceneBrand)}`
    const css = `${brandCss}\n${sceneCss}`
    const html =
      scene.kind === 'custom'
        ? renderCustomSceneHtml(scene, {
            ...pageOptions,
            css: brandCss,
            codeHash,
            lines: opts.lines ?? [],
            sfxEvents: opts.sfxEvents,
            voiceLevels: opts.voiceLevels ?? [],
          })
        : renderSceneHtml(scene, {
            ...pageOptions,
            htmlSubdir: compositionsDir,
            clips: opts.clips,
            css: profile
              ? `${css}${buildLiveSceneCss(
                  safeW,
                  safeH,
                  kinetic && isSpokenOnScreen(scene) ? clearance.open : clearance.captioned,
                  clearance.scrim,
                )}`
              : css,
            ...(motion ? { motion } : {}),
          })
    writeFileSync(filePath, html, 'utf8')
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
    const capHtml = kinetic
      ? renderKineticCaptionsHtml(page, opts.brand, kinetic, sections, opts.scenes, {
          mediaHasScrim: profile !== undefined,
        })
      : renderPillCaptionsHtml(
          captionWords,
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

  const layerTags: string[] = []
  if (profile) {
    const feel = MOTION_FEELS[profile]
    writeFileSync(
      confinePath(compositionsDir, 'sb-backdrop.html'),
      renderBackdropHtml(page, opts.brand, sections, feel),
      'utf8',
    )
    layerTags.push(layerMountTag('sb-backdrop', totalDurationSec, 6, LAYER_Z.backdrop))
    if (hasWipes(sections)) {
      writeFileSync(
        confinePath(compositionsDir, 'sb-wipes.html'),
        renderWipesHtml(page, opts.brand, sections),
        'utf8',
      )
      layerTags.push(layerMountTag('sb-wipes', totalDurationSec, 8, LAYER_Z.wipes))
    }
    if (showsChrome) {
      writeFileSync(
        confinePath(compositionsDir, 'sb-chrome.html'),
        renderChromeHtml(page, opts.brand, sections, opts.counter, feel),
        'utf8',
      )
      layerTags.push(layerMountTag('sb-chrome', totalDurationSec, 7, LAYER_Z.chrome))
    }
  }

  const pips = planPips(opts.scenes, profile !== undefined)
  if (pips.length > 0) {
    writeFileSync(
      confinePath(compositionsDir, 'sb-pip.html'),
      renderPipHtml(page, opts.brand, pips, {
        space: {
          chrome: chromeLayout,
          clearance: clearance.captioned,
          captionsEndPx:
            kinetic || !opts.brand.captions.enabled
              ? 0
              : resolveCaptionLayout(opts.brand, safeW, safeH).maxBottomY,
        },
        clips: opts.clips,
        stage: (src) => resolveSceneMediaSrc(src, projectDir, compositionsDir, mediaDir),
      }),
      'utf8',
    )
    layerTags.push(layerMountTag('sb-pip', totalDurationSec, 9, LAYER_Z.pip))
  }

  const audioTags: string[] = []
  let stagedVoicePath: string | undefined
  if (opts.voiceFile) {
    const staged = stageMediaFile(opts.voiceFile, projectDir, mediaDir, 'audio')
    stagedVoicePath = relative(hyperframesDir, staged).replaceAll('\\', '/')
    const voiceDur = roundMs(
      Math.max(0.05, Math.min(totalDurationSec, opts.voiceDurationSec ?? totalDurationSec)),
    )
    const voiceVol = roundMs(monoGain(opts.voiceChannels))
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
        `<div id="${escapeHtml(slot.id)}" class="clip" data-composition-id="${escapeHtml(slot.id)}" data-composition-src="./compositions/${escapeHtml(slot.fileName)}" data-start="${slot.startSec}" data-duration="${slot.durationSec}" data-track-index="0" data-track-kind="graphics"${profile ? ` data-layout-allow-overlap style="z-index:${LAYER_Z.scenes};"` : ''}></div>`,
    )
    .join('\n    ')

  const captionMountTag = captionsFile
    ? `\n    <div id="captions" class="clip" data-composition-id="captions" data-composition-src="./compositions/${escapeHtml(captionsFile)}" data-start="0" data-duration="${totalDurationSec}" data-track-index="5" data-track-kind="captions" data-layout-allow-overlap style="z-index:${LAYER_Z.captions};"></div>`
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
    ${layerTags.length > 0 ? `${layerTags.join('\n    ')}\n    ` : ''}${sceneMountTags}${captionMountTag}${audioTags.length > 0 ? `\n    ${audioTags.join('\n    ')}` : ''}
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

  const backgrounds = Object.fromEntries(
    [...sectionOf].map(([id, section]) => [id, section.brand.colors.background]),
  )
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
        ...(profile ? { profile, stillSecs, backgrounds } : {}),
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
    ...(profile ? { backgrounds } : {}),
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

/** Mount one full-length layer. */
function layerMountTag(id: string, durationSec: number, track: number, z: number): string {
  return `<div id="${id}" class="clip" data-composition-id="${id}" data-composition-src="./compositions/${id}.html" data-start="0" data-duration="${durationSec}" data-track-index="${track}" data-track-kind="graphics" data-layout-allow-overlap style="z-index:${z};"></div>`
}
