import { shortsSafeBottomPx } from '../safe-area.ts'
import type { ChromeLayout } from './chrome.ts'
import type { KineticCaptionPlan } from './kinetic-captions.ts'

/** Space a scene keeps free above and below, so labels and captions never cover it. */
export interface SceneClearance {
  topPx: number
  bottomPx: number
  /** Pictures can run lower than text on 9:16, where apps only overlay a caption line. */
  mediaBottomPx: number
}

export interface StageClearance {
  /** For scenes that share the frame with captions. */
  captioned: SceneClearance
  /** For headlines that already show every spoken word, so captions stay away. */
  open: SceneClearance
  /** Height of the tint behind text that floats over full-screen media. */
  scrim: { topPx: number; bottomPx: number }
}

/** Work out what labels and captions leave free for scenes. */
export function resolveStageClearance(opts: {
  width: number
  height: number
  chrome: ChromeLayout
  showsChrome: boolean
  /** Motion profile on. Without one, scenes keep their original full-height layout. */
  live: boolean
  kinetic: KineticCaptionPlan | null
  pillBottomPx: number
}): StageClearance {
  const { chrome, kinetic, height } = opts
  const portrait = height > opts.width
  const labelPx = opts.showsChrome ? chrome.clearancePx : 0
  const appBottomPx = portrait ? height - shortsSafeBottomPx(height) : 0
  // A tall frame keeps its top clear for the app's own search bar and tabs
  const topPx = Math.max(labelPx, portrait ? chrome.topPx : 0)
  const open = { topPx, bottomPx: appBottomPx, mediaBottomPx: 0 }
  const labelScrimPx = (px: number) => (opts.showsChrome ? px : 0)

  if (!kinetic) {
    const captioned = {
      topPx: opts.live ? topPx : labelPx,
      bottomPx: opts.pillBottomPx,
      mediaBottomPx: opts.pillBottomPx,
    }
    return { captioned, open, scrim: { topPx: labelScrimPx(captioned.topPx), bottomPx: 0 } }
  }

  const gapPx = Math.round(kinetic.fontSizePx * 0.5)
  if (kinetic.topPx !== undefined) {
    const captioned = {
      topPx: kinetic.topPx + kinetic.blockHeightPx + gapPx,
      bottomPx: appBottomPx,
      mediaBottomPx: Math.round(appBottomPx * 0.65),
    }
    return { captioned, open, scrim: { topPx: captioned.topPx, bottomPx: 0 } }
  }
  const bottomPx = (kinetic.bottomPx ?? 0) + kinetic.blockHeightPx + gapPx
  const captioned = {
    topPx: opts.live ? topPx : labelPx,
    bottomPx,
    mediaBottomPx: bottomPx,
  }
  return { captioned, open, scrim: { topPx: labelScrimPx(captioned.topPx), bottomPx } }
}
