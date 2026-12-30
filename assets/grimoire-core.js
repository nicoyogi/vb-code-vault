/* ──────────────────────────────────────────────────────────
   Grimoire — shared helpers for the decorative canvas.
   Usage on a page:

     (function(){
       if (!window.Grimoire.shouldAnimate('#bg')) {
         // Render a single static frame (the page still calls init())
         return { animate: false };
       }
       ...
     })();

   This file exposes a tiny API; each page keeps its own
   bespoke particle/rune logic to preserve its unique look.
   ────────────────────────────────────────────────────────── */
(function () {
  var reducedMotion = false;
  try {
    reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (e) { /* noop */ }

  // Density scale: 1.0 on desktop, 0.6 on tablet, 0.4 on phone, 0 when reduced motion
  function densityScale() {
    if (reducedMotion) return 0;
    var w = window.innerWidth || 1024;
    if (w < 560) return 0.4;
    if (w < 900) return 0.6;
    return 1.0;
  }

  // Visibility-aware requestAnimationFrame wrapper. Pauses when tab hidden.
  function visibleRAF(frame) {
    var running = true;
    function tick(ts) {
      if (!running) return;
      if (document.hidden) {
        // park — resume via visibilitychange
        return;
      }
      frame(ts);
    }
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && running) {
        requestAnimationFrame(tick);
      }
    });
    requestAnimationFrame(tick);
    return function stop() { running = false; };
  }

  window.Grimoire = {
    reducedMotion: reducedMotion,
    densityScale: densityScale,
    visibleRAF: visibleRAF,
    // Convenience: should a canvas-driven animation run at all?
    shouldAnimate: function () { return !reducedMotion; }
  };
})();


/* ──────────────────────────────────────────────────────────
   Grimoire.Theme — shared light/dark toggle, optional mode list
   ----------------------------------------------------------
   Pages have two CSS conventions:
     • Default-dark pages opt in to light via `html.light`
       (todo.html, standard-wording.html)
     • Default-light pages opt in to dark via `html.dark`
       (qa-siemens.html)
   This module supports both without forcing a rewrite.

   Usage (two modes, unchanged):
     var t = Grimoire.Theme.init({
       defaultMode: 'dark',              // this page's original default
       mode:        'light',              // the mode that triggers className
       className:   'light',              // the class toggled on <html>
       iconEl:  '#theme-icon',           // selector or Element
       labelEl: '#theme-label',          // selector or Element
       icons:  { light: '☀️', dark: '🌙' },
       labels: { light: 'Light', dark: 'Dark' },
       onChange: function(mode) { ... }  // optional
     });
     document.getElementById('btn').onclick = Grimoire.Theme.toggle;

   Usage (three or more modes): pass `modes`, an ordered list of
   { id, className, icon, label }; `className` is null for the
   mode that carries no class. The two-mode options above are
   translated into the same list, so both shapes coexist:

     var t = Grimoire.Theme.init({
       defaultMode: 'dark',
       modes: [ { id: 'dark', className: null, icon: '🌙', label: 'Dark' },
                { id: 'light', className: 'light', icon: '☀️', label: 'Light' },
                { id: 'sakuga', className: 'sakuga', icon: '✳', label: 'Sakuga' } ],
       iconEl: '#theme-icon', labelEl: '#theme-label'
     });
     document.getElementById('btn').onclick = Grimoire.Theme.cycle;

   A page that does not declare the stored mode shows its own
   default and keeps a truthful label; the stored value is left
   alone. A single unified storage key (`grimoire_theme_v1`) is
   used across the whole site, so toggling on one page persists
   everywhere. Legacy per-page keys are migrated on first read.
   ────────────────────────────────────────────────────────── */
