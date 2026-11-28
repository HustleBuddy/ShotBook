# Tech stack

This doc lists what Shotbook is built with and why. Choices are marked **Decided** (core architectural bets) or **Proposed** (our current best default; update [decisions.md](decisions.md) if changing).

The rule for picking tools: **author every core piece of Shotbook from scratch in TypeScript + Bun, using standard open-source media runtimes only at clean CLI boundaries.**

---

## At a glance

| Part | Runs on | Built with | Status |
| --- | --- | --- | --- |
| CLI | User machine | TypeScript on Bun (`bun build --compile` for standalone binaries) | Decided (D-002) |
| Shared schemas | CLI & Engine | TypeScript (Node-compatible APIs only, zero `Bun.*`) | Decided |
| Scene compiler | User machine | Original TypeScript engine emitting HTML/CSS/GSAP scenes | Decided (D-003) |
| Audio analyzer & starter SFX | User machine | Original TypeScript WAV PCM analyzer + FFmpeg `ebur128` + DSP synthesis | Decided (D-006) |
| Video renderer | User machine | [HyperFrames](https://github.com/heygen-com/hyperframes) (headless Chromium + FFmpeg) | Decided (D-003) |
| Speech & TTS worker | User machine | Python 3.10+ adapters (`faster-whisper`, `edge-tts`, BYOK TTS providers, stock APIs) | Decided (D-002, D-010) |
| Local dashboard | User machine | SvelteKit local server on `127.0.0.1` for storyboard & brand preview | Proposed (Phase 2) |
| Docs & landing site | Cloudflare Workers | Static SvelteKit site + `.md` twins + `llms.txt` | Proposed |
| Tooling | Repo | Bun workspaces, `bun test`, Biome, `pytest` (worker) | Decided |

---

## Why this split

### Core CLI, scene compiler, and audio verifier in TypeScript on Bun

- **100% original codebase**: Shotbook's shot schema parser, word-cue aligner, HTML/CSS/GSAP scene templates, storyboard generator, and WAV PCM peak/loudness verifier are written from scratch in TypeScript.
- **Single fast binary**: `bun build --compile` packages the CLI cleanly for macOS, Linux, and Windows without dependency headaches for core build commands.
- **Native HTML/Web alignment**: HyperFrames renders standard HTML, CSS, SVG, and GSAP timelines. Compiling scenes and storyboard previews in TypeScript keeps the entire visual engine in one strongly typed codebase.

### Speech, TTS, and media adapters (`worker/`)

- **Voiceover-first, free TTS fallback**: Users normally drop in their own recorded voiceover (`audio/voice.*`). When they only have a script, `worker/` defaults to **Edge TTS** (`edge-tts` — free, zero API key, high-quality multilingual voices including English and Indian/Hinglish accents) and exposes a clean `TtsProvider` interface for optional BYOK providers (OpenAI, ElevenLabs, or any custom HTTP/regional TTS adapter).
- **Local speech timing**: `faster-whisper` runs locally via a thin Python CLI adapter returning deterministic JSON (`words.json`) over stdout.
- **Audio cutting & loudness**: FFmpeg handles pause trimming, normalization, `.srt`/`.ass` caption burning, GIF-to-MP4 conversion, and `ebur128` measurement directly from the CLI/worker.

### Rendering with HyperFrames + FFmpeg

- **Deterministic HTML-to-MP4**: HyperFrames is Apache 2.0, runs locally, and maps cleanly to web layout primitives (Flexbox, Grid, SVG, CSS variables, GSAP) that coding agents author reliably.

---

## External tools & licenses

| Dependency | Purpose | License | How users get it |
| --- | --- | --- | --- |
| **HyperFrames** | Frame capture & MP4 composition rendering | Apache 2.0 | Installed via Node/npm (checked by `shotbook doctor`) |
| **FFmpeg** | Audio cutting, `ebur128` loudness, captioning, muxing | LGPLv2.1+ / GPL | System package (`winget` / `brew` / `apt`) |
| **faster-whisper** | Local word-level voice transcription | MIT | Python worker dependency |
| **edge-tts** | Free zero-key fallback voiceover synthesis | LGPL-3.0 | Optional Python worker dependency |
| **Pexels / Wikimedia / BYOK TTS** | Optional stock visuals & external voiceover APIs | API / CC0 / CC-BY | Optional adapters configured by user |

---

## Not in Phase 1

To ship a reliable CLI and compiler first, these stay out of Phase 1 and enter in later phases ([roadmap.md](roadmap.md)):

- Hosted cloud render farm & REST API
- Managed zero-key AI credit billing
- Shareable web storyboard review links
- Real-time timeline drag-and-drop NLE GUI
