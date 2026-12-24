# Architecture

This doc explains how Shotbook's parts fit together in Phase 1, from creator voiceover (or optional TTS) and brand tokens to storyboard review and verified MP4 output.

**The core rule:** every visual beat compiles deterministically against spoken word timestamps, previews as cheap stills first, and verifies audio loudness and SFX peak alignment in code.

---

## The big picture

```text
  Creator / AI Agent
   │  (own voiceover OR script -> TTS, plus shots + brand/design.json + assets)
   ▼
┌────────────────────────────────────────────────────────────────────────┐
│ Shotbook CLI (`cli/`) — TypeScript on Bun                              │
│  doctor · update · init · brand · assets · tts · transcribe · tighten  │
│  captions · stock · build · storyboard · render · check · pace · skill │
└────────────┬───────────────────────────────────────┬───────────────────┘
             │ JSON over stdio                       │ TypeScript engine
             ▼                                       ▼
┌─────────────────────────────────┐    ┌─────────────────────────────────┐
│ Media Worker (`worker/`)        │    │ Shotbook Engine (`engine/`)     │
│  · faster-whisper (words.json)  │    │  · matches `at` -> word onset   │
│  · edge-tts / BYOK TTS adapters │───▶│  · compiles original scenes     │
│  · ffmpeg pause tighten         │    │  · injects brand CSS tokens     │
│  · stock (Pexels / Wikimedia)   │    │  · WAV PCM SFX peak alignment   │
└─────────────────────────────────┘    │  · builds storyboard & audio    │
                                       └────────────────┬────────────────┘
                                                        │
                                                        ▼
                                       ┌─────────────────────────────────┐
                                       │ HyperFrames + FFmpeg            │
                                       │  1. storyboard/ (*.png stills)  │
                                       │  2. renders/*.mp4               │
                                       │  3. built-in audio + frame check│
                                       └─────────────────────────────────┘
```

| Part | One-line job |
| --- | --- |
| **CLI (`cli/`)** | Entry point for humans and agents (`--json`), runs preflight (`doctor`), orchestrates the pipeline. |
| **Shared (`shared/`)** | Original schemas for scenes, `design.json`, transcripts, TTS adapters, and CLI errors. |
| **Engine (`engine/`)** | Word-cue aligner, original HyperFrames scene compiler, storyboard builder, and built-in WAV PCM/FFmpeg audio verifier. |
| **Worker (`worker/`)** | Thin Python adapters for Whisper transcription, pause tightening, optional Edge TTS / BYOK TTS, and stock media. |
| **HyperFrames** | External Apache 2.0 renderer that turns generated HTML/GSAP scenes into PNG stills and MP4 video. |
| **Skills (`skills/`)** | Teaches AI coding agents the Shotbook workflow, rules, and original scene catalog. |

---

## Key flows

### 1. Preflight and project init

1. `shotbook doctor` verifies Bun/Node, HyperFrames, FFmpeg, Python, `faster-whisper`, and optional `edge-tts`, printing exact install fixes for anything missing.
2. `shotbook init [starter]` creates a project directory with `shotbook.json`, `brand/design.json` (or neutral defaults), `audio/`, `assets/`, `sfx/`, and starter `shots.json`.

### 2. Voiceover-first & optional TTS

```text
Creator has voiceover?
  ├─ YES ─▶ audio/voice.mp3 (or .wav), or a filmed take ─▶ transcribe ─▶ audio/words.json
  └─ NO  ─▶ script.txt ─▶ shotbook tts
                            ├─ edge (free) ─▶ audio/voice.mp3 + audio/words.json
                            └─ <byok> ─▶ audio/voice.mp3 ─▶ transcribe ─▶ audio/words.json

Then, for both: tighten ─▶ audio/voice_tight.wav + audio/words_tight.json
                           (+ assets/<take>_tight.mp4 when the voice came from a video)
```

