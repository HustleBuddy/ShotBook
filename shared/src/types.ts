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

export type TtsProviderName = 'edge' | 'sarvam' | 'custom'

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

export type BrandTheme = 'dark' | 'light'

export interface BrandSources {
  website?: string
  localRefs?: string[]
  youtube?: string
  instagram?: string
  references?: string[]
}

export interface BrandLogos {
  dark?: string
  light?: string
  icon?: string
  watermark?: string
}

export interface BrandCaptionOverrides {
  fontSizePx?: number
  maxBottomY?: number
}

export type CaptionMode = 'pill' | 'kinetic'

/** How energetic a video should feel. Leaving it unset keeps the original, mostly still scenes. */
export type PaceProfileName = 'calm' | 'standard' | 'punchy'

export interface BrandDesign {
  name: string
  theme?: BrandTheme
  sources?: BrandSources
  logos?: BrandLogos
  assetsCatalog?: string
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
    onAccent?: string
  }
  fonts: {
    display: string
    body: string
    mono: string
    /** Font for accent words in kinetic captions. Falls back to `display`. */
    accent?: string
  }
  captions: {
    enabled: boolean
    /** `pill` shows a phrase at a time. `kinetic` lands each word as it's spoken. */
    mode?: CaptionMode
    /** Where kinetic captions sit. Pill captions always sit at the bottom. */
    position?: 'top' | 'bottom'
    fontSizePx: number
    maxBottomY: number
    byAspect?: Partial<Record<AspectRatio, BrandCaptionOverrides>>
  }
  audio: {
    targetLufs: number
    maxTruePeakDbtp: number
    minSfxGapSec: number
    musicVolume: number
  }
  pace: {
    maxHoldSec: number
    profile?: PaceProfileName
  }
  rules?: string[]
}

export const DEFAULT_BRAND: BrandDesign = {
  name: 'Neutral Default',
  theme: 'dark',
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
    onAccent: '#0B1118',
  },
  fonts: {
    display: 'Inter, system-ui, sans-serif',
    body: 'Inter, system-ui, sans-serif',
    mono: 'JetBrains Mono, ui-monospace, monospace',
  },
  captions: {
    enabled: true,
    fontSizePx: 54,
    maxBottomY: 960,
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
  /** Story line this word belongs to, so captions never run from one line into the next. */
  line?: string
  /** Marked with `*stars*` in a story caption, so kinetic captions colour it. */
  accent?: boolean
  /** Usable as an anchor but left out of captions. */
  hidden?: boolean
}

export interface TranscriptSegment {
  startSec: number
  endSec: number
  text: string
  words: TranscriptWord[]
}

/** One stretch of a story line: what the voice said and what the caption showed. */
export interface TimedPart {
  startSec: number
  endSec: number
  say: string
  caption: string
}

/** When one story line was spoken. */
export interface TimedLine {
  id: string
  speaker: string
  language?: string
  startSec: number
  endSec: number
  parts: TimedPart[]
}

export interface TranscriptDocument {
  language?: string
  durationSec?: number
  segments: TranscriptSegment[]
  /** Written by `shotbook tts story.json`. Other transcripts don't have lines. */
  lines?: TimedLine[]
}

export interface StoryPart {
  /** Spoken text. */
  say: string
  /** On-screen text. Defaults to `say`. An empty string shows nothing. */
  caption: string
}

export interface StoryVoice {
  provider: TtsProviderName
  voice?: string
  /** 1 is the voice's normal speed. */
  pace: number
  model?: string
  /** Spoken language, for example `hi-IN`. */
  language?: string
  temperature?: number
}

export interface StoryLine {
  id: string
  speaker: string
  parts: StoryPart[]
  language?: string
  /** Silence after this line. */
  gapSec: number
  /** False keeps this line out of captions, for lines whose words are already on a card. */
  captions: boolean
  /** Where each part starts, in seconds from the start of the line, when the guess is off. */
  starts?: number[]
}

export interface StorySource {
  claim: string
  url: string
}

