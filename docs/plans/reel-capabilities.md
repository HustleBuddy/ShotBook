# Reel capabilities plan

This doc plans how Shotbook gains the capabilities shown in a 52-second reference reel: constant motion, kinetic captions, a presenter, talking-head edits, style packs, and a motion score.

**Status:** Phases 0 and 2 are built (2026-12-22). Phase 1 works, but its targets still need checking against five ranked reference videos. Parts of phases 4 and 5 arrived with story reels (2026-12-23): custom scenes, a sound effects pack, and people with moods and moving mouths who live inside a scene. A presenter who stays on screen across every cut is still proposed, like phases 6 and 7. Most of phase 3 is built (2026-12-24): `tighten` cuts a take's picture and sound together, and scenes have `syncToVoice`, `punchIn`, and `pip`. Still to do there: `--fillers`, `cutout`, and a `talking-head` starter.

**The main finding:** Shotbook already covers most of the pipeline the reel advertises. What it lacks is motion. Scenes slide 12 px, settle in 0.3 s, and then sit still.

| Measured the same way | Reference reel | `saas-demo` | `short-reel` |
| --- | --- | --- | --- |
| Average motion (frame-to-frame brightness change) | 5.45 | 0.25 | 0.22 |
| Big moments per second | 0.61 | 0.24 | 0.00 |
| Share of time nearly still | 0% | 87% | 84% |
| Longest still stretch | 0.23 s | 2.1 s | 1.3 s |

*Our own formula, on draft renders at 30 fps and 180 px wide. The starters are tiny fixtures (8.5 s and 4.9 s), so read this as the size of the gap, not an exact score.*

---

## What the reel shows, and where we stand

| Time | Capability | Shotbook today | Gap |
| --- | --- | --- | --- |
| 0:06 | Video made from code | Yes | None |
| 0:19 | One line in, finished file out (script, voice, scenes, render) | Every command exists | The skill has no one-line path; it starts with a long intake |
| 0:27 | Talking head: cuts pauses, adds captions, punch-ins and layouts | `tighten` cuts picture and sound; `punchIn`, `pip`, and `split` | No `cutout`, and no list of "um" and "uh" to approve |
| 0:35 | Four styles: print, 3D, toybox, talking head | One look | No style packs, no 3D |
| 0:39 | "In your colours" | `brand/design.json` | No light, dark, or accent sections inside one video |
| 0:40 | Scene library | 20 kinds, mostly static cards | Few kinds built for reels, and no way to add a one-off scene |
| 0:43 | Hook patterns, pacing rules, kinetic captions | Pill captions, 3.5 s max hold | No hook or pacing rules; captions show a whole phrase at once |
| 0:46 | Scores its own motion, lists weak moments, fixes them | `check` covers loudness and blank frames | No motion score |
| All | Presenter with about a dozen poses and a moving mouth | None | New |
| All | A prop, section label, and counter that survive every cut | Not possible | Every scene is an opaque page with a hard cut |
| All | Halftone wipes, motion trails, rolling numbers, stamps, strike-throughs | None | New |

**Sound:** the reel measures -14.1 LUFS and -3.0 dBFS peak, which `shotbook check` would pass. Its pauses drop to about -35 to -41 dB with short peaks inside them, which fits sound effects over little or no music.

## Ground rules

- **Capabilities, not assets.** We don't copy the reel's character, folder prop, layouts, wording, or code. Every scene and motion helper is written from scratch (D-001).
- **Exact words still win.** Section labels and stamps are on-screen text, so they use script words or get approved at the storyboard.
- **Voice first and storyboard first stay.** One-line mode asks one question about voice, then runs.
- **A presenter is the creator's own** character or likeness, never someone else's.
- **The motion score measures pacing.** It does not predict views, and we never say it does.

---

## The core change: a layer stack

Today `engine/src/compiler.ts` writes each scene as a full opaque page. Nothing can live across a cut, so a presenter, a wipe, or talking-head footage can't exist. Scenes become transparent and sit in a stack:

```text
z 20  captions      kinetic or pill
z 18  chrome        section label + counter
z 15  presenter     poses, mouth, blinks
z 12  prop          optional object that persists across scenes
z 10  scenes        transparent, with enter / build / exit motion
z  5  footage       talking-head video, layouts, punch-ins
z  0  backdrop      section colour, texture, wipes between sections
```

The backdrop owns the wipes. A wipe grows the next section's colour under the content, so scenes don't need to overlap in time.

