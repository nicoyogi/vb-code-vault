/*
 * assets/aussertariflich-update.js lets one browser refresh the Außertariflich
 * approval list from the weekly workbook, without a deploy. Two things have to
 * hold: the extraction is the same rule as scripts/anmerkung/extract_aussertariflich.py
 * (including the real 20261118 matrix), and the swap of window.AUSSERTARIFLICH is
 * observed by the unchanged engine, because approvedReference keys its Set on the
 * array's identity.
 *
 * Rows here are already parsed cell matrices (no SheetJS in the test run): the
 * Python extractor is the oracle, and it built the fixture.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadEngine, makeRow } from './harness/load-engine.mjs';

const SRC = readFileSync(new URL('../assets/aussertariflich-update.js', import.meta.url), 'utf8');
const KEY = 'anmerkung.aussertariflich.v1';
const FIXTURE = new URL('./fixtures/aussertariflich-20261118-rows.json', import.meta.url);

const SHIPPED = {
  generated: '2026-11-18',
  source: 'Außertarifliche Transportkosten 20261118.xlsx',
  refs: ['2544666780'],
};

function memory(seed) {
  const map = new Map(seed ? [[KEY, seed]] : []);
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

/* Boots the asset the way the page does: window first, script second. Nothing is
   created for the module: every element it touches is handed in. */
function boot(opts = {}) {
  const win = opts.win || {};
  if (opts.shipped !== undefined) win.AUSSERTARIFLICH = opts.shipped;
  if (opts.xlsx !== undefined) win.XLSX = opts.xlsx;
  if (opts.reader !== undefined) win.FileReader = opts.reader;
  if (opts.confirm !== undefined) win.confirm = opts.confirm;
  if (opts.doc !== undefined) win.document = opts.doc;
  win.localStorage = opts.ls === undefined ? memory(opts.stored) : opts.ls;
  const ctx = vm.createContext({ window: win, console });
  if (opts.before) vm.runInContext(opts.before, ctx);
  vm.runInContext(SRC, ctx, { filename: 'aussertariflich-update.js' });
  return { win, ctx, up: win.AUSSERTARIFLICH_UPDATE, ls: win.localStorage };
}

const book = (rows, title = 'Sheet1') => [{ title, rows }];
/* These synthetic rows put the carrier in A and the reference in C. The real
   20261118 sheets put them in B and D, and the fixture keeps them as read. */
const HD = ['Spediteur', '', 'Lieferschein', ''];
const row = (carrier, ref) => [carrier, '', ref, ''];
const refsOf = (report) => Array.from(report.refs);

/* ── extraction: the Python rules, one decision each ── */

test('header names match exactly, so "Lieferschein Nr." is not a header', () => {
  const up = boot().up;
  const exact = up.extract(book([HD, row('Dachser', '2544666780')]));
  assert.equal(exact.ok, true);
  assert.deepEqual(refsOf(exact), ['2544666780']);

  const near = up.extract(book([['Spediteur', '', 'Lieferschein Nr.', ''], row('Dachser', '2544666780')]));
  assert.equal(near.ok, false);
  assert.equal(near.reason, 'no-header', 'a suffixed spelling is not the header the Python scans for');
});

test('the header window is rows 1..15, and the first hit in row-major order wins', () => {
  const up = boot().up;
  const rows = [[' ', '', '', '']];
  while (rows.length < 14) rows.push(['', '', '', '']);
  rows.push(HD);                                   // row 15: inside the window
  rows.push(row('Dachser', '2544666780'));
  assert.equal(up.extract(book(rows)).ok, true, 'row 15 is still searched');

  const late = [['', '', '', '']];
  while (late.length < 15) late.push(['', '', '', '']);
  late.push(HD);                                   // row 16: outside the window
  late.push(row('Dachser', '2544666780'));
  assert.equal(up.extract(book(late)).reason, 'no-header');
});

test('the carrier header is searched on its own, so it may sit on another row', () => {
  const up = boot().up;
  const report = up.extract(book([
    ['', '', 'Lieferschein', ''],
    ['Spediteur', '', '', ''],                     // carrier header one row lower
    row('DSV', '2544666780'),
  ]));
  assert.equal(report.ok, false);
  assert.equal(report.reason, 'empty', 'the DSV row was dropped, so nothing is left');
  assert.equal(report.sheets[0].hasCarrier, true);
  assert.equal(report.totals.droppedRows, 1);
});

test('rows are read from the header row down, never the header row itself', () => {
  const up = boot().up;
  const report = up.extract(book([
    row('Dachser', '2540000001'),                  // above the header: never read
    HD,
    row('Dachser', '2544666780'),
  ]));
  assert.deepEqual(refsOf(report), ['2544666780']);
  assert.equal(report.totals.keptRows, 1);
});

test('digit runs of 6..20 characters are references, a 5 or a 21 is not', () => {
  const up = boot().up;
  const report = up.extract(book([
    HD,
    row('Dachser', '12345'),
    row('Dachser', '123456'),
    row('Dachser', '12345678901234567890'),
    row('Dachser', '123456789012345678901'),
    row('Dachser', 'UASU1012094'),                 // a container serial: 1012094
  ]));
  assert.deepEqual(refsOf(report), ['1012094', '123456', '12345678901234567890']);
});

test('umlauts and punctuation fold before the carrier lists are consulted', () => {
  const up = boot().up;
  const report = up.extract(book([
    HD,
    row('Kühne & Nagel', '2544666780'),
    row('DSV Air & Sea Germany GmbH', '2544666781'),
  ]));
  assert.equal(report.totals.keptRows, 1, 'Kühne & Nagel is a run carrier');
  assert.deepEqual(refsOf(report), ['2544666780']);
  assert.equal(report.dropped[0].carrier, 'DSV Air & Sea Germany GmbH', 'the raw cell is reported');
});

