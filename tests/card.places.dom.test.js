// @vitest-environment jsdom
// Places, people and cells drawn inside their room (issue #226).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_TAG } from '../custom_components/silly_walks/frontend/silly-walks-card.js';
import {
  HEAT,
  HEAT_COVERAGE,
  LAYOUT_OVERHANG,
  STATE,
  STATE_UNKNOWN,
  stateWith,
} from './card.data.js';

const flush = () => new Promise((resolve) => queueMicrotask(resolve)).then(() => undefined);

let subscription;
let heatAnswer;

const connection = {
  subscribeMessage(callback) {
    subscription = callback;
    return Promise.resolve(() => Promise.resolve());
  },
};
const callWS = () => Promise.resolve(structuredClone(heatAnswer));

async function mount(config = { floor: 'entry_flat' }, extra = {}) {
  const card = document.createElement(CARD_TAG);
  card.setConfig(config);
  card.hass = { connection, callWS, locale: { language: 'en' }, ...extra };
  document.body.appendChild(card);
  await flush();
  await flush();
  return card;
}

const $ = (node, selector) => (node.shadowRoot ?? node).querySelector(selector);
const $$ = (node, selector) => [...(node.shadowRoot ?? node).querySelectorAll(selector)];
const live = (card) => $$(card, '.plan circle.person').filter((d) => !d.classList.contains('gone'));
const place = (card, name) =>
  $$(card, '.plan .place').find((g) => $(g, 'title').textContent === name);
const open = async (card, view) => {
  $(card, `.views button[data-view="${view}"]`).click();
  await flush();
  await flush();
};

const ROOM = 'dev_study';
const DEVICES = {
  [ROOM]: {
    identifiers: [['silly_walks', 'room_study']],
    config_entries: ['entry_flat'],
    model: 'Room',
  },
};
// All boxes of both rooms as one path.
const CLIP = 'M0 -5h4v5h-4ZM4 -3h4v3h-4ZM4 -5h2v2h-2Z';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(0);
  heatAnswer = HEAT;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
    createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: () => {},
  }));
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AA==');
});

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('places drawn inside their room', () => {
  it('fills and outlines the shape and centres the held circle on its largest piece', async () => {
    const card = await mount();
    subscription(LAYOUT_OVERHANG);
    subscription(STATE);

    const desk = place(card, 'Desk');
    expect($(desk, 'path.fill').getAttribute('d')).toBe('M0 -5h2v1.5h-2Z');
    expect($(desk, 'path.line').getAttribute('d')).toBe('M0 -3.5L2 -3.5M2 -3.5L2 -5');
    expect($(desk, 'rect')).toBeNull();
    expect(desk.classList.contains('occupied')).toBe(true);
    const bed = place(card, 'Bed');
    expect($(bed, 'path.fill').getAttribute('d')).toBe('M4 -3h3v2.5h-3ZM4 -4h2v1h-2Z');
    expect($(bed, 'path.line').getAttribute('d')).toBe('M4 -0.5L7 -0.5M7 -0.5L7 -3M4 -4L6 -4');
    // A place without a room is its whole box.
    expect($(place(card, 'Shelf'), 'path.fill').getAttribute('d')).toBe('M6.5 -4.5h1v1h-1Z');

    const held = $$(card, '.plan circle.held').map((c) => [c.getAttribute('cx'), c.getAttribute('cy')]);
    expect(held).toEqual([
      ['1', '-4.25'],
      ['5.5', '-1.75'],
      ['7', '-4'],
    ]);
  });

  it('puts the name of every place inside its room', async () => {
    const card = await mount();
    subscription(LAYOUT_OVERHANG);
    const names = $$(card, '.plan .place-name .name').map((t) => t.textContent);
    expect(names).toEqual(['Desk', 'Bed', 'Shelf']);
    const desk = $$(card, '.plan .place-name').find((t) => t.textContent.startsWith('Desk'));
    // The study spans x 0..4, y -5..0; the desk's box starts left of it.
    expect(Number(desk.getAttribute('x'))).toBeGreaterThanOrEqual(0);
    expect(Number(desk.getAttribute('y'))).toBeLessThanOrEqual(0);
  });

  it('hatches the shape of an unknown place', async () => {
    const card = await mount();
    subscription(LAYOUT_OVERHANG);
    subscription(STATE_UNKNOWN);
    const bed = place(card, 'Bed');
    expect(bed.classList.contains('unknown')).toBe(true);
    expect($$(bed, 'path.fill')).toHaveLength(1);
    expect($(card, 'style').textContent).toContain(
      '.place.unknown .fill, .floor-unknown { fill: url(#sw-hatch); }',
    );
  });

  it('draws the same shapes in the heat map and in coverage', async () => {
    const card = await mount();
    subscription(LAYOUT_OVERHANG);
    for (const view of ['heat_map', 'coverage']) {
      heatAnswer = view === 'coverage' ? HEAT_COVERAGE : HEAT;
      await open(card, view);
      expect($(place(card, 'Desk'), 'path.fill').getAttribute('d')).toBe('M0 -5h2v1.5h-2Z');
      expect($(place(card, 'Bed'), 'path.line').getAttribute('d')).toBe(
        'M4 -0.5L7 -0.5M7 -0.5L7 -3M4 -4L6 -4',
      );
    }
  });

  it('draws the shape in the card of one room', async () => {
    const card = await mount({ floor: 'entry_flat', room: ROOM }, { devices: DEVICES });
    subscription(LAYOUT_OVERHANG);
    expect($$(card, '.plan .place')).toHaveLength(1);
    expect($(place(card, 'Desk'), 'path.fill').getAttribute('d')).toBe('M0 -5h2v1.5h-2Z');
    await open(card, 'coverage');
    expect($(place(card, 'Desk'), 'path.line').getAttribute('d')).toBe('M0 -3.5L2 -3.5M2 -3.5L2 -5');
  });
});

