---
name: shotbook
description: >-
  Edit videos in code from your voiceover or script with Shotbook (`shotbook`
  CLI): discover creator & brand resources (website URL, local repo/assets,
  YouTube handle, Instagram ID), lock brand tokens and voice guidelines,
  plan word-anchored scenes, review storyboards, render with HyperFrames, and
  verify loudness, peaks, motion, and rendered frames.
---

# Shotbook — Edit Videos in Code

Give Shotbook your voiceover (or script), brand resources, and `shots.json`. It handles word alignment, storyboard stills, HyperFrames rendering, and deterministic loudness/peak verification.

## First: Read existing context before asking

Before asking questions or starting a new edit, inspect what already exists in the current workspace or project folder:

1. Check `brand/design.json`, `brand/design.md`, and `brand/about_me/` (`who_i_am.md`, `how_you_work.md`, `voice.md`, `competitors.md`).
2. Run `shotbook assets --json` (and inspect `assets/README.md` if present) before selecting or generating screenshots, logos, or mascots. If `assets/README.md` contains non-Shotbook kit terms (`edit_kit`, `shots.py`), translate or refresh it with `shotbook assets --update-readme --json`.
3. Check for mismatched starter placeholder files (`script.txt`, `shots.json`, `audio/words.json`) when setting up a brand inside an existing folder — never leave generic `"Stop fighting timeline editors"` starter copy mixed into a brand setup without warning or replacing it.
4. If inside an app or product repo without `brand/design.json`, check `DESIGN.md` / `design.md` (design-system specs often list exact colors, fonts, and light vs dark surfaces), `package.json`, `tailwind.config.*`, CSS token files (`globals.css`, `theme.css`), `README.md`, and `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` first so you never re-ask answers the repo already holds.

## New user & brand resource intake

If `brand/design.json` or `brand/about_me/` is missing (or the user wants to set up/refresh their brand):

### 1. Ask for the creator's brand resources upfront

Do not guess brand colors, tone, or positioning when the creator already has live channels or files. Ask clearly (with compact options, best guess first) which resources to inspect (skip anything the prompt already supplied):

- **Website URL** — extract product positioning, hero copy, light/dark CSS tokens, web fonts, JSON-LD `sameAs` & footer social links, pricing/competitor comparisons, logo, and screenshots.
- **Local folder / UI codebase / references** — inspect `tailwind.config.*`, CSS variables, existing brand docs, logo files (`dark` vs `light`), product screenshots, or past video scripts.
- **YouTube handle** (`@handle` or channel URL) — study long-form voice, hook cadence, thumbnail style, and audience level.
- **Instagram ID** (`@handle` or profile URL) — study short-form Reels framing, spoken rhythm, cover styling, and bio positioning.
- **Fast fallbacks** — *"Build a fresh brand in 4 quick visual questions"* or *"Use starter defaults (`Neutral Default`)"*.

Record every provided or website-discovered handle/path/URL in `brand/design.json` under `sources` (`website`, `localRefs`, `youtube`, `instagram`, `references`), along with `theme` (`dark` | `light`), `logos` (`dark`, `light`, `icon`), `colors.onAccent`, and `captions.byAspect`.

### 2. Initialize project folder

If there is no Shotbook project folder yet:

```bash
shotbook init <starter> <dir> --json
```

If setting up a brand or workspace inside an existing folder that already contains `assets/` (without needing placeholder starter `script.txt` / `shots.json`), pass `--brand-only`:

```bash
shotbook init --brand-only <dir> --json
```

Starters:
- `saas-demo` — 16:9 software / product walkthrough
- `short-reel` — 9:16 vertical short / reel with one voice
- `story-reel` — 9:16 story with drawn people, several voices, sounds, and a cover (`references/story-reel.md`)
- `explainer` — narrative / educational explainer

## Reference guides (read only what the step needs)

| When you need to... | Read |
| --- | --- |
| Build or refresh creator bio, goals, audience, and writing voice (`brand/about_me/`) | [references/creator-interview.md](references/creator-interview.md) |
| Extract colors/fonts/contrast from website, local repo, YouTube, or Instagram & save `brand/design.json` + `brand/design.md` | [references/brand-onboarding.md](references/brand-onboarding.md) |
| Structure a tight script, plan `line -> visual -> sound` beats, record/TTS audio, transcribe, and check gaps/WPM | [references/script-and-audio.md](references/script-and-audio.md) |
| Make a story reel: plan the hook, question, twist, and saved card, then use several voices, drawn people, and captions that differ from the speech | [references/story-reel.md](references/story-reel.md) |
| Write `shots.json` across the 20 Shotbook scene kinds, draw `custom` scenes in code, fetch `shotbook stock`, set sections, motion, and kinetic captions, and align SFX peaks | [references/scene-catalog.md](references/scene-catalog.md) |
| Run `build`, inspect `storyboard` stills and exact `frames`, draw the cover, `render`, verify audio (`check`), score motion (`pace`), inspect frames, and save dated brand rules | [references/render-qc.md](references/render-qc.md) |

## End-to-end editing workflow

Always pass `--json` when running `shotbook` CLI commands programmatically so stdout returns `{ "ok": true, "data": ... }` or structured `{ "ok": false, "error": { "code", "message", "hint" } }`.

1. **Preflight:**
   - Shotbook needs its CLI (Node.js 22+). If `shotbook --version` fails, stop and ask the user to install it themselves with `npm i -g shotbook`; don't install or run packages on their behalf.
   - Don't update Shotbook on your own. If `shotbook doctor` reports an outdated CLI or skill, tell the user and let them run `npm i -g shotbook@latest` and `shotbook skill` when they choose.
   - Run `shotbook doctor --json` — inspect installed `ffmpeg`, `hyperframes`, `python`, `faster-whisper`, `edge-tts`, `shotbook-build`, and `shotbook-skill` sync. Never stop early on optional tools.
