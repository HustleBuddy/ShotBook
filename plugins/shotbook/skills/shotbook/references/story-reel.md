# Story reels (`story-reel`)

Make a short story with speaking characters: several voices, captions that can differ from the speech, and scenes timed to story lines.

## 1. Write `story.json`

Each line is one breath by one speaker. Split it into parts wherever the picture should change.

```json
{
  "title": "Why does a scratched QR code still scan?",
  "language": "hi-IN",
  "voices": {
    "asha": { "provider": "edge", "voice": "hi-IN-SwaraNeural", "pace": 1.1 },
    "ravi": { "provider": "sarvam", "model": "bulbul:v3", "voice": "shubh", "pace": 1.1 }
  },
  "lines": [
    {
      "id": "hook",
      "speaker": "ravi",
      "parts": [
        { "say": "अरे, QR code फट गया!", "caption": "The QR code is *torn!*" },
        { "say": "फिर भी scan हो गया?", "caption": "And it still scanned?" }
      ]
    },
    { "id": "answer", "speaker": "asha", "say": "इसमें extra data होता है।", "caption": "It carries spare data" }
  ],
  "sources": [{ "claim": "QR codes can restore damaged data", "url": "https://www.qrcode.com/en/about/error_correction.html" }]
}
```

| Field | What it does |
| --- | --- |
| `say` / `caption` | Spoken words / on-screen words. Without `caption`, the spoken words are shown. `""` shows nothing |
| `*word*` in a caption | Uses the accent colour in kinetic captions |
| `parts` | Several `say` + `caption` pairs in one breath. A line with one part can use `say` and `caption` directly |
| `captions: false` | Hides captions for a line whose words are already on a card |
| `gapSec` | Silence after a line. Set it on a line, or once for the whole story (default 0.15) |
| `starts` | Seconds from the start of the line for each part, when the guessed split is off: `[0, 1.4]` |
| `leadSec`, `outroSec`, `maxPauseSec` | Silence before (0.1) and after (0.8), and the longest pause kept inside a line (0.35) |
| Voice settings | `provider`, `voice`, `pace` (0.5 to 2), `model`, `language`, `temperature` (Sarvam) |

## 2. Voice it

```bash
shotbook tts story.json --json
```

This writes `audio/voice_tight.wav` and `audio/words_tight.json`, already trimmed and levelled. Skip `transcribe` and `tighten`.

- Each clip is saved in `audio/tts-cache/`. Changing one line only sends that line again. `characters` in the output shows what was sent and what was reused.
- **Providers:** `edge` is free. `sarvam` needs `SARVAM_API_KEY` in the shell or the project's `.env`, and may cost money, so ask before the first run. `custom` uses `SHOTBOOK_TTS_URL`.
- **Sarvam voices belong to one model.** `bulbul:v3` uses plain names (`shubh`). `bulbul:v4-flash` uses `<name>_<language>_<style>` (`simran_en_customer`).
- Write Hindi words in Devanagari and English words in Latin letters. Both Edge and Sarvam read that mix best.
- Edge returns real word times. Other providers don't, so Shotbook places a part's start at the nearest pause. Listen once, and set `starts` if a cut feels early or late.

## 3. Time scenes to lines

In `shots.json`, a scene can start on a story line instead of on spoken words:

```json
{ "line": "hook", "part": 1, "kind": "headline", "title": "Still scans" }
```

`part` counts from 0. Custom scenes read the same times: `api.start("hook", 1)`, `api.end("hook")`, `api.mouth("asha")` ([scene-catalog.md](scene-catalog.md)). `at` still works, and matches caption words. `shotbook lint` warns when `story.json` changed after it was voiced, and when `sources` is empty.

## 4. Add sounds on the same lines

`shotbook sfx init` adds a small sound pack. Place sounds on lines and parts, and let custom scenes read the same moment:

```json
{ "line": "hook", "kind": "custom", "src": "scenes/hook.js",
  "sfx": [{ "id": "tear", "name": "thud", "line": "hook", "part": 0, "offsetSec": 0.3 }] }
```

In `scenes/hook.js`, `t >= api.cue("tear")` is the moment to show the tear. When a line is voiced again, the sound and the picture move together. All fields are in [scene-catalog.md](scene-catalog.md).

## 5. Check the voice in the finished video

```bash
shotbook check --voice --json
```

This transcribes the rendered MP4 on the creator's computer and compares it with every `say`. Read `voice.lines`:

- **`doubtfulWords`** are words the transcriber didn't hear as written. Listen to each one. Either the voice misread it (respell it in `say`, then run `tts` again) or the transcriber misheard (leave it).
- **An empty list isn't proof.** Words that sound alike, such as "thirty" and "forty", can slip through. Listen to every number, name, and fact yourself.
- **`voiceOverEffectsDb`** is how far the voice sits above the sound effects in that line. Under 10 dB, words get lost. Lower those sounds' `volume`.
- Neither fails the check. Tell the creator which words you listened to and which you couldn't confirm.

The first run downloads the `large-v3-turbo` Whisper model (1.6 GB), so ask first. Smaller models are poor at mixed languages.