The same change splits `compiler.ts` (1,303 lines) into `engine/src/scenes/`, `engine/src/layers/`, and `engine/src/motion.ts`.

Proposed `shots.json` additions. Every field is optional, so existing files keep building:

```json
{
  "style": "print",
  "counter": { "label": "MYTHS", "total": 3 },
  "sections": [
    { "id": "hook", "label": "one folder", "theme": "light" },
    { "id": "myth-1", "label": "won't go viral", "theme": "dark", "count": 1, "wipe": "halftone" }
  ],
  "scenes": [
    {
      "at": "My reels got",
      "section": "myth-1",
      "kind": "counter",
      "items": [{ "value": 72000, "atWord": "72,000" }],
      "presenter": { "pose": "shocked", "atWord": "reels" },
      "exit": "toss"
    }
  ]
}
```

---

## Phases

Each phase ships on its own, with tests, docs, and skill updates in the same commit. Size is relative: S, M, or L.

### Phase 0: Groundwork (S)

| Task | Why | Files |
| --- | --- | --- |
| Give every scene `<video>` an `id` and an untimed wrapper | `hyperframes check` reports two errors on video scenes. Our test render still played, so this is a risk and not a visible bug. | `engine/src/compiler.ts` |
| Join split numbers | Whisper returned "72,000" as `72` and `,000,`. Captions would show it broken and `atWord: "72,000"` would never match. | `worker/adapters/transcribe.py`, `engine/src/align.ts` |
| Keep 9:16 captions inside app safe areas | The checker flags our captions as under the TikTok, Reels, and Shorts buttons | `engine/src/captions.ts` |
| Run `hyperframes check` on built starters in CI | Stops these coming back | `.github/workflows/ci.yml` |

**Done when:** a video-scene fixture and all starters pass `hyperframes check` with zero errors.

### Phase 1: Motion score (M)

This comes first because it tells us whether every later phase worked.

- New command: `shotbook pace [file] --json`, with the maths in `engine/src/pace.ts` and FFmpeg doing the frame reads. `shotbook check` includes a one-line summary.
- Checks: average motion, big moments per second, still share, longest still stretch, first payoff within 1.5 s, longest gap between visible changes, and a flash-safety limit (no more than 3 large flashes per second).
- The fix list names the time, the spoken words, and a suggestion: `7.4-7.6s "36,000 views": add a beat, a secondary motion, or a camera move`.
- `brand.pace.profile`: `calm`, `standard`, or `punchy`. A product walkthrough shouldn't be pushed to reel speed.
- `shotbook lint` gets a cheap version that counts planned motion events, so most flat stretches are caught before rendering.

**Done when:** the score ranks a set of at least five reference videos in the same order a person does, and thresholds are set from that set rather than from one reel.

### Phase 2: Layers, motion kit, and kinetic captions (L)

- The layer stack above, plus sections, theme flips, counter, and wipes (`halftone`, `slide`, `cut`).
- `motion.ts`: `enter`, `drift`, `exit`, `trail`, `stamp`, `strike`, `type`, `count`, and `draw`. All are finite and seeded, so any frame renders the same way twice.
- Give all 20 existing scene kinds an entrance, a word-timed build, a slow drift, and an exit.
- Captions: `captions.mode` is `pill` (today) or `kinetic`. Kinetic is word by word, top or bottom, with accent words in a second font (`fonts.accent`).

**Done when:** `short-reel` passes `pace` on `punchy`, `saas-demo` passes on `standard`, and old projects still build unchanged.

### Phase 3: Talking head (L)

- `shotbook tighten assets/take.mp4` finds the pauses once, snaps every cut to a frame, and applies the same list to picture and sound. Without snapping, lip sync drifts a little more at each cut.
- Handle phone footage first: rotation, variable frame rate, HDR.
- `--fillers` lists "um" and "uh" in `audio/cuts.json` for approval. It never removes words on its own. Whisper often leaves fillers out of transcripts, so this will miss some.
- Layouts per scene: `full`, `split` (graphics above, person below), `pip`, and `cutout`. Punch-ins land on a word: `"punchIn": { "atWord": "free", "scale": 1.15 }`.
- `cutout` uses the optional `hyperframes remove-background`, which runs a local model.
- New starter: `talking-head`.

**Done when:** a 60 s take with at least 10 cuts stays within one frame of sync at the end.

### Phase 4: Presenter (M)

