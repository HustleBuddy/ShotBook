# Shotbook

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Copyright](https://img.shields.io/badge/%C2%A9-Sagar-111111.svg)](NOTICE)

Give it your voiceover or script. Get a storyboard, then a finished video, edited in code.

Shotbook is an open-source CLI and agent-first video studio built from scratch. Start with your own voiceover recording (or generate one for free with Edge TTS or a pluggable TTS provider), lock your brand tokens once, review one still frame per shot in a storyboard, and render a verified MP4 with word-exact motion graphics and built-in loudness/peak audio checks.

> Shotbook is in early development (`v0.1.0` architecture and foundation stage). Follow progress in [docs/roadmap.md](docs/roadmap.md).

## How it works

1. **Preflight once.** `shotbook doctor` checks Bun/Node, FFmpeg, HyperFrames, and Whisper/TTS tools, telling you exactly what is missing and how to fix it.
2. **Initialize a project.** `shotbook init` sets up your brand tokens (`brand/design.json`) or lets you start cleanly with neutral defaults.
3. **Bring your voice or script.** Drop in your own recorded voiceover (`audio/voice.mp3`), or run `shotbook tts` to synthesize one with free **Edge TTS** (or a pluggable BYOK provider).
4. **Time every spoken word.** `shotbook transcribe` + `shotbook tighten` extract word-level timestamps and trim dead air cleanly.
5. **Storyboard first.** `shotbook build` + `shotbook storyboard` render one still per shot so you approve pacing and layout before full video encoding.
6. **Render & verify.** `shotbook render` compiles scenes to MP4 via HyperFrames + FFmpeg, then `shotbook check` audits output frames, `-14 LUFS` loudness, and SFX peak spacing.

## Planned commands

| Command | What it does |
| --- | --- |
| `shotbook doctor` | Verify FFmpeg, HyperFrames, Whisper, and optional TTS tools |
| `shotbook init [starter]` | Create a video project from a starter (`saas-demo`, `short-reel`, `explainer`) |
| `shotbook tts <script>` | Generate a voiceover via free Edge TTS or a configured TTS provider |
| `shotbook transcribe <audio>` | Generate word-by-word timestamps (`words.json`) |
| `shotbook tighten <audio>` | Remove long pauses/breaths and normalize voice loudness |
| `shotbook stock <query>` | Fetch license-safe stock visuals (Pexels -> Wikimedia -> AI prompt handoff) |
| `shotbook build` | Compile Shotbook scenes against word timings into HTML/GSAP compositions |
| `shotbook storyboard` | Render one still per shot for fast human/agent review |
| `shotbook render` | Render final MP4 via HyperFrames + FFmpeg |
| `shotbook check` | Audit rendered frames and built-in audio checks (`LUFS`, `dBTP`, SFX peaks/gaps) |
| `shotbook skill` | Install the Shotbook skill for Claude Code, Codex, Antigravity, and Cursor |
| `shotbook mcp` | *(Phase 2)* Run a local MCP server for structured agent video editing |

## Learn more

- [docs/mission.md](docs/mission.md): why Shotbook exists, who it's for, and what stays free
- [docs/principles.md](docs/principles.md): product principles (storyboard first, exact words, verified audio)
- [docs/dx-principles.md](docs/dx-principles.md): developer and agent experience standards
- [docs/tech-stack.md](docs/tech-stack.md): TypeScript + Bun CLI, original scene/audio engine, HyperFrames, Whisper, Edge TTS, FFmpeg
- [docs/architecture.md](docs/architecture.md): how the CLI, engine, worker, and project folders fit together
- [docs/roadmap.md](docs/roadmap.md): Phase 1 to Phase 4 gates and business model
- [docs/decisions.md](docs/decisions.md): architectural decision log
- [AGENTS.md](AGENTS.md): for AI coding agents and contributors working in this repo
- [CONTRIBUTING.md](CONTRIBUTING.md): how to set up and contribute
- [SECURITY.md](SECURITY.md): report a security issue privately
- [CHANGELOG.md](CHANGELOG.md): release history

## License

Copyright © 2026 [Sagar](https://github.com/vrusag).

Shotbook is original software built from scratch and released under the [MIT License](LICENSE). See [NOTICE](NOTICE) for external tools invoked by the user's environment.