(function () {
  var UNIFIED_KEY = 'grimoire_theme_v1';
  var LEGACY_KEYS = ['grimoire-theme', 'sgp_wording_theme', 'sgp_kb_theme'];
  var TWO_MODES = ['dark', 'light'];

  function safeGet(k) {
    try { return localStorage.getItem(k); } catch (e) { return null; }
  }
  function safeSet(k, v) {
    try { localStorage.setItem(k, v); } catch (e) { /* private mode, quota */ }
  }

  function migrateLegacy() {
    if (safeGet(UNIFIED_KEY)) return;
    for (var i = 0; i < LEGACY_KEYS.length; i++) {
      var v = safeGet(LEGACY_KEYS[i]);
      if (v === 'light' || v === 'dark') {
        safeSet(UNIFIED_KEY, v);
        return;
      }
    }
  }

  function indexOf(list, value) {
    for (var i = 0; i < list.length; i++) if (list[i] === value) return i;
    return -1;
  }

  var controllers = [];

  // Every id any page on this document declares; empty on pages with no controller
  function declaredIds() {
    var ids = [];
    for (var i = 0; i < controllers.length; i++) {
      var modes = controllers[i].modes;
      for (var j = 0; j < modes.length; j++) {
        if (indexOf(ids, modes[j].id) === -1) ids.push(modes[j].id);
      }
    }
    return ids;
  }

  // Stored value when this document declares it, else the page's default.
  // The stored value itself is never rewritten here.
  function getMode(fallback) {
    migrateLegacy();
    var v = safeGet(UNIFIED_KEY);
    var ids = declaredIds();
    if (v && indexOf(ids.length ? ids : TWO_MODES, v) !== -1) return v;
    return fallback || 'dark';
  }

  function notifyTheme(mode) {
    try {
      window.dispatchEvent(new CustomEvent('grimoire:theme', { detail: { mode: mode } }));
    } catch (e) { /* older browsers */ }
  }

  function setMode(mode) {
    var ids = declaredIds();
    if (indexOf(ids.length ? ids : TWO_MODES, mode) === -1) return;
    safeSet(UNIFIED_KEY, mode);
    notifyTheme(mode);
  }

  function resolveEl(ref) {
    if (!ref) return null;
    if (typeof ref === 'string') {
      try { return document.querySelector(ref); } catch (e) { return null; }
    }
    return ref;
  }

  // Stored value this controller can act on, else its own default.
  function resolveMode(ctrl, mode) {
    return indexOf(ctrl.ids, mode) === -1 ? ctrl.defaultMode : mode;
  }

  function applyOne(ctrl, mode) {
    var opts = ctrl.opts;
    var html = document.documentElement;
    var resolved = resolveMode(ctrl, mode);
    var at = indexOf(ctrl.ids, resolved);
    var item = ctrl.modes[at === -1 ? 0 : at];
    var i;

    // Drop every class this controller declares, then add the one that applies,
    // so cycling between modes cannot leave two classes on <html>.
    for (i = 0; i < ctrl.modes.length; i++) {
      if (ctrl.modes[i].className) html.classList.remove(ctrl.modes[i].className);
    }
    if (item.className) html.classList.add(item.className);

    // Lazy-resolve elements each apply — allows init before DOM ready
    var iconEl = resolveEl(opts.iconEl);
    var labelEl = resolveEl(opts.labelEl);
    if (iconEl && item.icon != null) iconEl.textContent = item.icon;
    if (labelEl && item.label != null) labelEl.textContent = item.label;

    if (typeof opts.onChange === 'function') {
      try { opts.onChange(item.id); } catch (e) { /* isolate page errors */ }
    }
  }

  function applyAll(mode) {
    for (var i = 0; i < controllers.length; i++) applyOne(controllers[i], mode);
  }

  // Old options shape -> the same ordered list the new shape takes
  function twoModeList(opts) {
    var first = opts.defaultMode;
    var ids = [first, first === 'light' ? 'dark' : 'light'];
    var icons = opts.icons || {};
    var labels = opts.labels || {};
    var modes = [];
    for (var i = 0; i < ids.length; i++) {
      modes.push({
        id: ids[i],
        className: ids[i] === opts.mode ? opts.className : null,
        icon: icons[ids[i]],
        label: labels[ids[i]]
      });
    }
    return modes;
  }

  function init(opts) {
    opts = opts || {};
    var modes = opts.modes;
    if (!modes || !modes.length) {
      if (!opts.className) opts.className = 'light';
      if (!opts.mode) opts.mode = 'light';
      if (!opts.defaultMode) opts.defaultMode = 'dark';
      modes = twoModeList(opts);
    }

    var ids = [];
    for (var i = 0; i < modes.length; i++) ids.push(modes[i].id);

    var ctrl = {
      opts: opts,
      modes: modes,
      ids: ids,
      defaultMode: opts.defaultMode || ids[0]
    };
    ctrl.apply = function (mode) { applyOne(ctrl, mode); };
    controllers.push(ctrl);

    applyOne(ctrl, getMode(ctrl.defaultMode));
    return ctrl;
  }

  // Cross-tab sync: another tab flipping the theme updates this one. The tab
  // that wrote the value never receives its own storage event, so dispatching
  // here cannot loop back into setMode.
  window.addEventListener('storage', function (e) {
    if (e.key !== UNIFIED_KEY) return;
    var resolved = controllers.length ? resolveMode(controllers[0], e.newValue) : e.newValue;
    applyAll(e.newValue);
    notifyTheme(resolved);
  });

  // Walk the first controller's list; pages without one flip light/dark
  function toggle() {
    var ctrl = controllers[0];
    var modes = ctrl ? ctrl.ids : TWO_MODES;
    var cur = ctrl ? getMode(ctrl.defaultMode) : getMode('dark');
    var next = modes[(indexOf(modes, cur) + 1) % modes.length];
    applyAll(next);
    setMode(next);
  }

  window.Grimoire = window.Grimoire || {};
  window.Grimoire.Theme = {
    init: init,
    get: getMode,
    stored: function () {
      migrateLegacy();
      return safeGet(UNIFIED_KEY);
    },
    // Apply before persisting, so a `grimoire:theme` listener sees the new
    // class on <html> rather than the one it just left.
    set: function (mode) {
      var ids = declaredIds();
      if (indexOf(ids.length ? ids : TWO_MODES, mode) === -1) return;
      applyAll(mode);
      setMode(mode);
    },
    toggle: toggle,
    cycle: toggle,
    STORAGE_KEY: UNIFIED_KEY
  };
})();