- `brand/presenter/` holds transparent PNG poses on one canvas size, plus `presenter.json`. Start with `idle`, `point`, `explain`, `think`, `shocked`, and `cheer`.
- Mouth follows the voice level using our WAV analyzer. Blinks and breathing are seeded.
- A missing pose falls back to `idle` with a warning. `shotbook assets` checks transparency and matching sizes.
- New skill guide `references/presenter.md`: how to make a consistent pose sheet from the creator's own character.

**Done when:** a presenter runs across every cut in a 30 s test without a jump or a pose pop.

### Phase 5: Reel scenes, hooks, and sound (L)

| New kind | Use |
| --- | --- |
| `phones` | One to three device frames playing real clips |
| `deck` | A fan of cards that flip on their words |
| `counter` | Rolling digits |
| `prompt` | Text typed into a prompt box in time with the voice |
| `checklist` | Steps that complete as they're spoken |
| `myth` | A claim, a strike-through, a verdict stamp |
| `grid` | Slots that fill one by one |
| `scorecard` | A dial and a list of checks |
| `comments` | A comment-a-keyword call to action |
| `custom` | A one-off scene from `scenes/<id>.html` in the project |

- **`custom` matters most.** The reel's best moment, a casino that builds itself while the prompt is typed, can't come from a template. Custom scenes get brand colours, word timings, and the motion kit. The compiler rejects network calls, clocks, and unseeded randomness.
- `shotbook sfx init`: procedural clicks, pops, whooshes, and stamps (already in roadmap Phase 2). Motion events can trigger them, within the 0.35 s gap rule.
- New skill guide `references/hooks-and-pacing.md`: hook shapes, payoff by 1.5 s, one build per spoken idea, contrast between sections.

**Done when:** each kind has a storyboard still, a compiler test, and a catalog entry.

### Phase 6: Style packs (L)

A style is a token set for borders, shadows, texture, type, motion feel, and wipe. Brand colours always win.

1. `clean`: today's look, still the default.
2. `print`: ink outlines, halftone shadows, paper texture.
3. `3d` and `toybox`: one Three.js runtime with two sets of models and lights. **Start with a test:** one 5 s scene, rendered twice, checked for matching frames and render time. Stop there if it fails (D-003 already warns about WebGL).

**Done when:** one `shots.json` renders in every style with no other edits.

### Phase 7: One line in, and reference decoding (M)

- One-line mode in the skill: "make a reel about why casinos have no clocks" leads to one voice question, then script, voice, scenes, storyboard, `pace`, fixes, render, and `check`.
- Fix loop: the agent edits only the flagged scenes, re-scores, and stops after three rounds.
- `shotbook decode <local video>` saves the numbers behind a reference (length, cuts, words per minute, motion curve, hook time, loudness) to `brand/references/`. It works on files the creator supplies, and saves measurements, not footage or copy. We did this by hand to write this plan.

**Done when:** one prompt produces a 40 to 60 s reel that passes `pace` and `check` with no manual edits.

---

## Suggested releases

| Version | Phases | What a creator notices |
| --- | --- | --- |
| 0.2.0 | 0, 1, 2 | Videos move, captions are kinetic, and weak moments get flagged |
| 0.3.0 | 3, 4 | Drop in a talking-head take, or use a presenter |
| 0.4.0 | 5, 7 | Reel scenes, sound effects, one-line prompts |
| 0.5.0 | 6 | Style packs, and 3D if the test passes |

**Final proof:** a 50 s Shotbook reel, with our own script, brand, and presenter, made end to end by the skill.

## Decisions to record

| Question | Recommendation |
| --- | --- |
| Move to a layer stack | Yes. Phases 2, 3, and 4 depend on it. |
| Allow `custom` HTML scenes | Yes, project files only, with the checks above |
| Are style packs free or Pro? | `clean` and `print` free. Decide on 3D packs after the test, since the roadmap lists scene packs as a paid idea. |
| Add Three.js | Only if the Phase 6 test passes. It's MIT licensed and would be staged locally like GSAP. |

## Risks

| Risk | Plan |
| --- | --- |
| Slow renders: a 4.9 s clip took 32 s in draft on the test PC | Catch flat stretches in `lint` before rendering; use draft renders for `pace` |
| Motion for its own sake makes videos tiring | Profiles, the flash limit, and motion tied to spoken words |
| Old projects change appearance | New behaviour is opt-in; snapshot tests cover the existing starters |
| Scope | Stop after any phase. Each one is useful alone. |

## Left out on purpose

Automatic comment replies or DMs, downloading reels from social apps, view predictions, and photoreal avatars.
