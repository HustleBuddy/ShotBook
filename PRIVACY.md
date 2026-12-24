# Privacy policy

Last updated: 2026-12-12

Shotbook is open-source software that runs on your own computer: the `shotbook` CLI, its agent skill, and the Claude Code plugin. The maintainers run no Shotbook server, so we don't collect, store, or see your data.

## What stays on your machine

Your voiceover, scripts, brand files (logos, screenshots, fonts, colors), transcripts, storyboards, and rendered videos are read and written only in your project folder. Shotbook has no telemetry, analytics, or crash reporting.

## When Shotbook contacts other services

Shotbook makes network requests only for steps you or your agent run, and only to these services:

| Service | When | What is sent |
| --- | --- | --- |
| Websites, YouTube or Instagram pages you name | Brand onboarding | Ordinary page requests to the URLs you give |
| Pexels API | `shotbook stock`, only if you set `PEXELS_API_KEY` | Your search query and your own API key |
| Wikimedia Commons API | `shotbook stock` fallback | Your search query |
| Microsoft Edge text-to-speech | `shotbook tts` with an `edge` voice (the default) | Your script text |
| Sarvam API | `shotbook tts` with a `sarvam` voice, only if you set `SARVAM_API_KEY` | Your script text and your own API key |
| A text-to-speech endpoint you configure | Voiceover, only if you set `SHOTBOOK_TTS_URL` | Your script text and your own `TTS_API_KEY` |
| Google Fonts, jsDelivr (GSAP) | Rendering, when a scene uses them | Standard font and script requests, no project content |
| Hugging Face | First transcription, and first `check --voice` | Download of the Whisper model, no audio |
| npm and GitHub | `shotbook update`, `npx shotbook` | Standard package downloads |

Each of these services has its own privacy policy. API keys stay in your local `.env` file, and Shotbook never prints them or writes them into project files.

## Your agent

When you use Shotbook through Claude Code, Codex, or another agent, that agent's provider handles your conversation under its own privacy policy. Shotbook adds no data sharing of its own.

## Contact

Questions: open an issue at https://github.com/HustleBuddy/ShotBook/issues. Security reports: see [SECURITY.md](SECURITY.md).
