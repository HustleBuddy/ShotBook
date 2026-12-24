# Shotbook

**Turn your voiceover or script into an on-brand video, edited in code.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue.svg)](https://www.typescriptlang.org/)
[![Bun](https://img.shields.io/badge/Runtime-Bun-black.svg)](https://bun.sh/)
[![Copyright](https://img.shields.io/badge/%C2%A9-Sagar-111111.svg)](NOTICE)

Shotbook learns your brand from your website, logos, screenshots, mascots, and YouTube or Instagram, then plans word-synced scenes with your own assets, shows a storyboard, renders the MP4 with [HyperFrames](https://github.com/heygen-com/hyperframes), and checks loudness and frames.

It is an open-source, voice-first video CLI and agent skill for Claude Code, Codex, Cursor, Gemini CLI, and OpenCode. Bring your own voiceover recording (or generate one from a script with free **Edge TTS** or a custom BYOK HTTP provider), lock reusable brand tokens once, review one still frame per shot in a storyboard, and render an MP4 verified against `-14 LUFS` loudness and SFX peak spacing.

> Shotbook is pre-release (`v0.1.x`): the Phase 1 CLI, TypeScript scene/audio engine, Python worker adapters, three starter templates, and agent skill work locally today. Local web dashboard, MCP server, and cloud rendering are planned in [docs/roadmap.md](docs/roadmap.md).

## Why Shotbook?

| Traditional editing | Shotbook |
| --- | --- |
| Scrub timeline clips manually | Anchor every scene to exact spoken words (`at`) |
| Re-time cuts whenever voiceover changes | Re-run `build` against `words_tight.json` |
| Hunt for logos, screenshots, and brand colors for every video | Learn the brand once from your website, assets, and YouTube or Instagram, then reuse it |
| Reconfigure brand colors and fonts per project | Reuse `brand/design.json` tokens across videos |
| Render full video just to spot layout bugs | Review `storyboard/index.html` and `scene-*.png` stills first |
| Eyeball loudness and sound-effect spacing | Verify `-14 LUFS`, true peak, and `>= 0.35 s` SFX gaps via `shotbook check` |
| Click through a GUI for every change | Edit declarative `shots.json` in code or with an AI agent (`--json`) |

## How it works

```mermaid
flowchart LR
    A["Your recording"] --> B["transcribe (times the words)"]
    S["script.txt"] --> T["tts (Edge also times the words)"]
    T -->|"Sarvam or custom voice"| B
    B --> C["tighten (optional)"]
    T -->|"Edge voice"| C
    C --> D["build (shots.json + design.json)"]
    D --> E["storyboard (stills + index.html)"]
    E -->|Adjust shots.json| D
    E -->|Looks right| F["render (HyperFrames MP4)"]
    F --> G["check (FFmpeg ebur128 + SFX gaps)"]
```

1. **Preflight once.** `shotbook doctor` checks Bun, Node.js, FFmpeg/ffprobe, HyperFrames, Python, `faster-whisper`, and `edge-tts`, showing copy-paste fixes for anything missing.
2. **Initialize from a starter.** `shotbook init` scaffolds `shotbook.json`, `brand/design.json`, `shots.json`, and working folders (`audio/`, `assets/`, `sfx/`).
3. **Start with voice or script.** Drop in your own `audio/voice.mp3` (or `.wav`), or run `shotbook tts` with free zero-key Edge TTS, your own Sarvam key, or a configured custom endpoint.
4. **Time words & trim dead air.** Edge TTS writes word-level timestamps (`audio/words.json`) as it speaks. For recordings and other voices, `shotbook transcribe` makes them. `shotbook tighten` trims long silences, normalizes loudness, and remaps timestamps (`audio/words_tight.json`). Give `transcribe` and `tighten` a video of yourself speaking, and the picture is cut to match.
5. **Storyboard before full render.** `shotbook build` aligns 20 built-in HTML/CSS scene kinds, plus scenes you draw yourself on a canvas, sequentially to exact spoken words and measures WAV SFX peaks; `shotbook storyboard` captures one PNG still per scene alongside `storyboard/index.html`.
6. **Render and verify.** `shotbook render` compiles to MP4 via HyperFrames, and `shotbook check` runs FFmpeg `ebur128` loudness/true-peak validation and SFX spacing checks. `shotbook pace` scores how much the video moves and lists the moments that fall flat.

## Quick start

### 1. Install

Shotbook runs locally next to a coding agent (Claude Code, Codex, Cursor, Gemini CLI, OpenCode, Antigravity). Browser chat apps such as ChatGPT or claude.ai can't run it.

**Any agent (npm):**

```bash
npm i -g shotbook
shotbook doctor   # checks FFmpeg, HyperFrames, Python, Whisper and prints fixes
shotbook skill    # installs the agent skill for every coding agent it finds
```

Just trying it? Every command also runs without installing as `npx shotbook <command>`.

**Claude Code (plugin):**

```text
/plugin install shotbook --marketplace HustleBuddy/ShotBook
```

On older Claude Code versions: `/plugin marketplace add HustleBuddy/ShotBook`, then `/plugin install shotbook@shotbook`. The plugin ships the skill; the skill runs the CLI through `npx shotbook` when it isn't installed globally.

### Prerequisites

| Dependency | Requirement | Used for |
| --- | --- | --- |
| [Node.js](https://nodejs.org) | 22+ | The `shotbook` CLI and HyperFrames |
| [FFmpeg](https://ffmpeg.org) | `ffmpeg` & `ffprobe` on `PATH` | Silence tightening (`tighten`) and loudness checks (`check`) |
| [HyperFrames](https://github.com/heygen-com/hyperframes) | `npm i -g hyperframes` | Storyboard PNG capture and MP4 video rendering |
| [Python](https://www.python.org) | 3.10+ | Media worker |
| `faster-whisper` & `edge-tts` | `pip install faster-whisper edge-tts Pillow` | Needed for local transcription (`transcribe`) and free Edge TTS (`tts`) |

### 2. Ask your agent

Open your coding agent and paste a plain-English prompt. The [agent skill](skills/shotbook/SKILL.md) handles setup, timing, and checks for you.

```text
Set up Shotbook on my computer and set up my brand from https://example.com
```

```text
Make a 60-second video for Example Brand about our product launch.
```

*(You can also mention your YouTube/Instagram `@handle`, voice recording, or screenshots folder.)*

### 3. Or drive the CLI yourself

Create a starter project (`saas-demo` `16:9`, `short-reel` `9:16`, `story-reel` `9:16`, or `explainer` `16:9`). Every starter includes sample word timings and `shots.json`, so you can preview the storyboard before recording audio:

```bash
shotbook init saas-demo my-first-video
shotbook build --project my-first-video
shotbook storyboard --project my-first-video
```

Open `my-first-video/storyboard/index.html` (and the `scene-*.png` stills when HyperFrames is installed).

Add a voice in **one** of two ways. Drop your own recording at `my-first-video/audio/voice.mp3` (or `.wav`) and time its words:

```bash
shotbook transcribe audio/voice.mp3 --project my-first-video
```

Or generate narration from `script.txt`. The default Edge voice times the words too, so skip `transcribe`. Sarvam and custom voices still need it:

```bash
shotbook tts script.txt --project my-first-video
```

Then trim long pauses if you like:

```bash
shotbook tighten audio/voice.mp3 --project my-first-video
```

To change the voice later, run the same steps again. Shotbook uses the new voice and keeps the older tightened one as `audio/voice_tight.old-1.wav`.

Filmed yourself speaking? Use the video as the voiceover. Its pauses are cut from picture and sound together, so your lips stay in step:

```bash
shotbook transcribe assets/take.mp4 --project my-first-video
shotbook tighten assets/take.mp4 --project my-first-video
```

Then show `assets/take_tight.mp4` full screen, zoom in on a word (`punchIn`), or keep it in a corner over other scenes (`pip`). [The scene catalog](skills/shotbook/references/scene-catalog.md#talking-head-footage) has examples.

Fetch license-checked stock imagery (`Pexels -> Wikimedia Commons -> AI prompt handoff`) if your scenes need B-roll:

```bash
shotbook stock "developer desk dark lighting" --project my-first-video
```

Build, review, render, and verify:

```bash
shotbook build --project my-first-video
shotbook storyboard --project my-first-video
shotbook render --project my-first-video
shotbook check --project my-first-video
shotbook pace --project my-first-video
```

Scenes hold still by default. To add motion, set `"profile"` to `calm`, `standard`, or `punchy` under `pace` in `brand/design.json`. Reels can also use coloured `sections` and word-by-word captions; the `short-reel` starter shows both.

#### Make a story with several voices

The `story-reel` starter is a finished 32-second example: two drawn characters, Hindi-English speech, English captions, sounds, a cover, and a source for every fact.

```bash
shotbook init story-reel my-story
shotbook tts story.json --project my-story
shotbook build --project my-story
shotbook render --project my-story
shotbook check --voice --project my-story
```

Edit `story.json` for the words, `shots.json` for the scenes, and `scenes/kit.js` for the people. Only lines you change are voiced again.

### Run from source

For contributors (needs [Bun](https://bun.sh) 1.4+):

```bash
git clone https://github.com/HustleBuddy/ShotBook.git
cd ShotBook
bun install
pip install -r worker/requirements.txt
bun run cli doctor        # same commands as above, via `bun run cli <command>`
```

Update an existing install to the latest version (CLI, bundled templates, and agent skill):

```bash
shotbook update            # git checkout: pulls, rebuilds, and re-syncs the skill
npm i -g shotbook@latest   # npm install
```

## CLI commands

Every command accepts `--project <dir>` and `--json` (printing one structured `{ "ok": true, "data": ... }` or `{ "ok": false, "error": { "code", "message", "hint" } }` object for coding agents).

| Command | What it does |
| --- | --- |
| `shotbook doctor` | Verify Bun, Node.js, FFmpeg/ffprobe, HyperFrames, Python, `faster-whisper`, `edge-tts`, and skill sync |
| `shotbook update [--check]` | Update Shotbook and sync agent skills (source checkout: pull and rebuild; npm: prints the upgrade command) |
| `shotbook init [starter] [dir]` | Scaffold a project (`saas-demo`, `short-reel`, `story-reel`, `explainer`; or `--brand-only`) |
| `shotbook brand [check\|preview\|init]` | Validate WCAG contrast, render `brand/preview.html`, or scaffold `brand/` |
| `shotbook assets` | Inspect `assets/` dimensions, alpha, roles, and update `assets/README.md` (`--update-readme`) |
| `shotbook tts [script.txt]` | Generate narration via free Edge TTS (`--provider edge`, emitting `audio/words.json` natively via `WordBoundary`), Sarvam (`--provider sarvam`), or BYOK HTTP (`--provider custom`) |
| `shotbook tts story.json` | Voice a story line by line: one voice per speaker, captions that can differ from the speech, and unchanged lines reused from `audio/tts-cache/` |
| `shotbook transcribe [audio\|video]` | Extract word-level timestamps into `audio/words.json` via `faster-whisper` (for human recordings or custom TTS) |
| `shotbook tighten [audio\|video]` | Trim pauses, normalize to `-14 LUFS`, and write `audio/voice_tight.wav` + `audio/words_tight.json`. For a video, also cut its picture at the same points into `assets/<name>_tight.mp4` |
| `shotbook captions [transcript]` | Export `.srt` and styled `.ass` captions aligned to `brand/design.json` |
| `shotbook stock "<query>"` | Fetch commercial-safe B-roll (Pexels -> Wikimedia Commons -> AI prompt) into `assets/broll/` |
| `shotbook sfx init` | Add a starter pack of eight sound effects to `sfx/`, made on your computer |
| `shotbook lint` | Validate `shots.json` media paths, clip lengths, scene hold durations, cue words, quiet stretches, and transcript gaps before rendering |
| `shotbook build` | Match `shots.json` sequentially to spoken words, analyze WAV SFX peaks, lint, and compile `project/` |
| `shotbook storyboard` | Render one `scene-*.png` still per scene (caching unchanged stills) and prepare `storyboard/index.html` |
| `shotbook frames` | Save full-size stills without rendering: exact times (`--at 1.2,8.4`), a contact sheet (`--every 1`), or the `cover` from `shots.json` (`--cover`) |
| `shotbook render` | Encode final MP4 via HyperFrames (`--quality`, `--gpu`, `--ass-captions`) into the next numbered file, such as `renders/<name>_v02.mp4` |
| `shotbook check [file]` | Verify `-14 LUFS` loudness, `<= -1 dBTP` peak, `>= 0.35 s` SFX gaps, large flashes, and sampled video frames. `--voice` also transcribes the video, lists words that don't match the script, and measures the voice against sound effects |
| `shotbook pace [file]` | Score movement against `calm`, `standard`, or `punchy` and list weak moments with the words spoken there |
| `shotbook skill [--off]` | Install or remove [skills/shotbook/](skills/shotbook/SKILL.md) for Claude Code, Codex, Cursor, Gemini CLI, OpenCode, and `~/.agents/skills` |
| `shotbook mcp` | *(Phase 2)* Local stdio MCP server for structured agent video editing |

## Example project structure

```text
my-first-video/
├── shotbook.json                # aspect ratio (16:9, 9:16, 1:1), fps, music & tts config
├── script.txt                   # spoken script (used by shotbook tts)
├── brand/
│   ├── design.json              # colors, fonts, caption, audio & pace tokens
│   └── design.md                # optional brand notes & dated rules
├── audio/
│   ├── voice.mp3                # creator voiceover (or Edge TTS draft)
│   ├── words.json               # word timings from Edge TTS or transcribe
│   ├── voice_tight.wav          # tightened & normalized voiceover
│   ├── words_tight.json         # remapped transcript used by build
│   ├── captions.srt             # generated SubRip subtitles
│   └── captions.ass             # brand-styled ASS captions
├── assets/                      # screenshots, recordings, and broll/stock_manifest.json
├── scenes/                      # code for `custom` scenes (optional)
├── sfx/                         # .wav sound effects + optional manifest.json
├── shots.json                   # declarative beats anchored with exact `at` phrases
├── project/                     # compiled HyperFrames HTML scenes & shotbook-build.json
├── storyboard/
│   ├── index.html               # sandboxed scene preview grid
│   └── scene-*.png              # still frame per scene
└── renders/
    └── my-first-video_v01.mp4   # rendered videos, numbered from _v01
```

## Architecture

Shotbook keeps orchestration and deterministic scene/audio logic in TypeScript, delegating Python-native speech/media tasks behind JSON stdio adapters:

```text
                 Creator / AI Agent
                        |
                        v
                 Shotbook CLI (cli/)
                  TypeScript on Bun
                        |
             +----------+----------+
             |                     |
             v                     v
       Media Worker           Shotbook Engine
        (worker/)               (engine/)
    Python 3.10+ stdio      TypeScript modules
    - faster-whisper        - sequential word aligner
    - edge-tts / BYOK TTS   - 20 HTML/CSS scene builders
    - ffmpeg tighten        - WAV PCM SFX peak alignment
    - stock (Pexels/Wiki)   - ebur128 audio & sampled frame audit
                                   |
             +---------------------+---------------------+
             |                                           |
             v                                           v
        HyperFrames                                    FFmpeg
  storyboard stills & MP4                   ebur128 audio & frame check
```

| Package / Folder | Responsibility |
| --- | --- |
| `cli/` | Command parsing, environment diagnostics (`doctor`), project loading, JSON/human output |
| `shared/` | Node-safe TypeScript schemas for scenes, `BrandDesign`, transcripts, and CLI errors |
| `engine/` | Word-cue aligner, 20-kind HTML/CSS scene compiler, WCAG brand/asset checker, SRT/ASS & live captions, WAV PCM/audio & frame verifier |
| `worker/` | Python adapters for `faster-whisper`, `edge-tts` / custom HTTP TTS, FFmpeg pause tightening, and SSRF-safe stock search |
| `starters/` | Zero-edit sample projects (`saas-demo`, `short-reel`, `story-reel`, `explainer`) |
| `skills/shotbook/` | Modular agent skill (`SKILL.md` + 6 workflow guides in `references/`) installed via `shotbook skill` |
| `plugins/shotbook/` | Claude Code plugin (manifest, icon, and a synced copy of the skill) listed by `.claude-plugin/marketplace.json` |

For detailed flows and design rationale, see [docs/architecture.md](docs/architecture.md).

## Development

```bash
bun test              # TypeScript unit, alignment, audio PCM, and CLI tests
bun run typecheck     # TypeScript check across shared/, engine/, and cli/
bun run lint          # Biome lint and format check
bun run build         # Build CLI bundle (cli/dist/shotbook.mjs)
```

For Python media worker tests:

```bash
pytest worker/
```

## Roadmap

| Phase | Focus | Status |
| --- | --- | --- |
| Phase 1 | Local CLI, 20 scene kinds, brand/asset checker, word aligner, captions, storyboard, HyperFrames render, `ebur128`/PCM + frame audit, CI, agent skill | Implemented (`v0.1.x` pre-release) |
| Phase 2 | Local `127.0.0.1` storyboard dashboard, `shotbook mcp`, multi-aspect export presets, procedural SFX pack generator (`shotbook sfx init`), additional BYOK TTS adapters | Planned |
| Phase 3 | Cloud rendering API, managed AI credits, shareable storyboard review links | Planned |
| Phase 4 | Webhooks, GitHub Actions, vertical scene packs, community plugins | Planned |

See [docs/roadmap.md](docs/roadmap.md) for delivery gates and success metrics.

## Documentation

| Document | Description |
| --- | --- |
| [Docs Index](docs/README.md) | Overview of all Shotbook docs |
| [Mission](docs/mission.md) | Why Shotbook exists, who it serves first, and what stays free |
| [Principles](docs/principles.md) | Product rules: storyboard first, exact words, verified audio |
| [DX Principles](docs/dx-principles.md) | Creator and contributor engineering standards |
| [Tech Stack](docs/tech-stack.md) | Technology choices and external dependencies |
| [Architecture](docs/architecture.md) | System boundaries and execution flows |
| [Roadmap](docs/roadmap.md) | Phases 1–4, milestones, and business model |
| [Decisions](docs/decisions.md) | Architecture decision log |
| [Writing Style](docs/writing-style.md) | CLI copy, error messages, and documentation tone |
| [Agent Skill](skills/shotbook/SKILL.md) | Agent workflow skill installed by `shotbook skill` |
| [AGENTS.md](AGENTS.md) | Repository guide for AI coding agents and contributors |
| [Contributing](CONTRIBUTING.md) | Setup, clean-room authoring rules, and PR checklist |
| [Security](SECURITY.md) | Private vulnerability reporting |
| [Changelog](CHANGELOG.md) | Release history |

## License

Copyright © 2026 [Sagar](https://github.com/HustleBuddy).

Shotbook is original software built from scratch and released under the [MIT License](LICENSE). See [NOTICE](NOTICE) for external open-source tools invoked in the user's environment.
