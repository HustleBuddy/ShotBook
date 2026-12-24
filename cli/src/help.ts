/** Per-command usage text shown by `shotbook <command> --help`. */
export const COMMAND_HELP: Record<string, string> = {
  doctor: `Usage: shotbook doctor [--json]

Check FFmpeg, HyperFrames, Python, Whisper, Edge TTS, and skill sync.`,

  update: `Usage: shotbook update [--check] [--force] [--json]

Update Shotbook (npm or source checkout) and sync agent skills.

  --check                  Only report whether an update is available
  --force                  Source checkout with local changes: skip git pull,
                           still rebuild and sync skills`,

  init: `Usage: shotbook init [starter] [dir] [--brand-only] [--json]

Create a project from a starter:

  saas-demo                16:9 product walkthrough
  short-reel               9:16 reel with one voice
  story-reel               9:16 story with drawn people and several voices
  explainer                16:9 explainer with a chart and a comparison

  --brand-only             Scaffold brand/ only, without starter script, shots, or audio`,

  brand: `Usage: shotbook brand <check|preview|init> [options] [--json]

  check                    Validate WCAG contrast, caption bounds, logos, and assets
  preview                  Run check and write brand/preview.html
  init                     Scaffold brand/design.json and brand/design.md

Options for init:
  --name <name>            Brand name
  --theme <dark|light>     Default video theme
  --website <url>          Website to record under sources
  --youtube <@handle>      YouTube handle
  --instagram <@handle>    Instagram handle
  --force                  Overwrite existing brand files

  --out <file>             Write the preview to another path`,

  assets: `Usage: shotbook assets [--update-readme] [--json]

Scan assets/ for dimensions, transparency, and roles.

  --update-readme          Rewrite assets/README.md from the scan`,

  skill: `Usage: shotbook skill [--off] [--quiet] [--json]

Install the Shotbook skill into detected coding agents.

  --off                    Remove the installed skill copies
  --quiet                  Print nothing on success`,

  tts: `Usage: shotbook tts [script.txt | story.json] [options] [--json]

Generate a voiceover. Edge TTS also writes script-exact audio/words.json.
An older tightened voice is renamed and kept, so builds use the new one.

A story.json has several lines, each with its own speaker. Its voices are set in
the file, so only --out and --words apply. It writes audio/voice_tight.wav and
audio/words_tight.json, and reuses unchanged lines from audio/tts-cache.

  --provider <name>        edge (free, default), sarvam (needs SARVAM_API_KEY),
                           or custom (your endpoint from .env)
  --voice <name>           Voice, e.g. en-US-AndrewNeural or en-IN-PrabhatNeural
                           (list them with: edge-tts --list-voices)
  --rate <percent>         Speaking rate, e.g. "+5%"
  --model <name>           Provider model, e.g. bulbul:v3 (sarvam, custom)
  --language <code>        Spoken language, e.g. hi-IN (sarvam, custom)
  --out <file>             Audio output (default audio/voice.mp3)
  --words <file>           Word timings output (default audio/words.json)
  --no-words               Skip writing word timings`,

  transcribe: `Usage: shotbook transcribe [audio] [options] [--json]

Write word-level timestamps to audio/words.json with local faster-whisper.
An older tightened voice is renamed and kept, so builds use the new words.

  --language <code>        Spoken language, e.g. en or hi (default: auto-detect).
                           Set it for any non-English or mixed-language narration.
  --model <size>           Whisper model: tiny, base (default), small, medium, large-v3
  --device <cpu|cuda>      Where to run Whisper (default cpu)
  --threads <n>            CPU threads
  --out <file>             Output path (default audio/words.json, or
                           audio/words_tight.json for audio/voice_tight.wav)`,

  tighten: `Usage: shotbook tighten [audio or video] [--transcript <file>] [--json]

Trim long pauses, normalize loudness, and remap word timings to
audio/voice_tight.wav and audio/words_tight.json.

Give it a video, such as assets/take.mp4, to cut the picture at the same points.
That also writes assets/take_tight.mp4. Your original file stays as it is.`,

  captions: `Usage: shotbook captions [transcript] [options] [--json]

Export .srt and styled .ass captions from word timestamps.

  --format <srt|ass|both>  Which files to write (default both)
  --max-words <n>          Most words per caption
  --out <file>             Output path`,

  stock: `Usage: shotbook stock "<query>" [options] [--json]

Fetch license-safe B-roll: Pexels, then Wikimedia Commons, then an AI prompt.

  --orientation <landscape|portrait|square>  Default landscape
  --out <dir>              Where to save the file`,

  lint: `Usage: shotbook lint [--json]

Validate shots.json media, holds, and transcript gaps without building.`,

  build: `Usage: shotbook build [--json]

Match shots.json against the transcript and compile HyperFrames scenes.`,

  storyboard: `Usage: shotbook storyboard [--force] [--json]

Render one still per scene plus storyboard/index.html.

  --force                  Re-snapshot every scene, ignoring the cache`,

  render: `Usage: shotbook render [options] [--json]

Render the final MP4 via HyperFrames and FFmpeg. Each render gets the next number,
such as renders/launch_v02.mp4, so earlier versions stay.

  --quality <level>        draft, looks, standard, delivery, or high
  --ass-captions           Burn in .ass subtitles with FFmpeg
  --gpu                    Use GPU video encoding
  --browser-gpu            Force GPU in the capture browser
  --no-browser-gpu         Disable GPU in the capture browser
  --fast-capture           Use HyperFrames' experimental fast capture
  --workers <n>            Parallel capture workers
  --out <file>             Exact output path. Replaces that file if it exists`,

  sfx: `Usage: shotbook sfx init [--force] [--json]

Add a small pack of starter sounds to sfx/: whoosh, riser, pop, tick, thud, ding,
wrong, and sparkle. Shotbook makes them on your computer, so they need no licence.

  --force                  Replace sounds you already have with the same names`,

  frames: `Usage: shotbook frames [--at <times>] [--every <seconds>] [--cover] [--json]

Save full-size stills of the built video, without rendering it. Needs \`shotbook build\`.

  --at <times>             Exact seconds, separated by commas: --at 1.2,8.4
  --every <seconds>        One frame every so often, for a contact sheet: --every 1
  --cover                  Draw the \`cover\` entry of shots.json to renders/cover.png.
                           It never appears in the video

Stills and contact sheets go to renders/frames/ and replace the last ones.`,

  check: `Usage: shotbook check [file] [--save-frames] [--voice] [--json]

Audit loudness (-14 LUFS), true peak, SFX spacing, and sampled frames.

  --save-frames            Write sampled frames to renders/qc/
  --voice                  Transcribe the video on this computer, list words that don't
                           match the script, and warn when sound effects crowd a line

Options for --voice:
  --model <name>           Whisper model (default: large-v3-turbo, a 1.6 GB download
                           the first time)
  --language <code>        Spoken language, like hi or en (default: from story.json)`,

  pace: `Usage: shotbook pace [file] [--profile <name>] [--json]

Score how much a video moves, then list weak moments with the words spoken there.
Reads the newest MP4 in renders/ when no file is given. Exits 1 when a check fails.
The score measures pacing. It does not predict views.

  --profile <name>         calm, standard, or punchy
                           (default: pace.profile in brand/design.json, else standard)`,
}