/* ──────────────────────────────────────────────────────────
   Grimoire.Nav — single source of truth for cross-page links
   ----------------------------------------------------------
   Today every page hand-rolls its own footer link list,
   which drifts whenever a new page is added. This registry
   lets a footer be rendered from one source:

     document.getElementById('footer-links').innerHTML =
       Grimoire.Nav.footerLinks({ exclude: ['qa-siemens'] });

   Pages are free to keep their bespoke footers — the registry
   is opt-in.
   ────────────────────────────────────────────────────────── */
(function () {
  var pages = [
    { id: 'index',            href: 'index.html',            label: 'The Grimoire' },
    { id: 'code',             href: 'code.html',             label: 'The Vault' },
    { id: 'qa',               href: 'qa.html',               label: 'The Oracle' },
    { id: 'qa-siemens',       href: 'qa-siemens.html',       label: 'SGP Knowledge Base' },
    { id: 'anmerkung',        href: 'anmerkung.html',        label: 'The Alchemist' },
    { id: 'ushio',            href: 'ushio.html',            label: 'DACHSER Excel Tool' },
    { id: 'todo',             href: 'todo.html',             label: 'The Ledger' },
    { id: 'standard-wording', href: 'standard-wording.html', label: 'Standard Wording' },
    { id: 'alokasi-project',  href: 'alokasi-project.html',  label: 'Project Allocation' },
    { id: 'holiday-tracker',  href: 'holiday-tracker.html',  label: 'The Chronicle' }
  ];

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
    });
  }

  function footerLinks(opts) {
    opts = opts || {};
    var sep = opts.separator != null ? opts.separator : '&#10022;'; /* ✦ */
    var sepClass = opts.separatorClass || 'fsep';
    var exclude = opts.exclude || [];
    var include = opts.include || null;

    var list = pages.filter(function (p) {
      if (exclude.indexOf(p.id) !== -1) return false;
      if (include && include.indexOf(p.id) === -1) return false;
      return true;
    });

    return list.map(function (p) {
      return '<a href="' + esc(p.href) + '">' + esc(p.label) + '</a>';
    }).join('<span class="' + esc(sepClass) + '">' + sep + '</span>');
  }

  window.Grimoire = window.Grimoire || {};
  window.Grimoire.Nav = {
    pages: pages.slice(),
    get: function (id) {
      for (var i = 0; i < pages.length; i++) if (pages[i].id === id) return pages[i];
      return null;
    },
    footerLinks: footerLinks
  };
})();


