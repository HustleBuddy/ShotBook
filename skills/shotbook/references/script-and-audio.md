# Script, Voiceover, Transcription & Pacing (`script-and-audio`)

Craft spoken scripts that cut cleanly in code, prioritize the creator's own voice recording, verify Whisper alignment accuracy, and audit speech pacing before assembling `shots.json`.

## 1. Script structure that edits cleanly in code

Read `brand/about_me/voice.md` and `brand/design.md` first. Write `script.txt` for the ear, not an essay:

- **Payoff hook by ~0:15:** Start directly with the sharpest result, failure, contrast, or question. Cut channel intros ("Hey guys, welcome back...").
- **One breath per line (`<= 12–16` words):** Short declarative sentences create natural visual cut points and readable captions.
- **Concrete over abstract:** Replace vague claims with real numbers, exact error strings, timestamps, or UI outcomes.
- **Clear narrative turns:** Signal shifts cleanly ("Here's why that breaks.", "Compare the two runs:", "Step three fixes it.").
- **Ban AI-slop phrasing:** Cut "in today's fast-paced landscape", "delve into", "game-changer", "unlock the power of", "seamless symphony", or stacked throat-clearing preambles.
- **Plan visual + sound per beat upfront:** Build a compact beat table alongside `script.txt` before recording/generating TTS so every spoken span has a planned visual (`asset`, `scene kind`, or `stock` query) and subtle SFX intent.

## 2. Voiceover first, optional TTS fallback

Never default to synthetic TTS without confirming with the creator first:

1. **Creator recording (preferred):** Ask if they have `audio/voice.mp3` / `audio/voice.wav`, or write `script.txt` cleanly so they can record directly into their mic.
2. **Free Edge TTS fallback (draft or zero-mic):** Only if they ask for TTS, run:
   ```bash
   shotbook tts script.txt --provider edge --voice en-US-AndrewNeural --json
   ```
   Optional `--rate "+5%"` adjusts cadence without distorting pitch.
3. **Optional BYOK provider:** If the creator uses a custom HTTP TTS endpoint (configured via `.env`: `SHOTBOOK_TTS_URL`, `TTS_API_KEY`, optional `SHOTBOOK_TTS_VOICE`), run:
   ```bash
   shotbook tts script.txt --provider custom --json
   ```
   Never log or echo `.env` API keys into terminal output, artifacts, or manifests.

## 3. Transcribe & inspect for Whisper skipped spans

Generate word-level timestamps (`audio/words.json`):

```bash
shotbook transcribe audio/voice.mp3 --json
```

Immediately audit `audio/words.json` before locking `shots.json`:

1. **Internal gap check (`> 4.0 s`):** Scan adjacent `words[i]` and `words[i+1]`. A gap longer than `4.0 s` inside narration usually means Whisper dropped a muttered clause, accented proper noun, or rapid aside (unless it is an intentional music/B-roll pause).
2. **Tail gap check (`> 5.0 s`):** Compare final word `endSec` against `durationSec` (or audio length). A tail gap larger than `5.0 s` can hide final sentences Whisper stopped tracking early.
3. **Edge check (`startSec` near `0`):** Make sure the opening spoken phrase wasn't clipped or misrecognized (especially brand/product names).
4. If words are missing or misspelled, verify against the source audio / `script.txt` (or split/re-transcribe that range) rather than guessing timings.

## 4. Pause tightening & speaking rate (`WPM`)

Trim dead air safely without breaking `shots.json` (because scenes anchor to words, not raw clock timestamps):

```bash
shotbook tighten --json
shotbook captions --json
```

`shotbook tighten` writes `audio/voice_tight.wav` and remaps words into `audio/words_tight.json`, and `shotbook captions` exports `audio/captions.srt` and brand-styled `audio/captions.ass`. After tightening:

- Check **speaking rate** (`totalWords / (totalDurationSec / 60)`):
  - Typical engaging YouTube tutorial / demo pace sits around **155–185 WPM**; short vertical reels often push **170–195 WPM**.
  - If too sluggish (`< 135 WPM`), trim redundant setup sentences or adjust tighten thresholds before building scenes.
- Keep visual scene durations under `brand.pace.maxHoldSec` (`3.5 s` default) during continuous narration by switching views, highlighting details, or moving into `split` / `callout` transitions.
