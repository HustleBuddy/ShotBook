# Decisions

This doc records choices that are hard to undo or that contributors will ask "why?" about. To change a decision, add a new entry that supersedes the old one — don't rewrite history.

### Entry template

```md
### D-000: Title
- **Status:** Proposed | Decided | Replaced by D-xxx
- **Date:** YYYY-MM-DD
- **Decision:** One sentence.
- **Why:** One to three sentences.
- **Trade-off:** What we give up.
```

---

## Decided

### D-001: MIT License, 100% original code from scratch
- **Status:** Decided
- **Date:** 2026-11-28
- **Decision:** Shotbook is authored completely from scratch under the MIT License (`LICENSE`, Copyright `Sagar`), invoking external user-installed tools (`HyperFrames`, `FFmpeg`, `faster-whisper`, optional `edge-tts`) strictly as separate subprocess boundaries listed in `NOTICE`.
- **Why:** Building every schema, scene template, word aligner, and audio analyzer cleanly from scratch eliminates third-party code entanglement and copyright ambiguity while keeping the ecosystem friendly for solo creators, agencies, and contributors. Monetization relies on hosted cloud rendering, bundled AI credits, team collaboration, and pro packs rather than restrictive licensing.
- **Trade-off:** We write and maintain our own audio analysis, procedural SFX synthesis, and scene templates rather than wrapping existing video-editing kits.

### D-002: TypeScript + Bun CLI orchestrating a thin media worker
- **Status:** Decided
- **Date:** 2026-11-28
- **Decision:** Build the Shotbook CLI, scene schemas, compiler, and WAV PCM audio verifier in TypeScript (running on Bun and compiled via `bun build --compile`), delegating local Whisper transcription, FFmpeg tightening, optional TTS, and stock API calls to clean JSON/stdio adapters in `worker/`.
- **Why:** HTML/CSS/GSAP composition generation, WAV PCM math, and standalone binary distribution shine in TypeScript + Bun, while `faster-whisper` and `edge-tts` run cleanly in a thin Python adapter. Keeping a strict JSON boundary lets us replace or run adapters remotely in the cloud later without rewriting the compiler.
- **Trade-off:** Full local transcription/Edge TTS features require Python 3.10+ and FFmpeg on the user's machine (mitigated by `shotbook doctor` and future cloud mode).

### D-003: Render through HyperFrames (Apache 2.0)
- **Status:** Decided
- **Date:** 2026-11-28
- **Decision:** Shotbook compiles its own declarative scenes (`shots.json`) into clean HTML/CSS/GSAP compositions rendered by HyperFrames rather than writing a custom Chromium frame capturer in Phase 1 or binding to proprietary-licensed React renderers.
- **Why:** HyperFrames is Apache 2.0 with zero seat or commercial render fees, and AI coding agents naturally write clean HTML/CSS/SVG layouts.
- **Trade-off:** Users need Node/Chromium available for local HyperFrames renders, and complex 3D WebGL shaders require care during headless capture.

### D-004: Anchor scenes on exact spoken words
- **Status:** Decided
- **Date:** 2026-11-28
- **Decision:** Every scene requires an `at` phrase matched sequentially against `words_tight.json` (or `words.json`), and on-screen copy uses the creator's exact script words rather than AI paraphrases.
- **Why:** Hardcoding timestamps breaks whenever a pause is tightened or a sentence is re-recorded; anchoring on spoken words keeps visuals and cuts locked to speech automatically while preserving the creator's authentic voice.
- **Trade-off:** Changing a spoken line requires updating its `at` anchor in `shots.json`, and compilation fails fast if the exact phrase isn't found.

### D-005: Storyboard stills before full render
- **Status:** Decided
- **Date:** 2026-11-28
- **Decision:** Shotbook treats `shotbook storyboard` (one PNG still per scene plus `storyboard/index.html`) as a first-class gate before `shotbook render`.
- **Why:** Layout bugs, cropped screenshots, overflowing text, and mismatched b-roll are cheap to catch in 15 stills and expensive to re-render across multi-minute MP4s.
- **Trade-off:** Adds one review step in the default workflow (can be skipped explicitly via flags in automated pipelines).

