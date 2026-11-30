# Note filter follows the picked forwarders - File Splitter

Date: 2026-11-30
Status: awaiting approval

## What

In step 2 (Notes) of `File_splitter.html`, the checklist lists only the note values that occur
on rows whose forwarder is ticked in that system. Unticking a forwarder in step 1 removes its
notes from the list; re-ticking brings them back with the checkbox state they had.

## Why

`rebuildNoteFilter` (`File_splitter.html:1511`) tallies notes across every Tariff row of every
loaded system, and forwarder picks play no part. A note that only occurs on rows of a forwarder
the user already excluded still appears in step 2 with a count, so the list asks about rows that
will never reach the split. The stat line (`updateNoteStat`, :1411) counts those rows too.

## Rule

The list and the stat count the same rows the split would consider if every note were kept:
Tariff systems only, rows whose `row[0]` is in
`sys.forwarders.filter(f => f.checked).map(f => f.name)` - the exact test `splitRows`
(:1141-1152) applies. Factual systems never contribute (they bypass both filters already).

Checked state stays wider than the list: `noteChecked` keeps an entry for every note seen in the
loaded files, so unticking a forwarder hides a note without forgetting an untick, and a note
whose last picked forwarder is unticked does not come back checked later. Notes absent from the
files still drop out, as today.

## Goals

- The step 2 list changes when a forwarder pick changes, with no file reload.
- A note hidden by an unpicked forwarder returns with its previous checkbox state.
- The stat sentence counts only rows the list is about.
- The "Filter notes..." search text and the list scroll survive a rebuild.

## Non-goals

- No change to what the split extracts: `extractRows`, `splitRows` and the output sheets are
  untouched.
- No new persistence key, no Firestore change.
- No notes in the output columns (they are still filter-only).
- No per-forwarder sections in step 2.

## Approaches

- **A: list scoped, state kept.** Chosen. Tally from picked rows for display; seed
  `noteChecked` from all notes in the files. Costs one helper and one seeding helper.
- **B: list scoped, state pruned.** Smallest diff, but an unticked note comes back checked after
  its forwarder is unticked and re-ticked, so rows the user excluded get extracted.
- **C: one checklist per picked forwarder.** Shows provenance, but multiplies the UI and needs a
  rule for notes on rows whose vendor was just unticked. Rejected as more than the request.

## How

- New pure `pickedForwarderRows(sys)` returns `[]` for factual systems, otherwise the rows whose
  vendor is ticked. New pure `mergeNoteState(seen, prev)` returns the seeded map: a note in
  `seen` keeps `prev`'s boolean, an unseen note starts checked.
- `rebuildNoteFilter` builds the display tally from `pickedForwarderRows` over the Tariff
  systems, and seeds `noteChecked` from the full-file tally through `mergeNoteState`. It passes
  `hasFileNotes` to the renderer.
- `renderNoteFilter(tally, hasFileNotes)` keeps the current empty-state line when the files carry
  no notes, and shows `No notes on the picked forwarders. Rows without a note are always kept.`
  when picks are the reason the list is empty.
- `updateNoteStat` walks `pickedForwarderRows` instead of `sys.rows`, and prints nothing when no
  picked rows remain.
- `renderSystems` passes an `onChange` to the forwarder `renderChecklist`, calling
  `rebuildNoteFilter()` and `updateNoteStat()`. Select all / Clear goes through the same path.
- `renderChecklist` gains an optional `initialSearch` argument and an `applySearch(q)` used both
  at build time and by the input handler, so the rebuild restores the note search. The note
  renderer captures the old search value and list `scrollTop` before clearing the panel and
  restores the scroll after.

## Tests

`tests/splitter.test.mjs`, through `tests/harness/load-splitter.mjs`:

- `pickedForwarderRows`: one unticked forwarder's rows stay out; factual system yields `[]`;
  a system with no picks yields `[]`.
- `tallyNotes(pickedForwarderRows(...))`: a note that only occurs on the unticked forwarder is
  absent; a shared note keeps its count from picked rows only.
- `mergeNoteState`: a remembered `false` survives when the note is seen again; an unseen note
  starts `true`; a note no longer in `seen` is dropped.
- `renderChecklist` with `initialSearch`: the search box carries the value, the non-matching rows
  are hidden at build time, and `onChange` still fires on a toggle.
- Existing `noteKeep`, `splitRows`, `tallyNotes` and exclusion tests stay unchanged.
- `node --test tests/splitter.test.mjs` and the full `node --test` must pass.

## Risks

- A rebuild on every forwarder toggle re-renders a hidden panel; the visible forwarder checklist
  is not re-rendered, so its own search text is unaffected.
- Rows added by PRIO inherit picks through `refreshSystemForwarders`, and the PRIO apply path
  already calls `refreshAll`, so the list follows without extra wiring.
- Cost is one tally pass per forwarder toggle over the loaded rows, same order as `renderSystems`.