1. **Creator voice first**: Shotbook always prefers the creator's own voice recording or prompts them to record/provide one.
2. **Free Edge TTS fallback**: When a creator only has a script and wants a fast draft or faceless narration, `shotbook tts` uses free zero-key **Edge TTS** by default (streaming native `WordBoundary` timings directly into script-exact `audio/words.json` without needing Whisper), or delegates to any user-configured `TtsProvider` adapter via BYOK.
3. **Transcribe & tighten**: Local Whisper (`faster-whisper`) writes word-level timestamps for creator recordings or custom TTS; FFmpeg trims long pauses cleanly, normalizes voice loudness, and maps timings into `words_tight.json` alongside a pacing/gap summary.
4. **A new voice replaces the tightened one**: Builds look for `voice_tight.wav` and `words_tight.json` first. When `tts` or `transcribe` writes a new voice or new words, it renames that older pair to `voice_tight.old-1.wav` and `words_tight.old-1.json` and says so. Nothing is deleted, because a tightened file can be the only copy left of a recording. If `shotbook.json` names its own `voice` or `transcript`, the files stay and the command warns instead.
5. **Each voice keeps its own words**: `words.json` holds times in the recording, and `words_tight.json` holds times in the tightened voice. `transcribe` never saves one in place of the other, because `tighten` would then shift the times twice. A filmed take has no `audio/voice.mp3`, so `transcribe` without a path asks for the video.

#### Cutting a filmed take

`shotbook tighten assets/take.mp4` finds pauses in the sound once, then applies one cut list to picture and sound (`worker/adapters/tighten.py`):

- **Steady time first.** Phones vary their frame rate and can start sound late, so both streams are put on one clock before anything is cut.
- **Cuts land on whole frames.** `snap_cuts_to_frames` shrinks each cut to the frame grid. Picture and sound then lose exactly the same amount, so lips don't drift as cuts add up. A ten-minute test take with 153 cuts stayed within one frame.
- **HDR becomes normal colours,** because HyperFrames renders SDR and phone HDR would look grey.

#### Stories with several voices

```text
story.json ─▶ parseStory (engine/src/story.ts) ─▶ worker `story` ─▶ audio/voice_tight.wav
              checks it, fills in defaults          one clip per line     audio/words_tight.json
                                                    audio/tts-cache/      (words + `lines`)
```

- `shotbook tts story.json` speaks each line in its speaker's voice, then trims, levels, and joins the clips. A clip's file name is a hash of its text and voice settings, so only changed lines are sent again.
- `words_tight.json` holds the caption words as usual, plus `lines`: when every line and part starts and ends. Scenes can start on a `line` and `part` instead of an `at` phrase.
- Edge gives exact word times. For other providers, a part starts at the pause nearest to where its text should begin, and `starts` overrides the guess.

### 3. Scene compilation (`shotbook build`)

1. Loads `brand/design.json` (colors, fonts, caption style, SFX preferences, max hold duration) and the project's `shots.json` (or `shots.ts`).
2. Walks scenes sequentially against `words_tight.json`:
   - Matches each scene's `at` phrase strictly after the previous scene (`startSec` = matched word onset).
   - Matches optional inner cue words (`sfx.atWord`, `highlight.atWord`, `items[].atWord`) to exact words inside that scene's window, and pauses music over `stopDownSec` beats.
   - Snaps typography-only `headline` scenes so big words appear on their first spoken word rather than waiting on a blank frame.
3. Aligns SFX timing using Shotbook's built-in WAV PCM analyzer:
   - Measures peak energy offset for transition SFX (`whoosh`, `riser`, `swell`) or stores peak metadata in `sfx/manifest.json` so peaks land cleanly on the beat.
   - Enforces minimum `>= 0.35 s` spacing so SFX never overlap into mud.
4. Writes HyperFrames scene files (`project/compositions/scene-*.html` and optional `captions.html`), `project/index.html`, staged `project/media/` assets (including local HyperFrames GSAP when available), and audio clips (`<audio>`), while surfacing `lintProject()` warnings (`shotbook lint`) for long holds, missing media, or transcript gaps.

