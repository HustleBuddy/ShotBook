# Writing style

This doc explains how Shotbook sounds in CLI output, errors, warnings, docs, and agent skills.

**One line:** write like a sharp, calm editor who respects your time and never hides what went wrong.

---

## The basics

- **Plain words.** Say "FFmpeg isn't installed", not "Subprocess spawn ENOENT in audio stage".
- **Short sentences.** One idea per line.
- **Active voice.** Write "Matched 12 shots", not "12 shots were matched".
- **Always give the next step.** Every error and warning points to the exact command or fix.
- **No blame.** Say "Didn't find `at` phrase in words_tight.json", not "You wrote the wrong phrase".
- **No hype.** Avoid "blazing", "revolutionary", "cinematic magic", or "10x AI".
- **Sentence case** in headings, buttons, and prompts: "Render storyboard", not "Render Storyboard".

---

## Errors

Every error answers three questions:

1. **What happened?**
2. **Why?** (if known)
3. **What do I do now?**

| Don't | Do |
| --- | --- |
| `Error: ENOENT ffmpeg` | `FFmpeg isn't installed, so Shotbook can't tighten audio. Run shotbook doctor for install steps.` |
| `ValueError: phrase not found` | `Shot 5 looks for "three quick wins", which wasn't found after shot 4 in words_tight.json. Copy the exact phrase from the transcript.` |
| `401 Unauthorized (TTS)` | `Your TTS provider rejected TTS_API_KEY. Check .env, switch to --provider edge, or supply your own audio/voice.mp3.` |
| `LUFS out of spec` | `Final audio is -22.4 LUFS (target -14 LUFS). Run shotbook tighten or increase voice gain.` |

Never dump a raw stack trace unless `--verbose` is passed.

## Success

- Keep it short: a tick and the concrete result (`✓ Rendered 14 storyboard stills into storyboard/`).
- Show the next command or file path to open.
- Skip exclamation marks.

## Warnings

- Explain why it matters in one line.
- Warn rarely (for example, `⚠ No brand/design.json found: building with neutral defaults.`).

## CLI commands and flags

- Commands are plain verbs: `doctor`, `init`, `tts`, `transcribe`, `tighten`, `stock`, `build`, `storyboard`, `render`, `check`.
- Destructive actions (`clean`, `overwrite`) require explicit confirmation or `--yes`.

## Docs

- Start every doc with one sentence explaining what it's for.
- Prefer tables and ASCII diagrams over walls of text.
- Show real commands and realistic output.

## Words we use

| Use | Not |
| --- | --- |
| voiceover | vocal stem, audio track (when referring to speech) |
| storyboard | frame dump, keyframe preview |
| scene / shot | timeline clip, layer node |
| brand tokens | aesthetic configuration |
| exact spoken words | AI transcript summary |
| verify | validate audio heuristics |