### D-006: Built-in PCM peak alignment and FFmpeg loudness verification
- **Status:** Decided
- **Date:** 2026-11-28
- **Decision:** Shotbook builds its own lightweight WAV PCM envelope/peak analyzer (written from scratch in `engine/`) and pairs it with FFmpeg `ebur128` filtering so transition SFX (`whoosh`, `riser`, `swell`) align by energy peak, SFX gaps stay `>= 0.35 s`, and `shotbook check` enforces `-14 LUFS` / `<= -1 dBTP` targets.
- **Why:** Coding agents cannot listen to rendered audio on their own, and relying on external Python ML critique packages adds heavy PyTorch downloads and third-party coupling. Pure WAV PCM peak math plus FFmpeg `ebur128` is zero-dependency, fast, deterministic, and 100% owned by Shotbook.
- **Trade-off:** Does not run neural audio-captioning models in Phase 1; focuses on deterministic loudness, peak clipping, SFX spacing, and speech-to-music headroom checks.

### D-007: One agent skill (`skills/shotbook/SKILL.md`), installed by the CLI
- **Status:** Replaced by D-011
- **Date:** 2026-11-28
- **Decision:** Maintain a single authoritative `skills/shotbook/SKILL.md` in the repo, installed into installed coding agents (Claude Code, Codex, Antigravity, Cursor) via `shotbook skill`.
- **Why:** Maintaining duplicate skill copies across `.agents/skills/` and `.claude/skills/` causes drift; a single source installed by the CLI stays synced to the CLI version.
- **Trade-off:** Users who don't use the installer yet must reference `skills/shotbook/SKILL.md` directly or run `npx skills add HustleBuddy/ShotBook`.

### D-008: Strict `--json` CLI contract for agents
- **Status:** Decided
- **Date:** 2026-11-28
- **Decision:** Every `shotbook` command accepts `--json`, emitting exactly one JSON object (`{ "ok": true, ... }` or `{ "ok": false, "error": { "code", "message", "hint" } }`) with zero decorative output on stdout.
- **Why:** Reliable agent automation requires parseable structured responses and actionable error hints without scraping ANSI colors or progress spinners.
- **Trade-off:** Interactive prompts must fail clearly or respect non-interactive defaults when `--json` is passed.

### D-009: Keep user brands, keys, and videos out of the Shotbook repo
- **Status:** Decided
- **Date:** 2026-11-28
- **Decision:** Shotbook source lives separately from creator workspaces; `brand/`, personal `assets/`, `.env`, `sfx/`, and `videos/` never enter the Shotbook repository except synthetic minimal fixtures in `starters/`.
- **Why:** Mixing personal client/company brands into the engine repo leaks private assets and breaks open-source clean installs.
- **Trade-off:** Local testing relies on synthetic `starters/` fixtures rather than real creator footage.

### D-010: Voice-first workflow with free Edge TTS default and pluggable TTS providers
- **Status:** Decided
- **Date:** 2026-11-28
- **Decision:** Shotbook always asks for the creator's own voiceover recording (`audio/voice.*`) or script first; when synthetic narration is requested, `shotbook tts` defaults to free zero-key **Edge TTS** and supports optional BYOK external providers through a generic `TtsProvider` interface.
- **Why:** Creators shouldn't need a paid TTS account just to test or edit a video, and Shotbook must stay vendor-neutral rather than baking in any single paid speech API.
- **Trade-off:** Edge TTS requires an internet connection and optional `edge-tts` package; higher-tier voice cloning or regional studio voices require user-configured BYOK providers (or future Shotbook Cloud credits).

### D-011: Modular skill references inside `skills/shotbook/` with brand-resource intake
- **Status:** Decided
- **Date:** 2026-11-28
- **Decision:** Keep one primary install target (`skills/shotbook/SKILL.md`), split detailed workflows into modular `skills/shotbook/references/*.md` files (`creator-interview`, `brand-onboarding`, `script-and-audio`, `scene-catalog`, `render-qc`), and update `shotbook skill` to recursively mirror the entire `skills/shotbook/` folder while adding optional `BrandDesign.sources` metadata (`website`, `localRefs`, `youtube`, `instagram`, `references`).
- **Why:** Keeping detailed interviews, contrast checks, 20 scene definitions, and QC checklists in separate `references/` files keeps initial skill context compact while giving agents deep guidance on demand and capturing creator website/repo/YouTube/Instagram sources upfront.
- **Trade-off:** `shotbook skill` replaces the target `shotbook/` skill directory cleanly on install/upgrade instead of writing only a single `SKILL.md` file.

