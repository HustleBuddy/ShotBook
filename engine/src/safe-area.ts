/**
 * The part of a 9:16 frame that TikTok, Instagram Reels, and YouTube Shorts all leave clear of their
 * own buttons and text, as fractions of the frame.
 */
export const SHORTS_SAFE_AREA = {
  top: 0.15,
  bottom: 0.65,
  left: 120 / 1080,
  right: 888 / 1080,
  /** TikTok's button rail gets wider below this height, so the right edge moves in. */
  railTop: 840 / 1920,
  railRight: 780 / 1080,
} as const

/** Widest text block centered in the frame that still clears the button rail. */
export const SHORTS_CENTERED_WIDTH = (SHORTS_SAFE_AREA.railRight - 0.5) * 2 - 0.004

/** Lowest pixel row on a 9:16 frame that captions can use without sitting under app buttons. */
export function shortsSafeBottomPx(height: number): number {
  return Math.round(height * SHORTS_SAFE_AREA.bottom)
}

/** Extra room for text, because glyph boxes and springy entrances reach a little past their layout. */
export function safeTextInsetPx(width: number): number {
  return Math.round(width * 0.012)
}

/**
 * The part of a 9:16 frame Instagram Reels leaves clear, as fractions of the frame. It is wider than
 * `SHORTS_SAFE_AREA`, which has to clear three apps at once.
 */
export const REELS_SAFE_AREA = { top: 0.14, bottom: 0.65, left: 0.06, right: 0.94 } as const
