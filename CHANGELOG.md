# Changelog

All notable changes to Shotbook are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Clean-room architecture, documentation, decision log, contributor guides, and agent skill foundation under MIT License.
- Core Shotbook TypeScript workspaces (`shared/`, `engine/`, `cli/`), Python media worker (`worker/`), and zero-edit starters (`saas-demo`, `short-reel`, `explainer`).
- HyperFrames v0.9.104 scene compiler supporting all 19 distinct scene kinds (`barchart` items, radial SVG `gauge`, milestone `progress`, `callout` vs `list`, `flow` vs `graph`, `browser` vs `screen` vs `clip`, `code` line numbers), `highlight.atWord` and `items[].atWord` cue timing, `stopDownSec` music pauses, transparent `captions.html` composition overlay, and automatic media staging.
- `shotbook captions` command exporting `.srt` and brand-styled `.ass` subtitle files from word timestamps synced to `brand/design.json`.
- Deterministic sampled RGB24 frame audit (blank/resolution/caption bounds checks) and speech-vs-music RMS headroom validation in `shotbook check` (`--save-frames` support).
- GitHub Actions CI workflow (`.github/workflows/ci.yml`) running Biome lint, TypeScript checks, `bun test`, CLI bundle build, and `pytest worker/`.