#### Clips

`engine/src/clips.ts` holds everything about videos inside scenes. `readClip` checks `startOffsetSec`, `clipVolume`, and `syncToVoice` (which starts the video at the scene's own start time, so it matches the voiceover), and `renderClipVideo` writes them as HyperFrames' `data-media-start` and `data-volume`. The CLI reads each file once with FFprobe (`loadClipInfo`), so `lint` can compare its length with the scene, and mono clips can be lowered 3 dB to match stereo ones.

`engine/src/punch-in.ts` plans `punchIn` jumps as motion steps on a wrapper around the picture. They work with and without a motion profile, and `lint` counts each one as a cut.

#### The layer stack

A project with a motion profile (`brand.pace.profile`) or `sections` compiles into stacked layers. Each is its own HyperFrames composition, so background, labels, and captions carry on while scenes change:

| Order (`z-index`) | Layer | File | Code |
| --- | --- | --- | --- |
| 20 | Captions, `pill` or `kinetic` | `captions.html` | `engine/src/layers/pill-captions.ts`, `kinetic-captions.ts` |
| 19 | Section wipes | `sb-wipes.html` | `engine/src/layers/wipes.ts` |
| 18 | Section label and counter | `sb-chrome.html` | `engine/src/layers/chrome.ts` |
| 15 | Small videos in a corner (`pip`) | `sb-pip.html` | `engine/src/layers/pip.ts` |
| 10 | Scenes, with transparent backgrounds | `scene-*.html` | `engine/src/scenes/` |
| 0 | Section backgrounds and texture | `sb-backdrop.html` | `engine/src/layers/backdrop.ts` |

- **Sections** (`engine/src/sections.ts`) group neighbouring scenes. `palette.ts` recolours the brand for `light`, `dark`, or `accent` and keeps text at 4.5:1 contrast or better.
- **Motion is data.** `scenes/plan.ts` turns a scene into a list of steps (`enter`, `type`, `count`, `push`, `drift`, `exit`, and so on), and `motion.ts` prints them as one paused GSAP timeline. Every step is finite and seeded, so a frame renders the same way twice. The same plan tells `lint` where nothing changes and tells `storyboard` when a scene has finished building.
- **Clearance** (`layers/clearance.ts`) works out the space labels, captions, and app buttons need, so scenes stay out of it.
- **Picture-in-picture is one layer for the whole video.** Neighbouring scenes with the same `pip` share one `<video>`, so a cut underneath never restarts it. It is the only layer here that projects without a profile can have too.
- **Without a profile or sections**, scenes keep their original markup and motion (`scenes/classic-motion.ts`).

#### Custom scenes

A `custom` scene runs the creator's own `draw(t, api)` on a canvas:

```text
scenes/why.js ─▶ project/media/scenes/ ─┐
engine/src/custom/stage-runtime.ts ─────┴▶ stage.js: loads code, fonts, images, then paints on `hf-seek`
                                              │
                     HyperFrames still or render ◀─┴─▶ layout check (cli/src/scene-check.ts)
```

- The scene page carries its times, story lines, voice loudness, colours, and values as JSON, so a frame depends only on `t`. The page also carries a hash of the code, which refreshes storyboard stills when a scene file changes.
- Loading joins HyperFrames' `buildReady` list, so nothing is captured before fonts and images are in. A scene that crashes shows its message on screen.
- `shotbook build` opens HyperFrames' own browser on a page served from this computer, draws every custom scene every 0.1 s with the same `stage.js`, and records where text lands. `engine/src/custom/check.ts` turns that into warnings.

### 4. Storyboard first (`shotbook storyboard`)

1. Captures one still PNG per scene once everything in it has landed, or at the scene's representative beat when motion is off (hashing per-scene HTML, media, and overlapping caption slices so unchanged stills stay cached unless `--force` is passed).
2. Outputs `storyboard/` plus an overview HTML sheet (`storyboard/index.html`).
3. Creator or agent inspects stills for overflow, overlaps, readability, cropping, and caption safety before rendering video.

`shotbook frames` asks HyperFrames for more stills of the same build: at exact times, at a steady interval, or of the `cover`. The cover is compiled as its own one-scene project in `renders/.cover/`, so it can't end up in the video.

### 5. Render and verification (`shotbook render` + `shotbook check`)

1. `shotbook render` runs HyperFrames (`render`, supporting `--quality`, `--gpu`, `--browser-gpu`, `--fast-capture`, `--workers`, and `--ass-captions` FFmpeg subtitle burn-in) to produce the next numbered file, such as `renders/<name>_v02.mp4`. Earlier renders are never replaced, unless `--out` names one.
2. `shotbook check` runs Shotbook's own deterministic verification suite:
   - **Audio audit**: FFmpeg `ebur128` integrated loudness (`-14 LUFS ±1`) and true peak (`<= -1 dBTP`), SFX spacing verification (`>= 0.35 s`), and speech-vs-music RMS headroom check (computed directly from WAV PCM when available).
   - **Frame audit**: extracts sampled frames in bounded parallel FFmpeg passes (combining RGB24 analysis and `--save-frames` PNG output into one pass per timestamp) to check for missing media, solid blank frames, and safe-zone caption bounds.
   - **Voice check** (`--voice`): `worker/adapters/voice_check.py` transcribes the render once with Whisper, gives badly heard lines a second try alone, and compares consonants, so a Hindi word matches whichever script it is written in. `engine/src/audio.ts` rebuilds the effects track from the cue list to measure the voice against it per line. Both only warn.
   - **Flash limit**: fails on more than 3 large flashes in one second (WCAG 2.3.1).
3. `shotbook pace` scores movement. FFmpeg streams small grayscale frames, and `engine/src/pace.ts` measures the brightness change between them: average motion, big moments, still time, first payoff, and the longest wait for a change. Scenes marked with `hold` are left out of the still and wait checks, and listed with their length. It compares the rest with a `calm`, `standard`, or `punchy` profile and lists weak moments with the words spoken there. `check` shows the score but doesn't fail on it.

---

## Project workspace layout (user folder)

Everything belonging to a specific creator or video stays inside the user's workspace, never in Shotbook's source repo:

```text
my-channel/
├── shotbook.json           # project defaults (resolution, fps, voice, music)
├── brand/
│   ├── about_me/           # creator background, voice, audience notes
│   ├── design.json         # machine-readable colors, fonts, captions, rules
│   └── design.md           # human-readable design system & dated rules
├── sfx/
│   ├── manifest.json       # SFX metadata + peak offsets
│   └── *.wav               # sound effects (starter procedural or user takes)
└── videos/
    └── my_launch_video/
        ├── audio/          # voice.mp3, voice_tight.wav, words_tight.json, music.wav
        ├── assets/         # screenshots, b-roll, stock_manifest.json
        ├── shots.json      # declarative beat list
        ├── project/        # generated HyperFrames build output
        ├── storyboard/     # generated PNG stills for review
        └── renders/        # final MP4 versions
```

---

## Repo layout (Shotbook source)

```text
shotbook/
├── cli/            # shotbook CLI (TypeScript on Bun)
├── shared/         # scene schemas, brand tokens, transcript types, error codes
├── engine/         # word alignment, HyperFrames scene builders, storyboard & audio verifier
├── worker/         # Python adapters (whisper, ffmpeg tighten, edge-tts/BYOK TTS, stock)
├── dashboard/      # local web storyboard & brand preview server (Phase 2)
├── starters/       # zero-edit sample projects (saas-demo, short-reel, story-reel, explainer)
├── skills/         # agent skill (`skills/shotbook/SKILL.md` + `references/`)
├── scripts/        # build, binary packaging, and release helpers
├── site/           # docs & landing site
└── docs/           # you are here
```

*(Non-doc directories are scaffolded progressively according to [roadmap.md](roadmap.md).)*