/** A checked `story.json` with every default filled in. */
export interface StoryDocument {
  title?: string
  language?: string
  leadSec: number
  outroSec: number
  /** Longer pauses inside a line are shortened to this. */
  maxPauseSec: number
  voices: Record<string, StoryVoice>
  lines: StoryLine[]
  sources: StorySource[]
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
  | 'custom'
  | 'terminal'
  | 'code'
  | 'chat'
  | 'browser'
  | 'endcard'

/** How a scene leaves the screen before the next one. */
export type SceneExit = 'rise' | 'slide' | 'fade' | 'toss' | 'cut'

export type SectionTheme = 'light' | 'dark' | 'accent'

/** How a section's colour takes over from the one before it. */
export type SectionWipe = 'halftone' | 'slide' | 'cut'

export interface SectionInput {
  id: string
  /** Shown on screen, so it uses script words or gets approved at the storyboard. */
  label?: string
  theme?: SectionTheme
  /** Position in the `counter`, for example 2 of 3. */
  count?: number
  wipe?: SectionWipe
}

export interface CounterInput {
  label: string
  total: number
}

export type SfxAlign = 'peak' | 'onset' | 'end'

export interface SfxCue {
  /** Lets a custom scene read this sound's time with `api.cue(id)`. */
  id?: string
  name: string
  atWord?: string
  /** Story line to place the sound on. Left out, it plays when the scene starts. */
  line?: string
  /** Which part of `line` it plays on, counting from 0. */
  part?: number
  align?: SfxAlign
  volume?: number
  offsetSec?: number
}

/** A hard cut to a closer view, held until the next one or the end of the scene. */
export interface PunchIn {
  atWord: string
  /** 1 shows the whole picture. Default 1.15. */
  scale?: number
  /** The spot to move toward, from 0 (left, top) to 1 (right, bottom). Default 0.5 and 0.4. */
  x?: number
  y?: number
}

export interface PipInput {
  src: string
  startOffsetSec?: number
  clipVolume?: number
  syncToVoice?: boolean
  /** Default `bottom-right`. */
  corner?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  /** Width as a share of the frame's shorter side. Default 0.32. */
  size?: number
  /** Default `rounded`. */
  shape?: 'rounded' | 'circle'
}

export interface SceneInput {
  id?: string
  /** Exact words where the scene starts. Story projects can use `line` instead. */
  at?: string
  /** ID of the story line where the scene starts. */
  line?: string
  /** Which part of `line` the scene starts on, counting from 0. */
  part?: number
  kind: SceneKind
  sfx?: string | SfxCue | Array<string | SfxCue>
  stopDownSec?: number
  /** ID from `sections`. Scenes without one stay in the section before them. */
  section?: string
  exit?: SceneExit
  /** Headline words to cross out right after they land. */
  strikeWords?: string[]
  // Flexible per-kind fields validated by the compiler
  title?: string
  subtitle?: string
  cta?: string
  lines?: string[]
  accentWords?: string[]
  items?: Array<Record<string, unknown>>
  left?: Record<string, unknown>
  right?: Record<string, unknown>
  src?: string
  /** Seconds to skip at the start of a video `src`. The `left` and `right` sides take it too. */
  startOffsetSec?: number
  /** How loud a video's own sound plays: 1 is as recorded. Left out, it's silent. Also on sides. */
  clipVolume?: number
  /** Plays a video in step with the voiceover, for the take the voice came from. Also on sides. */
  syncToVoice?: boolean
  /** Jumps closer to the picture on a spoken word. */
  punchIn?: PunchIn | PunchIn[]
  /** A small video in a corner, over any scene. */
  pip?: PipInput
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
  /** Why this scene stays still on purpose, such as "answer card". Pace checks then allow it. */
  hold?: string
  /** Values a custom scene reads as `api.params`. */
  params?: Record<string, unknown>
  /** Pictures a custom scene draws with `api.image(path)`. */
  images?: string[]
}

export interface ShotsDocument {
  schemaVersion: number
  title?: string
  width?: number
  height?: number
  fps?: number
  counter?: CounterInput
  sections?: SectionInput[]
  scenes: SceneInput[]
  /** A still picture for the video's cover, drawn by `shotbook frames --cover`. Never in the video. */
  cover?: SceneInput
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
  sfxEvents?: PlannedSfxEvent[]
}

export interface PlannedSfxEvent {
  id?: string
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

export type PaceCheckId =
  | 'motion'
  | 'bigMoments'
  | 'stillShare'
  | 'longestStill'
  | 'firstPayoff'
  | 'changeGap'
  | 'flashes'

export interface PaceCheck {
  id: PaceCheckId
  label: string
  /** Null when the video never reaches the thing being measured. */
  value: number | null
  target: number
  /** `min` means at least the target, `max` means at most. */
  direction: 'min' | 'max'
  unit: string
  passed: boolean
}

export interface PaceWeakMoment {
  startSec: number
  endSec: number
  motion: number
  sceneId?: string
  words: string
  suggestion: string
}

export interface PaceReport {
  passed: boolean
  profile: PaceProfileName
  /** 0-100 against the profile's targets. It measures pacing and does not predict views. */
  score: number
  durationSec: number
  checks: PaceCheck[]
  weakMoments: PaceWeakMoment[]
  /** Scenes marked with `hold`, which the still and wait checks skip. */
  holds: PaceHold[]
}

export interface PaceHold {
  sceneId: string
  reason: string
  startSec: number
  endSec: number
  /** Longest wait for a change inside the hold. */
  longestWaitSec: number
}

export interface ContrastPairReport {
  label: string
  foreground: string
  background: string
  ratio: number | null
  requiredRatio: number
  level: 'AAA' | 'AA' | 'LARGE' | 'FAIL' | 'UNKNOWN'
  passed: boolean
}

export type AssetKind =
  | 'logo-dark'
  | 'logo-light'
  | 'icon'
  | 'mascot'
  | 'screenshot'
  | 'comparison'
  | 'photo'
  | 'video'
  | 'other'

export interface AssetEntryReport {
  path: string
  name: string
  ext: string
  sizeBytes: number
  width?: number
  height?: number
  aspectRatio?: string
  hasAlpha?: boolean
  kind: AssetKind
  warnings: string[]
}

export interface AssetScanReport {
  assetsDir: string
  exists: boolean
  readmePath?: string
  legacyReadmeTools: string[]
  assets: AssetEntryReport[]
  warnings: string[]
}

export interface BrandCheckReport {
  passed: boolean
  brandFound: boolean
  brandName: string
  theme: BrandTheme
  contrast: ContrastPairReport[]
  warnings: string[]
  assetWarnings: string[]
}