### D-012: Deterministic brand contrast, preview, asset scanning, and aspect-aware captions
- **Status:** Decided
- **Date:** 2026-11-29
- **Decision:** Add built-in `shotbook brand` (`check`, `preview`, `init`) and `shotbook assets` commands, extend `BrandDesign` with `theme`, `colors.onAccent`, `logos`, `assetsCatalog`, and `captions.byAspect`, add the `endcard` scene kind, and allow staging safe sibling `../assets/` paths into `project/media/shared-assets/`.
- **Why:** Relying on coding agents to hand-calculate WCAG contrast ratios, hand-write `brand/preview.html`, or guess image specs caused inaccurate contrast claims, cropped/occluded preview screenshots, and `9:16` caption drift when reusing a `16:9` brand file.
- **Trade-off:** `BrandDesign` gains optional fields while preserving full backward compatibility for existing `brand/design.json` files.

### D-013: A layer stack with motion that projects opt into
- **Status:** Decided
- **Date:** 2026-12-22
- **Decision:** Compile the backdrop, scenes, section labels, wipes, and captions as separate layers. Describe motion as data (`MotionStep`) that one function prints as a GSAP timeline. Turn both on only when `brand.pace.profile` or `sections` is set.
- **Why:** Scenes that own their background can't keep a label, texture, or caption moving across a cut, and that made renders feel like slides. Planning motion as data also lets `lint` find quiet stretches before a render.
- **Trade-off:** Two motion paths exist until the original one is retired. Older projects keep their look, but don't get the new motion until they set a profile.

### D-014: Score motion against a profile, as advice
- **Status:** Decided, thresholds provisional
- **Date:** 2026-12-22
- **Decision:** `shotbook pace` measures frame-to-frame brightness change and compares it with `calm`, `standard`, or `punchy` targets. `shotbook check` shows the score without failing on it. Only the flash limit (more than 3 large flashes in one second) fails a check.
- **Why:** "Feels flat" needs a number an agent can act on, and one bar for every video would push tutorials to reel speed. Flashing is a safety limit, so it isn't optional.
- **Trade-off:** The score measures movement, not quality, and doesn't predict views. The targets come from Shotbook's own renders and one reference reel. They still need checking against at least five videos ranked by a person.

### D-015: Story files with one voice per speaker and a clip cache
- **Status:** Decided
- **Date:** 2026-12-23
- **Decision:** `story.json` holds lines with an id, a speaker, and parts, where each part has its own spoken text and caption. `shotbook tts story.json` writes the same `voice_tight.wav` and `words_tight.json` other projects use, plus line timings. Sarvam joins Edge as a built-in provider, always optional. On-screen text in a story matches the caption the creator wrote, not the spoken words.
- **Why:** Multilingual reels often speak one language and caption another, and dialogue needs more than one voice. Writing the usual files means every later command works unchanged. The cache stops a one-word fix from paying for the whole script again.
- **Trade-off:** Providers without word timings need a guess for where parts start, corrected by hand with `starts`. The exact-words rule now has one exception, which the creator approves by writing the caption.

### D-016: Custom scenes are plain canvas code, checked in a real browser
- **Status:** Decided
- **Date:** 2026-12-23
- **Decision:** `"kind": "custom"` loads a JavaScript file from the project's `scenes/` folder and calls `draw(t, api)`, where `t` is seconds in the whole video. `shotbook build` draws each one in HyperFrames' browser and reports crashes, frames that aren't repeatable, and text that is cut off or under Instagram's buttons.
- **Why:** No list of built-in kinds covers every story, and a pure function of time is the one thing that renders the same in any order on any number of workers. HyperFrames can't see text inside a canvas and reports a crashed scene as fine, so Shotbook has to look for itself.
- **Trade-off:** Custom scenes don't get Shotbook's entrances, pushes, or exits. The check only knows about text drawn directly on the canvas, and adds about two seconds to a build that has custom scenes.

### D-017: The character kit is project code, not an engine feature
- **Status:** Decided
- **Date:** 2026-12-23
- **Decision:** People and props live in `scenes/kit.js`, which `shotbook init story-reel` copies into the project. The engine only gives them line times, voice loudness, and fixed random numbers.
- **Why:** Characters are part of a creator's look, so they have to be easy to change. A schema for faces, hair, and props would grow forever and still make every reel look like Shotbook's.
- **Trade-off:** Projects keep the kit they started with, so later fixes to it don't reach them.

---

## Open questions

| Question | Options | Decides |
| --- | --- | --- |
| Primary shot input format | Declarative `shots.json` + optional TypeScript builder `shots.ts` | Phase 1 compiler parser |
| Python worker bootstrap | User-installed Python/`uv` vs auto-managed venv in `~/.shotbook` | Phase 1 install friction |
| First paid wedge | Pro Scene Packs + Done-for-You vs Cloud Render API | Day 61-90 monetization |
| Primary launch starter | `saas-demo` vs `short-reel` | Launch marketing & `starters/` |
