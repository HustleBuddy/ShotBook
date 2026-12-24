# Script, Voiceover, Transcription & Pacing (`script-and-audio`)

Craft spoken scripts that cut cleanly in code, prioritize the creator's own voice recording, verify Whisper alignment accuracy, and audit speech pacing before assembling `shots.json`.

## 1. Script structure that edits cleanly in code

Read `brand/about_me/voice.md` and `brand/design.md` first. Write `script.txt` for the ear, not an essay:

- **Payoff hook by ~0:15:** Start directly with the sharpest result, failure, contrast, or question. Cut channel intros ("Hey guys, welcome back...").
- **One breath per line (`<= 12–16` words):** Short declarative sentences create natural visual cut points and readable captions.
- **Concrete over abstract:** Replace vague claims with real numbers, exact error strings, timestamps, or UI outcomes.
- **Clear narrative turns:** Signal shifts cleanly ("Here's why that breaks.", "Compare the two runs:", "Step three fixes it.").
- **Ban AI-slop phrasing:** Cut "in today's fast-paced landscape", "delve into", "game-changer", "unlock the power of", "seamless symphony", or stacked throat-clearing preambles.
- **TTS-friendly spoken CTAs:** Keep raw domain URLs (`example.ai`) on the closing visual `endcard` (`cta` / `subtitle`) while writing natural spoken closing lines in `script.txt` (e.g., `"visit our website today"`), avoiding awkward `.ai` pronunciation or caption splits.
- **Plan visual + sound per beat upfront:** Build a compact beat table alongside `script.txt` before recording/generating TTS so every spoken span has a planned visual (`asset`, `scene kind`, or `stock` query) and subtle SFX intent.

## 2. Voiceover first, optional TTS fallback

Never default to synthetic TTS without confirming with the creator first:

1. **Creator recording (preferred):** Ask if they have `audio/voice.mp3` / `audio/voice.wav`, or write `script.txt` cleanly so they can record directly into their mic.
2. **Free Edge TTS fallback (draft or zero-mic):** Only if they ask for TTS, run:
   ```bash
   shotbook tts script.txt --provider edge --voice en-US-AndrewNeural --json
   ```
   Optional `--rate "+5%"` adjusts cadence without distorting pitch. Edge TTS streams native `WordBoundary` timings and automatically writes script-exact `audio/words.json` plus `summary` (`wordCount`, `durationSec`, `wpm`, `tailGapSec`, `largeGaps`) — **skip `shotbook transcribe` for Edge TTS**.
3. **Optional Sarvam voices (Indian languages):** needs the creator's own `SARVAM_API_KEY` and may cost money, so ask first:
   ```bash
   shotbook tts script.txt --provider sarvam --model bulbul:v3 --voice shubh --language hi-IN --json
   ```
   Then transcribe it like a recording. For several speakers, use `story.json` ([story-reel.md](story-reel.md)).
4. **Optional BYOK provider:** If the creator uses a custom HTTP TTS endpoint (configured via `.env`: `SHOTBOOK_TTS_URL`, `TTS_API_KEY`, optional `SHOTBOOK_TTS_VOICE`), run:
   ```bash
   shotbook tts script.txt --provider custom --json
   ```
   Then run `shotbook transcribe audio/voice.mp3 --json`. Never log or echo `.env` API keys into terminal output, artifacts, or manifests.

## 3. Transcribe (recorded/custom audio) & inspect skipped spans

For recorded creator audio or custom HTTP TTS, generate word-level timestamps (`audio/words.json`):

```bash
shotbook transcribe audio/voice.mp3 --json
```

Audit the `summary` returned by `tts`, `transcribe`, or `tighten` directly (`largeGaps`, `tailGapSec`, `wpm`) before locking `shots.json`:

