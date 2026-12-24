# Scene Catalog, Stock Media & SFX Rules (`scene-catalog`)

Author `shots.json` using Shotbook's 20 original scene kinds, or scenes you draw yourself, sequential word anchors, relative media rules, license-verified B-roll, and peak-aligned sound effects.

## Anchoring & structure (`shots.json`)

Every scene requires:
- `"at"`: an exact phrase matching `audio/words_tight.json` (or `audio/words.json`) in strictly increasing spoken order.
  Story projects can use `"line"` and `"part"` instead ([story-reel.md](story-reel.md)).
- `"kind"`: one of the 20 kinds below, or `custom`.
- Optional `"id"`: safe alphanumeric/dash/underscore identifier (must not be `"index"`).
- Optional `"sfx"`: one sound or a list of them. See [Sound effects](#sound-effects-sfx).
- Optional `"section"`: the id of a section from the top-level `sections` list. Later scenes stay in it until one names another.
- Optional `"exit"`: `rise` | `slide` | `fade` | `toss` | `cut`. Leave it out unless one exit needs to feel different.
- Optional `"hold"`: why this scene stays still on purpose, such as `"answer card people screenshot"`. `lint` and `pace` then stop asking for more movement there, and `pace` still lists the hold and its length. Use it for cards people need time to read, never to hide a scene that drags.
- Optional `"stopDownSec"`: pause background music cleanly for `N` seconds at the start of the scene for dramatic emphasis.

Never hardcode start/end seconds — Shotbook computes each scene's window sequentially until the next scene's `at` match (or end of transcript).

## The 20 Scene Kinds & Supported Fields

### Text, chapters & comparisons
| Kind | Supported fields | Best used when |
| --- | --- | --- |
| `headline` | `lines?: string[]`, `title?: string`, `accentWords?: string[]`, `strikeWords?: string[]` | Opening punch, bold claim, big number callout. `accentWords` get the accent colour, `strikeWords` get crossed out |
| `chapter` | `label?: string`, `title?: string`, `subtitle?: string` | Distinct act or section transitions |
| `callout` / `list` | `title?: string`, `items?: [{ text?, label?, atWord? }]` | Focus pill badges (`callout`) or numbered sequences (`list`) |
| `comparison` / `split` | `left?: { title?, label?, body?, src?, startOffsetSec?, clipVolume?, syncToVoice? }`, `right?:` the same | Before/after (`comparison`, defaults to `Before`/`After` + VS badge) or two-panel layouts (`split`, clean unlabelled panels when `title`/`label` omitted) |
| `endcard` | `src?: string`, `title?: string`, `subtitle?: string`, `cta?: string`, `label?: string` | Brand closing card with auto-resolved dark/light logo and high-contrast CTA pill |
| `placeholder` | `label?: string`, `note?: string`, `title?: string` | Marking a missing creator screen recording during draft layout |

### Data & flows
| Kind | Supported fields | Best used when |
| --- | --- | --- |
| `barchart` | `label?, title?, value?, min?, max?, unit?, items?: [{ label?, value?, color?, atWord? }]` | Single metric bar or multi-bar comparative benchmarks |
| `gauge` / `progress` | `label?: string`, `value?: number`, `min?: number`, `max?: number`, `unit?: string` | Semicircular dial meter (`gauge`) or milestone bar (`progress`) |
| `flow` / `graph` | `title?, label?, items?: [{ label?, text?, atWord? }]` | Step-by-step directional pipelines (`flow`) or node cards (`graph`) |

### Product UI, code, chat & B-roll
| Kind | Supported fields | Best used when |
| --- | --- | --- |
| `screen` / `browser` / `clip` | `src?: string`, `startOffsetSec?: number`, `clipVolume?: number`, `syncToVoice?: boolean`, `punchIn?`, `label?: string`, `title?: string`, `highlight?: { x, y, width, height, atWord? }` | App window (`screen`), URL toolbar frame (`browser`), or edge-to-edge clip (`clip`); automatically reserves caption bottom safe clearance when `brand.captions.enabled` is true |
| `broll` | `src?: string` (`.mp4`, `.webm`, `.mov`, `.png`, `.jpg`, `.webp`), `startOffsetSec?: number`, `clipVolume?: number`, `syncToVoice?: boolean`, `punchIn?` | Full-bleed atmospheric video or still imagery (zero text overlays) |
| `terminal` / `code` | `label?: string`, `language?: string`, `lines?: string[]` or `code?: string`, `highlightLines?: number[]` (1-based) | Shell demos (`terminal`) or line-numbered code (`code`) — prefer real `assets/` UI screenshots over synthetic `code` cards when showcasing product features |
| `chat` | `title?: string`, `items?: [{ role, text, atWord? }]` | Agent/user prompts or support thread recreations |

## Trimming clips and playing their sound

Any scene that shows a video can pick where it starts and how loud it is:

```json
{ "at": "watch this", "kind": "clip", "src": "assets/take.mp4", "startOffsetSec": 12.5, "clipVolume": 0.3 }
```

| Field | What it does |
| --- | --- |
| `startOffsetSec` | Skips this many seconds at the start of the video. The scene's length still comes from the spoken words, so there is no end time to set |
| `clipVolume` | Plays the clip's own sound. `1` is the recorded level, up to `3.98` boosts a quiet clip. Left out, the clip is silent |

- In `split` and `comparison`, put them inside `left` or `right`. Each side is trimmed on its own.
- **Use one long recording many times.** Give each scene the same `src` and a different `startOffsetSec`.
- **Keep the voiceover clear.** Start near `0.2` when someone is speaking over the clip. Use `1` only where the voiceover pauses, then run `shotbook check`.
- **Don't use `clipVolume` on the recording your voiceover came from.** The voice would play twice. Use `syncToVoice` instead (next section).
- `lint` and `build` warn when a clip is too short for its scene (it freezes on its last frame), has no sound to play, or when these fields sit on something that isn't a video. Starting past the end of the file is an error.

## Talking-head footage

When the creator filmed themselves speaking, the video is also the voiceover:

```bash
shotbook transcribe assets/take.mp4 --json
shotbook tighten assets/take.mp4 --json   # also writes assets/take_tight.mp4
```

`tighten` cuts the pauses out of the picture and the sound at the same points, so lips stay in step. Then show the tightened take wherever you like:

```json
{
  "scenes": [
    { "at": "Most people edit", "kind": "broll", "src": "assets/take_tight.mp4", "syncToVoice": true,
      "punchIn": [{ "atWord": "hand", "scale": 1.2 }, { "atWord": "Now", "scale": 1 }] },
    { "at": "three steps", "kind": "list", "items": [{ "text": "Record" }, { "text": "Cut" }],
      "pip": { "src": "assets/take_tight.mp4", "syncToVoice": true } }
  ]
}
```

**`syncToVoice: true`** plays the take in step with the voiceover, whenever the scene starts. It replaces `startOffsetSec`, and works in every scene that shows video, in `left` and `right`, and in `pip`. Always point it at the `_tight.mp4`. `lint` warns when the video and the voiceover have different lengths.

**`punchIn`** cuts to a closer view on a spoken word and stays there until the next one. It works in `broll`, `clip`, `screen`, and `browser` scenes, with pictures too.

| Field | What it does |
| --- | --- |
| `atWord` | The word it lands on. Required |
| `scale` | How close, from `1` (whole picture) to `3`. Default `1.15`. Add an entry with `1` to go back out |
| `x`, `y` | The spot to move toward, from `0` (left, top) to `1` (right, bottom). Default `0.5` and `0.4`, about where a face is |

Use one where the point changes or a word matters, about every 3 to 5 seconds. They also hide the jump where a pause was cut. Each one counts as a cut, so a long take with punch-ins doesn't trigger the long hold warning.

**`pip`** puts a small video in a corner, over any scene kind, including `custom`. It takes `src`, `syncToVoice`, `startOffsetSec`, and `clipVolume`, plus:

| Field | What it does |
| --- | --- |
| `corner` | `bottom-right` (default), `bottom-left`, `top-right`, or `top-left` |
| `size` | Width as a share of the frame's shorter side, from `0.1` to `0.8`. Default `0.32` |
| `shape` | `rounded` (default) or `circle` |

- Repeat the same `pip` on neighbouring scenes to keep it on screen. It plays straight through the cuts.
- On 9:16, use a bottom corner. The video then sits below the words and captions. Top corners cover the words.
- It stays clear of captions and labels, but not of the scene itself. Check the storyboard, and change the corner if it covers something.

For the person beside a graphic at full height, use `split` with the take on one side.

## Cover (`cover`)

A `cover` entry next to `scenes` is drawn as a picture of its own and never appears in the video:

```json
{ "scenes": [], "cover": { "kind": "headline", "title": "Why it still scans", "section": "hook" } }
```

`shotbook frames --cover` saves it to `renders/cover.png`. It takes any scene kind, including `custom`, and a `section` for its colours. A custom cover is drawn at `t` = 1.5, and can import drawing code from other files in `scenes/`. Keep the words large and near the middle, because profile grids crop the top and bottom.

## Custom scenes (`custom`)

When no built-in kind fits, draw the scene on a canvas. It sits beside normal scenes, under the same captions and labels.

```json
{ "at": "spare data", "kind": "custom", "src": "scenes/why.js", "params": { "dots": 40 }, "images": ["assets/phone.png"] }
```

```js
// scenes/why.js
export function draw(t, api) {
  const { ctx, width, colors, fonts } = api
  const local = t - api.scene.start
  ctx.fillStyle = colors.accent
  ctx.font = `800 96px ${fonts.display}`
  ctx.textAlign = 'center'
  ctx.fillText('Spare data', width / 2, 700 - 40 * Math.max(0, 1 - local * 4))
}
```

`draw` runs once per frame on a cleared canvas. **`t` is seconds in the whole video.** Work everything out from `t`: frames are drawn out of order and by several workers, so counters, timers, `Math.random()`, and `Date.now()` make the video flicker.

| `api.` | What it gives you |
| --- | --- |
| `ctx`, `width`, `height` | The canvas, in video pixels |
| `scene.start`, `.end`, `.duration` | When this scene is on screen |
| `start(line, part?)`, `end(line, part?)` | Times of a story line or part, from `story.json` |
| `cue(id)` | When the sound with that `id` plays, so a picture can hit the same moment |
| `speaker()` | Who is talking now, or `null` |
| `mouth(speaker?)` | How open a mouth is now, 0 to 1, from the voice's loudness. 0 while someone else talks |
| `params` | The scene's `params`, so one file can draw several scenes |
| `image(path)` | A picture listed in the scene's `images` |
| `random(seed)` | A fixed "random" number from 0 to 1 for that seed |
| `colors`, `fonts` | Brand tokens, already recoloured for the scene's section |

- For people who blink, talk, and change mood, start from the `story-reel` starter's `scenes/kit.js` ([story-reel.md](story-reel.md)).
- Keep the code in `scenes/`. Files there can import each other. The background is transparent until you paint it.
- Custom scenes start and end with a cut. Draw your own transitions, or use a section `wipe`.
- `shotbook build` draws every custom scene in a hidden browser and reports `sceneIssues`: crashes, frames that change between draws, text cut off at the edges, and on 9:16, text where Instagram puts its own buttons (keep y 269 to 1248, x 65 to 1015). A crash also shows its message in the storyboard and makes `build` exit with 1.
- It only measures text drawn straight onto `ctx`. Look at the storyboard for overlapping shapes and captions.

## Motion, sections & kinetic captions

Scenes hold still by default. Motion turns on when `brand/design.json` sets `pace.profile`, or when `shots.json` has `sections`:

| `pace.profile` | Feels like | Use for |
| --- | --- | --- |
| `calm` | Slow drift, no camera pushes | Tutorials, long explainers, code walkthroughs |
| `standard` | A push-in when a scene goes quiet | Product demos, launch videos |
| `punchy` | Quick pushes, word trails, moving texture | Reels, Shorts, TikTok |

With motion on, headline words land as they're spoken, items land on their `atWord`, and the camera moves when nothing else does. So the best way to add energy is to **give every item an `atWord`**, not to add more scenes.

**Sections** group scenes under one background, with an optional label and counter that stay put while scenes change:

```json
{
  "counter": { "label": "Part", "total": 3 },
  "sections": [
    { "id": "hook", "label": "Hook", "count": 1 },
    { "id": "proof", "label": "Proof", "count": 2, "theme": "accent" },
    { "id": "ask", "label": "Your turn", "count": 3, "theme": "light", "wipe": "slide" }
  ],
  "scenes": [
    { "at": "Three seconds", "kind": "headline", "section": "hook" },
    { "at": "Here's the proof", "kind": "callout", "section": "proof" }
  ]
}
```

- `theme`: `light`, `dark`, or `accent` (the brand accent becomes the background). Shotbook adjusts text colours so they stay readable.
- `wipe`: `halftone` (default), `slide`, or `cut`. A wipe only plays when the background colour changes.
- Section labels and the counter are on-screen text. Use words from the script, or get them approved at the storyboard.
- Two to four sections suit a 30-60 second video. A new colour every scene stops meaning anything.

**Kinetic captions** (`captions.mode: "kinetic"` in `brand/design.json`) land one word at a time instead of showing a phrase in a pill:

- `captions.position`: `bottom` (default) or `top`. Use `top` on 9:16 when scenes need more room.
- `fonts.accent`: an optional second font for words in the scene's `accentWords`.
- Captions step aside when a `headline` already shows every spoken word.
- `shotbook render --ass-captions` can't draw them. Leave that flag off.

## Media Path Rules (strictly enforced by compiler)

1. Check `assets/README.md` (and `shotbook assets --json`) first — whenever a beat refers to the creator's product or logo, reference their real image (`assets/...`, or `../assets/...` from child video folders under a shared channel root) in `screen`, `browser`, `clip`, `split`, or `endcard` rather than generic stock.
2. Every `src` **must be a relative path inside the project directory** (or inside the immediate sibling channel-root `../assets/` directory). Remote URLs (`https://`), absolute paths, other `..` escapes, and `.svg` paths in scene media tags are rejected by the compiler.
3. Supported extensions: raster `.png`, `.jpg`, `.webp` and video `.mp4`, `.webm`, `.mov`.
4. If an `assets/README.md` uses another tool's vocabulary (`still=True`, a `full` shot kind, `edit_kit`), map it to Shotbook kinds: a still screenshot is `screen` / `browser` with an image `src`, and a full-bleed image or video is `broll` or `clip`.

## Recording the creator's own product

Some apps hide their windows from screen capture on purpose: interview or meeting overlays, password managers, DRM video players, and Electron apps that call `setContentProtection(true)`. OBS, Windows Game Bar, macOS screen recording, and browser tab capture all record those windows as blank or black.

- **Check before asking for a recording.** Search the creator's repo for `setContentProtection`, `SetWindowDisplayAffinity`, or `NSWindowSharingNone`, or ask whether the app is meant to be invisible on screen share.
- **If it is protected,** ask the creator to record with that protection turned off (a dev or demo build, or a settings toggle if the app has one), or use existing still screenshots and transparent UI cutouts from `assets/` in `screen` / `split` scenes.
- **Never fake a protected capture** with a generated image that claims to be real product UI.
- **Selling the hidden-window feature itself?** Show it as a `comparison` or `split` scene (what the user sees vs what a viewer sees) built from real screenshots.

## Stock & AI Visual Waterfall (`shotbook stock`)

When a beat needs B-roll that does not live in `assets/`:

```bash
shotbook stock "<concrete visual query>" --orientation landscape --json
```

Use `--orientation portrait` for `9:16` reels or `square` for `1:1`.

1. **Tier 1 (Pexels API):** Uses `PEXELS_API_KEY` from `.env` when present.
2. **Tier 2 (Wikimedia Commons):** Automatic fallback checking orientation, resolution, and safe commercial licenses (writes provenance to `assets/broll/stock_manifest.json`).
3. **Tier 3 (AI prompt handoff):** If neither Pexels nor Wikimedia yields a clean match, `shotbook stock` returns `"status": "needs_ai_generation"` with a ready `prompt` tailored to your project context. Refine it using `brand/design.json` colors and save the generated raster image inside `assets/broll/`.
4. Always inspect downloaded or generated images visually before shipping, and include `CC BY` credits from `stock_manifest.json` in video descriptions when publishing.

## Sound effects (`sfx/`)

- Run `shotbook sfx init` for a starter pack: `whoosh`, `riser`, `pop`, `tick`, `thud`, `ding`, `wrong`, `sparkle`. Shotbook makes them itself, so they need no licence. Your own `.wav` files in `sfx/` work the same way.
- A scene takes one sound or a list. Each is a name, or an object:
  ```json
  "sfx": [
    "whoosh",
    { "name": "ding", "atWord": "works", "volume": 0.4 },
    { "id": "tear", "name": "thud", "line": "hook", "part": 1, "offsetSec": 0.2 }
  ]
  ```

| Field | What it does |
| --- | --- |
| `name` | File name in `sfx/`, without `.wav`. `lint` warns when the file is missing |
| `atWord` | Plays on this spoken word. Without `atWord` or `line`, it plays as the scene starts |
| `line`, `part` | Plays on a story line or part ([story-reel.md](story-reel.md)) |
| `offsetSec` | Moves it later, or earlier when negative |
| `align` | Which moment of the sound lands there: `peak` (default for `whoosh`, `riser`), `onset`, or `end` |
| `volume` | 0.25 by default |
| `id` | Lets a custom scene read the time with `api.cue("tear")` |

- **Use one cue for the sound and the picture.** Give the sound an `id` and draw from `api.cue(id)`, so they can't drift apart.
- Maintain at least `brand.audio.minSfxGapSec` (`0.35 s`) between sequential cues; avoid stacking SFX on dense speech bursts. A busy story reel can lower that number. Then run `shotbook check --voice`, which measures whether the voice still stands out.