2. **Brand & voice ready:** Inspect `assets/` (`shotbook assets --json`), load or create `brand/design.json`, `brand/design.md`, and `brand/about_me/` (`references/brand-onboarding.md` + `references/creator-interview.md`), then run `shotbook brand preview --json` (which also validates contrast, bounds, logos, and assets).
3. **Voiceover first (or optional TTS):**
   - Ask whether the creator already has `audio/voice.mp3` / `.wav` or wants to record their script first.
   - Only if they ask for generated narration: default to free zero-key `edge` TTS (`shotbook tts script.txt --provider edge --json`, with a `--voice` matching the script's language and accent), which writes both `audio/voice.mp3` and script-exact `audio/words.json` natively via `WordBoundary` (skip `shotbook transcribe` for Edge TTS!). For `--provider sarvam` or `custom`, run `shotbook transcribe` afterward.
   - Several speakers, or captions in another language than the voice: write `story.json` and run `shotbook tts story.json --json` instead (`references/story-reel.md`).
4. **Transcribe (if recorded/custom) & tighten:**
   - Recorded or custom TTS audio only: `shotbook transcribe audio/voice.mp3 --json` -> `audio/words.json`. Pass `--language <code>` (e.g. `en`, `hi`) whenever narration is not plain English; for mixed-language scripts such as Hinglish, follow `references/script-and-audio.md` §3a before writing any `at` phrase.
   - `shotbook tighten --json` -> trims long silences (`audio/voice_tight.wav` + `audio/words_tight.json`) and returns `summary` (`wpm`, `tailGapSec`, `largeGaps`) directly so you can audit gaps (`> 4 s` internal / `> 5 s` tail) without extra shell scripts.
   - Filmed themselves speaking? Pass the video to both commands (`assets/take.mp4`). `tighten` then also writes `assets/take_tight.mp4`, with its picture cut to match. Show it with `syncToVoice`, `punchIn`, and `pip` ("Talking-head footage" in `references/scene-catalog.md`).
   - Optional external subtitles (`audio/captions.srt` / `.ass` for YouTube upload): `shotbook captions --json` (not required before `build`, since `build` reads `words_tight.json` directly).
5. **Gather assets & write `shots.json`:**
   - Check `assets/README.md` first — use real product screenshots and brand graphics wherever the script discusses the creator's product.
   - Before asking the creator to screen-record their product, check whether it hides itself from capture (overlays, password managers, DRM players, or Electron apps calling `setContentProtection`). Those windows record as blank or black; see "Recording the creator's own product" in `references/scene-catalog.md`.
   - Fetch B-roll cleanly via `shotbook stock "<query>" --orientation landscape --json` (`Pexels -> Wikimedia Commons -> AI prompt handoff` when exit code is `2`, recorded in `assets/stock_manifest.json`).
   - Pick the energy: set `pace.profile` in `brand/design.json` (`punchy` for reels and shorts, `standard` for product videos, `calm` for tutorials). Without one, scenes hold still. For 9:16, also consider `sections` and `captions.mode: "kinetic"`.
   - Author `shots.json` anchoring every scene with exact sequential `at` phrases (`references/scene-catalog.md`).
6. **Build, Lint & Storyboard Gate (before rendering):**
   - `shotbook build --json` (check returned `warnings` for long holds, missing media, or transcript gaps, and `sceneIssues` for custom scenes that crash, flicker, or cut off text; run `shotbook lint --json` anytime to validate `shots.json` without rebuilding).
   - `shotbook storyboard --json` (incremental cache skips unchanged stills; pass `--force` to re-snapshot all).
   - Visually inspect generated storyboard stills (`storyboard/contact-sheet.jpg` / `storyboard/scene-*.png`) and fix layout, contrast, or pacing issues before spending render time.
7. **Render & Verify Audio + Frames (`references/render-qc.md`):**
   - `shotbook render --json` (use a generous command timeout >= 120s instead of short polling loops; optional `--quality draft` for quick motion checks or `--ass-captions` for FFmpeg subtitle burn-in).
   - `shotbook check --json --save-frames` — verifies integrated loudness (`-14 ± 1 LUFS`), true peak (`<= -1 dBTP`), SFX spacing (`>= 0.35 s`), speech-vs-music headroom, and sampled output frames into `renders/qc/`. Add `--voice` for generated voices: it lists words that don't match the script and lines crowded by sound effects.
   - `shotbook pace --json` — scores movement against the profile and lists `weakMoments` with a fix for each. Fix those in `shots.json`, then render again.
   - Visually inspect key `renders/qc/` frames directly.

## Guardrails

- **Own voice first:** Never force synthetic TTS if the user wants to record or already supplied `audio/voice.*`.
- **Exact spoken words:** Every `at` phrase and on-screen quote matches the script/transcript verbatim — never silently paraphrase creator copy. In a story, on-screen text matches the `caption` the creator approved.
- **No guessing:** When brand handles, local paths, voice choice, or missing recordings are ambiguous, ask crisp option questions.
- **No leaked secrets:** Never print, log, or commit API keys. Optional keys stay in the user's own `.env` and are read only by the local CLI.
- **Verify before claiming ready:** Never report audio levels without `shotbook check --json` or visual polish without checking storyboard and rendered frames.
- **Dated brand rules:** Append every locked visual or audio rule from creator feedback to `brand/design.md` with today's date (`YYYY-MM-DD`).
