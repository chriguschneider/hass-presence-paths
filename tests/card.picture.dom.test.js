// @vitest-environment jsdom
// The picture behind the plan (ADR-0013, 3/6).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_TAG } from '../custom_components/silly_walks/frontend/silly-walks-card.js';
import { PICTURE_REFRESH_MS } from '../custom_components/silly_walks/frontend/card.js';
import { pictureMatrix, pictureToShow } from '../custom_components/silly_walks/frontend/picture.js';
import { LAYOUT, STATE } from './card.data.js';

const flush = () => new Promise((resolve) => queueMicrotask(resolve)).then(() => undefined);

// Applies the matrix of an SVG `matrix(a b c d e f)` to a point.
const apply = ([a, b, c, d, e, f], [x, y]) => [a * x + c * y + e, b * x + d * y + f];
const near = (got, want) => {
  expect(got[0]).toBeCloseTo(want[0], 9);
  expect(got[1]).toBeCloseTo(want[1], 9);
};

const points = (p1, q1, p2, q2) => [
  { picture: p1, plan: q1 },
  { picture: p2, plan: q2 },
];

describe('pictureMatrix', () => {
  it('shifts', () => {
    const m = pictureMatrix(points([0, 0], [2, 3], [1, 0], [3, 3]));
    expect(m.map((n) => Math.abs(n) + 0)).toEqual([1, 0, 0, 1, 2, 3]);
    near(apply(m, [0, 0]), [2, -3]);
  });

  it('scales with one factor', () => {
    const m = pictureMatrix(points([0, 0], [0, 0], [1, 0], [4, 0]));
    expect(m[0]).toBeCloseTo(4);
    expect(m[3]).toBeCloseTo(4);
    near(apply(m, [0.5, 0.25]), [2, 1]);
  });

  it('rotates by 90 degrees without mirroring', () => {
    // Picture right (1, 0) becomes plan up (y up), i.e. SVG up (0, -1).
    const m = pictureMatrix(points([0, 0], [0, 0], [1, 0], [0, 1]));
    near(apply(m, [1, 0]), [0, -1]);
    // Picture down (0, 1) turns with it, to SVG right (1, 0): a rotation, not a mirror.
    near(apply(m, [0, 1]), [1, 0]);
    expect(m[0] * m[3] - m[1] * m[2]).toBeGreaterThan(0);
  });

  it('puts both points exactly where given', () => {
    const p1 = [0.2, 0.1];
    const p2 = [0.9, 0.6];
    const q1 = [1.5, 2];
    const q2 = [6, 0.5];
    const m = pictureMatrix(points(p1, q1, p2, q2));
    near(apply(m, p1), [q1[0], -q1[1]]);
    near(apply(m, p2), [q2[0], -q2[1]]);
    expect(m[0] * m[3] - m[1] * m[2]).toBeGreaterThan(0);
  });

  it('gives nothing for unusable points', () => {
    expect(pictureMatrix(null)).toBeNull();
    expect(pictureMatrix([])).toBeNull();
    expect(pictureMatrix(points([0, 0], [0, 0], [0, 0], [1, 1]))).toBeNull();
    expect(pictureMatrix(points([0, 0], [0, 0], ['x', 0], [1, 1]))).toBeNull();
  });
});

const MESSAGE = {
  day: { url: '/api/silly_walks/picture/entry_flat/day?v=1&authSig=a', width: 800, height: 500 },
  night: { url: '/api/silly_walks/picture/entry_flat/night?v=1&authSig=n', width: 800, height: 500 },
  points: points([0, 0], [0, 0], [1, 0], [8, 0]),
};

describe('pictureToShow', () => {
  it('takes day or night', () => {
    expect(pictureToShow(MESSAGE, false).url).toBe(MESSAGE.day.url);
    expect(pictureToShow(MESSAGE, true).url).toBe(MESSAGE.night.url);
    expect(pictureToShow({ ...MESSAGE, night: null }, true).url).toBe(MESSAGE.day.url);
    expect(pictureToShow(MESSAGE, false).ratio).toBeCloseTo(0.625);
  });

  it('shows nothing without a picture or without points', () => {
    expect(pictureToShow(null, false)).toBeNull();
    expect(pictureToShow({ day: null, night: null, points: null }, false)).toBeNull();
    expect(pictureToShow({ ...MESSAGE, points: null }, false)).toBeNull();
  });
});

let live;
let pictureCallback;
let subscriptions;
let unsubscribed;
let refuse;

const connection = {
  subscribeMessage(callback, message) {
    subscriptions.push(message.type);
    if (message.type === 'silly_walks/picture') {
      if (refuse) return Promise.reject(Object.assign(new Error('unknown'), { code: 'unknown_command' }));
      pictureCallback = callback;
    } else {
      live = callback;
    }
    return Promise.resolve(() => {
      unsubscribed.push(message.type);
      return Promise.resolve();
    });
  },
};