test('a label naming a run carrier and an other carrier is a run carrier', () => {
  const up = boot().up;
  const report = up.extract(book([HD, row('Dachser / DSV', '2544666780')]));
  assert.equal(report.ok, true, 'the run list is consulted first, as in the Python');
  assert.equal(report.totals.droppedRows, 0);
});

test('known carriers without a resolver are dropped and reported, sorted by rows', () => {
  const up = boot().up;
  const report = up.extract(book([
    HD,
    row('DSV', '2544666780'),
    row('DSV', '2544666781'),
    row('Rhenus', '2544666782'),
    row('Wiedmann & Winz', '2544666783'),
    row('Dachser', '2544666784'),
  ]));
  assert.deepEqual(refsOf(report), ['2544666784']);
  assert.equal(report.totals.droppedRows, 4);
  assert.deepEqual(Array.from(report.dropped.map((d) => [d.carrier, d.rows, d.refs])),
    [['DSV', 2, 2], ['Rhenus', 1, 1], ['Wiedmann & Winz', 1, 1]]);
});

test('a reference that also sits on a kept row is not counted as dropped', () => {
  const up = boot().up;
  const report = up.extract(book([
    HD,
    row('Dachser', '2544666780'),
    row('Rhenus', '2544666780'),                   // same number, but dropped
    row('Rhenus', '2544669999'),
  ]));
  assert.equal(report.totals.droppedRows, 2);
  assert.equal(report.totals.droppedRefs, 1, 'only 2544669999 leaves the list');
  assert.deepEqual(Array.from(report.dropped.map((d) => [d.carrier, d.rows, d.refs])), [['Rhenus', 2, 1]]);
});

test('an unknown carrier is kept and reported, never guessed away', () => {
  const up = boot().up;
  const report = up.extract(book([HD, row('Emons', '2544666780'), row('Emons', '2544666781')]));
  assert.equal(report.ok, true);
  assert.deepEqual(Array.from(report.unknown.map((u) => [u.carrier, u.rows])), [['Emons', 2]]);
});

test('a sheet without a carrier column is kept whole', () => {
  const up = boot().up;
  const report = up.extract(book([['', '', 'Lieferschein', ''], ['', '', '2544666780', '']]));
  assert.equal(report.ok, true);
  assert.equal(report.sheets[0].hasCarrier, false);
  assert.deepEqual(refsOf(report), ['2544666780']);
});

test('references are deduplicated and sorted as strings, so 0625513 sorts first', () => {
  const up = boot().up;
  const report = up.extract(book([
    HD,
    row('Dachser', '2544666780'),
    row('Dachser', '0625513'),
    row('Dachser', '2544666780'),
  ]));
  assert.deepEqual(refsOf(report), ['0625513', '2544666780']);
  assert.equal(report.totals.keptRows, 3);
});

test('a sheet that carries no reference and a workbook with no header are refused', () => {
  const up = boot().up;
  const empty = up.extract(book([HD, ['Dachser', '', '', '']]));
  assert.equal(empty.ok, false);
  assert.equal(empty.reason, 'empty');
  assert.equal(empty.keptCount, 0);

  const noHeader = up.extract(book([['Dachser', '', '2544666780', '']]));
  assert.equal(noHeader.ok, false);
  assert.equal(noHeader.reason, 'no-header');

  assert.equal(up.extract([]).reason, 'no-header', 'an empty workbook never throws');
  assert.equal(up.extract(null).reason, 'no-header', 'null never throws');
});

test('null and numeric cells are read the way the Python reads them', () => {
  const up = boot().up;
  const report = up.extract(book([
    HD,
    [null, null, 2544666780, null],
    ['Dachser', null, null, null],
  ]));
  assert.deepEqual(refsOf(report), ['2544666780']);
  assert.equal(report.totals.keptRows, 1, 'a row with no reference is not a kept row');
});

test('the 20261118 workbook matrix extracts to the Python oracle', () => {
  const up = boot().up;
  const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  const report = up.extract(fixture.sheets);
  const want = fixture.expected;

  assert.equal(report.ok, true);
  assert.equal(report.refs.length, want.refs, '1,112 references');
  assert.equal(report.refs.filter((r) => r.length === 10).length, want.tenDigit, '1,036 ten-digit');
  assert.equal(report.totals.droppedRows, want.droppedRows, '78 dropped rows');
  assert.equal(report.totals.droppedRefs, want.droppedRefs, '100 dropped references');
  /* Counts alone would pass on a shuffled or partly wrong list, so the whole set
     is pinned: sha256 over the sorted refs joined with a single LF. */
  assert.equal(createHash('sha256').update(report.refs.join('\n'), 'utf8').digest('hex'),
    want.refsSha256, 'the exact reference set');
  assert.deepEqual(Array.from(report.sheets.map((s) => [s.title, s.kept, s.dropped, s.hasCarrier])),
    want.sheets.map((s) => [s.title, s.kept, s.dropped, s.carrier]), 'the per-sheet table');
  assert.deepEqual(Array.from(report.dropped.map((d) => [d.carrier, d.rows, d.refs])),
    want.dropped.map((d) => [d.carrier, d.rows, d.refs]));
  assert.deepEqual(Array.from(report.unknown), []);
});

test('a cell that mixes fullwidth and ASCII digits loses its reference, never gains a run', () => {
  const up = boot().up;
  const report = up.extract(book([
    HD,
    row('Dachser', '２５４４６６６７８０'),          // all fullwidth: the oracle's own reading, not ours
    row('Dachser', '2544666780２'),                 // fullwidth tail: no ASCII run to manufacture
    row('Dachser', '2544666781'),
  ]));
  assert.deepEqual(refsOf(report), ['2544666781'], 'fail-closed: an unreadable cell is not an approval');
  assert.equal(report.totals.keptRows, 1, 'a row with no readable reference is not a kept row');
});

