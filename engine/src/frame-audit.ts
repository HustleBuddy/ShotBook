import type { AspectRatio, BrandDesign, FrameAuditReport, FrameAuditSample } from '@shotbook/shared'

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

/** Measure luma mean and spread from a raw RGB24 buffer to catch blank or solid frames. */
export function analyzeRgb24Frame(
  bytes: Uint8Array,
  width: number,
  height: number,
  timestampSec = 0,
): FrameAuditSample {
  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid frame dimensions ${width}x${height}.`)
  }
  const pixelCount = width * height
  const requiredBytes = pixelCount * 3
  if (bytes.byteLength < requiredBytes) {
    throw new Error(
      `RGB24 frame buffer too small (${bytes.byteLength} bytes, expected ${requiredBytes}).`,
    )
  }

  let sum = 0
  let sumSq = 0
  for (let i = 0; i < requiredBytes; i += 3) {
    const r = bytes[i] ?? 0
    const g = bytes[i + 1] ?? 0
    const b = bytes[i + 2] ?? 0
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    sum += luma
    sumSq += luma * luma
  }

  const mean = sum / pixelCount
  const variance = Math.max(0, sumSq / pixelCount - mean * mean)
  const stdDev = Math.sqrt(variance)

  return {
    timestampSec: round3(timestampSec),
    width,
    height,
    meanLuma: round3(mean),
    lumaStdDev: round3(stdDev),
    blank: stdDev < 2.5,
  }
}

/** Choose deterministic sample timestamps across scenes or evenly across total video length. */
export function computeSampleTimestamps(
  totalDurationSec: number,
  scenes?: Array<{ startSec: number; endSec: number; durationSec: number }>,
  maxSamples = 12,
): number[] {
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0) return []
  const maxSafeT = Math.max(0, totalDurationSec - 0.05)

  if (scenes && scenes.length > 0) {
    const raw = scenes.map((s) => {
      const mid = s.startSec + Math.min(s.durationSec * 0.5, Math.max(0.05, s.durationSec - 0.05))
      return round3(Math.max(0, Math.min(maxSafeT, mid)))
    })
    const deduped = [...new Set(raw)].sort((a, b) => a - b)
    if (deduped.length <= maxSamples) return deduped
    const sampled: number[] = []
    for (let i = 0; i < maxSamples; i++) {
      const idx = Math.floor((i * (deduped.length - 1)) / Math.max(1, maxSamples - 1))
      const t = deduped[idx]
      if (t !== undefined && !sampled.includes(t)) sampled.push(t)
    }
    return sampled
  }

  const fractions = [0.1, 0.3, 0.5, 0.7, 0.9]
  return [
    ...new Set(fractions.map((f) => round3(Math.max(0, Math.min(maxSafeT, totalDurationSec * f))))),
  ].sort((a, b) => a - b)
}

/** Validate sampled video frames, output resolution, and caption bounds. */
export function evaluateFrameAudit(opts: {
  samples: FrameAuditSample[]
  width: number
  height: number
  durationSec: number
  expectedWidth?: number
  expectedHeight?: number
  captions?: BrandDesign['captions']
}): FrameAuditReport {
  const warnings: string[] = []
  const blankSamples = opts.samples.filter((s) => s.blank)

  if (opts.samples.length === 0) {
    warnings.push('No video frames could be extracted for visual verification.')
  }
  for (const s of blankSamples) {
    warnings.push(
      `Frame at ${s.timestampSec.toFixed(2)}s appears solid or blank (luma stdDev ${s.lumaStdDev}).`,
    )
  }
  if (
    opts.expectedWidth &&
    opts.expectedHeight &&
    (opts.width !== opts.expectedWidth || opts.height !== opts.expectedHeight)
  ) {
    warnings.push(
      `Rendered video is ${opts.width}x${opts.height}, expected ${opts.expectedWidth}x${opts.expectedHeight}.`,
    )
  }
  if (opts.captions?.enabled) {
    const aspect: AspectRatio =
      opts.height > opts.width ? '9:16' : opts.width === opts.height ? '1:1' : '16:9'
    const activeBottom = opts.captions.byAspect?.[aspect]?.maxBottomY ?? opts.captions.maxBottomY
    if (activeBottom > opts.height) {
      warnings.push(
        `Captions maxBottomY (${activeBottom}px) exceeds video height (${opts.height}px).`,
      )
    }
  }

  return {
    passed: warnings.length === 0 && opts.samples.length > 0 && blankSamples.length === 0,
    width: opts.width,
    height: opts.height,
    durationSec: round3(opts.durationSec),
    sampledCount: opts.samples.length,
    blankFrames: blankSamples.length,
    samples: opts.samples,
    warnings,
  }
}