describe('cells inside the rooms', () => {
  it('clips the heat map and coverage to the rooms of the floor', async () => {
    const card = await mount();
    subscription(LAYOUT_OVERHANG);
    for (const view of ['heat_map', 'coverage']) {
      heatAnswer = view === 'coverage' ? HEAT_COVERAGE : HEAT;
      await open(card, view);
      expect($(card, 'image.heat').getAttribute('clip-path')).toBe('url(#sw-rooms-clip)');
      expect($(card, 'clipPath#sw-rooms-clip path').getAttribute('d')).toBe(CLIP);
    }
  });

  it('clips to the one room in the card of a room', async () => {
    const card = await mount({ floor: 'entry_flat', room: ROOM }, { devices: DEVICES });
    subscription(LAYOUT_OVERHANG);
    await open(card, 'heat_map');
    expect($(card, 'image.heat').getAttribute('clip-path')).toBe('url(#sw-rooms-clip)');
    expect($(card, 'clipPath#sw-rooms-clip path').getAttribute('d')).toBe('M0 -5h4v5h-4Z');
  });

  it('does not clip on a floor without rooms, and draws its places whole', async () => {
    const card = await mount();
    subscription({ ...LAYOUT_OVERHANG, rooms: [] });
    await open(card, 'heat_map');
    expect($(card, 'image.heat')).not.toBeNull();
    expect($(card, 'image.heat').hasAttribute('clip-path')).toBe(false);
    expect($(card, 'clipPath')).toBeNull();
    expect($(place(card, 'Desk'), 'path.fill').getAttribute('d')).toBe('M-0.5 -5.5h2.5v2h-2.5Z');
  });
});

describe('dots inside their room', () => {
  it('moves a person beside the wall in, and the reported place stays', async () => {
    const card = await mount();
    subscription(LAYOUT_OVERHANG);
    // Outside every room but in the desk: drawn a dot's radius inside the study.
    subscription(stateWith([{ id: 1, x: -0.3, y: 4, room: null }]));
    const x = Number(/translate\(([-\d.]+)px/.exec(live(card)[0].style.transform)[1]);
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(0.5);
    // The spoken text goes by the reported people.
    expect($(card, 'svg.plan').getAttribute('aria-label')).toMatch(/1 person seen/);
  });
});
