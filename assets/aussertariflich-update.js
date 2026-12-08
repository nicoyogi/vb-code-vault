/* Reads a chosen Außertariflich workbook with the rule of
   scripts/anmerkung/extract_aussertariflich.py and keeps the result in this browser,
   so a weekly refresh needs no deploy. The engine stays untouched: it caches a Set
   on window.AUSSERTARIFLICH's array identity, so every swap below hands it a new array. */
(function (root) {
  'use strict';

  var KEY = 'anmerkung.aussertariflich.v1';
  var MAX_REFS = 50000;
  var MAX_SOURCE = 200;
  var MAX_CHARS = 4000000;
  var REF = /^\d{6,20}$/;
  var DATE = /^\d{4}-\d{2}-\d{2}$/;
  var HEADER_ROWS = 15;
  var HEADERS = Object.assign(Object.create(null), { lieferschein: 1, deliverynote: 1 });
  var CARRIER_HEADERS = Object.assign(Object.create(null), { spediteur: 1, 'forwarding agency': 1 });
  var RUN_CARRIERS = ['dachser', 'wackler', 'kuehne', 'k+n', 'dhl', 'honold'];
  var OTHER_CARRIERS = ['dsv', 'rhenus', 'wiedmann'];
  var UMLAUTS = { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'ß': 'ss', 'Ä': 'Ae', 'Ö': 'Oe', 'Ü': 'Ue' };
  var NOTE_DISCARDED = 'The list stored in this browser could not be read and was discarded. The shipped list is active.';
  var NOTE_NOT_SAVED = 'Applied for this tab only. This browser could not store the new list, so a reload brings back the list it had before.';
  var NOTE_NOT_REMOVED = 'The list stored in this browser could not be removed. It is still active.';
  var NOTE_SOURCE_LONG = 'That file name is longer than 200 characters, so the list cannot be stored. Rename the workbook and try again. Nothing was changed.';
  var NOTE_TOO_MANY = 'The workbook carries more than 50,000 references. Nothing was changed.';
  var NOTE_INVALID = 'This list cannot be used: a reference or its details are outside what this tool accepts. Nothing was changed.';
  var NOTE_NOT_XLSX = 'Choose an .xlsx workbook.';
  var NOTE_NO_READER = 'The spreadsheet reader did not load. Reload the page and try again.';
  var NOTE_UNREADABLE = 'This workbook could not be read. Nothing was changed.';
  var NOTE_NO_HEADER = 'No sheet carries a Lieferschein or Deliverynote header. Check that this is the approval workbook.';
  var NOTE_EMPTY = 'The workbook carries no reference on any sheet. Nothing was changed.';
  var CONFIRM_RESET = 'Reset to the approval list shipped with the app? This browser\'s copy is removed.';
  var NOTE_FOR_REASON = {
    'no-reader': NOTE_NO_READER,
    unreadable: NOTE_UNREADABLE,
    empty: NOTE_EMPTY,
    'no-header': NOTE_NO_HEADER
  };

  var SHIPPED = null;
  var pending = null;
  var noteText = '';
  var discarded = false;
  /* Whether the active local list is also on disk. An applied list that could
     not be stored lives in this tab only, and the strip must say so. */
  var storedActive = false;

  function text(value) { return value == null ? '' : String(value); }
  function fmt(n) { try { return Number(n).toLocaleString('en-US'); } catch (e) { return String(n); } }
  function count(n, one, many) { return fmt(n) + ' ' + (n === 1 ? one : many); }

  function findHeader(rows, names) {
    var limit = Math.min(HEADER_ROWS, rows.length), r, c, row, value;
    for (r = 0; r < limit; r++) {
      row = rows[r] || [];
      for (c = 0; c < row.length; c++) {
        value = row[c];
        if (value == null) continue;
        if (names[text(value).trim().toLowerCase()] === 1) return { r: r, c: c };
      }
    }
    return null;
  }

  function carrierKind(cell) {
    if (!cell) return 'blank';
    var name = text(cell).replace(/[äöüßÄÖÜ]/g, function (ch) { return UMLAUTS[ch]; }).toLowerCase()
      .replace(/[^a-z0-9&+]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name) return 'blank';
    if (RUN_CARRIERS.some(function (k) { return name.indexOf(k) > -1; }) || /\bkn\b/.test(name)) return 'run';
    if (OTHER_CARRIERS.some(function (k) { return name.indexOf(k) > -1; })) return 'other';
    return 'unknown';
  }

  /* Split on any Unicode non-digit, then keep only pure ASCII runs. Splitting at
     an ASCII \D instead would cut "2544666780２" into an ASCII run the Python
     oracle never reads, which is fail-open; a mixed cell now loses its reference. */
  function tokens(cell) {
    return text(cell).split(/[^\p{Nd}]+/u).filter(function (t) { return /^[0-9]{6,20}$/.test(t); });
  }

  function extract(workbook) {
    var sheets = [], droppedMap = Object.create(null), unknownMap = Object.create(null);
    var refSet = Object.create(null), dropSet = Object.create(null);
    var keptRows = 0, droppedRows = 0, sheetsWithHeader = 0, sheetsSkipped = 0, anyHeader = false;

    (Array.isArray(workbook) ? workbook : []).forEach(function (sheet, i) {
      var rows = sheet && Array.isArray(sheet.rows) ? sheet.rows : [];
      var title = text(sheet && sheet.title) || 'Sheet' + (i + 1);
      var header = findHeader(rows, HEADERS);
      if (!header) {
        sheetsSkipped++;
        sheets.push({ title: title, kept: 0, dropped: 0, hasCarrier: false, header: false });
        return;
      }
      anyHeader = true;
      sheetsWithHeader++;
      var carrier = findHeader(rows, CARRIER_HEADERS);
      var kept = 0, drops = 0, r, row, found, j, kind, label;
      for (r = header.r + 1; r < rows.length; r++) {
        row = rows[r] || [];
        found = tokens(row[header.c]);
        if (!found.length) continue;
        kind = carrier ? carrierKind(row[carrier.c]) : 'blank';
        if (kind === 'other') {
          label = text(row[carrier.c]).trim();
          if (!droppedMap[label]) droppedMap[label] = { rows: 0, refs: Object.create(null) };
          droppedMap[label].rows++;
          for (j = 0; j < found.length; j++) {
            droppedMap[label].refs[found[j]] = 1;
            dropSet[found[j]] = 1;
          }
          drops++;
          droppedRows++;
          continue;
        }
        kept++;
        keptRows++;
        for (j = 0; j < found.length; j++) refSet[found[j]] = 1;
        if (kind === 'unknown') {
          label = text(row[carrier.c]).trim();
          unknownMap[label] = (unknownMap[label] || 0) + 1;
        }
      }
      sheets.push({ title: title, kept: kept, dropped: drops, hasCarrier: !!carrier, header: true });
    });

    var refs = Object.keys(refSet).sort();
    var dropped = Object.keys(droppedMap).map(function (label) {
      var entry = droppedMap[label], left = 0, ref;
      for (ref in entry.refs) if (!refSet[ref]) left++;
      return { carrier: label, rows: entry.rows, refs: left };
    }).sort(function (a, b) {
      if (a.rows !== b.rows) return b.rows - a.rows;
      return a.carrier < b.carrier ? -1 : a.carrier > b.carrier ? 1 : 0;
    });
    var unknown = Object.keys(unknownMap).sort().map(function (label) {
      return { carrier: label, rows: unknownMap[label] };
    });
    var droppedRefs = 0, ref;
    for (ref in dropSet) if (!refSet[ref]) droppedRefs++;

    return {
      ok: refs.length > 0,
      reason: refs.length ? '' : anyHeader ? 'empty' : 'no-header',
      refs: refs,
      sheets: sheets,
      dropped: dropped,
      unknown: unknown,
      keptCount: refs.length,
      totals: {
        refs: refs.length,
        keptRows: keptRows,
        droppedRows: droppedRows,
        droppedRefs: droppedRefs,
        sheetsWithHeader: sheetsWithHeader,
        sheetsSkipped: sheetsSkipped
      }
    };
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }
  /* Local calendar date, never toISOString: a 23:30 refresh must not be stamped
     with tomorrow (or yesterday) in a timezone further east or west. */
  function todayLocal() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  /* The workbook's own date, taken from the file name: uploading a January
     workbook today must not make it read as today. */
  function workbookDate(fileName) {
    var name = text(fileName);
    var m = /(?:^|[^0-9])(20\d{2})-(\d{2})-(\d{2})(?![0-9])/.exec(name) ||
      /(?:^|[^0-9])(20\d{2})(\d{2})(\d{2})(?![0-9])/.exec(name);
    if (!m) return '';
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    var date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return '';
    return y + '-' + pad(mo) + '-' + pad(d);
  }

  function fromWorkbook(fileName, arrayBuffer, xlsx) {
    var lib = xlsx || root.XLSX;
    if (!lib || typeof lib.read !== 'function' || !lib.utils || typeof lib.utils.sheet_to_json !== 'function') {
      return Promise.resolve({ ok: false, reason: 'no-reader' });
    }
    return Promise.resolve().then(function () {
      try {
        var wb = lib.read(arrayBuffer, { type: 'array' });
        var names = wb && wb.SheetNames ? wb.SheetNames : [];
        var workbook = names.map(function (title) {
          return {
            title: title,
            rows: lib.utils.sheet_to_json(wb.Sheets[title], { header: 1, raw: false, defval: null })
          };
        });
        var report = extract(workbook);
        if (!report.ok) return { ok: false, reason: report.reason, report: report };
        var dated = workbookDate(fileName);
        return {
          ok: true,
          dated: !!dated,
          list: { generated: dated || todayLocal(), source: text(fileName), refs: report.refs },
          report: report
        };
      } catch (e) {
        return { ok: false, reason: 'unreadable' };
      }
    });
  }

  function validList(list) {
    if (!list || typeof list !== 'object') return null;
    if (typeof list.generated !== 'string' || !DATE.test(list.generated)) return null;
    if (typeof list.source !== 'string' || !list.source.length || list.source.length > MAX_SOURCE) return null;
    if (!Array.isArray(list.refs) || list.refs.length < 1 || list.refs.length > MAX_REFS) return null;
    var refs = [], i;
    for (i = 0; i < list.refs.length; i++) {
      if (typeof list.refs[i] !== 'string' || !REF.test(list.refs[i])) return null;
      refs.push(list.refs[i]);
    }
    return { generated: list.generated, source: list.source, refs: refs };
  }

  function storage() {
    try { return root.localStorage || null; } catch (e) { return null; }
  }

  function storedValue() {
    var ls = storage();
    if (!ls || typeof ls.getItem !== 'function') return null;
    try { return ls.getItem(KEY); } catch (e) { return null; }
  }

  /* true = nothing is left to remove, false = the removal itself failed. A
     context with no readable storage cannot hold a stored list, so there is
     nothing there to fail on. */
  function removeStored() {
    var ls = storage();
    if (!ls || typeof ls.getItem !== 'function') return true;
    if (typeof ls.removeItem !== 'function') return false;
    try { ls.removeItem(KEY); return true; } catch (e) { return false; }
  }

  function writeStored(entry) {
    var ls = storage();
    if (!ls || typeof ls.setItem !== 'function') return false;
    try { ls.setItem(KEY, JSON.stringify(entry)); return true; } catch (e) { return false; }
  }

  function active() {
    var list = root.AUSSERTARIFLICH;
    var refs = list && Array.isArray(list.refs) ? list.refs : [];
    var local = !!list && list !== SHIPPED;
    return {
      generated: list ? text(list.generated) : '',
      source: list ? text(list.source) : '',
      refs: refs.slice(),
      count: refs.length,
      local: local,
      scope: !local ? 'shipped' : storedActive ? 'local' : 'tab',
      discarded: discarded
    };
  }

  /* A workbook older than the shipped snapshot would approve fewer references
     than the page already has, so the dialog names both dates. */
  function shippedDate() {
    var value = SHIPPED ? text(SHIPPED.generated) : '';
    return DATE.test(value) ? value : '';
  }

  function apply(list) {
    var clean = validList(list);
    if (!clean) return { ok: false, reason: 'invalid' };
    var stored = writeStored({ v: 1, generated: clean.generated, source: clean.source, refs: clean.refs });
    /* A fresh object and array, or the engine's identity-keyed Set never refreshes. */
    root.AUSSERTARIFLICH = { generated: clean.generated, source: clean.source, refs: clean.refs.slice() };
    storedActive = stored;
    discarded = false;
    render();
    return { ok: true, stored: stored, scope: active().scope };
  }

  function reset() {
    var removed = removeStored();
    if (!removed) {
      /* The stored copy survives the reload, so restoring the shipped object
         here would only last until the next load. The local list stays active. */
      setNote(NOTE_NOT_REMOVED);
      render();
      var failed = active();
      failed.ok = false;
      failed.reason = 'not-removed';
      return failed;
    }
    root.AUSSERTARIFLICH = SHIPPED;
    storedActive = false;
    discarded = false;
    setNote('');
    render();
    var done = active();
    done.ok = true;
    done.reason = '';
    return done;
  }

  function load() {
    try {
      SHIPPED = root.AUSSERTARIFLICH || null;
      var raw = storedValue();
      var entry = null;
      if (typeof raw === 'string' && raw.length <= MAX_CHARS) {
        try { entry = JSON.parse(raw); } catch (e) { entry = null; }
      }
      var clean = entry && entry.v === 1 ? validList(entry) : null;
      if (raw != null && !clean) {
        discarded = true;
        removeStored();
      }
      if (clean) {
        root.AUSSERTARIFLICH = { generated: clean.generated, source: clean.source, refs: clean.refs };
        storedActive = true;
      }
    } catch (e) {
      /* A bare context, or a page that loaded without the shipped asset, still
         gets a usable module. */
    }
    try { render(); wire(); } catch (e2) {}
  }

  function el(id) {
    var doc = root.document;
    if (!doc || typeof doc.getElementById !== 'function') return null;
    return doc.getElementById(id);
  }

  function show(id, visible) {
    var node = el(id);
    if (node) node.hidden = !visible;
  }

  function setNote(message) {
    noteText = message || '';
    var node = el('atNote');
    if (node) { node.textContent = noteText; node.hidden = !noteText; }
  }

  /* A big sheet takes a moment to parse. The note is the visible state and the
     picker is hidden meanwhile, so a second read cannot be queued. */
  function busy(on) {
    if (on) {
      setNote('Reading the workbook…');
      show('atPick', false);
    } else {
      show('atPick', true);
    }
  }

  function announce(message) {
    var node = el('atStatusAnnounce');
    if (node) node.textContent = message;
  }

  /* The picker is shown again after a refusal, so focus must move back to it
     instead of staying on a control the refusal hid. */
  function focusPick() {
    var pick = el('atPick');
    if (pick && !pick.hidden && typeof pick.focus === 'function') pick.focus();
  }

  function markExpanded(on) {
    var strip = el('atStatus');
    if (strip && typeof strip.setAttribute === 'function') strip.setAttribute('aria-expanded', on ? 'true' : 'false');
  }

  /* Three states, never blurred into two: shipped, stored in this browser, and
     applied in this tab but not stored (a reload takes it back). */
  var STRIP_SCOPE = { shipped: 'shipped', local: 'this browser', tab: 'this tab only' };
  var SCOPE_LONG = { shipped: 'shipped with the app', local: 'this browser', tab: 'this tab only' };
  var DISCARDED_SUFFIX = ' · stored copy discarded';

  function render() {
    var doc = root.document;
    if (!doc || typeof doc.getElementById !== 'function') return;
    var state = active();
    var suffix = state.discarded ? DISCARDED_SUFFIX : '';

    var line = el('atStatusText');
    if (line) {
      line.textContent = state.count
        ? 'Außertariflich · ' + state.generated + ' · ' + count(state.count, 'ref', 'refs') + ' · ' +
          STRIP_SCOPE[state.scope] + suffix
        : 'Außertariflich · approval list not loaded';
    }
    var strip = el('atStatus');
    if (strip && typeof strip.setAttribute === 'function') {
      strip.setAttribute('data-source', state.scope);
      strip.setAttribute('title', state.count
        ? 'Active list: ' + SCOPE_LONG[state.scope] + ', ' +
          count(state.count, 'reference', 'references') + ' from ' + state.source +
          (state.discarded ? '. The stored copy could not be read and was discarded.' : '')
        : 'Außertariflich approval list');
    }

    var activeText = el('atActive');
    if (activeText) {
      activeText.textContent = state.count
        ? 'Active list: ' + SCOPE_LONG[state.scope] + ', ' +
          count(state.count, 'reference', 'references') + ' from ' + state.source +
          (state.discarded ? '. The stored copy could not be read and was discarded.' : '') + '.'
        : 'No approval list is loaded.';
    }

    var message = noteText || (state.discarded ? NOTE_DISCARDED : '');
    var note = el('atNote');
    if (note) { note.textContent = message; note.hidden = !message; }

    show('atReset', state.local);
  }

  function renderReport(report) {
    var doc = root.document;
    if (!doc || typeof doc.getElementById !== 'function') return;
    var t = report.totals;

    var totals = doc.getElementById('atTotals');
    if (totals) {
      var skipped = t.sheetsSkipped === 1 ? '1 sheet without a Lieferschein header was skipped.'
        : t.sheetsSkipped ? fmt(t.sheetsSkipped) + ' sheets without a Lieferschein header were skipped.' : '';
      totals.textContent = (count(t.sheetsWithHeader, 'sheet', 'sheets') + ' carried references. ' + skipped).trim();
      totals.hidden = false;
    }

    var sheets = doc.getElementById('atSheets');
    if (sheets) {
      sheets.textContent = report.sheets.map(function (s) {
        if (!s.header) return s.title + ' no header, skipped';
        var line = s.title + ' ' + fmt(s.kept) + ' kept';
        if (s.dropped) line += ', ' + fmt(s.dropped) + ' dropped';
        if (!s.hasCarrier) line += ', no carrier column, kept whole';
        return line;
      }).join(' · ');
      sheets.hidden = !report.sheets.length;
    }

    var dropped = doc.getElementById('atDropped');
    if (dropped) {
      var named = report.dropped.slice().sort(function (a, b) {
        return a.carrier < b.carrier ? -1 : a.carrier > b.carrier ? 1 : 0;
      }).map(function (d) { return d.carrier + ' ' + fmt(d.rows); }).join(', ');
      dropped.textContent = report.dropped.length
        ? 'Dropped ' + count(t.droppedRows, 'row', 'rows') + ' from carriers this tool has no rules for: ' + named + '.'
        : '';
      dropped.hidden = !report.dropped.length;
    }

    var unknown = doc.getElementById('atUnknown');
    if (unknown) {
      unknown.textContent = report.unknown.length
        ? 'Kept rows on carriers this list does not know: ' +
          report.unknown.map(function (u) { return u.carrier + ' (' + count(u.rows, 'row', 'rows') + ')'; }).join(', ') +
          '. Check these.'
        : '';
      unknown.hidden = !report.unknown.length;
    }
  }

  /* What was read, from which file, and the date the list will carry. An
     undated file name falls back to today, and says so. */
  function renderSource(res) {
    var doc = root.document;
    if (!doc || typeof doc.getElementById !== 'function') return;
    var node = doc.getElementById('atSource');
    if (node) {
      node.textContent = 'Read ' + count(res.report.refs.length, 'reference', 'references') +
        ' from ' + res.list.source +
        (res.dated
          ? ' (workbook dated ' + res.list.generated + ').'
          : ' (no date in the file name, so it is dated ' + res.list.generated + ').');
      node.hidden = false;
    }
    var warn = doc.getElementById('atWarn');
    if (warn) {
      var shipped = shippedDate();
      var older = shipped && res.list.generated < shipped ? shipped : '';
      warn.textContent = older
        ? 'This workbook is dated ' + res.list.generated + ', older than the list shipped with the app (' +
          older + '). It may approve fewer references.'
        : '';
      warn.hidden = !older;
    }
  }

  function clearReport() {
    ['atSource', 'atWarn', 'atTotals', 'atSheets', 'atDropped', 'atUnknown'].forEach(function (id) {
      var node = el(id);
      if (node) { node.textContent = ''; node.hidden = true; }
    });
  }

  function closeDialog() {
    var dlg = el('dlgAussertariflich');
    if (dlg && typeof dlg.close === 'function' && dlg.open) dlg.close();
    markExpanded(false);
  }

  function receive(res) {
    pending = null;
    busy(false);
    if (!res || !res.ok) {
      clearReport();
      if (res && res.report) renderReport(res.report);
      setNote(NOTE_FOR_REASON[res && res.reason] || NOTE_UNREADABLE);
      show('atApply', false);
      show('atDiscard', false);
      show('atPick', true);
      focusPick();
      return;
    }
    /* The bounds are enforced here, before Use this list exists: a list that
       apply would refuse must not offer the button and then refuse silently. */
    var problem = res.list.source.length > MAX_SOURCE ? NOTE_SOURCE_LONG
      : res.list.refs.length > MAX_REFS ? NOTE_TOO_MANY : '';
    if (problem) {
      clearReport();
      renderReport(res.report);
      setNote(problem);
      show('atApply', false);
      show('atDiscard', false);
      show('atPick', true);
      focusPick();
      return;
    }
    pending = res.list;
    setNote('');
    renderSource(res);
    renderReport(res.report);
    show('atApply', true);
    show('atDiscard', true);
    show('atPick', false);
    /* The picker the user just pressed is hidden, so focus moves to the next
       decision instead of falling back to the page. */
    var next = el('atApply');
    if (next && typeof next.focus === 'function') next.focus();
  }

  function choose(file) {
    if (!file) return;
    if (!/\.xlsx$/i.test(text(file.name))) { setNote(NOTE_NOT_XLSX); return; }
    var Reader = root.FileReader;
    if (typeof Reader !== 'function') { setNote(NOTE_NO_READER); return; }
    var reader = new Reader();
    reader.onload = function (event) {
      var buffer = event && event.target ? event.target.result : null;
      fromWorkbook(text(file.name), buffer).then(receive, function () {
        busy(false);
        setNote(NOTE_UNREADABLE);
        focusPick();
      });
    };
    reader.onerror = function () { busy(false); setNote(NOTE_UNREADABLE); focusPick(); };
    busy(true);
    reader.readAsArrayBuffer(file);
  }

  function wire() {
    var doc = root.document;
    if (!doc || typeof doc.getElementById !== 'function') return;
    var strip = doc.getElementById('atStatus');
    var dlg = doc.getElementById('dlgAussertariflich');
    var file = doc.getElementById('atFile');
    var pick = doc.getElementById('atPick');
    var applyBtn = doc.getElementById('atApply');
    var discardBtn = doc.getElementById('atDiscard');
    var resetBtn = doc.getElementById('atReset');

    if (strip && typeof strip.addEventListener === 'function') {
      strip.addEventListener('click', function () {
        render();
        if (dlg && typeof dlg.showModal === 'function' && !dlg.open) {
          dlg.showModal();
          markExpanded(true);
        }
      });
    }
    if (dlg && typeof dlg.addEventListener === 'function') {
      dlg.addEventListener('close', function () { markExpanded(false); });
    }
    if (pick && typeof pick.addEventListener === 'function') {
      pick.addEventListener('click', function () {
        if (file && typeof file.click === 'function') file.click();
      });
    }
    if (file && typeof file.addEventListener === 'function') {
      file.addEventListener('change', function (event) {
        var chosen = event && event.target && event.target.files ? event.target.files[0] : null;
        /* Cleared before the read, so choosing the same workbook again fires a
           change event, the same reason onFileSelect clears it. */
        if (event && event.target) event.target.value = '';
        choose(chosen);
      });
    }
    if (applyBtn && typeof applyBtn.addEventListener === 'function') {
      applyBtn.addEventListener('click', function () {
        if (!pending) return;
        var list = pending;
        pending = null;
        var res = apply(list);
        if (!res.ok) {
          /* Never a silent return: the button was live, so a refusal has to say
             what happened and hand the picker back. */
          setNote(NOTE_INVALID);
          show('atApply', false);
          show('atDiscard', false);
          show('atPick', true);
          focusPick();
          return;
        }
        clearReport();
        show('atApply', false);
        show('atDiscard', false);
        show('atPick', true);
        if (res.stored) {
          setNote('');
          closeDialog();
          /* Announced only after the close: a live region inside an open modal
             is inert, so the sentence would never be read. */
          announce('Approval list updated: ' + count(active().count, 'reference', 'references') + ' from ' + list.source + '.');
        } else {
          /* Kept open: the list works in this tab, and the sentence says why it
             will not survive a reload. */
          setNote(NOTE_NOT_SAVED);
          focusPick();
        }
      });
    }
    if (discardBtn && typeof discardBtn.addEventListener === 'function') {
      discardBtn.addEventListener('click', function () {
        pending = null;
        setNote('');
        clearReport();
        show('atApply', false);
        show('atDiscard', false);
        show('atPick', true);
        focusPick();
      });
    }
    if (resetBtn && typeof resetBtn.addEventListener === 'function') {
      resetBtn.addEventListener('click', function () {
        var ask = root.confirm;
        if (typeof ask === 'function' && !ask(CONFIRM_RESET)) return;
        var state = reset();
        pending = null;
        clearReport();
        show('atApply', false);
        show('atDiscard', false);
        show('atPick', true);
        if (!state.ok) {
          /* The dialog stays open: the note explains why the list a reload
             brings back is still the local one, and reset stays offered. */
          var retry = el('atReset');
          if (retry && typeof retry.focus === 'function') retry.focus();
          announce(NOTE_NOT_REMOVED);
          return;
        }
        closeDialog();
        announce('Approval list reset to the shipped list, ' + count(state.count, 'reference', 'references') + '.');
      });
    }
  }

  root.AUSSERTARIFLICH_UPDATE = {
    KEY: KEY,
    extract: extract,
    fromWorkbook: fromWorkbook,
    apply: apply,
    reset: reset,
    active: active
  };
  load();
})(typeof window !== 'undefined' ? window : globalThis);
