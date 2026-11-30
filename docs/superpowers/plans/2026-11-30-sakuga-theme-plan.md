# Sakuga theme for the index - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A third theme on `index.html`, `sakuga`, alongside dark and light: paper white, ink borders, lavender hard shadows, violet text marks, a pink accent on interaction, and a spring press with one drawn impact. Selected by the existing top-bar control on `index.html`; the four other theme pages keep their two modes and their current behaviour.

**Architecture:** `Grimoire.Theme` in `assets/grimoire-core.js` gains an ordered mode list, while the current two-mode `init` call keeps working through a translation layer. `index.html` adds one `html.sakuga` block of variable remaps plus surface overrides, a third branch in the constellation palette that also stops the loop, a per-mode `theme-color` and button label, and one small press-burst function.

**Tech Stack:** Static HTML/CSS/JS, no build step, no dependency. Verification is headless Chrome (`chrome --headless=new --screenshot`, or a local server on `node scripts/dev-server.mjs`).

**Spec:** `docs/superpowers/specs/2026-11-30-sakuga-theme-design.md`

**Skin reference:** `.agent/preview/sakuga.css` is a working throwaway preview of the same look (gitignored, not to be referenced or committed). Port it into `index.html`; do not add it as a linked file.

## Global Constraints

- `index.html` stays one file: the sakuga CSS is inline in its existing `<style>` block, placed after the current rules.
- `Grimoire.Theme.init` must behave identically for existing callers. Acceptance: with no `modes` option, `todo.html`, `standard-wording.html`, `alokasi-project.html` (default dark, `light` class) and `qa-siemens.html` (default light, `dark` class) toggle and persist exactly as before.
- Text contrast, sakuga mode: ink `#1d1a4a` 15.57:1 on `#fbfaff`, violet `#5a4fd8` 5.70:1, muted `#5f5a86` 6.14:1. Pink `#ff5fa8` is 2.71:1 and must never carry text or a sole focus indicator.
- `prefers-reduced-motion: reduce` removes the press transition and the burst, and leaves content visible. `forced-colors: active` must not show the hero's hard text shadow.
- No version bump, no changelog entry: styling only, per the repo's version policy.
- No service worker change: `sw.js` is network-first for same-origin, so a new `index.html` reaches users without a `VERSION` bump.
- New copy, if any, uses a plain hyphen and no em dash. No new user-visible strings are expected beyond the mode label `Sakuga`.
- Branch: `feat/grimoire-sakuga-theme`, already created off `main`.
- Commit the spec and this plan with the first code commit (`git add -f`, since `docs/*` is gitignored and `!docs/anmerkung/` is the only exception).

## Review Focus

- **Old call shape still works:** every page that passes `{defaultMode, mode, className, icons, labels}` behaves exactly as today, including `qa-siemens`'s inverted convention and the cross-tab `storage` listener.
- **No class leak:** switching dark -> light -> sakuga -> dark leaves only the intended class on `<html>`.
- **Undeclared mode on another page:** a stored `sakuga` must not blank a page that does not declare it; it falls back to that page's default and keeps a truthful label.
- **Pink**: not used for text, not the only focus cue.
- **Burst hygiene:** one element per press, removed on `animationend`, never focusable, never intercepting the pointer.
- **Mobile 360-390px:** no horizontal overflow, top-bar row fits with the third label.
- **Reduced motion and keyboard:** all three modes usable, focus visible.

---

### Task 1: Mode list in `Grimoire.Theme`

**Files:**
- Modify: `assets/grimoire-core.js` (the `Grimoire.Theme` block, roughly lines 78-215)

