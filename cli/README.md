# Shotbook

**Turn your voiceover or script into an on-brand video, edited in code.**

Shotbook learns your brand from your website, logos, screenshots, mascots, and YouTube or Instagram, then plans word-synced scenes with your own assets, shows a storyboard, renders the MP4 with [HyperFrames](https://github.com/heygen-com/hyperframes), and checks loudness and frames.

It is a CLI plus an agent skill: your coding agent (Claude Code, Codex, Cursor, Gemini CLI, OpenCode) drives it for you.

> Pre-release (`v0.1.x`). Runs locally on your computer. Browser chat apps (ChatGPT, claude.ai) can't run it.

## Install

```bash
npm i -g shotbook
shotbook doctor   # check FFmpeg, HyperFrames, Python, Whisper; prints fixes
shotbook skill    # teach your installed coding agents to use Shotbook
```

Just trying it? Every command also runs without installing as `npx shotbook <command>`.

Claude Code users can install the skill as a plugin instead:

```
/plugin install shotbook --marketplace HustleBuddy/ShotBook
```

### Requirements

| Dependency | Install | Used for |
| --- | --- | --- |
| Node.js 22+ | [nodejs.org](https://nodejs.org) | The CLI |
| FFmpeg | `ffmpeg` and `ffprobe` on `PATH` | Silence tightening, loudness checks |
| HyperFrames | `npm i -g hyperframes` | Storyboard stills and MP4 rendering |
| Python 3.10+ | [python.org](https://www.python.org) | Media worker |
| `faster-whisper`, `edge-tts` | `pip install faster-whisper edge-tts Pillow` | Transcription and free TTS (optional) |

## Quick start

```bash
shotbook init saas-demo my-first-video
shotbook build --project my-first-video
shotbook storyboard --project my-first-video
```

Then ask your agent: *"Make a 60-second video for my product launch."*

Full docs, commands, and starters: [github.com/HustleBuddy/ShotBook](https://github.com/HustleBuddy/ShotBook).

## License

MIT
