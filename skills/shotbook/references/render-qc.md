# Render, Storyboard & Frame Quality Control (`render-qc`)

Never mark an edit finished just because `shotbook render` exited `0`. Pass all four deterministic gates below and record creator preferences as dated rules.

## Gate 1 — Compile & inspect `storyboard` before full render

Run build + storyboard stills first:

```bash
shotbook build --json
shotbook storyboard --json
```

Check build telemetry and **visually inspect** `storyboard/index.html` plus key `storyboard/scene-*.png` stills:

- **Zero anchor drift:** Every `shots.json` `at` phrase resolved cleanly in sequential transcript order.
- **Zero visual holds > brand pace:** Check long scenes against `brand.pace.maxHoldSec` (`3.5 s` default) and split long monologues with focused visuals (`callout`, `split`, `highlight`, `broll`).
- **Safe margins & captions:** Confirm captions stay inside safe bottom bounds (`captions.maxBottomY`) and never overlap badges, charts, or UI bottom controls.
- **No clipped text or squashed media:** Long headlines wrap cleanly; portrait vs landscape images (`broll`, `screen`) fit without awkward cropping or stretched aspect ratios.
- **No ungrounded stock:** Product claims use real `assets/` screenshots/recordings (`screen`, `clip`, `split`) rather than generic stock.

Fix `shots.json` layout or copy issues here — re-rendering stills takes seconds instead of waiting for full MP4 capture.

## Gate 2 — Render MP4 & pass `shotbook check` audio + frame verification

```bash
shotbook render --json
shotbook check --json
```

Pass `--save-frames` to `shotbook check` to write sampled PNGs into `renders/qc/` for manual inspection.

`shotbook check` runs Shotbook's built-in WAV PCM envelope/peak analyzer, FFmpeg `ebur128` meter, speech-vs-music RMS headroom check, and sampled RGB24 video frame audit:

- **Integrated loudness:** Must fall within `brand.audio.targetLufs ± 1.0 LUFS` (`-14 LUFS` default -> `-15` to `-13 LUFS`).
- **True peak:** Must stay `<= brand.audio.maxTruePeakDbtp` (`-1.0 dBTP` default) to prevent streaming distortion/clipping.
- **SFX spacing:** Transition cues stay at least `brand.audio.minSfxGapSec` (`0.35 s` default) apart so overlapping sounds don't clutter speech.
- **Speech-vs-music headroom:** When background music is active, effective music RMS must sit at least `12 dB` below voiceover RMS.
- **Sampled frame audit:** Samples frames across every scene (or evenly across the video) to verify non-blank content, exact output resolution matching `shotbook-build.json`, and valid `captions.maxBottomY` bounds.
- **Failure rule:** If `passed` is `false` (`check` exits non-zero), fix audio gain/spacing or broken scenes, re-render, and re-run `shotbook check --json`. Never report audio or frames as clean without a passing measurement.

## Gate 3 — Post-render FFmpeg frame QC

Coding agents cannot watch video playback continuously, so extract rendered frames around transitions and inspect them visually:

1. **Scene-change spike check:**
   ```bash
   ffmpeg -y -i renders/out.mp4 -vf "select='gt(scene,0.25)',showinfo" -vsync vfr render_qc/scene-%03d.png
   ```
2. **Cut & highlight boundary check (`±0.06 s`):** Around key transitions and UI `highlight` box entrances (`startSec - 0.06`, `startSec + 0.06`, `startSec + 0.35`), extract targeted stills:
   ```bash
   ffmpeg -y -ss <t> -i renders/out.mp4 -frames:v 1 render_qc/cut-check.png
   ```
3. **Check for common render defects:**
   - Stuck intermediate opacity/transform states right after a cut
   - Text or highlight rectangles misaligned from UI buttons on `screen` scenes
   - Unexpected OS taskbar, browser tabs, dev-tools chrome, or watermarks inside recorded clips
   - Flash frames (`< 0.2 s` accidental slice between scenes)

Delete temporary `render_qc/` scratch frames once verified (unless the creator asks to keep QA snapshots).

## Gate 4 — Persist creator feedback as dated brand rules

Any time the creator corrects layout, pacing, color usage, captions, or audio balance, append a dated entry under `## Changed` in `brand/design.md` (and update `brand/design.json` fields or `rules[]`) so future videos never repeat the mistake:

```markdown
## Changed
- 2026-11-28: Always duck background music by an extra 3 dB during `terminal` and `code` walkthrough beats.
```