- [ ] Read the current block first. It has: `UNIFIED_KEY`, `LEGACY_KEYS`, `safeGet`/`safeSet`, `migrateLegacy`, `getMode(fallback)`, `setMode(mode)` (rejects anything but `light`/`dark`), a `controllers` array, `resolveEl`, `applyOne(ctrl, mode)`, `applyAll(mode)`, `init(opts)`, a `storage` listener, and the exported `init`/`get`/`set`/`toggle`/`STORAGE_KEY`.
- [ ] Extend `init` so it also accepts `modes`: an ordered array of `{ id, className, icon, label }`, where `className` may be `null` for the default mode. When `modes` is absent, synthesize the current two-item list from `{defaultMode, mode, className, icons, labels}`: item one is `{id: defaultMode, className: null, icon: icons[defaultMode], label: labels[defaultMode]}`, item two is `{id: opts.mode || 'light', className: opts.className || 'light', ...}`. Do not reorder or rename anything in the existing path.
- [ ] Normalise at `init` time so the rest of the module only ever sees the list: `ctrl.modes`, `ctrl.ids`, `ctrl.defaultMode` (defaults to the first item's id), and `ctrl.apply(mode)`.
- [ ] `applyOne` becomes: remove every declared `className` from `<html>` for this controller, then add the one for the resolved mode; then set icon, label, and call `onChange`.
- [ ] Resolution rule, used by `getMode`, `applyOne`, and the storage listener: if the stored value is one of this controller's ids, use it; otherwise use `ctrl.defaultMode` for display and class, without rewriting the stored value. Label and icon must follow the resolved mode, never a stale one.
- [ ] `setMode` accepts any id from any declaring controller (validate against the union of declared ids; if none declared yet, keep the current `light`/`dark` check). Persist, then dispatch `grimoire:theme` with `{detail: {mode}}`.
- [ ] `toggle` walks the controller's own list and wraps; `set(mode)` applies a specific mode to every controller that declares it, and each controller without it degrades to its own default.
- [ ] Export `get()` (stored mode, unresolved) alongside the existing `getMode`-backed `get`.
- [ ] Cross-tab listener: react to any stored value change, re-apply through the same resolution rule.
- [ ] Verify by loading the four other pages and index in a browser: each toggles, each remembers, each keeps its own default convention.
- [ ] Commit: `assets/grimoire-core.js`, `docs/superpowers/specs/2026-11-30-sakuga-theme-design.md`, `docs/superpowers/plans/2026-11-30-sakuga-theme-plan.md`.

### Task 2: The sakuga skin in `index.html`

**Files:**
- Modify: `index.html` (inline `<style>`, after the last rule before `</style>`; the head boot script at line 9; the theme button markup around line 409)

- [ ] Port `.agent/preview/sakuga.css` into the `<style>` block, adapted to the page's real markup. Keep the file offline: no link tag, no extra request.
- [ ] Add the tokens the preview missed: `html.sakuga kbd{color:var(--blue);border-color:var(--line-blue);background:var(--paper-2)}` (the shared rule uses `--gold-dim`, which composites to about 3.9:1 on white), and the `forced-colors` line that drops the hero text shadow.
- [ ] Head boot script: after the stored value is read, also add `sakuga` (`if (t === 'sakuga') document.documentElement.classList.add('sakuga')`), so a returning visitor gets the right first paint.
- [ ] Pass the mode list to `Grimoire.Theme.init`: `modes: [{id:'dark'}, {id:'light', className:'light', icon:'☀️', label:'Light'}, {id:'sakuga', className:'sakuga', icon:'✳', label:'Sakuga'}]`, keeping `defaultMode: 'dark'` and the `onChange` that writes `theme-color` (`#070912` / `#e9ecf4` / `#fbfaff`).
- [ ] Theme button: remove the static `aria-label="Toggle light or dark"` (the visible label names it), mark the icon span `aria-hidden="true"`, and keep `id="theme-toggle"` wired to `Grimoire.Theme.toggle`.
- [ ] `@media (max-width: 480px)`: in sakuga only, hide `#theme-label` so the top bar row still fits; the button keeps its accessible name from the icon plus the existing `title` if one is added.
- [ ] Verify in a browser at 1366px and 390px: no overflow, borders and shadows render, the hero has no gold, no blur, no starfield.
- [ ] Commit: `index.html`.

### Task 3: Constellation, burst, and the press feel

**Files:**
- Modify: `index.html` (the inline script: `class Constellation`, and a new small mount function near `mountAlmanac`)

- [ ] `Constellation.readPalette()` gains a third branch for sakuga: stars `90,79,216`, links `184,179,255`, accent `255,95,168` with reduced alpha. Follow the existing structure: a `mode()` helper that returns `light` / `sakuga` / `dark` from `classList` is cleaner than nested ternaries.
- [ ] In sakuga the loop must stop, not just hide: after a mode change, `stop()` and do not restart while the mode is sakuga; restart on leaving. Reduced motion keeps its single static frame behaviour in the other two modes.
- [ ] Add `mountImpact()`: on `pointerdown` (button 0) on `.card, .seal, .chronicle, .seg, .ghost-btn`, when the mode is sakuga and `prefers-reduced-motion` is not set, append one `<span class="sk-burst" aria-hidden="true">` at the pointer position, remove it on `animationend` and as a `setTimeout` fallback. Add its CSS: a ring of eight pink needles around a lavender star with a 1.5px ink outline, `340ms`, `pointer-events: none`, `position: fixed`, `z-index: 70`.
- [ ] Press states: the skin block already carries `:active` translate plus collapsed shadow and the overshoot easing; confirm reduced motion disables the transition.
- [ ] Verify: press a tile in each mode, watch the burst and the spring; then with reduced motion emulated, confirm neither runs and the page still works.
- [ ] Commit: `index.html`.

### Task 4: Verification and the Delivery Gate

**Files:**
- Read only, plus any fix the checks force.

- [ ] Run `node --test` and report the result; nothing in `tests/` covers this change, so the value is the regression check.
- [ ] Headless click-through at 1366px and 390px: toggle dark -> light -> sakuga -> dark, reload, and confirm the mode persists; select each project and confirm the grid renders in sakuga; open a tome link and come back.
- [ ] The four other pages: toggle, reload, confirm the mode persists and the page is legible in both of its modes.
- [ ] Contrast: the pairs above with `python C:/Users/asus/.agents/skills/antislop-human/contrast-check.py`.
- [ ] Keyboard: Tab to the mode button, Space/Enter cycles it, focus ring visible in all three modes; Escape and the 1/2/3 project keys still work.
- [ ] Reduced motion emulation (`Emulation.setEmulatedMedia` with `prefers-reduced-motion: reduce`): no burst, no press transition, content visible.
- [ ] Console: no errors on load or during the click-through.
- [ ] Write the antislop Delivery Gate report (Hard Gate, Purpose-Gate, Liveliness, Craftsmanship) with one line per item and evidence, before claiming the work done.
