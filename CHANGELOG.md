# Changelog

All notable changes to Shotbook are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `shotbook tighten assets/take.mp4` cuts pauses out of a video's picture and sound at the same points, into `assets/take_tight.mp4`. Cuts land on whole frames, so lips stay in step. Rotated, uneven frame rate, and HDR phone videos work too.
- `syncToVoice` plays that take in step with the voiceover, in any scene that shows video. `lint` warns when its length doesn't match the voiceover, or when the voice would play twice.
- `punchIn` cuts to a closer view of a video or picture on a spoken word.
- `pip` keeps a small video in a corner over any scene, and plays straight through cuts between scenes.
- Clips can start partway in with `startOffsetSec`, and play their own sound with `clipVolume`. Both work in `clip`, `broll`, `screen`, and `browser` scenes, and on each side of `split` and `comparison`.
- `shotbook lint` and `build` warn when a clip is too short for its scene, has no sound to play, or has these settings where no video is shown. Starting past the end of a clip is an error.
- Story files: `shotbook tts story.json` voices a script line by line, with one voice per speaker and captions that can differ from the speech. Unchanged lines are reused from `audio/tts-cache/`, and the command prints how many characters were sent. Scenes can start on a story `line` and `part` instead of an `at` phrase.
- Custom scenes: `"kind": "custom"` draws your own canvas code from `scenes/`, with helpers for story line times, voice-driven mouths, brand colours and fonts, and images. They work beside the built-in kinds.
- `shotbook build` draws every custom scene in a hidden browser and warns about crashes, frames that would flicker, and text cut off at the edges or under Instagram's buttons.
- A scene's `sfx` can be a list, and each sound can play on a story `line` and `part`. Give one an `id`, and custom scenes read its time with `api.cue(id)`. `shotbook lint` warns when a sound has no file.
- `shotbook sfx init` adds eight starter sound effects, made on your computer.
- `shotbook check --voice` transcribes the finished video, lists words that don't match the script, and warns when the voice is under 10 dB above the sound effects in a line.
- `shotbook frames` saves full-size stills without rendering: at exact times (`--at`), at a steady interval with contact sheets (`--every`), or a separate cover picture (`--cover`) from the new `cover` entry in `shots.json`.
- Scenes can say why they stay still with `hold`. `lint` and `pace` then allow it, and `pace` still lists it with its length.
- A `story-reel` starter: a finished 32-second reel with two drawn characters, Hindi-English speech, English captions, sounds, a cover, and sources. Its `scenes/kit.js` has people with adjustable looks, six moods, six poses, blinking, and mouths that follow the voice, plus a camera and a few props. `shotbook init story-reel` also adds the starter sounds.
- Skill: a story reel guide that covers the hook, the question, the twist, a card worth saving, one comment question, and sources for every fact.
- Sarvam voices for Indian languages, in stories and with `shotbook tts --provider sarvam` (needs your own `SARVAM_API_KEY`), plus `--model` and `--language` for `tts`.
- `shotbook pace [file]` scores how much a video moves (average motion, big moments, still time, first payoff, longest wait for a change, flashes) against a `calm`, `standard`, or `punchy` profile, and lists weak moments with the words spoken there and a suggested fix. The targets are a first calibration.
- Motion for all 20 scene kinds: words and items land as they're spoken, a slow drift keeps scenes alive, and the camera pushes in when nothing else changes. It turns on with `pace.profile` in `brand/design.json`, or with `sections`. Other projects keep their current look.
- `sections` in `shots.json` give groups of scenes a `light`, `dark`, or `accent` background, with `halftone` or `slide` wipes, an optional label, and a `counter`.
- Kinetic captions (`captions.mode: "kinetic"`) land one word at a time, at the `top` or `bottom`, with an optional second font for accent words (`fonts.accent`).
- Scene fields `strikeWords` (cross a word out) and `exit` (`rise`, `slide`, `fade`, `toss`, `cut`).
- `shotbook lint` warns about cue words nobody says in that scene, long stretches with nothing new, and 9:16 captions under app buttons.
- `shotbook check` shows the pace score, and fails on more than 3 large flashes in one second.
- `bun run check:compositions` runs `hyperframes check` on the starters and a video-scene fixture, and CI runs it too.
- `shotbook <command> --help` now prints that command's usage and flags (previously every command printed the global help).
- Skill: guidance for non-English and mixed-language narration (Hinglish and similar): pass `transcribe --language`, keep captions in one script, fix word spellings without moving timings, and pick a matching Edge TTS voice.
- Skill: warn that apps using screen-capture protection (`setContentProtection` and similar) record as blank, and how to show them instead.

### Changed

- `shotbook render` numbers each video (`_v01`, `_v02`, and so on). It used to replace `_v01` every time.
- 9:16 captions sit above the TikTok, Reels, and Shorts buttons by default (`maxBottomY` 1248, was 1480), and use a narrower column. `shotbook brand init` writes the new value.
- Starters show the new motion: `short-reel` has sections and kinetic captions, `saas-demo` has sections, and `explainer` uses the `calm` profile.
- Skill: read a project's `DESIGN.md` before asking brand questions, and map other tools' asset notes (`still=True`, `full`) to Shotbook scene kinds.

### Fixed

