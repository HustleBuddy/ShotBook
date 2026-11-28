# Product principles

**The goal is a calm, deterministic editing experience.** Every command, storyboard still, and error should make a creator or AI agent confident in what will render before encoding begins.

These principles apply across everything in Shotbook: the CLI, scene compiler, storyboard output, audio pipeline, docs, and agent skill.

---

## 0. Fewer details, each one perfect

Before adding a scene parameter, CLI flag, or visual flourish, ask: **does it earn its place on screen?** If the scene reads clearer without it, delete it.

- One clear focal point per shot.
- Clean typography with high contrast over cluttered gradients, heavy glows, or spinning transitions.
- Never place text, badges, or labels directly over full-screen b-roll without a deliberate card or scrim.
- Never overlap labels, icons, or UI pills; every string fits cleanly inside its container.

---

## 1. One obvious path

There is one clear way through every video edit:

`init` -> `(voiceover or tts)` -> `transcribe` -> `tighten` -> `build` -> `storyboard` -> `render` -> `check`

- Defaults handle 90% of edits (`1920x1080`, `30fps`, `words_tight.json`, brand tokens from `brand/design.json`).
- Config files (`shotbook.json`) override defaults only when needed.
- Never force users to pick between three competing rendering pipelines.

## 2. Voice-first, flexible fallback

A creator's own voice builds the highest trust.

- Always ask for or detect the creator's own voice recording (`audio/voice.*`) or script first.
- If no recording exists yet, offer free zero-key **Edge TTS** (`shotbook tts --provider edge`) out of the box, plus optional pluggable BYOK TTS providers configured by the user.
- Never lock Shotbook's workflow to a single paid TTS vendor.

## 3. Voice to storyboard in two minutes

Wait time between dropping a voiceover and seeing real frames kills momentum.

- Detect project files automatically (`audio/voice.*`, `brand/design.json`, `sfx/`).
- Pre-flight dependencies once via `shotbook doctor` instead of failing minutes into a render.
- Generate storyboard stills before rendering full motion so feedback takes seconds, not minutes.

## 4. Storyboard before render

Rendering full video before checking layout wastes compute and patience.

- `shotbook storyboard` renders one still per shot (`01_headline.png`, `02_screen.png`, ...) at exact beat midpoints or key frames.
- Fix phrasing, crop bounds, font sizes, and highlight coordinates at the storyboard stage.
- Only run full `shotbook render` after the storyboard looks right.

## 5. Exact spoken words only

A creator's voice is their identity.

- On-screen headlines, callouts, and captions quote the creator's script or transcript verbatim (`words_tight.json` / `words.json`).
- Scene anchors (`at: "<exact phrase>"`) fail fast with helpful context if the phrase isn't in the transcript, rather than silently drifting out of sync.
- Never substitute generic synonyms or AI-paraphrased copy on screen.

## 6. Audio never ships unchecked

Coding agents cannot listen natively; Shotbook measures every audio render in code.

- Shotbook's built-in WAV PCM peak analyzer aligns transition SFX (`whoosh`, `riser`, `swell`) by their loudest energy peak (`align: "peak"`), not raw file start `0.0 s`.
- Enforce minimum `>= 0.35 s` spacing so SFX never stack into mud, and keep background music tucked cleanly beneath speech.
- `shotbook check` runs FFmpeg `ebur128` loudness measurement (`-14 LUFS` target, `<= -1 dBTP` true peak) and reports exact pass/fail numbers before handoff.

## 7. Never a silent failure

If an asset is missing, a phrase doesn't match, or FFmpeg isn't installed, say so clearly where the user or agent is looking.

- Every command supports `--json` with `{ "ok": false, "error": { "code", "message", "hint" } }`.
- Every problem prints the fix alongside the failure.

## 8. Plain words

Write for a smart developer or creator who has never opened After Effects or read FFmpeg filtergraph docs.

| Instead of | Say |
| --- | --- |
| `Phrase anchor lookup failed at index 0` | `Couldn't find "here are three steps" after shot 2 in words_tight.json. Check the exact transcript spelling.` |
| `FFmpeg exited with code 1 (libmp3lame missing)` | `FFmpeg couldn't encode MP3 audio. Run shotbook doctor to inspect your FFmpeg codecs.` |
| `Integrated loudness -24.1 LUFS` | `Voice mix is too quiet (-24.1 LUFS; target is -14 LUFS). Run shotbook tighten or raise voice gain.` |

## 9. Safe with rights, secrets, and authorship

- Write 100% original code, templates, and sound synthesis inside Shotbook so copyright stays cleanly owned and auditable.
- Only use media the user owns, generated safely, or fetched under verified commercial licenses (`CC0`, `PD`, `CC-BY`, Pexels). Record source and license provenance in `stock_manifest.json` and `sfx/manifest.json`.
- API keys (`PEXELS_API_KEY`, `TTS_API_KEY`) live only in environment variables or `.env`, never in `shotbook.json`, logs, or `--json` responses.

---

## The quick test

Before shipping any feature, ask:

1. Can a creator go from voiceover or script to storyboard without reading source code?
2. Does it add a required flag that could be a smart default?
3. If an audio or layout defect happens, will `shotbook check` or `storyboard` catch it?
4. Can I explain the command or scene type in one sentence?

If any answer is "no", it isn't ready.