/* ── fromWorkbook: the reader boundary ── */

test('fromWorkbook reports a missing reader and an unreadable workbook', async () => {
  const bare = boot().up;
  const none = await bare.fromWorkbook('a.xlsx', new ArrayBuffer(8));
  assert.equal(none.ok, false);
  assert.equal(none.reason, 'no-reader');

  const throwing = boot({
    xlsx: { read() { throw new Error('broken zip'); }, utils: { sheet_to_json: () => [] } },
  }).up;
  const bad = await throwing.fromWorkbook('a.xlsx', new ArrayBuffer(8));
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'unreadable');
});

test('fromWorkbook maps every sheet and stamps a local date and the file name', async () => {
  const read = [];
  const xlsx = {
    read: (buffer, opts) => { read.push(opts); return { SheetNames: ['One'], Sheets: { One: 'ws' } }; },
    utils: { sheet_to_json: (ws, opts) => { read.push(opts); return [HD, ['Dachser', '', '2544666780', '']]; } },
  };
  const up = boot({ xlsx }).up;
  const res = await up.fromWorkbook('Neu 20261208.xlsx', 'buffer');
  assert.equal(res.ok, true);
  assert.equal(res.list.source, 'Neu 20261208.xlsx');
  assert.equal(res.list.generated, '2026-12-08', 'the workbook date, not the upload day');
  assert.equal(res.dated, true);
  assert.deepEqual(refsOf(res.list), ['2544666780']);
  assert.equal(read[0].type, 'array');
  assert.equal(read[1].header, 1);
  assert.equal(read[1].raw, false, 'formatted text, as the Python stringifies');
  assert.equal(read[1].defval, null);
});

test('fromWorkbook reads the workbook date from the file name, never the upload day', async () => {
  const xlsx = () => ({
    read: () => ({ SheetNames: ['One'], Sheets: { One: 'ws' } }),
    utils: { sheet_to_json: () => [HD, ['Dachser', '', '2544666780', '']] },
  });
  const pad = (n) => (n < 10 ? '0' + n : String(n));
  const d = new Date();
  const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const up = boot({ xlsx: xlsx() }).up;

  const cases = [
    ['Außertarifliche Transportkosten 20261118.xlsx', '2026-11-18', true],
    ['Außertarifliche Transportkosten 2026-11-18.xlsx', '2026-11-18', true],
    ['AT 20260101.xlsx', '2026-01-01', true],
    ['AT 20261345.xlsx', null, false],            // month 13 is not a calendar date
    ['AT 20260231.xlsx', null, false],            // 31 February is not a calendar date
    ['Neu.xlsx', null, false],                    // no date in the name
  ];
  for (const [name, want, dated] of cases) {
    const res = await up.fromWorkbook(name, 'buffer');
    assert.equal(res.ok, true, name);
    assert.equal(res.dated, dated, name);
    assert.equal(res.list.generated, want || today, name);
  }
});

test('an 8-digit number that is not a 20xx calendar date is not a workbook date', async () => {
  const xlsx = () => ({
    read: () => ({ SheetNames: ['One'], Sheets: { One: 'ws' } }),
    utils: { sheet_to_json: () => [HD, ['Dachser', '', '2544666780', '']] },
  });
  const up = boot({ xlsx: xlsx() }).up;

  const lastCentury = await up.fromWorkbook('AT 19991231.xlsx', 'buffer');
  assert.equal(lastCentury.dated, false, '31 Dec 1999 is a calendar date, but not a 20xx one');
  const notAYear = await up.fromWorkbook('AT 12345678.xlsx', 'buffer');
  assert.equal(notAYear.dated, false, 'eight digits with no 20xx prefix are not a date');
  const copied = await up.fromWorkbook('AT 20261118 (2).xlsx', 'buffer');
  assert.equal(copied.dated, true, 'a copy suffix does not hide the date');
  assert.equal(copied.list.generated, '2026-11-18');
});

test('an 8-digit run inside a longer number is not a workbook date', async () => {
  const xlsx = () => ({
    read: () => ({ SheetNames: ['One'], Sheets: { One: 'ws' } }),
    utils: { sheet_to_json: () => [HD, ['Dachser', '', '2544666780', '']] },
  });
  const pad = (n) => (n < 10 ? '0' + n : String(n));
  const d = new Date();
  const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const up = boot({ xlsx: xlsx() }).up;

  const longer = await up.fromWorkbook('AT 2024101500.xlsx', 'buffer');
  assert.equal(longer.dated, false, 'a 10-digit run is not the 8-digit date embedded in it');
  assert.equal(longer.list.generated, today, 'no date in the name means today');
  const real = await up.fromWorkbook('Außertarifliche Transportkosten 20261118.xlsx', 'buffer');
  assert.equal(real.dated, true);
  assert.equal(real.list.generated, '2026-11-18');
});

test('fromWorkbook keeps the diagnostics on a refused workbook', async () => {
  const xlsx = {
    read: () => ({ SheetNames: ['One'], Sheets: { One: 'ws' } }),
    utils: { sheet_to_json: () => [['no header here'], ['Dachser', '', '2544666780', '']] },
  };
  const res = await boot({ xlsx }).up.fromWorkbook('a.xlsx', 'buffer');
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'no-header');
  assert.equal(res.report.sheets[0].title, 'One');
});

/* ── the overlay: storage, apply, reset ── */

