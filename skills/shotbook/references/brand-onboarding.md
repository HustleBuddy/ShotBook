# Visual & Audio Brand Onboarding (`brand/design.json` + `brand/design.md`)

Build a crisp, reusable brand system from the creator's real assets and handles so every Shotbook video shares consistent colors, contrast, typography, captions, thumbnails, and sound.

## Step 1 — Gather & inspect brand resources first

Never design in a vacuum if the creator already has visual footprints. Ask upfront which resources exist and inspect them in this order:

1. **Existing Shotbook brand files:** `brand/design.json`, `brand/design.md`, `assets/README.md`.
2. **Local folder / UI codebase / brand pack:**
   - Scan `tailwind.config.*`, CSS custom properties (`:root` variables in `globals.css`, `theme.css`, `tokens.css`), `brand/`, `docs/`, logo SVGs/PNGs, UI screenshots, and previous `shots.json` files.
3. **Website URL:**
   - Inspect background/surface/accent hex colors, display/body/mono web fonts, dark vs light bias, border radius/card framing, and hero product framing.
4. **YouTube handle (`@handle`):**
   - Inspect channel art, thumbnail readability (word count, contrast badges, face/UI split), long-form pacing cues, and recurring color accents.
5. **Instagram ID (`@handle`):**
   - Inspect Reels cover grid style, vertical safe zones (`9:16` captions sitting above bottom nav/caption chrome), high-contrast hook cards, and mobile readability.
6. **External references (if starting fresh):** Ask for `2–4` sites, channels, or videos whose look feels right (plus `1` look they dislike).

Save all discovered URLs, handles, and workspace paths in `brand/design.json` -> `sources`:

```json
"sources": {
  "website": "https://example.com",
  "localRefs": ["./ui-app/src/styles/tokens.css", "./brand-kit"],
  "youtube": "@example",
  "instagram": "@example.ig",
  "references": ["https://ref-one.example"]
}
```

## Step 2 — Resolve missing design decisions (ask 1 clear question at a time)

Only ask about dimensions not already locked by the website, UI codebase, or channels:

1. **Theme & Surface Palette:** Dark studio mode (e.g. `#111318` / `#191D26`) vs Crisp Light editorial vs Brand-tinted surface, plus primary `accent` + `secondaryAccent` + `positive`/`danger`.
2. **Typography Pair:** `display` (impact headings), `body` (clean UI/captions), `mono` (terminals, code, timestamps). Prefer installed system/Google fonts that match their website/app.
3. **Format & Caption Rules:** Default aspect (`16:9`, `9:16`, or `1:1`), `captions.enabled`, `fontSizePx`, and `maxBottomY` safe ceiling so captions never sit under YouTube player bars or Instagram Reels UI.
4. **Thumbnails & Covers:** Headline word cap (usually `<= 4` bold words), primary contrast pairing, product screenshot vs face composition.
5. **Audio & Pace Targets:** `targetLufs` (`-14` standard web video), `maxTruePeakDbtp` (`-1`), `minSfxGapSec` (`>= 0.35`), subtle background `musicVolume` (`~0.10–0.16`), and visual hold limit `maxHoldSec` (`~3.0–3.5 s`).
6. **Explicit "Never" List:** Ask what feels off-brand (e.g., never purple gradients, never bounce easing, never generic stock laptops for product scenes, never clickbait arrows).

## Step 3 — Mandatory Contrast & Visual Preview Gate

Before locking `brand/design.json`:

1. **WCAG Contrast Math Check:**
   - `text` on `background` and `surface`: **must be `>= 4.5:1`**.
   - `muted` on `background` and `surface`: **at least `3:1` for large labels, `>= 4.5:1` for body notes**.
   - Dark text on bright `accent` buttons/badges (or white text on dark `accent`): verify `>= 4.5:1` so callouts never wash out.
2. **Show, don't just list hex codes:**
   - Render a clean self-contained `brand/preview.html` (color swatches with contrast ratios, font stack specimens, sample `headline`, `callout`, and `screen` framing, light/dark card, caption safe-zone box) so the creator visually confirms the vibe before their first full edit.

## Step 4 — Lock files (`brand/design.json`, `brand/design.md`, `assets/README.md`)

1. Write `brand/design.json` matching `BrandDesign`:
   - `name`, `sources`, `colors` (`background`, `surface`, `border`, `text`, `muted`, `accent`, `secondaryAccent`, `positive`, `danger`), `fonts` (`display`, `body`, `mono`), `captions` (`enabled`, `fontSizePx`, `maxBottomY`), `audio` (`targetLufs`, `maxTruePeakDbtp`, `minSfxGapSec`, `musicVolume`), `pace` (`maxHoldSec`), `rules` (`string[]`).
2. Write human-readable `brand/design.md` covering:
   - Brand summary & `Sources` table (Website, Local refs, YouTube, Instagram)
   - Palette with hex codes & usage rules
   - Font hierarchy & weights
   - Caption placement & platform safe margins (`16:9` vs `9:16`)
   - Thumbnail / Reel cover rules
   - Sound & pacing rules
   - Asset pointer (`assets/README.md`)
   - **Never** list
   - `## Changed` log (empty until the creator locks refinements)
3. If `assets/` holds logos, screenshots, or illustrations without `assets/README.md`, create/update `assets/README.md` cataloging exact relative paths and when each visual should appear.

## Updating rules over time

Whenever the creator requests a change during an edit or storyboard review, apply it and append a dated bullet under `## Changed` in `brand/design.md`:

```markdown
## Changed
- 2026-11-28: Keep captions at or above `maxBottomY: 760` on 16:9 demos so chapter scrubber bars never overlap subtitles.
```
