---
name: shotbook
description: Edit videos in code from scratch with the Shotbook CLI (`shotbook`): check system tools, start from a creator's voiceover or script (with optional Edge TTS or pluggable TTS providers), source licensed stock/SFX, compile word-anchored scenes into HyperFrames compositions, review storyboards, render MP4s, and verify audio loudness and peak alignment. Use whenever the user asks to create, edit, storyboard, render, or check a video with Shotbook.
---

# Shotbook

Shotbook turns a creator's voiceover (or script) and raw assets into a storyboard, then a verified MP4, edited in code. Every scene anchors to exact spoken words (`words_tight.json`), renders via HyperFrames, and passes Shotbook's built-in loudness and WAV peak-alignment checks.

## Before you start

1. **Never assume the user knows Shotbook commands.** Translate plain-English requests (*"make me a 30s demo video"*, *"I'm new here"*) into the CLI steps below.
2. Check the CLI and system tools first:
   ```bash
   shotbook doctor --json
   ```
   If `ffmpeg`, `hyperframes`, `faster-whisper`, or optional `edge-tts` are missing, tell the user the exact install fix from `error.hint` / `missing[]` — don't guess or fail silently.
3. Add `--json` to commands when scripting so output is one parseable JSON object (`{ "ok": true, ... }` or `{ "ok": false, "error": { "code", "message", "hint" } }`).

## New user & brand onboarding

If there is no project folder yet, or `brand/design.json` / `brand/design.md` is missing:

1. **Pick a starter & initialize:** Ask what kind of video they're making and run `shotbook init <starter> <dir> --json`:
   - `saas-demo` — 16:9 software/product demo
   - `short-reel` — 9:16 vertical short / reel
   - `explainer` — narrative / educational walkthrough
2. **Onboard or create their brand (`brand/design.json` + `brand/design.md`):**
   Offer three fast paths:
   - **Use existing brand:** Read any existing `brand/design.json`, `brand/about_me/`, CSS/design tokens, or style notes they provide and map them into `brand/design.json` (`name`, `colors` [`background`, `surface`, `border`, `text`, `muted`, `accent`, `secondaryAccent`, `positive`, `danger`], `fonts` [`display`, `body`, `mono`], `captions`, `audio`, `pace`) and `brand/design.md`.
   - **Create a new brand:** Ask 3–4 short questions in one turn (1. Brand/product name & tone, 2. Dark or light background + primary accent color, 3. Font style or clean default, 4. Aspect ratio `16:9` / `9:16` / `1:1`) and generate `brand/design.json` + `brand/design.md`.
   - **Use starter defaults:** Keep the starter's neutral `brand/design.json` and move straight to the video.
3. If `assets/README.md` is present, read it before picking or generating product visuals.

## Core workflow (automatic up to storyboard review)

Once the project and brand are ready, run steps 1–5 automatically and pause at step 5 for visual approval before rendering the final MP4:

1. **Initialize project** (if new): `shotbook init [starter] <dir>`
2. **Get the voiceover (creator voice first)**:
   - **Ask for the user's own voiceover recording (`audio/voice.mp3` / `.wav`) or script first.**
   - If the user has a script but no recording yet, offer two options:
     1. Free zero-key **Edge TTS**: `shotbook tts script.txt --provider edge --out audio/voice.mp3 --json`
     2. An optional user-configured BYOK HTTP TTS adapter (`--provider custom` with `SHOTBOOK_TTS_URL` and `TTS_API_KEY` in environment/`.env`)
   - Time words: `shotbook transcribe audio/voice.mp3 --json` -> `audio/words.json`
   - Trim dead air & normalize: `shotbook tighten audio/voice.mp3 --json` -> `audio/voice_tight.wav` + `audio/words_tight.json`
3. **Gather & verify media**:
   - Never fabricate screenshots or scrape unlicensed media.
   - Fetch stock visuals with `shotbook stock "<query>" --out <video>/assets/broll --json` (Pexels -> Wikimedia Commons CC0/PD/CC-BY -> structured AI prompt handoff).
   - Keep provenance in `stock_manifest.json` and `sfx/manifest.json`.
4. **Write declarative scenes (`shots.json`)**:
   - Anchor every scene with `at: "<exact words>"` copied verbatim from `words_tight.json`.
   - Keep on-screen text exact to what the creator says — never paraphrase.
   - Use one SFX at a time (`>= 0.35 s` apart); transition effects (`whoosh`, `riser`, `swell`) default to `align: "peak"` so Shotbook aligns their WAV energy peak to the spoken beat.
   - Keep full-screen b-roll (`broll`) clean with zero overlapping text.
5. **Compile & review storyboard FIRST**:
   - `shotbook build --json`
   - `shotbook storyboard --json`
   - Inspect generated stills (`storyboard/` and `storyboard/index.html`) with the user before rendering full video. Fix overflow, overlaps, wrong crops, or mistimed highlights now.
6. **Render & verify**:
   - `shotbook render --json`
   - `shotbook check --json`
   - Never claim audio sounds balanced or clean unless `shotbook check` passes (`-14 LUFS ±1`, `<= -1 dBTP` true peak, `>= 0.35 s` SFX spacing, and speech headroom above music).

## Commands

| Command | What it does |
| --- | --- |
| `shotbook doctor` | Verify FFmpeg, HyperFrames, Whisper, and optional TTS tools |
| `shotbook init [starter]` | Create a project from a starter (`saas-demo`, `short-reel`, `explainer`) |
| `shotbook tts <script>` | Generate optional voiceover via Edge TTS (free) or BYOK TTS provider |
| `shotbook transcribe <audio>` | Produce word-level timestamps (`words.json`) |
| `shotbook tighten <audio>` | Trim long pauses/breaths, normalize speech, remap timings |
| `shotbook stock "<query>"` | Fetch license-safe B-roll/stills with manifest logging |
| `shotbook build` | Match scenes to `words_tight.json` and emit HyperFrames scenes |
| `shotbook storyboard` | Render one PNG still per scene for fast review |
| `shotbook render` | Render final MP4 via HyperFrames + FFmpeg |
| `shotbook check` | Run built-in audio (`ebur128` + SFX gaps) and frame checks |
| `shotbook skill` | Install or update this skill across local coding agents |
| `shotbook mcp` | *(Phase 2)* Run a local stdio MCP server for Shotbook |

## Scene catalog (Phase 1 core)

- **Typography & Narrative**: `headline`, `callout`, `comparison`, `chapter`, `list`
- **Data & Diagrams**: `barchart`, `gauge`, `progress`, `flow`, `graph`
- **Media & Product UI**: `screen` (with optional focus `highlight` box), `broll` (clean full-bleed footage, no overlaid text), `split`, `clip`, `placeholder`
- **Simulated UI**: `terminal`, `code`, `chat`, `browser`

## Guardrails

- **Own voice first**: Never force synthetic TTS if the user wants to record or already provided `audio/voice.*`.
- **Exact words**: On-screen text and `at` anchors come verbatim from the script/transcript.
- **Ask when unclear**: If brand rules, voice preference, or missing recordings are ambiguous, ask concise option questions instead of guessing.
- **No leaked secrets**: Never echo `.env` API keys (`PEXELS_API_KEY`, `TTS_API_KEY`, etc.) into logs, files, or prompts.
- **Update dated rules**: When the creator locks a new visual or audio rule, record it in `brand/design.md` with today's date so future videos follow it automatically.