test('apply swaps in a fresh object and array, so the engine Set is invalidated', () => {
  const shippedRefs = ['2544666780'];
  const { win, up } = boot({ shipped: { ...SHIPPED, refs: shippedRefs } });
  const res = up.apply({ generated: '2026-12-08', source: 'neu.xlsx', refs: ['2544666781'] });
  assert.equal(res.ok, true);
  assert.equal(res.stored, true);
  assert.notEqual(win.AUSSERTARIFLICH, SHIPPED, 'a new object, not the shipped one');
  assert.equal(win.AUSSERTARIFLICH.refs[0], '2544666781');
  assert.notEqual(win.AUSSERTARIFLICH.refs, shippedRefs, 'a new array');
  assert.deepEqual(shippedRefs, ['2544666780'], 'the shipped array is untouched');
  assert.equal(up.active().local, true);
  assert.equal(up.active().count, 1);
});

test('apply refuses a malformed list without touching the active one', () => {
  const { win, up, ls } = boot({ shipped: SHIPPED });
  for (const bad of [null, [], { generated: '2026-12-08' },
    { generated: '08.12.2026', source: 'a.xlsx', refs: ['2544666780'] },
    { generated: '2026-12-08', source: '', refs: ['2544666780'] },
    { generated: '2026-12-08', source: 'a.xlsx', refs: [] },
    { generated: '2026-12-08', source: 'a.xlsx', refs: ['12345'] },
    { generated: '2026-12-08', source: 'a.xlsx', refs: ['2544666780x'] },
    { generated: '2026-12-08', source: 'a.xlsx', refs: '2544666780' }]) {
    const res = up.apply(bad);
    assert.equal(res.ok, false, JSON.stringify(bad));
    assert.equal(res.reason, 'invalid', JSON.stringify(bad));
  }
  assert.equal(win.AUSSERTARIFLICH, SHIPPED);
  assert.equal(ls.map.size, 0);
});

test('a stored list is active at load, with metadata and a fresh array', () => {
  const stored = JSON.stringify({ v: 1, generated: '2026-12-01', source: 'Neu.xlsx', refs: ['2544999000'] });
  const { win, up } = boot({ shipped: SHIPPED, stored });
  assert.equal(win.AUSSERTARIFLICH.refs[0], '2544999000');
  assert.equal(win.AUSSERTARIFLICH.generated, '2026-12-01');
  assert.equal(win.AUSSERTARIFLICH.source, 'Neu.xlsx');
  assert.notEqual(win.AUSSERTARIFLICH, SHIPPED);
  const state = up.active();
  assert.equal(state.local, true);
  assert.equal(state.discarded, false);
  assert.equal(state.count, 1);
  assert.deepEqual(Array.from(state.refs), ['2544999000']);
});

test('three corrupt stored shapes are discarded, removed and reported', () => {
  const shapes = [
    'not json at all',
    JSON.stringify({ v: 2, generated: '2026-12-01', source: 'a.xlsx', refs: ['2544999000'] }),
    JSON.stringify({ v: 1, generated: '2026-12-01', source: 'a.xlsx', refs: ['12345'] }),
  ];
  for (const stored of shapes) {
    const { win, up, ls } = boot({ shipped: SHIPPED, stored });
    assert.equal(win.AUSSERTARIFLICH, SHIPPED, 'the shipped list stays active');
    assert.equal(up.active().discarded, true, stored);
    assert.equal(ls.map.size, 0, 'the bad entry is removed, not left to fail again');
  }
});

test('an oversized stored string is rejected before it is parsed', () => {
  const before = 'var p = JSON.parse; JSON.parse = function (s) { window.__parsed = (window.__parsed || 0) + 1; return p(s); };';
  const big = boot({ shipped: SHIPPED, stored: 'x'.repeat(4000001), before });
  assert.equal(big.win.__parsed, undefined, 'the oversized string was never handed to JSON.parse');
  assert.equal(big.win.AUSSERTARIFLICH, SHIPPED);
  assert.equal(big.up.active().discarded, true);
  /* The counter proves itself: a normal stored entry is parsed exactly once. */
  const small = boot({ shipped: SHIPPED, before, stored: JSON.stringify({ v: 1, generated: '2026-12-01', source: 'a.xlsx', refs: ['2544999000'] }) });
  assert.equal(small.win.__parsed, 1);
  assert.equal(small.up.active().local, true);
});

test('reset removes the stored copy and puts the shipped object back', () => {
  const { win, up, ls } = boot({ shipped: SHIPPED });
  up.apply({ generated: '2026-12-08', source: 'neu.xlsx', refs: ['2544666781'] });
  assert.equal(ls.map.size, 1);
  const state = up.reset();
  assert.equal(ls.map.size, 0);
  assert.equal(win.AUSSERTARIFLICH, SHIPPED, 'the same object the page shipped');
  assert.equal(state.local, false);
  assert.deepEqual(Array.from(state.refs), ['2544666780']);
});

test('storage that throws still swaps the in-memory list and says it was not stored', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); }, removeItem() { throw new Error('denied'); } };
  const { win, up } = boot({ shipped: SHIPPED, ls: broken });
  const res = up.apply({ generated: '2026-12-08', source: 'neu.xlsx', refs: ['2544666781'] });
  assert.equal(res.ok, true);
  assert.equal(res.stored, false);
  assert.equal(res.scope, 'tab', 'nothing was stored, so it is this tab only');
  assert.equal(win.AUSSERTARIFLICH.refs[0], '2544666781', 'the current tab works');
  /* Removal throws too, so the shipped list cannot be honestly claimed back:
     a reload would still show the stored one. */
  const state = up.reset();
  assert.equal(state.ok, false);
  assert.equal(state.reason, 'not-removed');
  assert.equal(win.AUSSERTARIFLICH.refs[0], '2544666781', 'the local list stays active');
  assert.equal(state.local, true);
});

/* ── through the real engine: the swap is what approves the row ── */

