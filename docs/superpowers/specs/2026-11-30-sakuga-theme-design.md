# Sakuga theme for the index

2026-11-30. Status: implemented in `1675a76`, branch `feat/grimoire-sakuga-theme`.

## Intent

A third theme for `index.html`, taken from [sakuga-vfx](https://github.com/finktheartist/sakuga-vfx): white paper, indigo ink, lavender shade, a violet line, one pink accent, thick drawn borders, hard offset shadows with no blur, and controls that squash and throw a drawn impact when pressed.

Why: the index is opened every working day and currently has two modes, both of which are the same gold-on-midnight grimoire idea in different light. A third mode that reads as paper and ink gives the same content a different voice without a second page.

Direction is the reference itself, which is explicit about its palette, borders, shadows, and effects. No `DESIGN.md` exists in this repo; none is being invented.

## What exists today (CONFIRMED by reading the files)

- `index.html` (834 lines) holds both themes in one inline `<style>`: dark in `:root`, light in `html.light`. The page is otherwise a single file.
- `assets/grimoire-core.js` defines `Grimoire.Theme`, one storage key `grimoire_theme_v1`, a two-mode contract (`light` | `dark`), and one class toggle (`html.light`). `toggle()` flips between exactly two modes; `setMode` drops any other value; the cross-tab `storage` listener only reacts to `light` and `dark`.
- Five pages call `Grimoire.Theme`: `index`, `todo`, `standard-wording`, `qa-siemens`, `alokasi-project`. `qa-siemens` uses the opposite convention (default light, `html.dark`).
- Two things read the mode outside CSS: the constellation canvas `readPalette()` in `index.html` (branches on `html.classList.contains('light')`), and the `theme-color` meta updated in the `onChange` callback.
- `tests/` has no theme test; nothing pins the current toggle.

## Goals

1. `sakuga` is a third mode on the index, selectable from the existing top-bar control, remembered on reload and across tabs.
2. `Grimoire.Theme` gains a mode list, with the current two-mode behaviour byte-identical for the other four pages.
3. The three modes all pass 4.5:1 for body text and 3:1 for borders, focus, and state edges.
4. Pressing a tile, seal, or button in sakuga mode feels like paper being pushed: it sinks into its shadow and springs back. One drawn impact per press.
5. Reduced motion removes the spring and the impact, and the constellation is off in sakuga mode.

## Non-goals

- The other four pages wearing the sakuga skin. The module will allow it; this change does not do it.
- A separate `assets/grimoire-sakuga.css`. The block lives in `index.html` until a second page wants it.
- New fonts, new illustrations, a fourth mode, a redesign of the astrolabe artwork.
- A version bump. Styling only, per the repo's version policy.

## Approaches considered

**A. Index keeps the third mode to itself.** Its own controller, its own storage value; the four other pages read `sakuga` as dark, and any toggle there overwrites it. No shared file changes, but the theme dies the moment you open a tome and come back.

**B. The shared module learns a mode list.** `Grimoire.Theme.init` takes an ordered list of modes and cycles it; the existing two-mode call keeps working unchanged. Every page stays in charge of which modes it declares, and an undeclared mode degrades to that page's default while its label stays truthful.

Chosen: **B**. Reason: A ships a mode that cannot survive one navigation, and the generalisation is small enough to be worth it once rather than per page. Recorded decision of the owner, not a builder call.

## How it works

### 1. `assets/grimoire-core.js` (the only shared file touched)

`init` accepts an ordered `modes` array of `{ id, className, icon, label }`. The old shape (`mode`, `className`, `icons`, `labels`) is translated into the same two-item array, so the four other pages and both existing conventions keep working with no call-site change.

- `applyOne` removes every declared `className` (`null` for the default mode) before adding the current one, so switching between three modes cannot leave two classes on `<html>`.
- `getMode` returns the stored value only if the page declares it, else the page's `defaultMode`. The stored value itself is preserved, not rewritten.
- `setMode`/`toggle` accept and walk the declared list; `toggle` advances and wraps.
- The `storage` listener re-applies for any stored value; a page that does not declare it degrades to its default.
- `Grimoire.Theme.toggle` keeps working for one-button pages; index gets `cycle()` (same function, clearer name kept as an alias).

Backwards compatibility is the acceptance bar here: `qa-siemens` (default light, `dark` class) and the three default-dark pages must behave exactly as they do now.

### 2. `index.html`, the `html.sakuga` block

Variables remapped so the existing rules pick up the new language without rewriting every selector. The tokens the page already treats as semantic carry the new roles:

| token | sakuga value | role | contrast |
| --- | --- | --- | --- |
| `--bg` / `--bg-2` | `#fbfaff` / `#f1efff` | paper, a hint of lavender so white cards sit on it | ink 15.57:1 |
| `--ink` | `#1d1a4a` | drawn line and body text | 15.57:1 |
| `--muted` / `--faint` | `#5f5a86` | secondary text | 6.14:1 |
| `--gold` (accent line, titles, numbers) | `#5a4fd8` | the violet line | 5.70:1 |
| `--blue` (secondary marks) | `#3f38a0` | darker violet for small caps and rules | 8.85:1 |
| `--gold-soft` / `--gold-faint` | `#b8b3ff` at full and low alpha | the lavender shade: hard shadows and fills | decorative |
| `--halo`, `--sheen` | pink `#ff5fa8` at low alpha | the one accent: hover shadow, focus glow, the pulse dot, the press burst | never text (2.71:1) |
| `--line`, `--line-blue` | ink, then violet | borders, hairlines | 3:1+ |
| `--canvas-opacity` | `0` | no starfield on paper | n/a |
| `--grain-opacity`, `--ambient-*`, `--vignette` | off / transparent | paper is flat | n/a |

Pink is the accent and is never used for text: it appears on the hover halo, the hover shadow, the chronicle pulse dot, and the press burst. The focus ring itself is violet `#5a4fd8` at 5.70:1, since a pink ring would be 2.71:1 against the paper. That is the one-accent rule and the reason it stays legible.

Surface overrides in the same block, no per-selector rewrite of the page:

- Cards, seals, chronicle, project bar, buttons: `border: 3.2px solid var(--ink)`, `box-shadow: 6px 7px 0 var(--gold-soft)`, `backdrop-filter: none`, radius 15px. Border thins to 2px on chips, tags and rules where 3.2px would swallow 11px labels.
- Hover raises the tile: `translate(-2px, -2px)` and the shadow grows to `9px 10px 0`. Press pushes it in: `translate(3px, 4px)` with the shadow collapsing to `2px 3px 0`, released on `cubic-bezier(.34,1.56,.64,1)` so it overshoots once.
- Hero title: flat ink with a `6px 6px 0 var(--gold-soft)` hard shadow instead of the gold gradient. Display face switches to Syne 800, already loaded; Cinzel is drawn from a serif tradition the paper look fights, and a new font request is not worth one mode.
- Astrolabe stays and recolours itself through `--gold`/`--blue`; opacity drops to 0.18 and its rotating text ring is hidden, which is what the preview showed to read as a printed diagram. 0.3 with the ring visible read louder than paper.
- Topbar loses the blur; the hairline becomes a 2px ink border, which matches the drawn rules on every other surface.

### 3. Constellation

`readPalette()` gains a third branch: violet ink stars, lavender links, pink for the occasional gold star. In sakuga mode the loop is stopped, not just hidden, so a paper page spends no frames on a canvas at `opacity: 0`; on leaving the mode it restarts. Reduced motion keeps its current single static frame behaviour everywhere.

### 4. Toggle and metadata

The top-bar button becomes the mode cycler. The label is the current mode name and the icon follows the list (`🌙 Dark`, `☀️ Light`, `✳ Sakuga`). `aria-label` reads the same. `theme-color` gets `#fbfaff` for sakuga. The existing keyboard shortcuts for projects are untouched; no new shortcut.

### 5. The press burst

One fixed-position element per press, placed where the pointer was, 340ms, drawn in code: a ring of eight pink needles around a lavender star with an ink outline, matching the reference's impact burst. Shown only when the mode is sakuga, the pointer is fine, and reduced motion is off. It is a `<span aria-hidden>` appended to `<body>` and removed on `animationend`. No canvas, no vendored runtime, no lettering: the painted sound-effect words are the reference's own asset and are licensed art, and a font-dependent glyph risks tofu on machines without a Japanese face.

### 6. Storage and crossing pages

The stored value stays `grimoire_theme_v1`. Picking sakuga on the index stores `sakuga`; the four other pages show their default mode and keep their button labels honest, and toggling there writes `light`/`dark`, which is the accepted trade-off of choosing B. Documented in the design, not hidden.

## Dial and reasons

Reading this as: an internal tool index for one team, in the sakuga-vfx paper-and-ink language, dial ENERGY 3 / RHYTHM 2 / MOTION 3. Energy stays high because the index is already loud (huge hero, astrolabe, seals); rhythm 2 because the page's section order is fixed; motion 3 because the press reaction is the point of the theme and the reference is built on it, with reduced motion as the off switch.

One-line reasons, per R-31:

- Hard offset shadows instead of blurred ones: on printed paper, elevation is an offset, and it keeps the page from the frosted-glass look of the other two modes.
- Violet for text marks, pink for effects only: holds AA at 5.70:1 while keeping the reference's pink signature at the moment of interaction.
- Syne 800 for display: gives the heavy grotesque the reference uses without another network request.
- Starfield off: paper does not glow, and a constellation under hard-shadow tiles fights the flatness the theme is built on.
- Burst on press only: the reference's idea is that controls are plain at rest; a burst at rest would be decoration.

## Constraints

- `index.html` stays a single file; the theme block is inline CSS in it.
- Reduced motion, forced colors, and keyboard use are part of the acceptance, not a follow-up.
- No version bump and no changelog entry: this changes how the index looks, not what any tool does.

## Decisions taken during implementation

- `.seal-name` caps at `clamp(1.15rem, 0.92rem + 0.85vw, 1.55rem)`; at the base 2rem clamp, Syne 800 pushed the third seal's name past its card.
- Press depths: cards and seals sink `3px 4px`, buttons `2px 3px`, with a `2px` border on the buttons and `3.2px` on the tiles.
- `--line-blue` stays at 30% violet. The hover border is a secondary cue: elevation (lift plus growing hard shadow) carries the state, so the border is not the sole signal.
- The burst is desktop-only in practice: it needs a fine pointer, and touch presses do not fire it.

## Left to the builder

- Exact pixel values for chips, tags and the 11px labels where 3.2px borders are too heavy.
- Whether the burst reads at phone width or should be desktop-only.
- Whether the astrolabe should keep rotating in sakuga mode or hold still like a print.

## Verification

- All three modes on `index.html`: colours, contrast pairs from the table, focus visible, no blur left, no gold.
- Toggle cycles dark to light to sakuga and back, persists on reload, and follows a cross-tab flip.
- The four other theme pages still toggle and still remember dark/light, in both conventions.
- Keyboard: the cycler is reachable and operable, Escape and the project keys still work.
- Reduced motion: no burst, no squash transition, no constellation, content fully visible.
- 360px width: no horizontal overflow, 44px tap targets, labels do not wrap into the icons.
- Delivery Gate report with the click-through, before this is called done.