/* ──────────────────────────────────────────────────────────
   Grimoire.Offline — Download-for-Offline helper
   ----------------------------------------------------------
   Lets any page:
     1) register the service worker, and
     2) wire a "Download for Offline" button that explicitly
        caches a list of URLs (all site pages + assets by default).

   Usage (simplest):
     Grimoire.Offline.register();            // on every page
     Grimoire.Offline.mount('#download-btn'); // on the page with the button

   Advanced:
     Grimoire.Offline.download({
       urls: ['index.html','code.html','…'],
       onProgress: ({done,total,url,ok}) => {…},
     }).then(({failed}) => {…});
   ────────────────────────────────────────────────────────── */
(function () {
  var SW_PATH = 'sw.js';

  // Default bundle to download for offline use: every page + shared assets.
  // Uses the Grimoire.Nav registry when present, so new pages are picked
  // up automatically as long as they are registered there.
  function defaultUrls() {
    var urls = ['./', './assets/grimoire-core.css', './assets/grimoire-core.js', './manifest.webmanifest'];
    try {
      var pages = (window.Grimoire && window.Grimoire.Nav && window.Grimoire.Nav.pages) || [];
      pages.forEach(function (p) {
        if (p && p.href) urls.push('./' + String(p.href).replace(/^\.?\//, ''));
      });
    } catch (e) { /* noop */ }
    // Dedup
    var seen = {}, out = [];
    for (var i = 0; i < urls.length; i++) {
      if (!seen[urls[i]]) { seen[urls[i]] = 1; out.push(urls[i]); }
    }
    return out;
  }

  function canRegister() {
    if (!('serviceWorker' in navigator)) return false;
    if (location.protocol === 'file:') return false;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return false;
    return true;
  }

  function register() {
    if (!canRegister()) return Promise.resolve(null);
    return navigator.serviceWorker.register(SW_PATH).catch(function () { return null; });
  }

  function activeWorker() {
    if (!('serviceWorker' in navigator)) return Promise.resolve(null);
    return navigator.serviceWorker.ready.then(function (reg) {
      return reg.active || reg.installing || reg.waiting || null;
    }).catch(function () { return null; });
  }

  // Send a message with a MessageChannel and collect replies until `done`.
  function sendWithChannel(worker, msg, onMessage) {
    return new Promise(function (resolve, reject) {
      if (!worker) { reject(new Error('no-active-sw')); return; }
      var ch = new MessageChannel();
      ch.port1.onmessage = function (e) {
        var d = e.data || {};
        try { onMessage && onMessage(d); } catch (_) { /* isolate */ }
        if (d.type === 'PRECACHE_DONE' || d.type === 'CACHE_STATUS_RESULT') {
          resolve(d);
          ch.port1.close();
        }
      };
      worker.postMessage(msg, [ch.port2]);
    });
  }

  function download(opts) {
    opts = opts || {};
    var urls = opts.urls && opts.urls.length ? opts.urls.slice() : defaultUrls();
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

    return register().then(activeWorker).then(function (worker) {
      if (!worker) {
        // No SW available (e.g. file://): degrade to simple fetches so that
        // at least HTTP cache gets primed. Progress still fires.
        var done = 0, total = urls.length, failed = [];
        var seq = Promise.resolve();
        urls.forEach(function (url) {
          seq = seq.then(function () {
            return fetch(url, { cache: 'reload' }).then(function (r) {
              var ok = !!(r && r.ok);
              if (!ok) failed.push(url);
              done++;
              if (onProgress) onProgress({ done: done, total: total, url: url, ok: ok });
            }).catch(function () {
              failed.push(url);
              done++;
              if (onProgress) onProgress({ done: done, total: total, url: url, ok: false });
            });
          });
        });
        return seq.then(function () { return { done: done, total: total, failed: failed }; });
      }
      return sendWithChannel(worker, { type: 'PRECACHE', urls: urls }, function (d) {
        if (d.type === 'PRECACHE_PROGRESS' && onProgress) {
          onProgress({ done: d.done, total: d.total, url: d.url, ok: d.ok });
        }
      });
    });
  }

  function status(urls) {
    urls = urls && urls.length ? urls.slice() : defaultUrls();
    return register().then(activeWorker).then(function (worker) {
      if (!worker) return { cached: [], missing: urls };
      return sendWithChannel(worker, { type: 'CACHE_STATUS', urls: urls });
    });
  }

  // Mount a button: manages its label, progress UI and disabled state.
  // Works with a bare <button>, or a button containing a nested
  // [data-offline-label] and [data-offline-progress] for richer styling.
  function mount(target, opts) {
    opts = opts || {};
    var btn = (typeof target === 'string') ? document.querySelector(target) : target;
    if (!btn) return null;

    var labelEl = btn.querySelector('[data-offline-label]') || btn;
    var progressEl = btn.querySelector('[data-offline-progress]');

    var IDLE    = opts.idleLabel    || 'Download for offline';
    var READY   = opts.readyLabel   || 'Available offline';
    var WORKING = opts.workingLabel || 'Downloading…';
    var FAIL    = opts.failLabel    || 'Retry offline download';

    function setLabel(txt) {
      if (labelEl === btn) btn.textContent = txt;
      else labelEl.textContent = txt;
    }
    function setProgress(txt) {
      if (progressEl) progressEl.textContent = txt || '';
    }

    function refresh() {
      status(opts.urls).then(function (s) {
        if (s && s.missing && s.missing.length === 0 && s.cached && s.cached.length > 0) {
          setLabel(READY);
          btn.dataset.offlineState = 'ready';
        } else {
          setLabel(IDLE);
          btn.dataset.offlineState = 'idle';
        }
        setProgress('');
      });
    }

    btn.addEventListener('click', function () {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.dataset.offlineState = 'working';
      setLabel(WORKING);
      setProgress('0%');

      download({
        urls: opts.urls,
        onProgress: function (p) {
          var pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
          setProgress(pct + '%');
        }
      }).then(function (res) {
        btn.disabled = false;
        if (res && res.failed && res.failed.length) {
          btn.dataset.offlineState = 'error';
          setLabel(FAIL);
          setProgress(res.failed.length + ' failed');
          if (typeof opts.onError === 'function') opts.onError(res.failed);
        } else {
          btn.dataset.offlineState = 'ready';
          setLabel(READY);
          setProgress('');
          if (typeof opts.onDone === 'function') opts.onDone(res);
        }
      }).catch(function () {
        btn.disabled = false;
        btn.dataset.offlineState = 'error';
        setLabel(FAIL);
      });
    });

    refresh();
    return { refresh: refresh, element: btn };
  }

  window.Grimoire = window.Grimoire || {};
  window.Grimoire.Offline = {
    register: register,
    download: download,
    status: status,
    mount: mount,
    defaultUrls: defaultUrls
  };
})();