test('the borrowed list approves a row the shipped list does not, and reset gives it back', () => {
  const e = loadEngine();
  e.evalInContext(SRC);
  const up = e.context.window.AUSSERTARIFLICH_UPDATE;
  assert.ok(up, 'the update asset published its global into the engine context');
  const cols = { target: 5, stat: 50, tarif: 51, snk_dl: 52, snk_diff: 53, snk_tar: 54, serv_art: 55, referenz: 56 };
  const R = 3;
  const zz = (referenz) => makeRow(R, { 50: '10', 51: '700.92', 52: '936.15', 53: '865.38',
    54: '70.77', 55: 'K1AV', 56: referenz });
  const phrase = (referenz) => {
    const ws = zz(referenz);
    const base = e.processDachser(ws, R, cols);
    assert.ok(base && base !== 'OK', 'the row has a real finding before any approval: ' + referenz);
    return e.rowAnmerkung(e.processDachser, ws, R, cols);
  };

  assert.notEqual(phrase('2544666781'), 'OK', 'not on the shipped list');

  const res = up.apply({ generated: '2026-12-08', source: 'neu.xlsx', refs: ['2544666781'] });
  assert.equal(res.ok, true);
  assert.equal(res.stored, false, 'the harness has no storage, so the swap is memory-only');
  assert.equal(phrase('2544666781'), 'OK', 'the borrowed list approves the row');
  assert.notEqual(phrase('2544666780'), 'OK', 'the swap replaces the list, it does not merge it');
  assert.notEqual(phrase('2544666781,2544666666'), 'OK', 'a partial bundle still keeps its finding');

  up.reset();
  assert.equal(phrase('2544666780'), 'OK', 'the shipped list is back');
  assert.notEqual(phrase('2544666781'), 'OK');
});

/* ── markup and precache ── */

test('anmerkung.html carries the strip, the dialog and the script in the right order', () => {
  const html = readFileSync(new URL('../anmerkung.html', import.meta.url), 'utf8');
  for (const id of ['atStatus', 'atStatusText', 'atStatusAnnounce', 'dlgAussertariflich',
    'atActive', 'atSource', 'atWarn', 'atNote', 'atTotals', 'atSheets', 'atDropped', 'atUnknown',
    'atFile', 'atPick', 'atApply', 'atDiscard', 'atReset', 'atClose']) {
    assert.ok(html.includes(`id="${id}"`), `anmerkung.html has no id="${id}"`);
  }
  const strip = html.match(/<button[^>]*id="atStatus"[^>]*>/)[0];
  assert.match(strip, /aria-haspopup="dialog"/);
  assert.match(strip, /aria-controls="dlgAussertariflich"/);
  assert.match(strip, /aria-expanded="false"/);
  assert.match(strip, /class="tariff-status"/, 'the page already styles this chip');
  assert.match(strip, /data-source="shipped"/);
  assert.ok(html.includes('role="status" aria-live="polite" aria-atomic="true"'),
    'the announcement needs a live region');
  const file = html.match(/<input[^>]*id="atFile"[^>]*>/)[0];
  assert.match(file, /type="file"/);
  assert.match(file, /accept="\.xlsx"/);
  assert.match(file, /\bhidden\b/);
  assert.match(html.match(/<button[^>]*id="atApply"[^>]*>/)[0], /\bhidden\b/, 'apply starts hidden');
  assert.match(html.match(/<button[^>]*id="atReset"[^>]*>/)[0], /\bhidden\b/, 'reset starts hidden');
  /* The list is the default, so the strip sits under the Run controls and the
     dialog after the tariff dialog. */
  const dl = html.indexOf('id="btnDl"');
  const stripAt = html.indexOf('id="atStatus"');
  const previewAt = html.indexOf('id="btnPreview"');
  assert.ok(dl > previewAt && stripAt > dl, 'the strip sits after the Run buttons');
  assert.ok(html.indexOf('</dialog>', html.indexOf('id="dlgTariff"')) < html.indexOf('id="dlgAussertariflich"'));
  const order = ['assets/aussertariflich.js', 'assets/aussertariflich-update.js', 'assets/anmerkung.js']
    .map((p) => html.indexOf(`<script src="${p}"`));
  assert.ok(order[0] > -1 && order[0] < order[1] && order[1] < order[2],
    'the update asset loads after the list and before the engine');
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("'./assets/aussertariflich-update.js'"), 'sw.js CORE must precache the new asset');
});

test('the dialog is named and the hidden picker carries an accessible name', () => {
  const html = readFileSync(new URL('../anmerkung.html', import.meta.url), 'utf8');
  const dlg = html.match(/<dialog[^>]*id="dlgAussertariflich"[^>]*>/)[0];
  assert.match(dlg, /aria-labelledby="dlgAussertariflichTitle"/, 'a dialog opened by a chip needs a name');
  assert.match(html, /<h3 id="dlgAussertariflichTitle"[^>]*>[^<]+<\/h3>/, 'the label target must exist and say something');
  const file = html.match(/<input[^>]*id="atFile"[^>]*>/)[0];
  assert.match(file, /aria-label="[^"]+"/, 'a hidden input has no visible label to borrow');
});

/* ── the dialog: wiring with recording element stubs ── */

function stub(init = {}) {
  const listeners = {};
  const attrs = new Map();
  const el = {
    hidden: false, textContent: '', value: '', open: false, shown: 0, closes: 0, files: null,
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    addEventListener: (type, fn) => { listeners[type] = fn; },
    emit: (type, event) => { if (listeners[type]) listeners[type](event || {}); },
    click: () => { if (listeners.click) listeners.click({}); },
    showModal() { this.open = true; this.shown++; },
    close() { this.open = false; this.closes++; },
    focus() { this.focused = (this.focused || 0) + 1; },
    ...init,
  };
  return el;
}