async function mount(extra = {}) {
  const card = document.createElement(CARD_TAG);
  card.setConfig({ floor: 'entry_flat' });
  card.hass = { connection, locale: { language: 'en' }, ...extra };
  document.body.appendChild(card);
  await flush();
  await flush();
  live(LAYOUT);
  live(STATE);
  return card;
}

const $ = (node, selector) => (node.shadowRoot ?? node).querySelector(selector);
const $$ = (node, selector) => [...(node.shadowRoot ?? node).querySelectorAll(selector)];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  live = null;
  pictureCallback = null;
  subscriptions = [];
  unsubscribed = [];
  refuse = false;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the card with a picture', () => {
  it('draws the plan as before without a picture or points', async () => {
    const plain = await mount();
    const before = $(plain, '.plan').outerHTML;
    pictureCallback({ day: null, night: null, points: null });
    expect($(plain, '.plan').outerHTML).toBe(before);
    pictureCallback({ ...MESSAGE, points: null });
    expect($(plain, '.plan').outerHTML).toBe(before);
    expect($(plain, '.plan image')).toBeNull();
    expect($(plain, '.plan').classList.contains('pictured')).toBe(false);
    expect($$(plain, '.plan .wall').length).toBeGreaterThan(0);
  });

  it('draws one image below everything and no walls', async () => {
    const card = await mount();
    pictureCallback(MESSAGE);
    const plan = $(card, '.plan');
    expect(plan.classList.contains('pictured')).toBe(true);
    expect($$(card, '.plan image')).toHaveLength(1);
    expect($(card, '.plan image').getAttribute('href')).toBe(MESSAGE.day.url);
    expect(plan.firstElementChild.classList.contains('picture-layer')).toBe(true);
    expect($$(card, '.plan .wall')).toHaveLength(0);
    expect($$(card, '.plan .room').length).toBe(2);
    expect($$(card, '.plan .place').length).toBe(2);
    expect($(card, '.plan .names')).not.toBeNull();
  });

  it('takes the night picture in the dark theme, else the day one', async () => {
    const card = await mount({ themes: { darkMode: true } });
    pictureCallback(MESSAGE);
    expect($(card, '.plan image').getAttribute('href')).toBe(MESSAGE.night.url);
    pictureCallback({ ...MESSAGE, night: null });
    expect($(card, '.plan image').getAttribute('href')).toBe(MESSAGE.day.url);
  });

  it('takes the picture away again when it does not load', async () => {
    const card = await mount();
    pictureCallback(MESSAGE);
    $(card, '.plan image').dispatchEvent(new Event('error'));
    expect($(card, '.plan image')).toBeNull();
    expect($(card, '.plan').classList.contains('pictured')).toBe(false);
    expect($$(card, '.plan .wall').length).toBeGreaterThan(0);
  });

  it('shows no error when the command is refused', async () => {
    refuse = true;
    const card = await mount();
    await flush();
    expect($(card, '.plan')).not.toBeNull();
    expect($(card, '.plan image')).toBeNull();
    expect($(card, '.plan').classList.contains('pictured')).toBe(false);
  });

  it('subscribes anew every 12 h and ends with the card', async () => {
    const card = await mount();
    expect(subscriptions.filter((t) => t === 'silly_walks/picture')).toHaveLength(1);
    vi.advanceTimersByTime(PICTURE_REFRESH_MS);
    await flush();
    expect(subscriptions.filter((t) => t === 'silly_walks/picture')).toHaveLength(2);
    expect(unsubscribed).toEqual(['silly_walks/picture']);
    card.remove();
    await flush();
    expect(unsubscribed.sort()).toEqual(['silly_walks/live', 'silly_walks/picture', 'silly_walks/picture']);
    vi.advanceTimersByTime(PICTURE_REFRESH_MS);
    expect(subscriptions.filter((t) => t === 'silly_walks/picture')).toHaveLength(2);
  });
});

