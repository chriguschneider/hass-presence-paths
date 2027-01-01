// @vitest-environment jsdom
// The symbol of the page in the sidebar (ADR-0011, amendment).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const URL = '../custom_components/silly_walks/frontend/sidebar-icon.js';
const SVG = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'images', 'sidebar.svg'),
  'utf8',
);
const SVG_PATH = /\sd="([^"]+)"/.exec(SVG)[1];

/** A fresh copy of the module, so its code at the top runs again. */
async function load() {
  vi.resetModules();
  return import(URL);
}

/** An element with an open shadow root that holds `inner`. */
function host(tag, inner) {
  const element = document.createElement(tag);
  const shadow = element.attachShadow({ mode: 'open' });
  if (inner) shadow.append(inner);
  return element;
}

/** A stand-in for ha-icon: it records every value and when it was drawn. */
function fakeIcon(value) {
  const icon = document.createElement('ha-icon');
  const seen = [];
  let current = value;
  Object.defineProperty(icon, 'icon', {
    get: () => current,
    set: (next) => {
      current = next;
      seen.push(next);
    },
  });
  Object.defineProperty(icon, 'updateComplete', {
    get: () => Promise.resolve(true).then(() => seen.push('drawn')),
  });
  return { icon, seen };
}

/** home-assistant > home-assistant-main > ha-sidebar > entry > ha-icon. */
function sidebar(icon, missing) {
  const entry = document.createElement('a');
  entry.id = 'sidebar-panel-silly_walks';
  if (icon) entry.append(icon);
  const bar = missing === 'ha-sidebar' ? null : host('ha-sidebar', missing === 'entry' ? null : entry);
  const main = missing === 'home-assistant-main' ? null : host('home-assistant-main', bar);
  const app = missing === 'home-assistant' ? null : host('home-assistant', main);
  if (app) document.body.append(app);
}

beforeEach(() => {
  delete window.customIcons;
  document.body.replaceChildren();
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('gives the path of docs/images/sidebar.svg', async () => {
  const module = await load();
  expect(module.PATH).toBe(SVG_PATH);
  const set = window.customIcons['silly-walks'];
  expect(await set.getIcon('walk')).toEqual({ path: SVG_PATH });
  expect(await set.getIconList()).toEqual([{ name: 'walk' }]);
});

it('keeps the sets of other extensions', async () => {
  const other = { getIcon: async () => ({ path: 'M0 0' }) };
  window.customIcons = { other };
  await load();
  expect(window.customIcons.other).toBe(other);
  expect(Object.keys(window.customIcons).sort()).toEqual(['other', 'silly-walks']);
});

it('draws an entry that is there already again with its own symbol', async () => {
  const { icon, seen } = fakeIcon('silly-walks:walk');
  sidebar(icon);
  const module = await load();
  await new Promise((resolve) => setTimeout(resolve));
  expect(seen).toEqual(['mdi:walk', 'drawn', 'silly-walks:walk']);
  await module.redrawSidebarIcon();
  // Once at import, once by hand: each time away and back, after a draw.
  expect(seen).toEqual([
    'mdi:walk',
    'drawn',
    'silly-walks:walk',
    'mdi:walk',
    'drawn',
    'silly-walks:walk',
  ]);
  expect(icon.icon).toBe('silly-walks:walk');
});

it.each([undefined, 'home-assistant', 'home-assistant-main', 'ha-sidebar', 'entry', 'icon'])(
  'does nothing and throws nothing when %s is missing',
  async (missing) => {
    if (missing !== undefined) {
      const { icon, seen } = fakeIcon('silly-walks:walk');
      sidebar(missing === 'icon' ? null : icon, missing);
      const module = await load();
      await expect(module.redrawSidebarIcon()).resolves.toBeUndefined();
      expect(seen).toEqual([]);
    } else {
      const module = await load();
      await expect(module.redrawSidebarIcon()).resolves.toBeUndefined();
    }
    expect(window.customIcons['silly-walks']).toBeDefined();
  },
);

it('throws nothing without a document or shadow roots', async () => {
  const module = await load();
  await expect(module.redrawSidebarIcon(null)).resolves.toBeUndefined();
  await expect(module.redrawSidebarIcon({})).resolves.toBeUndefined();
  const closed = document.createElement('home-assistant');
  closed.attachShadow({ mode: 'closed' });
  document.body.append(closed);
  await expect(module.redrawSidebarIcon()).resolves.toBeUndefined();
});
