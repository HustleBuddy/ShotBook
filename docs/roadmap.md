# Roadmap

This doc covers what Shotbook builds, in what order, the gates to move between phases, and how the project sustains itself.

**The rule:** each phase starts only after the previous phase meets its reliability bar.

---

## The first 90 days

| Days | Focus | Work | Gate to move on |
| --- | --- | --- | --- |
| 1 to 30 | **Core CLI & Engine** | `doctor`, `init`, `tts` (Edge TTS + adapter interface), `transcribe`, `tighten`, `build`, `storyboard`, `render`, `check`, 3 starters, and a 60-second launch video edited with Shotbook. | **3 end-to-end videos rendered cleanly with zero manual edits** |
| 31 to 60 | **Open-source launch** | Public GitHub repo (`HustleBuddy/ShotBook`), standalone CLI binaries, `skills.sh` listing, docs site, Hacker News / X / YouTube demo. | **50 creators or agents completing a storyboard + render** |
| 61 to 90 | **First revenue** | Pro Scene Packs + Done-for-You pipelines, waitlists for Cloud Render & Managed AI Credits, first 10 paying users. | **10 paying users and weekly active renders** |

---

## Phase 1: Local CLI, storyboard, and verified render

**Outcome:** go from a 60-second voiceover (or script) and 3 screenshots to a verified 1080p MP4 in under 5 minutes without opening a timeline editor.

- `shotbook doctor`: detect Bun/Node, HyperFrames, FFmpeg, Python, `faster-whisper`, and optional `edge-tts`, with copy-paste fixes.
- `shotbook init [starter]`: scaffold a project (`saas-demo`, `short-reel`, `story-reel`, `explainer`) and optional `brand/design.json`.
- Voice & audio pipeline: creator voiceover first, plus `shotbook tts` (free Edge TTS default + pluggable BYOK provider interface), `transcribe`, `tighten`, and `captions` (`.srt` / `.ass`).
- Asset pipeline: `shotbook stock` 3-tier waterfall (Pexels -> Wikimedia Commons CC0/PD/CC-BY -> structured AI prompt handoff) with `stock_manifest.json`.
- Original scene compiler (`engine/`): declarative Shotbook scene types (`headline`, `callout`, `comparison`, `chapter`, `list`, `barchart`, `gauge`, `progress`, `flow`, `graph`, `screen`, `broll`, `split`, `clip`, `placeholder`, `terminal`, `code`, `chat`, `browser`, `endcard`), exact-word cue matching, and WAV PCM peak alignment.
- Brand & asset verification: `shotbook brand check|preview|init` (deterministic WCAG 2.1 contrast audit, multi-aspect caption bounds, and self-contained `brand/preview.html`), `shotbook assets` header scanner, and `shotbook init --brand-only`.
- `shotbook storyboard`: one still per scene + `storyboard/index.html` review sheet.
- `shotbook render` + `shotbook check`: HyperFrames MP4 render + built-in `ebur128` loudness (`-14 LUFS`, `<= -1 dBTP`), SFX gap check, and sampled frame audit.
- Motion: sections, wipes, kinetic captions, and `calm` / `standard` / `punchy` profiles, scored by `shotbook pace`. Next steps are in [plans/reel-capabilities.md](plans/reel-capabilities.md).
- Story reels: `story.json` with several voices and a clip cache, custom canvas scenes with an editable character kit, sounds on story lines, `shotbook sfx init`, `shotbook frames`, and `shotbook check --voice`.
- `shotbook skill`: one-command skill install across Claude Code, Codex, Antigravity, and Cursor.

**Not in Phase 1:** cloud rendering, hosted storyboard links, managed API billing, or a full web NLE.

### Phase 1 success metrics

| Metric | Target | How measured |
| --- | --- | --- |
| `doctor` setup clarity | 100% actionable errors | Missing deps always print exact install command |
| Time from voiceover to storyboard | Under 2 minutes (60 s clip) | Local timing benchmark |
| Word-cue sync accuracy | Exact word onset (`±1 frame`) | Alignment unit tests + spot check |
| Audio compliance | `-14 LUFS ±1`, `<= -1 dBTP`, `>= 0.35 s` SFX gap | `shotbook check` output |
| Test coverage | All compiler, DSP, and worker edge cases | `bun test` + `pytest` in CI |

---

## Phase 2: Local studio, MCP, and multi-format

- `shotbook dashboard`: local web preview on `127.0.0.1` to inspect storyboards, toggle brand tokens live, and adjust `screen` highlight coordinates visually.
- `shotbook mcp` + `shotbook mcp install`: local stdio MCP server so agents edit, preview, and verify via structured tools.
- First-class `9:16` (Reels/Shorts), `16:9` (YouTube), and `1:1` multi-export presets from a single `shots.json` source.
- Additional community-contributed `TtsProvider` adapters (ElevenLabs, OpenAI) behind BYOK.

---

## Phase 3: Shotbook Cloud (monetization layer)

- **Cloud rendering & API**: `shotbook render --cloud` and a REST API + webhooks so creators without heavy laptops or SaaS apps automating changelog/onboarding videos can render in parallel.
- **Zero-key Managed AI Credits**: single Shotbook key covering cloud TTS voices, transcription, and AI visual generation without juggling separate vendor accounts.
- **Shareable Storyboard Review**: `shotbook storyboard --share` uploads stills to a private review URL where clients or founders approve or comment on scenes before full rendering.
- **Team Brand Sync**: shared `brand/design.json`, fonts, SFX kits, and approved product screenshots across multiple editors and agents.

---

## Phase 4: Ecosystem & automation

- GitHub Action / webhook triggers (`changelog -> script -> TTS -> Shotbook render`).
- Curated vertical scene packs (*SaaS Product Launch*, *Stealth Code Demo*, *Faceless Explainer*).
- Community scene plugins published on npm/GitHub.

---

## Business model

The local CLI, scene compiler, procedural SFX generator, and audio verifier stay **MIT open source and free forever**. Paid tiers cover cloud compute, bundled AI inference, collaboration, and pro packs.

| Plan | Rough price to test | Includes |
| --- | --- | --- |
| **Open Source** | `$0` | Full CLI, local rendering, all core scenes, own voice or free Edge TTS, BYOK adapters, local Whisper + audio checks |
| **Pro (Cloud + AI)** | `$19 to $29 / mo` | Fast cloud renders, bundled zero-key AI credits (premium voices, cloud Whisper, AI B-roll), shareable storyboard links, Pro scene packs |
| **Team / Agency** | `$49 to $99 / mo` | Shared brand systems & asset vaults, client approval workflows, priority render queue, multi-aspect batch exports |
| **API / Automation** | Usage-based / Custom | Programmatic REST/webhook renders per minute for SaaS onboarding, personalized user videos, and automated changelogs |