1. **Internal gap check (`> 4.0 s`):** Check `summary.largeGaps`. A gap longer than `4.0 s` inside narration usually means Whisper dropped a muttered clause, accented proper noun, or rapid aside (unless it is an intentional music/B-roll pause).
2. **Tail gap check (`> 5.0 s`):** Check `summary.tailGapSec`. A tail gap larger than `5.0 s` can hide final sentences Whisper stopped tracking early.
3. **Edge check (`startSec` near `0`):** Make sure the opening spoken phrase wasn't clipped or misrecognized (especially brand/product names).
4. If words are missing or misspelled, verify against the source audio / `script.txt` (or split/re-transcribe that range) rather than guessing timings.

## 3a. Non-English and mixed-language narration (Hinglish, Spanglish, …)

Word anchors only work when `words.json` spells words the way `shots.json` does. Mixed-language scripts break this quietly, so settle the language before writing any `at` phrase:

1. **Ask which script the captions use.** For Hinglish, romanized (`"Live call pe answer"`) or Devanagari (`"लाइव कॉल पे"`)? Write `script.txt`, `at` phrases, and on-screen text in that one script only.
2. **Pass `--language` when transcribing.** Without it Whisper guesses from the first seconds, and may switch scripts or translate mid-file:
   ```bash
   shotbook transcribe audio/voice.mp3 --language en --json   # romanized Hinglish
   shotbook transcribe audio/voice.mp3 --language hi --json   # Devanagari Hindi
   ```
   `--language en` keeps Latin script but can anglicize Hindi words (`"pe"` -> `"pay"`). Add `--model small` (or `medium`) when the default `base` model mishears mixed speech.
3. **Compare `words.json` with `script.txt` before writing `shots.json`.** Fix misspelled word *text* in `audio/words.json` so it matches what the creator said and wrote, keeping every `startSec`/`endSec` unchanged. Then run `shotbook tighten`.
4. **Anchor on stable words.** Prefer `at` phrases built from product names, numbers, and English terms that Whisper transcribes consistently, not short regional particles (`pe`, `ko`, `hai`).
5. **Pick a matching TTS voice.** Edge TTS reads romanized Hinglish most naturally with `en-IN-PrabhatNeural` (male) or `en-IN-NeerjaNeural` (female); use `hi-IN-MadhurNeural` / `hi-IN-SwaraNeural` only for Devanagari scripts. List voices with `edge-tts --list-voices`. Edge TTS words come from `script.txt`, so steps 2–3 apply only to recorded or custom audio.

## 4. Pause tightening & speaking rate (`WPM`)

Trim dead air safely without breaking `shots.json` (because scenes anchor to words, not raw clock timestamps):

```bash
shotbook tighten --json
```

`shotbook tighten` writes `audio/voice_tight.wav`, remaps words into `audio/words_tight.json`, and returns `summary` (`wpm`, `tailGapSec`, `largeGaps`). Run `shotbook captions --json` only when you want standalone `audio/captions.srt` / `audio/captions.ass` files (`shotbook build` reads `words_tight.json` directly).

If the voiceover came from a filmed take, give both commands the video: `shotbook transcribe assets/take.mp4 --json`, then `shotbook tighten assets/take.mp4 --json`. That also writes `assets/take_tight.mp4` (`outVideo`), with its picture cut at the same points. See "Talking-head footage" in `scene-catalog.md`. HDR phone video is converted to normal colours on the way.

After tightening:

- Check **speaking rate** (`totalWords / (totalDurationSec / 60)`):
  - Typical engaging YouTube tutorial / demo pace sits around **155–185 WPM**; short vertical reels often push **170–195 WPM**.
  - If too sluggish (`< 135 WPM`), trim redundant setup sentences or adjust tighten thresholds before building scenes.
- Keep visual scene durations under `brand.pace.maxHoldSec` (`3.5 s` default) during continuous narration by switching views, highlighting details, or moving into `split` / `callout` transitions.

**Changing the voice later:** run `shotbook tts` again (or `shotbook transcribe` for a new recording), then `shotbook tighten`. The older tightened files are renamed to `audio/voice_tight.old-1.wav` and `audio/words_tight.old-1.json`, and `warnings` in the output says so. Don't delete them without asking: they can be the only copy left of a recording.

For a filmed take, always name the video in both commands. Without a path, `transcribe` has no recording to read and stops with `ALREADY_TIGHTENED`.
