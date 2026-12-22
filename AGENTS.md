# Shotbook

Shotbook turns your voiceover or script into a storyboard, then a finished video, edited in code. You keep your brand, your words, and your sound; AI coding agents and the `shotbook` CLI handle word timing, scene compilation, rendering, and built-in audio verification.

This file is for AI coding agents and people working in this repo. `CLAUDE.md` and `GEMINI.md` point here, so edit this file only.

## Start here

- `README.md` is the front page for visitors: what Shotbook is and the quick start.
- `docs/README.md` is the index of every doc.
- `docs/mission.md` says what we build, who we serve first, and what stays free vs paid.
- `docs/principles.md` and `docs/dx-principles.md` govern product feel and code style.
- `docs/architecture.md` explains how the CLI, audio/media pipeline, HyperFrames compiler, and verifier fit together.
- `docs/decisions.md` lists what's decided, what's proposed, and what's still open. Add an entry when you make a choice that's hard to undo.

## Where things are

| Path | What it holds |
| --- | --- |
| `cli/` | The `shotbook` CLI (TypeScript on Bun), installed standalone or run from source |
| `shared/` | Original Shotbook scene schemas, brand tokens (`design.json`), transcript types, and JSON CLI error/result contracts |
| `engine/` | Shotbook scene compiler, HyperFrames HTML/CSS/GSAP builder, storyboard generator, and PCM audio peak/loudness verifier |
| `worker/` | Lightweight media worker (`faster-whisper` transcription, `ffmpeg` pause trim/captions, `edge-tts` + BYOK TTS adapters, stock API adapters) |
| `dashboard/` | Local storyboard & brand preview server (`shotbook dashboard` on `127.0.0.1`) |
| `starters/` | Zero-edit sample projects (`saas-demo`, `short-reel`, `story-reel`, `explainer`) |
| `skills/shotbook/` | The `shotbook` agent skill: `shotbook skill` installs it across coding agents (D-007) |
| `plugins/shotbook/` | Claude Code plugin; its `skills/shotbook/` is a copy kept in sync by `bun run sync:plugin` (never edit the copy) |
| `site/` | Landing page and user guide (`shotbook.com`), including `.md` twins and `llms.txt` for agents |
| `scripts/` | Build, packaging, and release helpers |
| `docs/` | Product, engineering, and DX docs |
| `build/` | Local build output, ignored by git |

*(Directories outside `docs/` and `skills/` are added as each phase ships — check `docs/roadmap.md` before creating new top-level folders.)*

## Commands

```bash
bun install                         # install JS/TS workspace deps
bun test                            # TypeScript unit and schema tests
bun run typecheck                   # TypeScript across every package
bun run lint                        # Biome format and lint check
bun run cli <command>               # run the CLI from source, e.g. bun run cli doctor
bun run sync:plugin                 # after editing skills/shotbook/, refresh the plugin copy

# Worker tests (when touching worker/ adapters)
pytest worker/                      # Python tests for alignment, stock, tighten, TTS adapters
```

## Architecture & runtime rules

- **100% original code from scratch.** Every TypeScript module, scene template, audio analyzer, procedural SFX generator, and adapter in this repo is written from scratch under Sagar copyright (MIT License). Never copy code, identifiers, or template structures from external video-editing kits.
- **TypeScript + Bun CLI, Node-safe shared code.** Use Bun for installs, tests, and standalone binary compilation (`bun build --target=node` or `--compile`), while keeping `shared/` and `engine/` compatible with standard Node APIs.
- **Voice-first, optional TTS.** Always ask for or accept the creator's own voiceover recording (`audio/voice.*`) or script first. When no recording exists, offer free zero-key **Edge TTS** out of the box or a pluggable BYOK TTS provider adapter — never hardcode a paid TTS vendor as required.
- **Built-in audio verification.** Shotbook implements its own WAV PCM peak/onset analyzer and FFmpeg `ebur128` loudness verifier (`-14 LUFS`, `<= -1 dBTP`, `>= 0.35 s` SFX gap) so coding agents verify sound timing and levels directly without external critique packages.
- **Media worker (`worker/`).** Speech-to-text (`faster-whisper`), optional `edge-tts`, and stock adapters live behind clean JSON/stdio contracts invoked by the CLI. `shotbook doctor` reports missing external tools gracefully.
- **Exact-word rule.** On-screen text and beat anchors (`at`) must match the creator's spoken/scripted words verbatim — never silently rewrite or paraphrase creator copy.
- **Media rights rule.** Stock and AI-generated media paths must record source/license provenance in `stock_manifest.json` / `sfx/manifest.json`.
- **Never commit user/brand data.** Creator videos, `.env` keys, `brand/`, `assets/`, `sfx/`, and `renders/` belong in user project folders or ignored local workspaces, never in this repo (only clean `starters/` fixtures belong here).

## How we work

- **Frictionless first.** Time from voiceover or script to first reviewed storyboard must be under two minutes. Detect instead of asking, and pick sensible defaults (`docs/principles.md`).
- **Boring code.** Keep modules small with explicit contracts. If a reviewer has to decode a clever line, rewrite it (`docs/dx-principles.md`).
- **Plain words.** User-facing text, CLI output, errors, and docs follow `docs/writing-style.md`. Every error answers: *What happened? Why? What do I do now?*
- **Verify audio and frames.** Never claim audio sounds right without running `shotbook check` measurements, and never claim a render looks right without checking storyboard/output frames.
- **Docs move with code.** If CLI flags, scene schemas, or behavior change, update `docs/` and `skills/shotbook/` in the same commit, then run `bun run sync:plugin`.
- **Every release ships cleanly.** Update `CHANGELOG.md` under Keep a Changelog rules (`## [x.y.z] - YYYY-MM-DD`) and tag releases consistently.

## Releasing

1. Check the latest `## [x.y.z]` in `CHANGELOG.md` and pick the next semantic version (patch for fixes/docs, minor for features, major for breaking schema/CLI changes).
2. Move release notes from `## [Unreleased]` into the new version heading with `### Added`, `### Changed`, or `### Fixed`, leaving `## [Unreleased]` empty above it.
3. Update `shared/` version constants via the release script only — never drift CLI, skill, and schema versions.

## Things to watch out for

- Never print or log API keys (`PEXELS_API_KEY`, `TTS_API_KEY`, etc.) in CLI `--json` output, logs, or storyboard artifacts.
- Never hardcode personal creator brands, private assets, or real emails inside templates, tests, or `starters/`.
- On Windows, always prefer cross-platform path handling (`node:path` / `pathlib`) and invoke Python cleanly without assuming `python3` exists.
