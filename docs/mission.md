# Mission

> Give it your voiceover or script. Get a storyboard, then a finished video, edited in code.

## Why we exist

Founders, solo builders, and technical creators spend hours fighting timeline editors just to ship a 60-second launch clip or a crisp YouTube explainer. Meanwhile, generative AI video tools hallucinate unreadable UI text, drift off-brand, and strip away creative control.

Your spoken words already carry the structure of the video. When you edit in code against exact word timestamps, every screen highlight, diagram, caption, and sound effect lands on the exact syllable you say, styled to your brand rules.

Shotbook is built from scratch to make code-driven video editing effortless for both human creators and AI coding agents.

## What we do

Shotbook turns a voiceover (or script) and product assets into a verified MP4:

1. Check your environment once with `shotbook doctor`.
2. Start a project with `shotbook init` and lock your brand tokens (`brand/design.json`) once.
3. Bring your own voiceover recording (`audio/voice.*`) or script — if you don't have recorded audio yet, generate one with free built-in **Edge TTS** or any pluggable BYOK TTS provider.
4. Time every spoken word (`shotbook transcribe`) and tighten dead air (`shotbook tighten`).
5. Review one still frame per scene (`shotbook storyboard`) before rendering video.
6. Render and verify both frames and sound mix (`shotbook render` + `shotbook check`).

No timeline scrubbing, no generic prompt-slop templates, and no guessing what your audio mix sounds like.

## Who we serve first

**An indie founder or developer-creator with a voiceover (or script) and product screenshots who wants a brand-matched storyboard in under two minutes and a clean MP4 in under five.**

We don't build for enterprises or large production teams until this first creator ships three videos with zero manual timeline edits. Multilingual creators, SaaS changelog automation, and multi-editor agencies all build on top of that foundation.

## What winning looks like

| We care about | Not about |
| --- | --- |
| Videos published from end to end | GitHub stars |
| Time from voiceover to first storyboard | Number of scene effects |
| Storyboards approved on the first pass | Flashy transitions |
| Audio mixes passing loudness and gap checks | Raw render FPS bragging |
| Creators who come back for their next video | One-time installs |

The Phase 1 bar: take a 60-second voiceover (or script) and 3 assets from `shotbook init` to a verified 1080p MP4 with zero manual timeline adjustments.

## Our long-term edge

Most video tools treat AI as a prompt box that invents fake footage. Shotbook treats **AI coding agents as deterministic editors**:

- **Voice-first, creator-owned**: uses your real voice and exact words by default, with free Edge TTS and pluggable TTS adapters only when you want synthetic voiceover.
- **Word-exact choreography**: every visual cue anchors to `words_tight.json`, never brittle hardcoded seconds.
- **Built-in audio verification**: Shotbook's own PCM peak analyzer and FFmpeg `ebur128` verifier ensure SFX alignment, `-14 LUFS` loudness, and clean voice-over-music separation.
- **Storyboard-first control**: humans approve visual framing on cheap stills before spending compute on full renders.

## What we promise

- **Everything in the core CLI, compiler, and audio verifier is original MIT-licensed code.** You never pay to run locally or bring your own API keys.
- **Hosted convenience comes later as paid tiers.** Cloud rendering, bundled zero-key AI credits, shareable client storyboard review links, and team brand sync are what fund the project.
- **Your voice, media, and brand stay yours.** Recordings, scripts, brand rules, and keys never leave your computer unless you opt into a cloud action.
- **On-screen text uses your exact words.** Shotbook never rewrites a creator's spoken line into generic copy.

## How we decide

When two options compete, we pick the one that:

1. Gets a creator from voiceover or script to reviewed storyboard in fewer steps.
2. Catches visual or audio defects before the final render finishes.
3. Keeps the CLI, scene schema, and docs simpler to explain in one sentence.

See [principles.md](principles.md) and [dx-principles.md](dx-principles.md) for how this works day to day.