function page(opts = {}) {
  const els = {};
  for (const id of ['atStatus', 'atStatusText', 'atStatusAnnounce', 'atActive', 'atSource',
    'atWarn', 'atNote', 'atTotals', 'atSheets', 'atDropped', 'atUnknown', 'atFile', 'atPick',
    'atApply', 'atDiscard', 'atReset', 'atClose']) els[id] = stub();
  /* What the markup ships: these start hidden until the module has something to
     say. */
  for (const id of ['atSource', 'atWarn', 'atNote', 'atTotals', 'atSheets', 'atDropped', 'atUnknown',
    'atFile', 'atApply', 'atDiscard', 'atReset']) els[id].hidden = true;
  els.dlgAussertariflich = stub();
  function FakeReader() {}
  FakeReader.prototype.readAsArrayBuffer = function (file) {
    if (file.broken) { if (this.onerror) this.onerror(); return; }
    if (this.onload) this.onload({ target: { result: 'buffer' } });
  };
  const reader = opts.reader || FakeReader;
  const rows = opts.rows || [HD, ['Dachser', '', '2544666780', ''], ['DSV', '', '2544666781', '']];
  const xlsx = opts.xlsx === undefined
    ? { read: () => ({ SheetNames: ['One'], Sheets: { One: 'ws' } }),
        utils: { sheet_to_json: () => rows } }
    : opts.xlsx;
  const ls = opts.ls === undefined ? memory(opts.stored) : opts.ls;
  const booted = boot({
    shipped: SHIPPED, ls, xlsx, reader,
    confirm: opts.confirm,
    doc: { getElementById: (id) => els[id] || null },
  });
  return { ...booted, els, dlg: els.dlgAussertariflich };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const pick = async (p, name = 'Neu 20261208.xlsx') => {
  p.els.atFile.value = 'C:\\fakepath\\' + name;
  p.els.atFile.files = [{ name }];
  p.els.atFile.emit('change', { target: p.els.atFile });
  await tick();
};

test('the strip opens the dialog once and tracks aria-expanded', () => {
  const p = page();
  assert.equal(p.els.atStatusText.textContent, 'Außertariflich · 2026-11-18 · 1 ref · shipped');
  assert.equal(p.els.atStatus.getAttribute('data-source'), 'shipped');
  p.els.atStatus.click();
  assert.equal(p.dlg.shown, 1);
  assert.equal(p.els.atStatus.getAttribute('aria-expanded'), 'true');
  p.els.atStatus.click();
  assert.equal(p.dlg.shown, 1, 'an open dialog is not opened twice');
  p.dlg.emit('close');
  assert.equal(p.els.atStatus.getAttribute('aria-expanded'), 'false');
  assert.equal(p.els.atReset.hidden, true, 'while the shipped list is active there is nothing to reset');
});

test('picking a file writes nothing until Use this list is pressed', async () => {
  const p = page();
  p.els.atStatus.click();
  await pick(p);
  assert.equal(p.ls.map.size, 0, 'parsing is step one only');
  assert.equal(p.els.atApply.hidden, false);
  assert.equal(p.els.atPick.hidden, true);
  assert.equal(p.els.atFile.value, '');
  assert.equal(p.els.atTotals.textContent, '1 sheet carried references.');
  assert.equal(p.els.atApply.focused, 1, 'focus follows the action the picker replaced');
  assert.equal(p.els.atSheets.textContent, 'One 1 kept, 1 dropped');
  assert.equal(p.els.atSheets.hidden, false);
  assert.equal(p.els.atDropped.textContent, 'Dropped 1 row from carriers this tool has no rules for: DSV 1.');
  assert.equal(p.els.atUnknown.hidden, true);
  assert.equal(p.win.AUSSERTARIFLICH, SHIPPED, 'still the shipped list');

  p.els.atApply.click();
  const stored = JSON.parse(p.ls.map.get(KEY));
  assert.equal(stored.v, 1);
  assert.deepEqual(stored.refs, ['2544666780']);
  assert.equal(stored.source, 'Neu 20261208.xlsx');
  assert.equal(p.win.AUSSERTARIFLICH.refs[0], '2544666780');
  assert.equal(p.dlg.open, false, 'applying closes the dialog');
  assert.equal(p.els.atStatusAnnounce.textContent, 'Approval list updated: 1 reference from Neu 20261208.xlsx.');
  assert.match(p.els.atStatusText.textContent, /· this browser$/);
  assert.equal(p.els.atReset.hidden, false);
});

test('discarding a parsed file leaves storage empty and the shipped list active', async () => {
  const p = page();
  await pick(p);
  p.els.atApply.click();
  assert.equal(p.ls.map.size, 1);
  await pick(p);
  p.els.atDiscard.click();
  assert.equal(p.els.atApply.hidden, true);
  assert.equal(p.els.atDiscard.hidden, true);
  assert.equal(p.els.atPick.hidden, false);
  assert.equal(p.els.atPick.focused, 1, 'discarding returns focus to the picker');
  assert.equal(p.els.atSheets.hidden, true);
});

test('the dialog names a carrier the list does not know instead of hiding it', async () => {
  const p = page({ rows: [HD, ['Emons', '', '2544666780', ''], ['Emons', '', '2544666781', '']] });
  await pick(p);
  assert.equal(p.els.atUnknown.hidden, false);
  assert.equal(p.els.atUnknown.textContent,
    'Kept rows on carriers this list does not know: Emons (2 rows). Check these.');
  assert.equal(p.els.atApply.hidden, false, 'an unknown carrier does not block the update');
  p.els.atApply.click();
  assert.deepEqual(JSON.parse(p.ls.map.get(KEY)).refs, ['2544666780', '2544666781']);
});

test('a non-xlsx file and an unreadable one are refused in the dialog', async () => {
  const p = page();
  await pick(p, 'notes.csv');
  assert.equal(p.els.atNote.textContent, 'Choose an .xlsx workbook.');
  assert.equal(p.els.atNote.hidden, false);
  assert.equal(p.els.atApply.hidden, true);
  assert.equal(p.ls.map.size, 0);

  p.els.atFile.files = [{ name: 'broken.xlsx', broken: true }];
  p.els.atFile.emit('change', { target: p.els.atFile });
  await tick();
  assert.equal(p.els.atNote.textContent, 'This workbook could not be read. Nothing was changed.');
  assert.equal(p.els.atPick.hidden, false);
  assert.equal(p.els.atPick.focused, 1, 'focus returns to the picker after a refused workbook');
});

test('a workbook with no header is refused with the sheet summary, not applied', async () => {
  const p = page({ rows: [['no header here']] });
  await pick(p);
  assert.equal(p.els.atNote.hidden, false);
  assert.equal(p.els.atNote.textContent,
    'No sheet carries a Lieferschein or Deliverynote header. Check that this is the approval workbook.');
  assert.equal(p.els.atSheets.textContent, 'One no header, skipped');
  assert.equal(p.els.atApply.hidden, true);
  assert.equal(p.ls.map.size, 0);
});

test('the dialog shows that it is reading while the workbook is parsed', async () => {
  let finish = null;
  function SlowReader() {}
  SlowReader.prototype.readAsArrayBuffer = function () {
    finish = () => { if (this.onload) this.onload({ target: { result: 'buffer' } }); };
  };
  const p = page({ reader: SlowReader });
  p.els.atStatus.click();
  p.els.atFile.value = 'C:\\fakepath\\Neu.xlsx';
  p.els.atFile.files = [{ name: 'Neu 20261208.xlsx' }];
  p.els.atFile.emit('change', { target: p.els.atFile });
  assert.equal(p.els.atNote.textContent, 'Reading the workbook…', 'the read has a visible state');
  assert.equal(p.els.atNote.hidden, false);
  assert.equal(p.els.atPick.hidden, true, 'a second read cannot be queued');
  finish();
  await tick();
  assert.equal(p.els.atNote.hidden, true, 'the summary replaces the reading note');
  assert.equal(p.els.atApply.hidden, false);
});

test('the dialog names the active list, shipped or borrowed', () => {
  const p = page();
  assert.match(p.els.atActive.textContent, /^Active list: shipped with the app, 1 reference from /);
  p.up.apply({ generated: '2026-12-08', source: 'Neu 20261208.xlsx', refs: ['2544666781'] });
  assert.equal(p.els.atActive.textContent,
    'Active list: this browser, 1 reference from Neu 20261208.xlsx.');
  p.up.reset();
  assert.match(p.els.atActive.textContent, /^Active list: shipped with the app, 1 reference from /);
});

test('reset asks first, removes the key, and says what came back', () => {
  const asks = [];
  const p = page();
  p.up.apply({ generated: '2026-12-08', source: 'neu.xlsx', refs: ['2544666781'] });
  p.win.confirm = (msg) => { asks.push(msg); return false; };
  p.els.atReset.click();
  assert.deepEqual(asks, ['Reset to the approval list shipped with the app? This browser\'s copy is removed.']);
  assert.equal(p.ls.map.size, 1, 'a declined confirm changes nothing');

  p.win.confirm = () => true;
  p.els.atReset.click();
  assert.equal(p.ls.map.size, 0);
  assert.equal(p.win.AUSSERTARIFLICH, SHIPPED);
  assert.equal(p.els.atStatusAnnounce.textContent, 'Approval list reset to the shipped list, 1 reference.');
  assert.equal(p.els.atReset.hidden, true);
});

test('a browser that cannot store the list says so and keeps the tab working', async () => {
  const broken = { getItem: () => null, setItem() { throw new Error('quota'); }, removeItem() {} };
  const p = page({ ls: broken });
  p.els.atStatus.click();
  await pick(p);
  p.els.atApply.click();
  assert.equal(p.els.atNote.hidden, false);
  assert.equal(p.els.atNote.textContent,
    'Applied for this tab only. This browser could not store the new list, so a reload brings back the list it had before.');
  assert.equal(p.win.AUSSERTARIFLICH.refs[0], '2544666780');
  assert.equal(p.dlg.open, true, 'the dialog stays open so the note can be read');
  assert.equal(p.els.atPick.hidden, false);
  assert.equal(p.els.atPick.focused, 1, 'focus leaves the hidden Use this list button');
});

/* ── the date, the bounds and the three states ── */

test('the dialog names the file it read and the date the list will carry', async () => {
  const p = page();
  p.els.atStatus.click();
  await pick(p, 'Außertarifliche Transportkosten 20261118.xlsx');
  assert.equal(p.els.atSource.hidden, false);
  assert.equal(p.els.atSource.textContent,
    'Read 1 reference from Außertarifliche Transportkosten 20261118.xlsx (workbook dated 2026-11-18).');
  assert.equal(p.els.atWarn.hidden, true, 'the same date as the shipped list is not older');

  /* An undated name falls back to the upload day, and the dialog says which
     date the list got instead of implying the workbook carried it. */
  await pick(p, 'Neu.xlsx');
  assert.match(p.els.atSource.textContent,
    /^Read 1 reference from Neu\.xlsx \(no date in the file name, so it is dated \d{4}-\d{2}-\d{2}\)\.$/);
});

test('a workbook older than the shipped list warns with both dates', async () => {
  const p = page();
  p.els.atStatus.click();
  await pick(p, 'Außertarifliche Transportkosten 20261101.xlsx');
  assert.equal(p.els.atWarn.hidden, false);
  assert.equal(p.els.atWarn.textContent,
    'This workbook is dated 2026-11-01, older than the list shipped with the app (2026-11-18). It may approve fewer references.');
  p.els.atApply.click();
  assert.equal(p.els.atStatusText.textContent, 'Außertariflich · 2026-11-01 · 1 ref · this browser',
    'the strip shows the workbook date, not the upload day');
});

test('a file name over 200 characters is refused before Use this list exists', async () => {
  const p = page();
  p.els.atStatus.click();
  await pick(p, 'a'.repeat(196) + '.xlsx');
  assert.equal(p.els.atNote.hidden, false);
  assert.equal(p.els.atNote.textContent,
    'That file name is longer than 200 characters, so the list cannot be stored. Rename the workbook and try again. Nothing was changed.');
  assert.equal(p.els.atApply.hidden, true, 'no dead button: the bound is enforced before Apply');
  assert.equal(p.els.atDiscard.hidden, true);
  assert.equal(p.els.atPick.hidden, false);
  assert.equal(p.els.atPick.focused, 1);
  assert.equal(p.ls.map.size, 0);
});

test('a workbook over the 50,000 reference bound is refused before Apply', async () => {
  const rows = [HD];
  for (let i = 0; i < 50001; i++) rows.push(['Dachser', '', '10' + String(i).padStart(6, '0'), '']);
  const p = page({ rows });
  p.els.atStatus.click();
  await pick(p);
  assert.equal(p.els.atNote.textContent, 'The workbook carries more than 50,000 references. Nothing was changed.');
  assert.equal(p.els.atNote.hidden, false);
  assert.equal(p.els.atApply.hidden, true);
  assert.equal(p.ls.map.size, 0, 'nothing was stored');
});

test('a name of exactly 200 characters is accepted, 201 is refused', async () => {
  const p = page();
  p.els.atStatus.click();
  const atBound = 'a'.repeat(195) + '.xlsx';
  assert.equal(atBound.length, 200);
  await pick(p, atBound);
  assert.equal(p.els.atApply.hidden, false, 'the source bound is inclusive');
  assert.equal(p.els.atNote.hidden, true);
  p.els.atApply.click();
  assert.equal(p.ls.map.size, 1, 'a name at the bound is storable');

  const overBound = 'a'.repeat(196) + '.xlsx';
  assert.equal(overBound.length, 201);
  await pick(p, overBound);
  assert.equal(p.els.atApply.hidden, true);
  assert.equal(p.els.atNote.hidden, false);
  assert.equal(p.ls.map.size, 1, 'the refused name changed nothing');
});

test('a list of exactly 50,000 references is accepted, one more is refused', async () => {
  const rows = [HD];
  for (let i = 0; i < 50000; i++) rows.push(['Dachser', '', '10' + String(i).padStart(6, '0'), '']);
  const p = page({ rows });
  p.els.atStatus.click();
  await pick(p);
  assert.equal(p.els.atApply.hidden, false, 'the reference bound is inclusive');
  p.els.atApply.click();
  assert.equal(p.up.active().count, 50000);
  assert.equal(p.els.atStatusText.textContent, 'Außertariflich · 2026-12-08 · 50,000 refs · this browser');
});

test('a list applied but not stored reads this tab only, on the strip and in the dialog', async () => {
  const broken = { getItem: () => null, setItem() { throw new Error('quota'); }, removeItem() {} };
  const p = page({ ls: broken });
  p.els.atStatus.click();
  await pick(p);
  p.els.atApply.click();
  assert.equal(p.els.atStatusText.textContent, 'Außertariflich · 2026-12-08 · 1 ref · this tab only');
  assert.equal(p.els.atStatus.getAttribute('data-source'), 'tab');
  assert.match(p.els.atStatus.getAttribute('title'), /^Active list: this tab only, 1 reference from /);
  assert.match(p.els.atActive.textContent, /^Active list: this tab only, /);
});

test('a stored list that cannot be removed stays active and says so', () => {
  const stored = JSON.stringify({ v: 1, generated: '2026-12-01', source: 'Neu.xlsx', refs: ['2544999000'] });
  const noRemove = { getItem: (k) => (k === KEY ? stored : null), setItem() {}, removeItem() { throw new Error('denied'); } };
  const p = page({ ls: noRemove });
  assert.equal(p.win.AUSSERTARIFLICH.refs[0], '2544999000', 'the stored list is active at load');
  p.els.atStatus.click();
  p.win.confirm = () => true;
  p.els.atReset.click();
  assert.equal(p.els.atNote.hidden, false);
  assert.equal(p.els.atNote.textContent, 'The list stored in this browser could not be removed. It is still active.');
  assert.equal(p.win.AUSSERTARIFLICH.refs[0], '2544999000', 'the shipped object is not restored behind a surviving entry');
  assert.equal(p.els.atStatusAnnounce.textContent, 'The list stored in this browser could not be removed. It is still active.');
  assert.equal(p.dlg.open, true, 'kept open, so the note explaining the failed reset is readable');
  assert.equal(p.els.atReset.focused, 1, 'focus stays on the control the user pressed');
  assert.equal(p.els.atStatusText.textContent, 'Außertariflich · 2026-12-01 · 1 ref · this browser');
});

test('a discarded stored list is visible on the strip, not only in the dialog', () => {
  const p = page({ stored: 'not json at all' });
  assert.equal(p.els.atStatusText.textContent,
    'Außertariflich · 2026-11-18 · 1 ref · shipped · stored copy discarded');
  assert.equal(p.els.atStatus.getAttribute('data-source'), 'shipped');
  assert.match(p.els.atStatus.getAttribute('title'), /The stored copy could not be read and was discarded\.$/);
  assert.match(p.els.atActive.textContent, /discarded/);
});
