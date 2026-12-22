# Visual & Audio Brand Onboarding (`brand/design.json` + `brand/design.md`)

Build a crisp, reusable brand system from the creator's real assets and handles so every Shotbook video shares consistent colors, contrast, typography, captions, logos, and sound.

## Step 1 — Gather & inspect brand resources first

Never design in a vacuum if the creator already has visual footprints. Inspect supplied and local resources in this order:

1. **Existing Shotbook workspace & assets:**
   - Check `brand/design.json`, `brand/design.md`, and run `shotbook assets --json` to scan dimensions, transparency, aspect ratios, and role hints (`logo-dark`, `logo-light`, `icon`, `mascot`, `screenshot`, `comparison`).
   - If `assets/README.md` still references another tool (such as `edit_kit` or `shots.py`), preserve its useful beat notes and translate scene suggestions to Shotbook's scene kinds (or run `shotbook assets --update-readme --json`).
   - If the folder already contains starter demo files (`script.txt`, `shots.json`, `audio/words.json`) from an earlier template, flag or replace them so the workspace never mixes sample `"Stop fighting timeline editors"` copy with the real brand.
2. **Local folder / UI codebase / brand pack:**
   - Read `DESIGN.md` / `design.md` first if present: design-system specs usually lock palette, fonts, radii, and light vs dark surfaces, so don't re-ask anything they answer. If they conflict with older notes (for example an `assets/README.md` naming a different background hex), trust the design spec and flag the mismatch to the creator.
   - Scan `tailwind.config.*`, CSS custom properties (`:root` variables in `globals.css`, `theme.css`, `tokens.css`), `brand/`, `docs/`, logo PNGs/WebPs, UI screenshots, and previous `shots.json` files.
3. **Website URL (extract everything visible before assuming missing):**
   - **Theme polarity:** check whether the site defaults to light mode (e.g., `#F8FAFC` / `#FFFFFF`) or dark mode (`dark:` / `.dark` tokens) vs the product app itself — record `theme` (`"dark"` | `"light"`) and note dual-surface logo rules.
   - **Palette & typography:** inspect background/surface/border/text/muted/accent/secondaryAccent hex colors and `display`, `body`, `mono` web font families (e.g., `Poppins`, `Inter`, `JetBrains Mono`).
   - **Social & channel links:** parse `<script type="application/ld+json">` (`sameAs`) and header/footer links so public Instagram (`@handle`), YouTube, LinkedIn, or X handles are captured automatically.
   - **Product proof & competitive audit:** record pricing/free-tier hooks, differentiators, and named competitors shown on the landing page.
4. **YouTube handle (`@handle`):**
   - Inspect channel art, thumbnail readability (word count, contrast badges, face/UI split), long-form pacing cues, and recurring color accents.
5. **Instagram ID (`@handle`):**
   - Inspect Reels cover grid style, vertical safe zones (`9:16` captions sitting above bottom nav/caption chrome), high-contrast hook cards, and mobile readability.
6. **External references (if starting fresh):** Ask for `2–4` sites, channels, or videos whose look feels right (plus `1` look they dislike).

Save all discovered URLs, handles, logos, and workspace paths in `brand/design.json`:

```json
{
  "name": "Example Brand",
  "theme": "dark",
  "sources": {
    "website": "https://example.com",
    "localRefs": ["./assets/README.md", "./assets"],
    "youtube": "@example",
    "instagram": "@example.ig",
    "references": ["https://ref-one.example"]
  },
  "logos": {
    "dark": "assets/logo-dark.png",
    "light": "assets/logo-light.png",
    "icon": "assets/icon-128.png"
  },
  "assetsCatalog": "assets/README.md"
}
```

## Step 2 — Resolve missing design decisions

Only ask about dimensions not already locked by the website, UI codebase, or channels:

