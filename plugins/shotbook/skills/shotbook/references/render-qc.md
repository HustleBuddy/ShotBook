# Render, Storyboard & Frame Quality Control (`render-qc`)

Never mark an edit finished just because `shotbook render` exited `0`. Pass every gate below and record creator preferences as dated rules.

## Gate 1 — Compile, lint & inspect `storyboard` before full render

Run build + storyboard stills first:

```bash
shotbook build --json
shotbook storyboard --json
```

`shotbook build --json` automatically surfaces lint `warnings` (long holds, missing media, code cards when screenshots exist, transcript gaps); use `shotbook lint --json` anytime for fast preflight validation, and `shotbook storyboard --json` caches unchanged stills automatically (pass `--force` to re-snapshot every scene). Check build telemetry and **visually inspect** `storyboard/contact-sheet.jpg` plus key `storyboard/scene-*.png` stills:

- **Zero anchor drift:** Every `shots.json` `at` phrase resolved cleanly in sequential transcript order.
- **Zero visual holds > brand pace:** Check long scenes against `brand.pace.maxHoldSec` (`3.5 s` default) and split long monologues with focused visuals (`callout`, `split`, `highlight`, `broll`).
- **No dead cues or flat stretches:** Fix `UNSPOKEN_CUE` (an `atWord` nobody says in that scene) and `FLAT_STRETCH` (a long gap with nothing new) warnings before rendering.
- **Safe margins & captions:** Confirm captions stay inside safe bottom bounds (`captions.maxBottomY`), clear of app buttons on 9:16 (no `CAPTIONS_UNDER_APP_BUTTONS` warning), and never overlap badges, charts, or UI bottom controls.
- **No clipped text or squashed media:** Long headlines wrap cleanly; portrait vs landscape images (`broll`, `screen`) fit without awkward cropping or stretched aspect ratios.
- **No ungrounded stock:** Product claims use real `assets/` screenshots/recordings (`screen`, `clip`, `split`) rather than generic stock.

- **Moments between stills:** A storyboard shows one frame per scene. For animated or `custom` scenes, look closer without rendering:

  ```bash
  shotbook frames --every 1 --json          # numbered contact sheets of the whole video
  shotbook frames --at 1.2,8.4 --json       # full-size PNGs at exact seconds
  shotbook frames --cover --json            # renders/cover.png, from `cover` in shots.json
  ```

  Stills land in `renders/frames/` and replace the last ones. Look at every contact sheet, and check both sides of each cut.

Fix `shots.json` layout or copy issues here — re-rendering stills takes seconds instead of waiting for full MP4 capture.

## Gate 2 — Render MP4 & pass `shotbook check` audio + frame verification

```bash
shotbook render --json
shotbook check --json --save-frames
```

Each render gets the next number (`renders/<name>_v01.mp4`, `_v02`, and so on), so earlier versions stay for comparison. `check` and `pace` read the highest number. `--out <file>` writes to an exact path instead and replaces what is there. Read `outMp4` in the JSON for the file name, and tell the creator which number to watch.

Use a command timeout `>= 120s` when running `shotbook render` instead of short polling loops. Optional render speed flags: `--quality draft` (fast motion iteration before final `looks` render) and `--ass-captions` (FFmpeg `.ass` subtitle burn-in instead of transparent HTML caption compositing). `--save-frames` writes sampled PNGs directly into `renders/qc/` for visual inspection.

`shotbook check` runs Shotbook's built-in WAV PCM envelope/peak analyzer, FFmpeg `ebur128` meter, speech-vs-music RMS headroom check, and sampled RGB24 video frame audit:

- **Integrated loudness:** Must fall within `brand.audio.targetLufs ± 1.0 LUFS` (`-14 LUFS` default -> `-15` to `-13 LUFS`).
- **True peak:** Must stay `<= brand.audio.maxTruePeakDbtp` (`-1.0 dBTP` default) to prevent streaming distortion/clipping.
- **SFX spacing:** Transition cues stay at least `brand.audio.minSfxGapSec` (`0.35 s` default) apart so overlapping sounds don't clutter speech.
- **Speech-vs-music headroom:** When background music is active, effective music RMS must sit at least `12 dB` below voiceover RMS.
- **Sampled frame audit:** Samples frames across every scene (or evenly across the video) to verify non-blank content, exact output resolution matching `shotbook-build.json`, and valid `captions.maxBottomY` bounds.
- **Pace:** Reports a motion score. It doesn't fail the check, except that more than 3 large flashes in one second always fails, because it can trigger seizures.
- **Voice check (`--voice`):** Transcribes the render, lists words that don't match the script, and measures the voice against the sound effects line by line. Use it for generated voices. How to read it: [story-reel.md](story-reel.md).
- **Failure rule:** If `passed` is `false` (`check` exits non-zero), fix audio gain/spacing or broken scenes, re-render, and re-run `shotbook check --json`. Never report audio or frames as clean without a passing measurement.

### Score the motion (`shotbook pace`)

```bash
shotbook pace --json
```

`pace` scores how much the newest render moves against `brand.pace.profile` (or `--profile calm|standard|punchy`), and exits non-zero when a target is missed. Without a profile it uses `standard`, which older, still-style videos won't pass.

- **Read `weakMoments` first.** Each has a time, the words spoken, the scene, and a fix. Work through them in order.
- **Fix the edit, not the number.** Put items on spoken words, split a long scene, or add a `highlight`. Don't add movement that says nothing.
- **Some stillness is right.** Mark a card people need time to read with `hold` and a reason. `pace` leaves it out of the still and wait checks, and lists it under `holds`. Tell the creator about each one.
- **Match the profile to the video.** A tutorial that fails `punchy` isn't broken. Set `calm`.
- **A high score doesn't mean a good video.** It measures movement, not taste, so still watch the render.

## Gate 3 — Visual transition & QC frame inspection

Inspect the sampled stills in `renders/qc/` written by `shotbook check --json --save-frames`. Only when checking a specific transition cut or `highlight` entrance (`startSec - 0.06`, `startSec + 0.06`, `startSec + 0.35`), extract a targeted frame instead of re-scanning the entire MP4:

```bash
ffmpeg -y -ss <t> -i renders/<name>_v02.mp4 -frames:v 1 renders/qc/cut-check.png
```

Check for common render defects:
- Stuck intermediate opacity/transform states right after a cut
- Text or highlight rectangles misaligned from UI buttons on `screen` scenes
- Unexpected OS taskbar, browser tabs, dev-tools chrome, or watermarks inside recorded clips
- Flash frames (`< 0.2 s` accidental slice between scenes)

Delete temporary `renders/qc/` frames only if the creator doesn't want QA snapshots kept.

## Gate 4 — Persist creator feedback as dated brand rules

Any time the creator corrects layout, pacing, color usage, captions, or audio balance, append a dated entry under `## Changed` in `brand/design.md` (and update `brand/design.json` fields or `rules[]`) so future videos never repeat the mistake:

```markdown
## Changed
- 2026-11-28: Always duck background music by an extra 3 dB during `terminal` and `code` walkthrough beats.
```