- `startOffsetSec` was accepted in `shots.json` but did nothing.
- Errors about scene timing and invalid options now show their fix as a separate hint, and their own error code with `--json`.
- `PRIVACY.md` lists Microsoft Edge text-to-speech, the default voice.
- Brand fonts with a number in their name, such as `Baloo 2`, work without quotes. CSS used to reject them, and text fell back to a default font.
- Numbers that Whisper splits, such as `72` and `,000`, are joined, so captions show `72,000` and cue words can match it.
- Scene videos have ids and untimed wrappers, which clears the errors `hyperframes check` reported on them.
- Videos use a new voice made after `shotbook tighten`. `tts` and `transcribe` used to leave the older tightened voice in place, and builds kept picking it. They now rename it to `audio/voice_tight.old-1.wav`, with its words, and say so.
- `shotbook transcribe` without a path reads your recording again after `tighten`, not the tightened copy of the older one. If only the tightened voice is left, it asks for the recording (`ALREADY_TIGHTENED`). Words from a tightened voice no longer replace the recording's own timings in `audio/words.json`.
- `shotbook check` explains when a video has no sound and how to add it, instead of printing FFmpeg's log. The error code is `NO_AUDIO_STREAM`.
- README quick start no longer runs `transcribe` after Edge `tts`, which already times the words.

## [0.1.1] - 2026-12-12

### Fixed

- `shotbook doctor` no longer marks Bun as required for npm installs; Bun is only checked when running from a source checkout.
- `shotbook doctor` labels the skill as "outdated" or "not installed" correctly, and its fix hints include `npx shotbook skill`.
- The `saas-demo` starter builds with zero lint warnings (its last scene is split so no scene holds longer than 3 s).
- `shotbook --help` describes `update` for both npm and source installs.

### Changed

- npm package description, keywords, and README match the Claude Code plugin (on-brand videos from your brand assets).
- READMEs lead with `npm i -g shotbook`, so the CLI's printed next steps work as shown; `npx shotbook` stays as the no-install option.
- The Claude Code plugin lives in `plugins/shotbook/` (manifest, icon, synced skill copy) so it ships only the skill; the install command is unchanged.

## [0.1.0] - 2026-12-12

First public release.

### Added

- npm distribution: the CLI publishes as `shotbook` (`npx shotbook doctor`, `npx shotbook skill`), and the repo is a Claude Code plugin marketplace (`/plugin install shotbook --marketplace HustleBuddy/ShotBook`).
- Native Edge TTS `WordBoundary` alignment (`worker/adapters/tts.py`, `worker/adapters/transcript_utils.py`) writing script-exact `audio/words.json` and pacing `summary` (`wpm`, `tailGapSec`, `largeGaps`) during `shotbook tts` without invoking `faster-whisper`.
- Pre-storyboard validation (`shotbook lint` and non-fatal `warnings` inside `shotbook build --json`) checking missing media paths, long scene holds, placeholder scenes, synthetic code cards with existing screenshots, and transcript gaps.
- Incremental `shotbook storyboard` still caching (`storyboard/.storyboard-cache.json`, `--force` override) and `shotbook render` speed/quality flags (`--quality`, `--gpu`, `--browser-gpu`, `--fast-capture`, `--workers`, `--ass-captions`).
- Local HyperFrames GSAP vendor staging (`project/media/vendor/gsap.min.js`), cached `findPythonCommand()` / `resolveHyperframesCommand()`, single-invocation Python module probing in `shotbook doctor`, and lazy worker adapter imports.
- Caption bottom safe-zone clearance on `.sb-stage` for windowed/frame scene kinds (`screen`, `browser`, `clip`, `terminal`, `code`, `chat`), optional `split` panel labels without spurious `"Before"`/`"After"` tags, WAV PCM RMS headroom checks, and bounded-parallel single-pass FFmpeg frame sampling in `shotbook check`.
- Clean-room architecture, documentation, decision log, contributor guides, and agent skill foundation under MIT License.
- Core Shotbook TypeScript workspaces (`shared/`, `engine/`, `cli/`), Python media worker (`worker/`), and zero-edit starters (`saas-demo`, `short-reel`, `explainer`).
- Deterministic brand tooling (`shotbook brand check|preview|init`), zero-dependency raster asset scanner (`shotbook assets --update-readme`), `shotbook init --brand-only`, `shotbook update [--check]`, build-time commit metadata in `shotbook --version`, and `shotbook doctor` skill/build sync verification.
- Extended `BrandDesign` (`theme`, `colors.onAccent`, `logos`, `assetsCatalog`, `captions.byAspect`), added the `endcard` scene kind (20 scene kinds total), wired `--sb-accent-2` / webfont loading / theme-aware CSS in the HyperFrames compiler, and enabled safe channel-root `../assets/` staging.
- HyperFrames v0.9.104 scene compiler supporting all 20 distinct scene kinds (`barchart` items, radial SVG `gauge`, milestone `progress`, `callout` vs `list`, `flow` vs `graph`, `browser` vs `screen` vs `clip`, `code` line numbers, `endcard` logo+CTA), `highlight.atWord` and `items[].atWord` cue timing, `stopDownSec` music pauses, transparent `captions.html` composition overlay, and automatic media staging.
- `shotbook captions` command exporting `.srt` and brand-styled `.ass` subtitle files from word timestamps synced to `brand/design.json`.
- Deterministic sampled RGB24 frame audit (blank/resolution/caption bounds checks) and speech-vs-music RMS headroom validation in `shotbook check` (`--save-frames` support).
- GitHub Actions CI workflow (`.github/workflows/ci.yml`) running Biome lint, TypeScript checks, `bun test`, CLI bundle build, and `pytest worker/`.

[Unreleased]: https://github.com/HustleBuddy/ShotBook/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/HustleBuddy/ShotBook/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/HustleBuddy/ShotBook/releases/tag/v0.1.0