describe('the plan with a picture stays readable (ADR-0013, 4/6)', () => {
  const names = (card) => $$(card, '.plan .names text').length;

  it('puts a plate behind every name with a picture, and none without', async () => {
    const card = await mount();
    expect($$(card, '.plan .plate')).toHaveLength(0);
    expect($$(card, '.plan .casing')).toHaveLength(0);
    pictureCallback(MESSAGE);
    const plates = $$(card, '.plan .plate');
    expect(names(card)).toBeGreaterThan(0);
    expect(plates).toHaveLength(names(card));
    for (const plate of plates) {
      expect(Number(plate.getAttribute('width'))).toBeGreaterThan(0);
      expect(Number(plate.getAttribute('rx'))).toBeCloseTo(Number(plate.getAttribute('height')) / 2, 2);
    }
    // The plates lie below every text.
    expect($(card, '.plan .names').firstElementChild.classList.contains('plates')).toBe(true);
    pictureCallback({ day: null, night: null, points: null });
    expect($$(card, '.plan .plate')).toHaveLength(0);
    expect($$(card, '.plan .casing')).toHaveLength(0);
  });

  it('draws casing under the lines only with a picture', async () => {
    const card = await mount();
    pictureCallback(MESSAGE);
    for (const place of $$(card, '.plan .place')) {
      expect(place.querySelectorAll('.casing')).toHaveLength(1);
      expect(place.querySelector('.casing').nextElementSibling.classList.contains('line')).toBe(true);
    }
    expect($$(card, '.plan .room-casing')).toHaveLength(2);
    expect($$(card, '.plan .held-casing')).toHaveLength(2);
    expect($$(card, '.plan .hatch-back')).toHaveLength(1);
  });

  it('draws the border of a room along its outline, once, only with a picture', async () => {
    const card = await mount();
    expect($$(card, '.plan .room-border')).toHaveLength(0);
    pictureCallback(MESSAGE);
    const borders = $$(card, '.plan .room-border');
    expect(borders).toHaveLength(2);
    const fills = $$(card, '.plan .room-fill');
    for (const [index, border] of borders.entries()) {
      // One closed path along the outline, the same as the casing below it.
      const casing = $$(card, '.plan .room-casing')[index];
      expect(border.getAttribute('d')).toBe(casing.getAttribute('d'));
      expect(border.classList.contains('occupied')).toBe(fills[index].classList.contains('occupied'));
    }
    // The L-shaped bedroom: its outline has fewer edges than its two boxes.
    const bedroom = borders[1].getAttribute('d');
    const boxes = $$(card, '.plan .room-fill')[1].getAttribute('d');
    expect(bedroom).not.toBe(boxes);
    // The fill has no stroke, which would run along the shared edge.
    const style = $(card, 'style').textContent;
    expect(style).toMatch(/\.plan\.pictured \.room-fill\.occupied \{[^}]*stroke: none/);
    pictureCallback({ day: null, night: null, points: null });
    expect($$(card, '.plan .room-border')).toHaveLength(0);
  });

  it('gives the legend sign of an occupied room a light ground', async () => {
    const card = await mount();
    expect($$(card, '.legend .room-ground')).toHaveLength(0);
    pictureCallback(MESSAGE);
    expect($$(card, '.legend .room-ground')).toHaveLength(1);
    expect($$(card, '.legend .room-border.occupied')).toHaveLength(1);
  });

  it('gives the legend sign a dark ground on the night picture only', async () => {
    const card = await mount({ themes: { darkMode: true } });
    pictureCallback(MESSAGE);
    expect($(card, '.legend .room-ground').classList.contains('night')).toBe(true);
    pictureCallback({ ...MESSAGE, night: null });
    expect($(card, '.legend .room-ground').classList.contains('night')).toBe(false);
  });

  it('makes the legend follow', async () => {
    const card = await mount();
    expect($(card, '.legend.live').classList.contains('pictured')).toBe(false);
    expect($$(card, '.legend .casing')).toHaveLength(0);
    pictureCallback(MESSAGE);
    expect($(card, '.legend.live').classList.contains('pictured')).toBe(true);
    expect($$(card, '.legend .casing').length).toBeGreaterThan(0);
  });

  it('keeps the quiet views quiet', async () => {
    const card = await mount();
    pictureCallback(MESSAGE);
    expect($(card, '.plan').classList.contains('quiet')).toBe(false);
    $$(card, '.views button')[1].click();
    await flush();
    const quiet = $(card, '.plan');
    expect(quiet.classList.contains('pictured')).toBe(true);
    expect(quiet.classList.contains('quiet')).toBe(true);
    expect($$(card, '.plan .plate').length).toBeGreaterThan(0);
  });
});

describe('the rules of a plan with a picture', () => {
  it('all start with .plan.pictured or the legend of it', async () => {
    const { STYLE } = await import('../custom_components/silly_walks/frontend/style.js');
    const start = STYLE.lastIndexOf('/*', STYLE.indexOf('A plan with a picture (ADR-0013)'));
    const end = STYLE.indexOf('.plan.coverage .sensor');
    const rest = STYLE.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...rest.matchAll(/(^|\})\s*([^{}]+)\{/g)].map((m) => m[2].trim());
    const mine = selectors.filter((s) => s.includes('pictured'));
    expect(mine.length).toBeGreaterThan(10);
    for (const list of mine) {
      for (const selector of list.split(',')) {
        expect(selector.trim()).toMatch(/^(\.plan\.pictured|\.legend\.pictured)/);
      }
    }
  });
});
