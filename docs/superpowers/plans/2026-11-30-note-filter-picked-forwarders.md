# Note filter follows the picked forwarders - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In step 2 of `File_splitter.html`, list and count only the note values that occur on rows whose forwarder is ticked in that system, while remembering the checkbox state of notes whose forwarders are currently unpicked.

**Architecture:** Two pure helpers carry the rule (picked rows, note-state seeding), and the existing render path uses them: `rebuildNoteFilter` displays the picked-row tally, `updateNoteStat` counts the same rows, `renderNoteFilter` gets a second empty-state sentence, and the forwarder checklist's `onChange` triggers the rebuild. `splitRows` and `extractRows` are untouched.

**Tech Stack:** Single HTML page, vanilla JS in one inline script, browser globals; tests are `node:test` plus `node:vm` harness `tests/harness/load-splitter.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-30-note-filter-picked-forwarders-design.md`

## Global Constraints

- Single-file page: all app code stays in the inline script of `File_splitter.html`; no new file, no dependency, no build step.
- No version bump: the splitter is not The Alchemist and carries no changelog entry.
- New user-facing copy uses a plain hyphen, never an em dash. Existing strings keep their wording.
- `extractRows`, `splitRows`, `noteKeep`, the exclusion code and every output sheet stay unchanged. Notes remain filter-only, never written to the output.
- The forwarder set is exactly `sys.forwarders.filter(f => f.checked).map(f => f.name)`, matched against `row[0]`, the same test `splitRows` applies at `File_splitter.html:1149`.
- Test commands: `node --test tests/splitter.test.mjs` for the file, `node --test` for the repo.
- Branch: `feat/splitter-note-picks`. Commit the spec and this plan in Task 1's first commit.

## Review Focus

- **No forwarder picked in a system:** the note list must be empty with the picked-forwarders sentence, the stat line must print nothing, and no note state may be forgotten.
- **A note shared by a picked and an unpicked forwarder:** its count must come from picked rows only.
- **Note ticked off, then its forwarder unticked and re-ticked:** the box must return unticked, and its rows must stay out of the split.
- **A note the user had unticked when a new file arrives:** seeding must keep the untick, not reset to checked.
- **Factual systems, which also carry `Note` columns:** they must never add entries to the note list.
- **A search string typed in step 2, then a forwarder toggled:** the rebuild must keep the term and the filtered rows.

---

### Task 1: Pure helpers for picked rows and note-state seeding

**Files:**
- Modify: `File_splitter.html:748-760` (after `tallyNotes`, next to `noteKeep`)
- Test: `tests/splitter.test.mjs` (near the existing `tallyNotes` / `noteKeep` tests, after line 71)
- Commit: `File_splitter.html`, `tests/splitter.test.mjs`, `docs/superpowers/specs/2026-11-30-note-filter-picked-forwarders-design.md`, `docs/superpowers/plans/2026-11-30-note-filter-picked-forwarders.md`

**Interfaces:**
- Consumes: projected row shape `[vendor, supplier, ref, doc, notes[], overdue]` from `extractRows`, `sys` shape `{ group: 'tariff'|'factual', forwarders: [{ name, count, checked }], rows }`.
- Produces:
  - `pickedForwarderRows(sys) -> Array<row>`: `[]` for `sys.group === 'factual'`, else the rows whose `row[0]` is in the ticked-name set.
  - `mergeNoteState(seenNames, prev) -> Map<string, boolean>`: a new map in `seenNames` order; `prev.get(name)` when present, else `true`.

- [ ] **Step 1: Write the failing tests**

Add after the existing `tallyNotes` test in `tests/splitter.test.mjs`:

