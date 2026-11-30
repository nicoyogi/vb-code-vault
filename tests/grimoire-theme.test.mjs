/* Pins the Grimoire.Theme mode list without a browser.
   The module is evaluated against window/document/localStorage stubs, the
   same way the pages load it, so the two-mode and three-mode shapes stay
   compatible as pages migrate. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SRC = readFileSync(new URL('../assets/grimoire-core.js', import.meta.url), 'utf8');

function createEnv(stored) {
  const classes = new Set();
  const store = new Map(stored ? [['grimoire_theme_v1', stored]] : []);
  const nodes = new Map();
  const listeners = new Map();
  const themeEvents = [];

  const document = {
    documentElement: {
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
      },
    },
    querySelector(sel) {
      if (!nodes.has(sel)) nodes.set(sel, { textContent: '' });
      return nodes.get(sel);
    },
    addEventListener() {},
    hidden: false,
  };

  const window = {
    addEventListener(t, f) {
      if (!listeners.has(t)) listeners.set(t, []);
      listeners.get(t).push(f);
    },
    dispatchEvent(e) {
      if (e.type === 'grimoire:theme') themeEvents.push(e.detail);
      (listeners.get(e.type) || []).forEach((f) => f(e));
      return true;
    },
    matchMedia: () => ({ matches: false }),
    innerWidth: 1366,
  };

  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  const CustomEvent = function (type, init) {
    this.type = type;
    this.detail = init && init.detail;
  };

  new Function('window', 'document', 'localStorage', 'CustomEvent', 'navigator', 'location', SRC)(
    window, document, localStorage, CustomEvent, {}, { protocol: 'file:' },
  );

  return {
    Theme: window.Grimoire.Theme,
    classes,
    store,
    themeEvents,
    stored: () => (store.has('grimoire_theme_v1') ? store.get('grimoire_theme_v1') : null),
    text: (sel) => nodes.get(sel).textContent,
    fireStorage(newValue) {
      (listeners.get('storage') || []).forEach((f) => f({ key: 'grimoire_theme_v1', newValue }));
    },
  };
}

const DARK_PAGE = {
  defaultMode: 'dark', mode: 'light', className: 'light',
  iconEl: '#theme-icon', labelEl: '#theme-label',
  icons: { light: 'SUN', dark: 'MOON' },
  labels: { light: 'Light', dark: 'Dark' },
};

const INVERTED_PAGE = {
  defaultMode: 'dark', mode: 'dark', className: 'dark',
  iconEl: '#theme-icon', labelEl: '#theme-label',
  icons: { light: 'SUN', dark: 'MOON' },
  labels: { light: 'Light', dark: 'Dark' },
};

const INDEX_MODES = [
  { id: 'dark', className: null, icon: 'MOON', label: 'Dark' },
  { id: 'light', className: 'light', icon: 'SUN', label: 'Light' },
  { id: 'sakuga', className: 'sakuga', icon: 'STAR', label: 'Sakuga' },
];

test('default-dark page: dark at rest, light and back, one class at a time', () => {
  const env = createEnv(null);
  env.Theme.init({ ...DARK_PAGE });
  assert.equal(env.classes.size, 0);
  assert.equal(env.text('#theme-label'), 'Dark');
  assert.equal(env.text('#theme-icon'), 'MOON');

  env.Theme.toggle();
  assert.deepEqual([...env.classes], ['light']);
  assert.equal(env.text('#theme-label'), 'Light');
  assert.equal(env.text('#theme-icon'), 'SUN');
  assert.equal(env.stored(), 'light');

  env.Theme.toggle();
  assert.equal(env.classes.size, 0);
  assert.equal(env.text('#theme-label'), 'Dark');
  assert.equal(env.stored(), 'dark');
});

test('inverted page: owns html.dark, drops it for light and takes it back', () => {
  const env = createEnv(null);
  env.Theme.init({ ...INVERTED_PAGE });
  assert.deepEqual([...env.classes], ['dark']);
  assert.equal(env.text('#theme-label'), 'Dark');

  env.Theme.toggle();
  assert.equal(env.classes.size, 0);
  assert.equal(env.text('#theme-label'), 'Light');
  assert.equal(env.stored(), 'light');

  env.Theme.toggle();
  assert.deepEqual([...env.classes], ['dark']);
  assert.equal(env.text('#theme-label'), 'Dark');
});

test('index mode list cycles dark, light, sakuga and wraps', () => {
  const env = createEnv(null);
  env.Theme.init({
    defaultMode: 'dark', modes: INDEX_MODES,
    iconEl: '#theme-icon', labelEl: '#theme-label',
  });
  assert.equal(env.classes.size, 0);
  assert.equal(env.text('#theme-label'), 'Dark');

  env.Theme.toggle();
  assert.deepEqual([...env.classes], ['light']);
  assert.equal(env.text('#theme-label'), 'Light');

  env.Theme.toggle();
  assert.deepEqual([...env.classes], ['sakuga']);
  assert.equal(env.text('#theme-label'), 'Sakuga');
  assert.equal(env.text('#theme-icon'), 'STAR');
  assert.equal(env.stored(), 'sakuga');

  env.Theme.toggle();
  assert.equal(env.classes.size, 0);
  assert.equal(env.text('#theme-label'), 'Dark');
  assert.equal(env.stored(), 'dark');
});

test('switching across all three modes leaves exactly one class on html', () => {
  const env = createEnv(null);
  env.Theme.init({ defaultMode: 'dark', modes: INDEX_MODES });
  for (const mode of ['light', 'sakuga', 'dark', 'sakuga', 'light']) {
    env.Theme.set(mode);
    assert.ok(env.classes.size <= 1, `${mode} left ${env.classes.size} classes`);
    const expected = INDEX_MODES.find((m) => m.id === mode).className;
    assert.deepEqual([...env.classes], expected ? [expected] : []);
  }
});

test('a stored sakuga leaves a two-mode page on its default and keeps the value', () => {
  const env = createEnv('sakuga');
  env.Theme.init({ ...DARK_PAGE });
  assert.equal(env.classes.size, 0);
  assert.equal(env.text('#theme-label'), 'Dark');
  assert.equal(env.stored(), 'sakuga');

  env.Theme.toggle();
  assert.equal(env.stored(), 'light');
  assert.deepEqual([...env.classes], ['light']);
});

test('set rejects a mode no controller on the page declares', () => {
  const env = createEnv(null);
  env.Theme.init({ ...DARK_PAGE });
  env.Theme.toggle();
  assert.deepEqual([...env.classes], ['light']);
  env.Theme.set('sakuga');
  assert.deepEqual([...env.classes], ['light']);
  assert.equal(env.stored(), 'light');
  assert.deepEqual(env.themeEvents, [{ mode: 'light' }]);
});

test('storage sync applies the mode and dispatches grimoire:theme once', () => {
  const env = createEnv(null);
  env.Theme.init({ defaultMode: 'dark', modes: INDEX_MODES, labelEl: '#theme-label' });
  env.fireStorage('sakuga');
  assert.deepEqual([...env.classes], ['sakuga']);
  assert.equal(env.text('#theme-label'), 'Sakuga');
  assert.deepEqual(env.themeEvents, [{ mode: 'sakuga' }]);

  env.fireStorage(null);
  assert.equal(env.classes.size, 0);
  assert.equal(env.text('#theme-label'), 'Dark');
  assert.deepEqual(env.themeEvents, [{ mode: 'sakuga' }, { mode: 'dark' }]);
});

test('storage sync degrades an undeclared mode without touching the stored value', () => {
  const env = createEnv(null);
  env.Theme.init({ ...DARK_PAGE });
  env.Theme.toggle();
  assert.deepEqual([...env.classes], ['light']);

  // Another tab wrote a mode this page does not declare.
  env.store.set('grimoire_theme_v1', 'sakuga');
  env.fireStorage('sakuga');
  assert.equal(env.classes.size, 0);
  assert.equal(env.text('#theme-label'), 'Dark');
  assert.equal(env.stored(), 'sakuga');
  assert.deepEqual(env.themeEvents, [{ mode: 'light' }, { mode: 'dark' }]);
});
