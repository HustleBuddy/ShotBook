# DX principles

Developer and creator experience should feel effortless: clear defaults, fast feedback, and predictable outputs for both humans in a terminal and AI coding agents.

These principles cover two groups:

- **People and agents using Shotbook** via the CLI, starters, storyboards, and skills.
- **Engineers building Shotbook** via this repo, its tests, schemas, and docs.

The rule for both is the same: **simple, inspectable systems built cleanly from scratch with zero hidden magic.**

---

## Part 1: Using Shotbook

### Projects work out of the box

If you have `audio/voice.mp3` (or `script.txt` for TTS) and a `shots` file in a folder, `shotbook build` and `shotbook storyboard` should work with zero mandatory boilerplate.

```bash
shotbook init saas-demo my-launch
cd my-launch
shotbook transcribe audio/voice.mp3
shotbook build
shotbook storyboard
```

```text
✓ Matched 14 shots against words_tight.json (48.2 s)
✓ Wrote 14 HyperFrames scenes into project/
✓ Rendered 14 storyboard stills into storyboard/

  Review  storyboard/index.html
  Next    shotbook render
```

### Detect, don't ask

The CLI infers context from the current project folder:

| What | How Shotbook detects it |
| --- | --- |
| Project root | Nearest `shotbook.json`, else current working directory |
| Transcript | `audio/words_tight.json`, else `audio/words.json` |
| Voice track | `audio/voice_tight.wav`, else `audio/voice.mp3` / `audio/voice.wav` |
| Brand design | `brand/design.json`, else neutral kit default |
| Aspect ratio | `shotbook.json` preset (`16:9` default, or `9:16` / `1:1`) |
| Music & SFX | `audio/music.*` when `"music": true`, plus `sfx/manifest.json` |

Flags always override `shotbook.json`, and `shotbook.json` overrides detection.

A tightened voice only wins until you make a newer one: `tts` and `transcribe` rename the older pair to `*.old-1.*`, so the next build uses the new voice.

### Short, guessable commands

Commands are plain verbs you say out loud:

```bash
shotbook doctor              # verify system tools
shotbook init [starter]      # create a project
shotbook tts [script]        # optional Edge TTS or BYOK voiceover
shotbook transcribe [audio]  # word-level timings
shotbook tighten [file]      # trim pauses + normalize voice (video: cut the picture too)
shotbook captions [words]    # export .srt and styled .ass subtitles
shotbook stock "<query>"     # fetch Pexels / Wikimedia / AI prompt
shotbook build               # compile scenes into HyperFrames
shotbook storyboard          # one still per shot
shotbook render              # encode final MP4
shotbook check               # inspect audio mix & output frames
```

- Every command supports `--json` for agents and scripts.
- Every command supports `--help` with a real copy-paste example.
- Consistent flags everywhere: `--project <dir>`, `--out <path>`, `--json`, `--verbose`.

### Output for humans, JSON for agents

- Human mode uses clean ticks, progress steps, and concise next actions.
- `--json` mode prints **one valid JSON object** on stdout with zero banner noise:
  - Success: `{ "ok": true, ... }`
  - Error: `{ "ok": false, "error": { "code": "...", "message": "...", "hint": "..." } }`
- Stack traces appear only with `--verbose`.

### Errors teach

```text
✗ Build failed: phrase not found after shot 3

  Shot 4 looks for: "three simple steps"
  Nearest transcript lines around 12.4 s:
    "here are three easy steps to ship faster"

  Fix: update `at` in shots to match words_tight.json exactly.
```

---

## Part 2: Building Shotbook

### Boring, original code wins

- Write every module, scene template, and audio analyzer cleanly from scratch for Shotbook.
- Prefer plain TypeScript modules and explicit data flow over metaprogramming or heavy abstractions.
- Readable beats clever. If a contributor has to trace three indirections to see how a scene turns into HTML, simplify it.
- Wait for the third repeated pattern before introducing a shared abstraction.
- Keep npm and Python dependencies minimal. Prefer Bun/Node built-ins (`node:path`, `node:fs`, `node:crypto`, `util.parseArgs`).

### One way to do each thing

- **TypeScript / JS**: Bun for installs, workspace scripts, tests (`bun test`), typechecking, and compilation; Biome for lint/format.
- **Python worker**: clean CLI adapters under `worker/` with `pytest` tests and deterministic JSON stdout.
- Keep `shared/` strictly Node-compatible TypeScript with zero `Bun.*` globals so engine modules remain portable.

### Small pieces with clear edges

| Module | Single responsibility |
| --- | --- |
| `cli/` | Argument parsing, `doctor` diagnostics, JSON envelopes, calling `engine/` and `worker/` |
| `shared/` | TypeScript types and schemas for scenes, brands, transcripts, TTS config, and CLI errors |
| `engine/` | Word-to-shot matching, HTML/CSS/GSAP scene compilation, storyboard generation, PCM peak/loudness analysis |
| `worker/` | Adapters for `faster-whisper`, FFmpeg tightening, `edge-tts` / BYOK TTS providers, and stock APIs |

If you can't describe what a module does in one sentence, split it.

### Types and schemas are the contract

- Define `Shot`, `BrandDesign`, `TranscriptWord`, `TtsConfig`, and `CliError` once in `shared/`.
- Name fields unambiguously: `startSec`, `endSec`, `sfxAlign`, `assetPath` instead of `s`, `e`, `sa`, `p`.

### Test the brittle parts

Video pipelines break silently on edge cases. Test heavily around:

- Fuzzy-punctuation vs exact-word phrase matching (`NUM` normalization, punctuation stripping, monotonic cursor advance)
- Scene duration bounds, headline first-word onset snapping, and WAV PCM `align: "peak"` offset calculation
- FFmpeg `ebur128` output parsing (`LUFS` and `dBTP` thresholds) and `>= 0.35 s` SFX spacing validation
- Stock license filtering (blocking `NC`/`ND` or SVG/PDF formats)
- `shotbook doctor` missing-binary error hints and CLI `--json` formatting
- HTML escaping so arbitrary script text never breaks generated HyperFrames scenes

### Docs live next to code

- Any new command, flag, or scene type updates `docs/` and `skills/shotbook/` in the same PR.

---

## The butter cake check

Before merging any PR, ask:

- **First run**: Can a new developer run `bun install && bun test` and `shotbook doctor` from the README alone?
- **First read**: Could someone understand this diff in five minutes?
- **First failure**: If a user's binary, key, or phrase is missing, does the error tell them exactly what to run next?
- **Less**: Can we delete a flag, setting, or wrapper without losing capability?