```js
test('pickedForwarderRows: rows of ticked forwarders only; factual and all-unticked yield none', () => {
  const t = loadSplitter();
  const sys = {
    group: 'tariff',
    forwarders: [{ name: 'DHL', count: 1, checked: true }, { name: 'Kuehne', count: 1, checked: false }],
    rows: [['DHL', 'S1', 'R1', 'D1', ['a'], ''], ['Kuehne', 'S2', 'R2', 'D2', ['b'], '']],
  };
  assert.deepEqual(plain(t.pickedForwarderRows(sys)), [['DHL', 'S1', 'R1', 'D1', ['a'], '']]);
  assert.deepEqual(plain(t.pickedForwarderRows({
    group: 'factual', forwarders: [{ name: 'DHL', count: 1, checked: true }],
    rows: [['DHL', 'S', 'R', 'D', ['note'], '']],
  })), []);
  assert.deepEqual(plain(t.pickedForwarderRows({
    group: 'tariff', forwarders: [{ name: 'DHL', count: 1, checked: false }],
    rows: [['DHL', 'S', 'R', 'D', ['note'], '']],
  })), []);
});

test('notes off the picked forwarders do not reach the tally', () => {
  const t = loadSplitter();
  const sys = {
    group: 'tariff',
    forwarders: [{ name: 'DHL', count: 1, checked: true }, { name: 'Kuehne', count: 1, checked: false }],
    rows: [['DHL', 'S1', 'R1', 'D1', ['shared'], ''], ['Kuehne', 'S2', 'R2', 'D2', ['shared', 'kuehne only'], '']],
  };
  assert.deepEqual(plain(t.tallyNotes(t.pickedForwarderRows(sys))), [{ name: 'shared', count: 1 }]);
});

test('mergeNoteState: remembered state wins, unseen notes start checked, absent notes drop', () => {
  const t = loadSplitter();
  const prev = new Map([['kept off', false], ['kept on', true], ['gone', false]]);
  const next = t.mergeNoteState(['kept off', 'kept on', 'fresh'], prev);
  assert.deepEqual([...next], [['kept off', false], ['kept on', true], ['fresh', true]]);
  assert.equal(t.mergeNoteState([], prev).size, 0);
});
```

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --test tests/splitter.test.mjs`
Expected: 3 failures, `t.pickedForwarderRows is not a function` and `t.mergeNoteState is not a function` (a test that throws on a missing function counts as failing).

- [ ] **Step 3: Implement both helpers**

In `File_splitter.html`, directly after `tallyNotes` and before `noteKeep`:

```js
// Rows of a system whose forwarder is still picked - the set the note filter
// talks about, matching splitRows' vendor test. Factual systems are never
// forwarder-filtered, so they contribute no notes to the list.
function pickedForwarderRows(sys) {
  if (sys.group === 'factual') return [];
  const checked = new Set((sys.forwarders || []).filter(f => f.checked).map(f => f.name));
  return sys.rows.filter(r => checked.has(r[0]));
}
// Seed the note checklist: every note still in the files keeps its remembered
// box, an unseen note starts checked. Seeded from all rows, not just the picked
// ones, so unticking a forwarder hides a note without forgetting its state.
function mergeNoteState(seenNames, prev) {
  const next = new Map();
  for (const name of seenNames) next.set(name, prev.has(name) ? prev.get(name) : true);
  return next;
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `node --test tests/splitter.test.mjs`
Expected: all pass, 0 fail. The suite went from 111 to 114 or more (new tests only add).

- [ ] **Step 5: Commit**

```bash
git add File_splitter.html tests/splitter.test.mjs docs/superpowers/specs/2026-11-30-note-filter-picked-forwarders-design.md docs/superpowers/plans/2026-11-30-note-filter-picked-forwarders.md
git commit -m "feat(splitter): add picked-forwarder row and note-state helpers"
```

### Task 2: Scope the note list, stat and rebuild path to the picks

**Files:**
- Modify: `File_splitter.html:1411-1427` (`updateNoteStat`), `:1429-1462` (`renderChecklist`), `:1466-1480` (forwarder checklist call in `renderSystems`), `:1506-1538` (`rebuildNoteFilter`, `renderNoteFilter`)
- Test: `tests/splitter.test.mjs` (the `fakeEl` helper at ~:953 and two new tests after the existing `renderChecklist` test)

**Interfaces:**
- Consumes: `pickedForwarderRows(sys)`, `mergeNoteState(seenNames, prev)`, `tallyNotes(rows)`, `checkedNoteSet()`, `validSystems()`, the existing `renderChecklist(host, placeholder, items, isChecked, onToggle, onChange)`.
- Produces:
  - `renderNoteFilter(tally, hasFileNotes)`.
  - `renderChecklist(host, placeholder, items, isChecked, onToggle, onChange, initialSearch = '')`.

- [ ] **Step 1: Write the failing tests**

Replace the `fakeEl` helper's `classList` and `querySelector`/`querySelectorAll` so state is observable, then add two tests after the existing `renderChecklist` test:

```js
// classList keeps its classes and the list can be read back, so a build-time
// search can be observed. Existing tests only read className/children.
function fakeEl(tag = 'div') {
  const cache = new Map();
  const classes = new Set();
  const props = {
    tagName: tag, dataset: {}, className: '', innerHTML: '', children: [], value: '', textContent: '',
    classList: {
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      toggle: (c, on) => { on ? classes.add(c) : classes.delete(c); },
      contains: c => classes.has(c),
    },
    appendChild(c) { props.children.push(c); return c; },
    addEventListener(type, fn) { props.handlers[type] = fn; },
    querySelector(sel) { if (!cache.has(sel)) cache.set(sel, fakeEl('input')); return cache.get(sel); },
    querySelectorAll(sel) {
      return props.children.filter(c => c.className === sel.replace(/^\./, ''));
    },
    closest() { return null; },
  };
  props.handlers = {};
  return props;
}

test('renderChecklist: initialSearch fills the box and hides non-matching rows', () => {
  const t = loadSplitter();
  t.document = { createElement: tag => fakeEl(tag) };
  const host = fakeEl();
  const items = [{ name: 'Kreditor fehlt', count: 2 }, { name: 'Falschabrechnung Diesel', count: 1 }];
  t.renderChecklist(host, 'Filter notes…', items, () => true, () => {}, null, 'diesel');
  const search = host.querySelector('.fwd-search');
  assert.equal(search.value, 'diesel');
  const rows = host.children.find(c => c.className === 'fwd-list').children;
  assert.deepEqual(rows.map(r => r.classList.contains('hide')), [true, false]);
});

test('renderNoteFilter: an empty list names the picks when the files do carry notes', () => {
  const t = loadSplitter();
  const body = fakeEl();
  t.document = { getElementById: () => body, createElement: tag => fakeEl(tag) };
  t.renderNoteFilter([], true);
  assert.equal(body.innerHTML, '<div class="note-empty">No notes on the picked forwarders. Rows without a note are always kept.</div>');
  t.renderNoteFilter([], false);
  assert.match(body.innerHTML, /No Note values found in your files/);
});
```

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --test tests/splitter.test.mjs`
Expected: both new tests fail, the first on `search.value` staying `''` and every row unhidden, the second on the missing picked-forwarders sentence.

- [ ] **Step 3: Implement the wiring**

In `File_splitter.html`:

1. `updateNoteStat`: iterate `for (const sys of valid) for (const r of pickedForwarderRows(sys))` instead of `sys.rows`, keep the rest, and return early with `el.textContent = ''` when `noted + blank === 0`.
2. `renderChecklist`: extend the signature with `initialSearch = ''`; hoist the hide filter into `const applySearch = q => { list.querySelectorAll('.fwd-row').forEach((r, i) => r.classList.toggle('hide', !!q && !items[i].name.toLowerCase().includes(q))); }`; call `applySearch(initialSearch.toLowerCase())` after the rows are appended; have the search input handler call `applySearch(e.target.value.toLowerCase())`.
3. `renderSystems`: pass a seventh argument `() => { rebuildNoteFilter(); updateNoteStat(); }` to the forwarder `renderChecklist` call, so a toggle, Select all or Clear refreshes the note panel.
4. `rebuildNoteFilter`:

```js
function rebuildNoteFilter() {
  const valid = validSystems().filter(s => s.group !== 'factual');
  const all = tallyNotes(valid.flatMap(s => s.rows));
  noteChecked = mergeNoteState(all.map(t => t.name), noteChecked);
  renderNoteFilter(tallyNotes(valid.flatMap(pickedForwarderRows)), all.length > 0);
}
```

5. `renderNoteFilter(tally, hasFileNotes)`: capture `const search = body.querySelector('.fwd-search'); const q = search ? search.value : '';` and the old list `scrollTop` before `body.innerHTML = ''`; on `tally.length === 0` write the picked-forwarders sentence when `hasFileNotes`, keep the current sentence otherwise; pass `q` as `initialSearch` to `renderChecklist`; after rendering, restore `list.scrollTop`.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `node --test tests/splitter.test.mjs` then `node --test`
Expected: both green, 0 fail. Record the counts.

- [ ] **Step 5: Read the changed paths for the untested wiring**

Read `renderSystems`, `renderChecklist`, `renderNoteFilter` in `File_splitter.html` and confirm: a toggle reaches `rebuildNoteFilter`; the note search survives a rebuild; the forwarder checklist itself is not re-rendered (its search and scroll stay put); no `splitRows`/`extractRows` line changed (`git diff -U0` shows no hunk in them).

- [ ] **Step 6: Commit**

```bash
git add File_splitter.html tests/splitter.test.mjs
git commit -m "feat(splitter): scope the note filter to the picked forwarders"
```