1. **Theme & Surface Palette:** `dark` studio mode vs `light` editorial vs dual-mode (landing light + app dark), plus `accent`, `secondaryAccent`, `positive`, `danger`, and `onAccent` (text color placed on `accent` fills/CTAs).
2. **Typography Pair:** `display` (impact headings), `body` (clean UI/captions), `mono` (terminals, code, timestamps). Shotbook automatically loads Google Fonts `<link>` tags for non-system font names (and `@font-face` files in `brand/fonts/`).
3. **Format & Caption Rules (`captions.byAspect`):** Set explicit safe ceilings per aspect ratio so a single `brand/design.json` works cleanly across `16:9` (`1920×1080` -> `maxBottomY: 960`), `9:16` (`1080×1920` -> `maxBottomY: 1248`, above the TikTok, Reels, and Shorts buttons), and `1:1` (`1080×1080` -> `maxBottomY: 920`).
4. **Thumbnails & Covers:** Headline word cap (usually `<= 4` bold words), primary contrast pairing, product screenshot vs face composition.
5. **Audio & Pace Targets:** `targetLufs` (`-14` standard web video), `maxTruePeakDbtp` (`-1`), `minSfxGapSec` (`>= 0.35`), subtle background `musicVolume` (`~0.10–0.16`), visual hold limit `maxHoldSec` (`~3.0–3.5 s`), and `pace.profile` (`calm`, `standard`, or `punchy`). Setting a profile turns motion on; ask, or infer it from the creator's own videos. For word-by-word captions, set `captions.mode: "kinetic"`.
6. **Explicit "Never" List:** What feels off-brand (e.g., light logo on dark canvas, white text on bright mint, decorative badges covering product UI controls, generic laptop stock instead of real product UI).

If the creator asked for a one-shot brand setup (`"Set up Shotbook and set up my brand from <URL>"`), build complete provisional files from everything discovered on the website and `assets/`, verify with `brand check` + `brand preview`, and report only the 1–3 genuinely missing choices (e.g. light vs dark video preference, YouTube handle, or own voiceover vs Edge TTS) at the end.

## Step 3 — Deterministic Contrast & Preview Gate (`shotbook brand`)

Never compute WCAG contrast ratios mentally or hand-code an untested `preview.html`:

```bash
shotbook brand preview --json
```

1. **`shotbook brand preview --json`** runs Shotbook's deterministic WCAG 2.1 contrast (`>= 4.5:1` text on background/surface and `onAccent` on `accent`; `>= 3.0:1` accent/secondary UI contrast), `captions.maxBottomY`, `logos.*`, and `assets/` checks (`passed`, `contrast`, `warnings`), AND generates self-contained `brand/preview.html`. Run `shotbook brand check --json` standalone only if you want a pass/fail exit code without regenerating `preview.html`.
2. Inspect `brand/preview.html` visually before locking.

## Step 4 — Lock files (`brand/design.json`, `brand/design.md`, `brand/preview.html`, `assets/README.md`)

1. Ensure `brand/design.json` passes `shotbook brand check --json` cleanly (`passed: true`).
2. Write human-readable `brand/design.md` covering:
   - Brand summary & `Sources` table (Website, Local refs, YouTube, Instagram)
   - Palette with hex codes, `onAccent`, & usage rules (plus light vs dark note if the site and app differ)
   - Font hierarchy & weights (`display`, `body`, `mono`)
   - Caption placement & platform safe margins (`16:9` vs `9:16`)
   - Logo & product asset rules pointing to `assets/README.md`
   - Sound & pacing rules
   - **Never** list
   - `## Changed` log (empty until the creator locks refinements)

## Updating rules over time

Whenever the creator requests a change during an edit or storyboard review, apply it, re-run `shotbook brand check --json` and `shotbook brand preview --json`, and append a dated bullet under `## Changed` in `brand/design.md`:

```markdown
## Changed
- 2026-11-28: Keep captions at or above `maxBottomY: 940` on 16:9 demos so chapter scrubber bars never overlap subtitles.
```
