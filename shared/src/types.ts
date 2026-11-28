/** Structured CLI error contract returned in `--json` mode and plain output. */
export interface ApiError {
  code: string
  message: string
  hint?: string
}

export interface SuccessEnvelope<T extends Record<string, unknown>> {
  ok: true
  data: T
}

export interface ErrorEnvelope {
  ok: false
  error: ApiError
}

export type AspectRatio = '16:9' | '9:16' | '1:1'

export type TtsProviderName = 'edge' | 'custom'

export interface ProjectConfig {
  schemaVersion: number
  name: string
  aspectRatio: AspectRatio
  fps: number
  voice?: string
  transcript?: string
  music?: {
    enabled: boolean
    src?: string
    volume?: number
    startSec?: number
  }
  tts?: {
    provider: TtsProviderName
    voice?: string
    rate?: string
  }
}

export interface BrandSources {
  website?: string
  localRefs?: string[]
  youtube?: string
  instagram?: string
  references?: string[]
}

export interface BrandDesign {
  name: string
  sources?: BrandSources
  colors: {
    background: string
    surface: string
    border: string
    text: string
    muted: string
    accent: string
    secondaryAccent: string
    positive: string
    danger: string
  }
  fonts: {
    display: string
    body: string
    mono: string
  }
  captions: {
    enabled: boolean
    fontSizePx: number
    maxBottomY: number
  }
  audio: {
    targetLufs: number
    maxTruePeakDbtp: number
    minSfxGapSec: number
    musicVolume: number
  }
  pace: {
    maxHoldSec: number
  }
  rules?: string[]
}

export const DEFAULT_BRAND: BrandDesign = {
  name: 'Neutral Default',
  colors: {
    background: '#111318',
    surface: '#191D26',
    border: 'rgba(255, 255, 255, 0.14)',
    text: '#F7F8FA',
    muted: '#9CA3AF',
    accent: '#22C55E',
    secondaryAccent: '#F59E0B',
    positive: '#22C55E',
    danger: '#EF4444',
  },
  fonts: {
    display: 'Inter, system-ui, sans-serif',
    body: 'Inter, system-ui, sans-serif',
    mono: 'JetBrains Mono, ui-monospace, monospace',
  },
  captions: {
    enabled: true,
    fontSizePx: 54,
    maxBottomY: 780,
  },
  audio: {
    targetLufs: -14,
    maxTruePeakDbtp: -1,
    minSfxGapSec: 0.35,
    musicVolume: 0.12,
  },
  pace: {
    maxHoldSec: 3.5,
  },
}

export interface TranscriptWord {
  word: string
  startSec: number
  endSec: number
}

export interface TranscriptSegment {
  startSec: number
  endSec: number
  text: string
  words: TranscriptWord[]
}

export interface TranscriptDocument {
  language?: string
  durationSec?: number
  segments: TranscriptSegment[]
}

export type SceneKind =
  | 'headline'
  | 'callout'
  | 'comparison'
  | 'chapter'
  | 'list'
  | 'barchart'
  | 'gauge'
  | 'progress'
  | 'flow'
  | 'graph'
  | 'screen'
  | 'broll'
  | 'split'
  | 'clip'
  | 'placeholder'
  | 'terminal'
  | 'code'
  | 'chat'
  | 'browser'

export type SfxAlign = 'peak' | 'onset' | 'end'

export interface SfxCue {
  name: string
  atWord?: string
  align?: SfxAlign
  volume?: number
  offsetSec?: number
}

export interface SceneInput {
  id?: string
  at: string
  kind: SceneKind
  sfx?: string | SfxCue
  stopDownSec?: number
  // Flexible per-kind fields validated by the compiler
  title?: string
  subtitle?: string
  lines?: string[]
  accentWords?: string[]
  items?: Array<Record<string, unknown>>
  left?: Record<string, unknown>
  right?: Record<string, unknown>
  src?: string
  startOffsetSec?: number
  highlight?: { x: number; y: number; width: number; height: number; atWord?: string }
  value?: number
  min?: number
  max?: number
  unit?: string
  label?: string
  code?: string
  language?: string
  highlightLines?: number[]
  note?: string
}

export interface ShotsDocument {
  schemaVersion: number
  title?: string
  width?: number
  height?: number
  fps?: number
  scenes: SceneInput[]
}

export interface ResolvedScene {
  index: number
  id: string
  kind: SceneKind
  at: string
  wordIndex: number
  startSec: number
  endSec: number
  durationSec: number
  words: TranscriptWord[]
  input: SceneInput
  sfxEvent?: PlannedSfxEvent
}

export interface PlannedSfxEvent {
  name: string
  filePath?: string
  durationSec?: number
  triggerSec: number
  startAtSec: number
  peakOffsetSec: number
  align: SfxAlign
  volume: number
}

export interface SfxManifestEntry {
  name: string
  file: string
  durationSec: number
  peakOffsetSec: number
  onsetOffsetSec: number
}

export interface StockManifestEntry {
  query: string
  provider: 'pexels' | 'wikimedia' | 'ai-generated'
  file: string
  license: string
  author?: string
  sourceUrl?: string
  prompt?: string
  createdAt: string
}

export interface ToolCheck {
  name: string
  required: boolean
  installed: boolean
  version?: string
  path?: string
  installHint?: string
}

export interface DoctorReport {
  ready: boolean
  platform: string
  tools: ToolCheck[]
}

export interface AudioCheckReport {
  passed: boolean
  integratedLufs: number | null
  truePeakDbtp: number | null
  targetLufs: number
  maxTruePeakDbtp: number
  sfxGapViolations: Array<{ firstIndex: number; secondIndex: number; gapSec: number }>
  speechMusicHeadroomDb?: number | null
  warnings: string[]
}

export interface CaptionCue {
  index: number
  startSec: number
  endSec: number
  text: string
  words: TranscriptWord[]
}

export interface FrameAuditSample {
  timestampSec: number
  width: number
  height: number
  meanLuma: number
  lumaStdDev: number
  blank: boolean
}

export interface FrameAuditReport {
  passed: boolean
  width: number
  height: number
  durationSec: number
  sampledCount: number
  blankFrames: number
  samples: FrameAuditSample[]
  warnings: string[]
}
