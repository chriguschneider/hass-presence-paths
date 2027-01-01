// @vitest-environment jsdom
// The card in a DOM with a fake WebSocket connection: what it draws from
// the messages, and when it subscribes and lets go.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CARD_TAG,
  EDITOR_TAG,
  HEAT_COMMAND,
  HEAT_REFRESH_MS,
  HOLD_MS,
  LIVE_COMMAND,
  RETRY_MS,
} from '../custom_components/silly_walks/frontend/silly-walks-card.js';
import {
  HEAT,
  HEAT_COVERAGE,
  HEAT_EMPTY,
  HEAT_OFF,
  LAYOUT,
  LAYOUT_COVERAGE,
  STATE,
  STATE_UNKNOWN,
  stateWith,
} from './card.data.js';

/** Stands in for hass.connection; every call is one subscription. */
class FakeConnection {
  constructor() {
    this.subs = [];
    this.fail = null;
  }

  subscribeMessage(callback, message) {
    // The picture has its own tests (card.picture.dom.test.js); here it is not counted.
    if (message.type === 'silly_walks/picture') return Promise.resolve(() => Promise.resolve());
    const sub = { callback, message, unsubscribed: 0 };
    this.subs.push(sub);
    if (this.fail) return Promise.reject(this.fail);
    return Promise.resolve(() => {
      sub.unsubscribed += 1;
      return Promise.resolve();
    });
  }

  get last() {
    return this.subs.at(-1);
  }

  get open() {
    return this.subs.filter((sub) => !sub.unsubscribed);
  }
}

const flush = () => new Promise((resolve) => queueMicrotask(resolve)).then(() => undefined);

let connection;
/** Every `hass.callWS` message; `heatAnswer` is what it resolves with. */
let heatCalls;
let heatAnswer;

function callWS(message) {
  heatCalls.push(message);
  const answer = heatAnswer;
  return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(structuredClone(answer));
}

async function mount(config = { floor: 'entry_flat' }, language = 'en', extra = {}) {
  connection = new FakeConnection();
  heatCalls = [];
  const card = document.createElement(CARD_TAG);
  card.setConfig(config);
  card.hass = { connection, callWS, locale: { language }, ...extra };
  document.body.appendChild(card);
  await flush();
  await flush();
  return card;
}

const $ = (card, selector) => card.shadowRoot.querySelector(selector);
const $$ = (card, selector) => [...card.shadowRoot.querySelectorAll(selector)];
const countNodes = (card) => card.shadowRoot.querySelectorAll('*').length;
const live = (card) => $$(card, '.plan circle.person').filter((dot) => !dot.classList.contains('gone'));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(0);
  heatAnswer = HEAT;
  heatCalls = [];
  // jsdom has no canvas; a test that wants one stubs it.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('drawing', () => {
  it('draws the layout: rooms, places, sensors and a legend', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);

    const svg = $(card, 'svg.plan');
    expect(svg.getAttribute('viewBox')).toBe('0 -5 8 5');
    expect(svg.getAttribute('role')).toBe('img');
    expect($$(card, '.room path')).toHaveLength(2);
    expect($$(card, '.room-name').map((t) => t.textContent)).toEqual(['Study', 'Bedroom']);
    expect($$(card, '.plan .place')).toHaveLength(2);
    expect($$(card, '.plan .sensor')).toHaveLength(2);
    expect($$(card, '.legend > span')).toHaveLength(6);
    expect($(card, '.legend').textContent).toContain('Occupied room');
    expect(live(card)).toHaveLength(0);
  });

  it('draws the state: people, occupied places, counts, held places, offline sensors', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE);

    expect(live(card)).toHaveLength(1);
    expect(live(card)[0].style.transform).toBe('translate(1.2px, -4px)');
    expect($$(card, '.plan .place.occupied')).toHaveLength(2);
    expect($$(card, '.place-name .count').map((t) => t.textContent)).toEqual(['', '2']);
    const held = $$(card, '.plan circle.held');
    expect(held.map((c) => c.getAttribute('visibility'))).toEqual(['hidden', 'visible']);
    expect($$(card, '.sensor.offline')).toHaveLength(1);
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan of Flat. 1 person seen. Occupied rooms: Study, Bedroom. Occupied: Desk, Bed.',
    );
  });

  it('keeps names as text', async () => {
    const card = await mount();
    const layout = structuredClone(LAYOUT);
    layout.rooms[0].name = '<b>Study</b>';
    layout.places[0].name = '<img src=x onerror=alert(1)>';
    connection.last.callback(layout);

    expect($$(card, 'b')).toHaveLength(0);
    expect($$(card, 'img')).toHaveLength(0);
    expect($(card, '.room-name').textContent).toBe('<b>Study</b>');
  });

  it('gives every room and place its full name as a title, the plan a cut one if it must', async () => {
    const card = await mount();
    const layout = structuredClone(LAYOUT);
    // Wider than the whole plan of 8 m, even above or below the box.
    const long = 'A place with a name far too long for a box of one metre, or for the flat';
    layout.places[0].name = long;
    layout.places[0].box = { x_from: 1, y_from: 3, x_to: 2, y_to: 4 };
    connection.last.callback(layout);

    expect($$(card, '.room > title').map((t) => t.textContent)).toEqual(['Study', 'Bedroom']);
    expect($$(card, '.place > title').map((t) => t.textContent)).toEqual([long, 'Bed']);
    const shown = $$(card, '.place-name .name')[0].textContent;
    expect(shown.endsWith('…'), shown).toBe(true);
    expect(long.startsWith(shown.slice(0, -1))).toBe(true);
    // The aria text keeps the full name.
    connection.last.callback(STATE);
    expect($(card, 'svg.plan').getAttribute('aria-label')).toContain(`Occupied: ${long}, Bed.`);
  });

  it('measures names with a canvas when there is one', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    // Estimated without a canvas, "Desk" does not fit beside the circle: below
    // its box, because the Study's name lies above it.
    const desk = () => $$(card, '.plan .place-name')[0];
    expect(Number(desk().getAttribute('y'))).toBeGreaterThan(-3.5);

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
      measureText: (text) => ({ width: text.length }),
    }));
    connection.last.callback(LAYOUT);
    // Narrow letters: at the top left inside the box (0.5..2 x 3.5..4.5).
    expect(Number(desk().getAttribute('x'))).toBeCloseTo(0.5 + (8 * 12 * 0.4) / 360, 3);
    expect(Number(desk().getAttribute('y'))).toBeGreaterThan(-4.5);
  });

  it('moves no name when a count or "?" appears, and adds no node over 100 states', async () => {
    const card = await mount();
    const layout = structuredClone(LAYOUT);
    layout.places[0].name = 'Reading nook by the door';
    connection.last.callback(layout);
    const where = () =>
      $$(card, '.plan text').map((t) => [t.getAttribute('x'), t.getAttribute('y')].join(' '));
    const before = where();
    connection.last.callback(STATE);
    const nodes = countNodes(card);
    for (let step = 0; step < 100; step += 1) {
      vi.advanceTimersByTime(1000);
      connection.last.callback(step % 2 ? STATE_UNKNOWN : STATE);
    }
    expect(where()).toEqual(before);
    expect(countNodes(card)).toBe(nodes);
  });

  it('adds no nodes over 100 state messages', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE);
    const before = countNodes(card);
    for (let step = 0; step < 100; step += 1) {
      vi.advanceTimersByTime(1000);
      const state = structuredClone(STATE);
      state.people[0].x = 1 + (step % 10) / 10;
      connection.last.callback(state);
    }
    expect(countNodes(card)).toBe(before);
  });

  it('keeps the same dot while a person is missing for up to 3 s', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(stateWith([{ id: 3, x: 2, y: 2 }]));
    const dot = live(card)[0];

    for (const _ of [1, 2]) {
      vi.advanceTimersByTime(1000);
      connection.last.callback(stateWith([]));
    }
    vi.advanceTimersByTime(1000);
    connection.last.callback(stateWith([{ id: 3, x: 2.5, y: 2 }]));
    expect(live(card)).toEqual([dot]);
    expect(dot.style.transform).toBe('translate(2.5px, -2px)');
  });

  it('fades out a person missing for more than 3 s', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(stateWith([{ id: 3, x: 2, y: 2 }]));
    const dot = live(card)[0];

    for (let ms = 1000; ms <= HOLD_MS; ms += 1000) {
      vi.advanceTimersByTime(1000);
      connection.last.callback(stateWith([]));
      expect(live(card)).toEqual([dot]);
    }
    vi.advanceTimersByTime(1000);
    connection.last.callback(stateWith([]));
    expect(live(card)).toHaveLength(0);
    expect(dot.classList.contains('gone')).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(dot.isConnected).toBe(false);
  });

  it('speaks German', async () => {
    const card = await mount({ floor: 'entry_flat' }, 'de');
    connection.last.callback(LAYOUT);
    connection.last.callback(stateWith([]));
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan von Flat. Niemand gesehen. Kein Raum belegt. Kein Ort belegt.',
    );
    expect($(card, '.legend').textContent).toContain('Nicht gesehen, noch da');
    expect($(card, '.legend').textContent).toContain('Belegter Raum');
    expect($(card, '.legend').textContent).toContain(
      'Unbekannt: kein Sensor verfügbar, gerade gestartet oder ein neuer Ort',
    );
  });

  it('draws an unknown place hatched with a "?", and an unknown floor', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE_UNKNOWN);

    const [desk, bed] = $$(card, '.plan .place');
    expect(bed.classList.contains('unknown')).toBe(true);
    expect(bed.classList.contains('occupied')).toBe(false);
    expect(desk.classList.contains('unknown')).toBe(false);
    expect($$(card, '.place-name .count').map((t) => t.textContent)).toEqual(['', '?']);
    expect($(card, '.plan pattern#sw-hatch')).not.toBeNull();
    expect($(card, '.floor-unknown').getAttribute('visibility')).toBe('visible');
    expect($(card, '.floor-mark').getAttribute('visibility')).toBe('visible');
    expect($(card, '.floor-mark').textContent).toBe('?');
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan of Flat. Nobody seen. No room occupied. Unknown rooms: Bedroom. ' +
        'No place occupied. Unknown: Bed. Whether somebody is on the floor is unknown.',
    );
    expect($(card, '.legend').textContent).toContain(
      'Unknown: no sensor available, just started, or a new place',
    );

    // Known again: no hatching left.
    connection.last.callback(STATE);
    expect(bed.classList.contains('unknown')).toBe(false);
    expect($(card, '.floor-unknown').getAttribute('visibility')).toBe('hidden');
  });

  it('puts a place name at the top left of its box, the count next to it', async () => {
    const card = await mount();
    // At 12 px on a plan 360 px wide a bed of 2 x 2 m has its name above the
    // held circle only when it is a little deeper.
    const layout = structuredClone(LAYOUT);
    layout.places[1].box = { x_from: 5, y_from: 0.5, x_to: 7, y_to: 3 };
    connection.last.callback(layout);
    connection.last.callback(STATE);
    const text = $$(card, '.plan .place-name')[1];
    // Bed: 5..7 x 0.5..3, so its top left in SVG is (5, -3).
    expect(Number(text.getAttribute('x'))).toBeGreaterThan(5);
    expect(Number(text.getAttribute('x'))).toBeLessThan(5.5);
    expect(Number(text.getAttribute('y'))).toBeGreaterThan(-3);
    expect(Number(text.getAttribute('y'))).toBeLessThan(-2.5);
    expect(text.querySelector('.name').textContent).toBe('Bed');
    expect(text.querySelector('.count').textContent).toBe('2');
  });

  it('gives every name on the plan an outline', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    const texts = $$(card, '.plan text');
    expect(texts.length).toBeGreaterThanOrEqual(4);
    for (const text of texts) expect(Number(text.getAttribute('stroke-width'))).toBeGreaterThan(0);
    const style = $(card, 'style').textContent;
    expect(style).toContain('paint-order: stroke');
    expect(style).toContain('var(--ha-card-background, var(--card-background-color, #fff))');
  });

  it('follows the design language: light blue for occupied, never green', async () => {
    const card = await mount();
    const flat = $(card, 'style').textContent.replace(/\s+/g, ' ');
    for (const rule of [
      /\.room-fill\.occupied \{ fill: #84d1fd; fill-opacity: 0\.27; \}/,
      /\.place\.occupied \.fill \{ fill: #84d1fd; fill-opacity: 0\.55; \}/,
      /:host\(\.dark\) \.place\.occupied \.fill \{ fill-opacity: 0\.4; \}/,
      /\.held \{ fill: none; stroke: var\(--silly-walks-held, var\(--primary-color, #03a9f4\)\);/,
      /\.views \{[^}]*gap: 2px; padding: 4px;[^}]*border-radius: 99px; background: rgba\(0, 0, 0, 0\.065\);/,
      /:host\(\.dark\) \.views \{ background: rgba\(255, 255, 255, 0\.1\); \}/,
      /\.views button \{[^}]*min-height: 36px;/,
      // With 16 px the German words do not fit beside each other at 320 px.
      /\.views button \{[^}]*padding: 0 14px;/,
      /\.views button::after \{ content: ''; position: absolute; inset: -4px 0; \}/,
      /\.views button\[aria-pressed='true'\] \{ background: var\(--primary-color, #03a9f4\); color: var\(--text-primary-color, #fff\); font-weight: 600; \}/,
      /\.legend label \{[^}]*min-height: 44px;/,
      /:focus-visible[^{]*\{ outline: 2px solid var\(--primary-color, #03a9f4\);/,
      /ha-card \{ --ha-card-header-font-size: 18px; \}/,
      /max-height: var\(--silly-walks-plan-max-height, none\);/,
      /ha-card:not\(:defined\) \{[^}]*border-radius: var\(--ha-card-border-radius, 12px\)/,
      /ha-card:not\(:defined\) \.card-content \{ padding: 16px; \}/,
    ]) {
      expect(flat).toMatch(rule);
    }
  });

  it('has no green, no retired variables, and only 13, 15 and 18 px text', async () => {
    const card = await mount();
    const style = $(card, 'style').textContent;
    expect(style).not.toMatch(/--success-color|#43a047|--silly-walks-(occupied|room-opacity|place-opacity)/);
    const sizes = [...new Set([...style.matchAll(/font-size: ([^;]+);/g)].map((m) => m[1]))].sort();
    expect(sizes).toEqual(['13px', '15px', '18px']);
  });

  it('puts the class dark on its host when the theme is dark, and takes it off again', async () => {
    const card = await mount();
    expect(card.classList.contains('dark')).toBe(false);
    card.hass = { connection, callWS, locale: { language: 'en' }, themes: { darkMode: true } };
    expect(card.classList.contains('dark')).toBe(true);
    card.hass = { connection, callWS, locale: { language: 'en' }, themes: { darkMode: false } };
    expect(card.classList.contains('dark')).toBe(false);
  });

  it('draws a sensor as a dot and a fan in its heading, not in the primary colour', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    const sensor = $(card, '.plan .sensor');
    expect(sensor.getAttribute('transform')).toBe('translate(0 0) rotate(-45)');
    expect(sensor.querySelector('circle.dot')).not.toBeNull();
    expect(sensor.querySelector('path.fan').getAttribute('d')).toMatch(/^M0 0L.*A1\.2 1\.2 /);
    expect($(card, '.plan radialGradient#sw-fan')).not.toBeNull();
    // No tap area outside the coverage view.
    expect(sensor.querySelector('.tap')).toBeNull();
    const style = $(card, 'style').textContent;
    expect(style).not.toMatch(/\.sensor[^{]*\{[^}]*--primary-color/);
    expect($(card, '.legend').textContent).toContain('Sensor and its direction');
  });

  it('draws a room of two boxes as one outline', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    const bedroom = $$(card, '.room path')[1].getAttribute('d');
    // The seam y = 3 (SVG -3) from x 4 to 6 is not drawn; 6 to 8 is.
    expect(bedroom).toContain('M6 -3L8 -3');
    expect(bedroom).not.toMatch(/M4 -3L[0-9.]+ -3/);
  });
});

describe('walls and names', () => {
  const inner = (card) => $$(card, '.plan .walls path.wall:not(.outer)');
  const outer = (card) => $$(card, '.plan .walls path.wall.outer');

  it('draws a wall around every room and one around both, without the line between them', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    expect(inner(card)).toHaveLength(2);
    expect(outer(card)).toHaveLength(1);
    // Study 0..4 x 0..5: its own wall has the side at x = 4 towards the bedroom.
    expect(inner(card)[0].getAttribute('d')).toContain('M4 0L4 -5');
    const around = outer(card)[0].getAttribute('d');
    expect(around).not.toMatch(/M4 [-0-9.]+L4 /);
    expect(around).toContain('M0 -5L4 -5');
    expect(around).toContain('M6 -3L8 -3');
    // The room keeps its outline for the title, but draws no line.
    expect($$(card, '.room path')).toHaveLength(2);
    const style = $(card, 'style').textContent.replace(/\s+/g, ' ');
    expect(style).toContain('.room path { fill: none; stroke: none; }');
    expect(style).toMatch(
      /\.wall \{ fill: none; stroke: var\(--secondary-text-color, #727272\); stroke-width: 3px; vector-effect: non-scaling-stroke; stroke-linecap: square; pointer-events: none; \}/,
    );
    expect(style).toContain('.wall.outer { stroke-width: 5px; }');
    // The legend does not explain walls.
    expect($$(card, '.legend > span')).toHaveLength(6);
  });

  it("draws the floor's box as the outer wall as long as there are no rooms", async () => {
    const card = await mount();
    connection.last.callback({ ...LAYOUT, rooms: [] });
    expect(inner(card)).toHaveLength(0);
    expect(outer(card)).toHaveLength(1);
    const around = outer(card)[0].getAttribute('d');
    expect(around).toContain('M0 -5L8 -5');
    expect(around).toContain('M0 0L8 0');
  });

  it('draws no outer wall without a floor box and without rooms', async () => {
    const card = await mount();
    connection.last.callback({ ...LAYOUT, floor: { name: 'Flat', box: null }, rooms: [] });
    expect($$(card, '.plan .wall')).toHaveLength(0);
    expect($(card, '.plan .walls')).not.toBeNull();
  });

  it('keeps the walls above the cells in the heat map and coverage views', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    for (const view of ['heat_map', 'coverage']) {
      $(card, `.views button[data-view="${view}"]`).click();
      await flush();
      const layers = [...$(card, 'svg.plan').children].map((n) => n.getAttribute('class'));
      expect(layers.indexOf('walls')).toBeGreaterThan(layers.indexOf('rooms'));
      expect(outer(card)).toHaveLength(1);
    }
  });

  it('draws the names last, above people, held circles and sensors', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE);
    const layers = [...$(card, 'svg.plan').children].map((n) => n.getAttribute('class'));
    expect(layers.indexOf('places')).toBeLessThan(layers.indexOf('walls'));
    expect(layers.indexOf('walls')).toBeLessThan(layers.indexOf('sensors'));
    for (const below of ['sensors', 'people', 'held-places']) {
      expect(layers.indexOf(below)).toBeLessThan(layers.indexOf('names'));
    }
    expect(layers.at(-1)).toBeNull();
    expect($(card, 'svg.plan').lastElementChild.tagName).toBe('defs');
    // Every room and place name is in it, none left in the groups.
    const names = $(card, '.plan .names');
    expect([...names.children].map((n) => n.getAttribute('class'))).toEqual([
      'room-name',
      'room-name',
      'place-name',
      'place-name',
    ]);
    expect($$(card, '.plan .room text, .plan .place text')).toHaveLength(0);
    // Titles stay on the groups, the names take no taps.
    expect($$(card, '.plan .room > title')).toHaveLength(2);
    expect($$(card, '.plan .place > title')).toHaveLength(2);
    const style = $(card, 'style').textContent;
    expect(style).toContain('.names { pointer-events: none; }');
    expect(style).toContain('.room-name { fill: var(--primary-text-color, #212121); font-weight: 600; }');
    expect(style).toContain('.place-name { fill: var(--primary-text-color, #212121); font-weight: 400; }');
  });

  it('keeps names as text in their own group, never markup', async () => {
    const card = await mount();
    const layout = structuredClone(LAYOUT);
    layout.rooms[1].name = '<i>Bedroom</i>';
    layout.places[1].name = '<script>alert(1)</script>';
    connection.last.callback(layout);
    const tags = $$(card, '.plan .names *').map((n) => n.tagName);
    expect(new Set(tags)).toEqual(new Set(['text', 'tspan']));
    expect($$(card, '.names .room-name .name')[1].textContent).toBe('<i>Bedroom</i>');
    expect($$(card, '.names .place-name .name')[1].textContent).toBe('<script>alert(1)</script>');
  });

  it('gives a sensor a larger dot with a line in the colour of the card', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    const size = Number($(card, '.plan .room-name').getAttribute('font-size'));
    expect(Number($(card, '.plan .sensor .dot').getAttribute('r'))).toBeCloseTo(size * 0.5, 3);
    const style = $(card, 'style').textContent.replace(/\s+/g, ' ');
    expect(style).toContain(
      '.sensor .dot { fill: var(--secondary-text-color, #727272); stroke: var(--ha-card-background, var(--card-background-color, #fff)); stroke-width: 1.5px;',
    );
    expect(style).toMatch(/\.sensor\.offline \.dot \{[^}]*stroke-dasharray: 2 2;/);
  });
});

describe("the plan's size on the screen", () => {
  let observers;
  let frames;
  let box;
  let measured;

  class FakeObserver {
    constructor(callback) {
      this.callback = callback;
      this.observed = [];
      this.disconnected = false;
      observers.push(this);
    }

    observe(node) {
      this.observed.push(node);
    }

    disconnect() {
      this.disconnected = true;
    }
  }

  /** Runs the frames asked for so far. */
  const runFrames = () => {
    const due = frames;
    frames = new Map();
    for (const callback of due.values()) callback();
  };
  /** What the observer reports after a new size, then the frame after it. */
  const resize = (width, height) => {
    box = { width, height };
    for (const observer of observers) if (!observer.disconnected) observer.callback([]);
    runFrames();
  };
  // LAYOUT is 8 m wide.
  const fontPx = (card) => Number($(card, '.plan .room-name').getAttribute('font-size')) * (box.width / 8);

  beforeEach(() => {
    observers = [];
    frames = new Map();
    box = { width: 0, height: 0 };
    measured = 0;
    let next = 1;
    vi.stubGlobal('ResizeObserver', FakeObserver);
    vi.stubGlobal('requestAnimationFrame', (callback) => {
      frames.set(next, callback);
      return next++;
    });
    vi.stubGlobal('cancelAnimationFrame', (id) => frames.delete(id));
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
      if (this.classList?.contains('plan')) {
        measured += 1;
        return { ...box, x: 0, y: 0, top: 0, left: 0, right: box.width, bottom: box.height };
      }
      return { width: 0, height: 0, x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0 };
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('draws for MIN_WIDTH_PX as long as nothing is measured', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    // 8 m on 360 px: 12 px high.
    const size = Number($(card, '.plan .room-name').getAttribute('font-size'));
    expect(size * (360 / 8)).toBeCloseTo(12, 3);
  });

  it('watches the body of the card and keeps names 12 px on a plan twice as wide', async () => {
    const card = await mount();
    expect(observers).toHaveLength(1);
    expect(observers[0].observed).toEqual([$(card, '.body')]);
    box = { width: 360, height: 225 };
    connection.last.callback(LAYOUT);
    expect(fontPx(card)).toBeCloseTo(12, 3);
    resize(720, 450);
    expect(fontPx(card)).toBeCloseTo(12, 3);
    // Half the metres: the dot of a person, the hatching and the tap follow.
    expect(Number($(card, '.plan .room-name').getAttribute('font-size'))).toBeCloseTo(
      (8 * 12) / 720,
      4,
    );
  });

  it('takes the smaller side when the plan is not as high as it is wide', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    // 720 px wide but only 225 px high: 45 px per metre, as at 360 px.
    resize(720, 225);
    const size = Number($(card, '.plan .room-name').getAttribute('font-size'));
    expect(size * 45).toBeCloseTo(12, 3);
  });

  it('draws nothing for a change of less than 2 % or the same size again', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    resize(720, 450);
    const plan = $(card, 'svg.plan');
    resize(730, 456);
    expect($(card, 'svg.plan')).toBe(plan);
    resize(720, 450);
    expect($(card, 'svg.plan')).toBe(plan);
    // No frame is left waiting: no loop.
    expect(frames.size).toBe(0);
  });

  it('measures in a frame, never in the callback of the observer', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    const plan = $(card, 'svg.plan');
    box = { width: 720, height: 450 };
    measured = 0;
    observers[0].callback([]);
    observers[0].callback([]);
    expect(measured).toBe(0);
    expect(frames.size).toBe(1);
    runFrames();
    expect($(card, 'svg.plan')).not.toBe(plan);
  });

  it('measures nothing after disconnecting, and cancels a pending frame', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    box = { width: 720, height: 450 };
    observers[0].callback([]);
    expect(frames.size).toBe(1);
    card.remove();
    expect(observers[0].disconnected).toBe(true);
    expect(frames.size).toBe(0);
    measured = 0;
    connection.last.callback(LAYOUT);
    runFrames();
    expect(measured).toBe(0);
  });

  it('breaks nothing without ResizeObserver', async () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const card = await mount();
    box = { width: 720, height: 450 };
    connection.last.callback(LAYOUT);
    expect(fontPx(card)).toBeCloseTo(12, 3);
  });

  it('gives a sensor in Coverage 44 px to tap on every screen', async () => {
    heatAnswer = HEAT_COVERAGE;
    const card = await mount();
    connection.last.callback(LAYOUT_COVERAGE);
    $(card, '.views button[data-view="coverage"]').click();
    await flush();
    await flush();
    const view = $(card, 'svg.plan').getAttribute('viewBox').split(' ').map(Number);
    for (const width of [360, 1170]) {
      resize(width, (width * view[3]) / view[2]);
      const r = Number($(card, '.plan .sensor .tap').getAttribute('r'));
      expect(2 * r * (width / view[2])).toBeCloseTo(44, 1);
    }
  });
});

describe('rooms', () => {
  const fills = (card) => $$(card, '.plan .room-fill');
  const marks = (card) => $$(card, '.room-name .mark').map((m) => m.textContent);
  const has = (node, name) => node.classList.contains(name);

  it('fills an occupied room lightly, below the outlines, places and people', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(stateWith([{ id: 1, x: 1, y: 1 }]));

    const [study, bedroom] = fills(card);
    expect(has(study, 'occupied')).toBe(true);
    expect(has(bedroom, 'occupied')).toBe(false);
    expect(has(study, 'unknown')).toBe(false);
    expect(marks(card)).toEqual(['', '']);
    expect($$(card, '.room-name').map((t) => t.textContent)).toEqual(['Study', 'Bedroom']);
    // A held room has no circle: the dashed circle means a place.
    expect($$(card, '.plan circle.held')).toHaveLength(2);
    // Fills come first in the rooms, the rooms before places, sensors and people.
    const rooms = $(card, '.plan .rooms');
    expect(rooms.firstElementChild.getAttribute('class')).toBe('room-fills');
    const layers = [...$(card, 'svg.plan').children].map((n) => n.getAttribute('class'));
    expect(layers.indexOf('rooms')).toBeLessThan(layers.indexOf('places'));
    expect(layers.indexOf('places')).toBeLessThan(layers.indexOf('sensors'));
    expect(layers.indexOf('sensors')).toBeLessThan(layers.indexOf('people'));
    // Lighter than an occupied place.
    const style = $(card, 'style').textContent;
    const roomOpacity = Number(/\.room-fill\.occupied \{[^}]*fill-opacity: (?:var\(--[\w-]+, )?([0-9.]+)/.exec(style)[1]);
    const placeOpacity = Number(/\.place\.occupied \.fill \{[^}]*fill-opacity: (?:var\(--[\w-]+, )?([0-9.]+)/.exec(style)[1]);
    expect(roomOpacity).toBeLessThan(placeOpacity / 2);
  });

  it('leaves an empty room without fill', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(stateWith([]));
    for (const fill of fills(card)) {
      expect(has(fill, 'occupied')).toBe(false);
      expect(has(fill, 'unknown')).toBe(false);
    }
    expect(marks(card)).toEqual(['', '']);
  });

  it('hatches an unknown room and puts a "?" after its name', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE_UNKNOWN);

    const [study, bedroom] = fills(card);
    expect(has(bedroom, 'unknown')).toBe(true);
    expect(has(bedroom, 'occupied')).toBe(false);
    expect(has(study, 'unknown')).toBe(false);
    expect(marks(card)).toEqual(['', '?']);
    expect($(card, 'style').textContent).toContain('.room-fill.unknown { fill: url(#sw-hatch); }');

    connection.last.callback(STATE);
    expect(has(bedroom, 'unknown')).toBe(false);
    expect(has(bedroom, 'occupied')).toBe(true);
    expect(marks(card)).toEqual(['', '']);
  });

  it('fills an L-shaped room as one shape without a seam', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE);
    const bedroom = fills(card)[1];
    // One path for both boxes: one fill, no darker overlap, no stroke between.
    expect(bedroom.tagName).toBe('path');
    expect(bedroom.getAttribute('d')).toBe('M4 -3h4v3h-4ZM4 -5h2v2h-2Z');
    expect(fills(card)).toHaveLength(2);
    expect($(card, 'style').textContent).toContain('.room-fill { fill: transparent; stroke: none; }');
  });

  it('clears the rooms after gone', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE_UNKNOWN);
    connection.last.callback({ type: 'gone' });
    for (const fill of fills(card)) {
      expect(has(fill, 'occupied')).toBe(false);
      expect(has(fill, 'unknown')).toBe(false);
    }
    expect(marks(card)).toEqual(['', '']);
  });

  it('draws no fill and no legend entry on a floor without rooms', async () => {
    const card = await mount();
    connection.last.callback({ ...LAYOUT, rooms: [] });
    connection.last.callback({ ...STATE, rooms: {} });
    expect(fills(card)).toHaveLength(0);
    expect($$(card, '.legend > span')).toHaveLength(5);
    expect($(card, '.legend').textContent).not.toContain('Occupied room');
  });

  it('has no fill and no "?" in the heat map and coverage views', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE_UNKNOWN);
    const style = $(card, 'style').textContent;
    expect(style).toContain('.plan.quiet .room-name .mark, .plan.quiet .room-fills { display: none; }');
    for (const view of ['heat_map', 'coverage']) {
      $(card, `.views button[data-view="${view}"]`).click();
      await flush();
      expect($(card, 'svg.plan').classList.contains('quiet')).toBe(true);
    }
  });

  it('adds no nodes over 100 state messages that change the rooms', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE);
    const before = countNodes(card);
    // Always person 1: a second one would keep its dot for HOLD_MS.
    const states = [STATE, STATE_UNKNOWN, stateWith([]), stateWith([{ id: 1, x: 5, y: 4 }])];
    for (let step = 0; step < 100; step += 1) {
      vi.advanceTimersByTime(1000);
      connection.last.callback(structuredClone(states[step % states.length]));
    }
    vi.advanceTimersByTime(1000);
    connection.last.callback(structuredClone(STATE));
    expect(countNodes(card)).toBe(before);
  });
});

describe('one room', () => {
  /** hass.devices as Home Assistant has them: the two rooms of the flat, one of another floor. */
  const DEVICES = {
    dev_study: {
      identifiers: [['silly_walks', 'room_study']],
      config_entries: ['entry_flat'],
      model: 'Room',
    },
    dev_bedroom: {
      identifiers: [['silly_walks', 'room_bedroom']],
      config_entries: ['entry_flat'],
      model: 'Room',
    },
    dev_attic: {
      identifiers: [['silly_walks', 'room_attic']],
      config_entries: ['entry_top'],
      model: 'Room',
    },
  };
  const mountRoom = (room, language = 'en', devices = DEVICES) =>
    mount({ floor: 'entry_flat', room, title: 'Upstairs' }, language, { devices });
  const aria = (card) => $(card, 'svg.plan').getAttribute('aria-label');

  it('draws only the room, its places and its sensors, fitted to the plan', async () => {
    const card = await mountRoom('dev_study');
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE);

    // Study 0..4 x 0..5 and its sensor at (0, 0), with the margin.
    expect($(card, 'svg.plan').getAttribute('viewBox')).toBe('-0.5 -5.5 5 6');
    expect($$(card, '.room-name .name').map((t) => t.textContent)).toEqual(['Study']);
    expect($$(card, '.plan .place-name .name').map((t) => t.textContent)).toEqual(['Desk']);
    expect($$(card, '.plan .sensor title').map((t) => t.textContent)).toEqual(['Study sensor']);
    expect(aria(card)).toBe('Plan of Study. 1 person seen. Occupied rooms: Study. Occupied: Desk.');
    // The title is the user's.
    expect($(card, 'ha-card').getAttribute('header')).toBe('Upstairs');
    expect($$(card, '.views button')).toHaveLength(3);
  });

  it('draws the outline of the one room as its wall, all around', async () => {
    const card = await mountRoom('dev_study');
    connection.last.callback(LAYOUT);
    const walls = $$(card, '.plan .walls path');
    expect(walls.map((w) => w.getAttribute('class'))).toEqual(['wall', 'wall outer']);
    // Study 0..4 x 0..5, alone: every side, also the one towards the bedroom.
    const study = 'M0 -5L4 -5M0 0L4 0M0 0L0 -5M4 0L4 -5';
    expect(walls[0].getAttribute('d')).toBe(study);
    expect(walls[1].getAttribute('d')).toBe(study);
  });

  it('draws the people the engine counts in the room, also beside it, and no others', async () => {
    const card = await mountRoom('dev_study');
    connection.last.callback(LAYOUT);
    connection.last.callback(
      stateWith([
        { id: 1, x: 1, y: 1 },
        { id: 2, x: 6, y: 1 },
        // Of the bedroom, 0.2 m beside the study: within its margin, not its.
        { id: 3, x: 4.2, y: 2, room: 'room_bedroom' },
        // Of the study, 0.4 m beside it in the bedroom: drawn inside, a dot's radius from the wall.
        { id: 4, x: 4.4, y: 1, room: 'room_study' },
        // In no room, beside the floor.
        { id: 5, x: -0.3, y: 1, room: null },
      ]),
    );
    expect(live(card).map((dot) => dot.style.transform)).toEqual([
      'translate(1px, -1px)',
      'translate(3.86667px, -1px)',
    ]);
    // The spoken text counts the people drawn.
    expect(aria(card)).toMatch(/^Plan of Study\. 2 people seen\./);
  });

  it('lets a person go with the next message when the engine counts them in the next room', async () => {
    const card = await mountRoom('dev_study');
    connection.last.callback(LAYOUT);
    connection.last.callback(
      stateWith([
        { id: 1, x: 3.9, y: 1 },
        { id: 4, x: 4.4, y: 1, room: 'room_study' },
      ]),
    );
    const [walker] = live(card);
    vi.advanceTimersByTime(1000);
    // Person 1 steps over the wall; the engine now counts them in the bedroom.
    connection.last.callback(
      stateWith([
        { id: 1, x: 4.1, y: 1, room: 'room_bedroom' },
        { id: 4, x: 4.4, y: 1, room: 'room_study' },
      ]),
    );
    expect(live(card).map((dot) => dot.style.transform)).toEqual(['translate(3.86667px, -1px)']);
    expect(walker.classList.contains('gone')).toBe(true);
    expect(aria(card)).toMatch(/^Plan of Study\. 1 person seen\./);

    // Missing from a message, person 4 keeps the study and its dot.
    vi.advanceTimersByTime(1000);
    connection.last.callback(stateWith([{ id: 1, x: 4.1, y: 1, room: 'room_bedroom' }]));
    expect(live(card).map((dot) => dot.style.transform)).toEqual(['translate(3.86667px, -1px)']);
  });

  it('draws a person in no room only on the card of the floor', async () => {
    const people = [{ id: 5, x: -0.3, y: 1, room: null }];
    const study = await mountRoom('dev_study');
    connection.last.callback(LAYOUT);
    connection.last.callback(stateWith(people));
    expect(live(study)).toHaveLength(0);
    document.body.replaceChildren();

    const floor = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(stateWith(people));
    expect(live(floor)).toHaveLength(1);
  });

  it('holds no place that somebody of the next room stands in', async () => {
    // A sofa of the study that reaches over the wall into the bedroom.
    const sofa = {
      id: 'place_sofa',
      name: 'Sofa',
      kind: 'sofa',
      box: { x_from: 3.5, y_from: 1, x_to: 4.5, y_to: 2 },
      room: 'room_study',
    };
    const layout = { ...LAYOUT, places: [...LAYOUT.places, sofa] };
    const state = stateWith([{ id: 3, x: 4.3, y: 1.5, room: 'room_bedroom' }]);
    state.places.place_sofa = { count: 1, occupied: true };
    const card = await mountRoom('dev_study');
    connection.last.callback(layout);
    connection.last.callback(state);
    expect(live(card)).toHaveLength(0);
    const circles = $$(card, '.plan circle.held').map((c) => c.getAttribute('visibility'));
    // Desk, sofa: nobody at the desk, and the sofa is not held, somebody is in it.
    expect(circles).toEqual(['hidden', 'hidden']);

    // Once nobody stands in its box, the sofa is held.
    vi.advanceTimersByTime(HOLD_MS + 1000);
    const empty = stateWith([]);
    empty.places.place_sofa = { count: 1, occupied: true };
    connection.last.callback(empty);
    expect($$(card, '.plan circle.held').map((c) => c.getAttribute('visibility'))).toEqual([
      'hidden',
      'visible',
    ]);
  });

  it('hatches the whole plan when the room is unknown, not when only the floor is', async () => {
    const study = await mountRoom('dev_study');
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE_UNKNOWN);
    expect($(study, '.floor-unknown').getAttribute('visibility')).toBe('hidden');
    expect(aria(study)).not.toContain('floor is unknown');
    document.body.replaceChildren();

    const bedroom = await mountRoom('dev_bedroom');
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE_UNKNOWN);
    const whole = $(bedroom, '.floor-unknown');
    expect(whole.getAttribute('visibility')).toBe('visible');
    expect($(bedroom, '.floor-mark').getAttribute('visibility')).toBe('visible');
    // It covers the whole plan, like an unknown floor's.
    const view = $(bedroom, 'svg.plan').getAttribute('viewBox').split(' ').map(Number);
    expect(['x', 'y', 'width', 'height'].map((k) => Number(whole.getAttribute(k)))).toEqual(view);
    expect(aria(bedroom)).toBe(
      'Plan of Bedroom. Nobody seen. No room occupied. Unknown rooms: Bedroom. ' +
        'No place occupied. Unknown: Bed.',
    );
  });

  it('follows the option when it is set, changed and removed, on one subscription', async () => {
    const card = await mount({ floor: 'entry_flat' }, 'en', { devices: DEVICES });
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE);
    expect($(card, 'svg.plan').getAttribute('viewBox')).toBe('0 -5 8 5');

    card.setConfig({ floor: 'entry_flat', room: 'dev_bedroom' });
    expect($$(card, '.room-name .name').map((t) => t.textContent)).toEqual(['Bedroom']);
    expect(aria(card)).toBe('Plan of Bedroom. Nobody seen. Occupied rooms: Bedroom. Occupied: Bed.');

    card.setConfig({ floor: 'entry_flat', room: 'dev_study' });
    expect($$(card, '.room-name .name').map((t) => t.textContent)).toEqual(['Study']);
    expect(live(card)).toHaveLength(1);

    card.setConfig({ floor: 'entry_flat' });
    expect($(card, 'svg.plan').getAttribute('viewBox')).toBe('0 -5 8 5');
    expect($$(card, '.room path')).toHaveLength(2);
    expect(aria(card)).toBe(
      'Plan of Flat. 1 person seen. Occupied rooms: Study, Bedroom. Occupied: Desk, Bed.',
    );
    // An emptied field is no room either.
    card.setConfig({ floor: 'entry_flat', room: '' });
    expect($$(card, '.room path')).toHaveLength(2);
    expect(connection.subs).toHaveLength(1);
  });

  it('says so for a room of another floor, and draws no plan', async () => {
    const card = await mountRoom('dev_attic');
    connection.last.callback(LAYOUT);
    expect($(card, 'svg.plan')).toBeNull();
    expect($(card, '.views')).toBeNull();
    expect($(card, '.body').textContent).toBe('The room of this card is not on this floor.');
  });

  it('says so for a room the layout does not have', async () => {
    const devices = {
      dev_old: { identifiers: [['silly_walks', 'room_old']], config_entries: ['entry_flat'] },
    };
    const card = await mountRoom('dev_old', 'de', devices);
    connection.last.callback(LAYOUT);
    expect($(card, 'svg.plan')).toBeNull();
    expect($(card, '.body').textContent).toBe('Der Raum dieser Karte liegt nicht auf diesem Stockwerk.');
  });

  it('says so when hass has no such device, and draws the room once it has', async () => {
    const card = await mountRoom('dev_study', 'en', {});
    connection.last.callback(LAYOUT);
    expect($(card, 'svg.plan')).toBeNull();
    expect($(card, '.body').textContent).toBe(
      'The room of this card no longer exists. Choose another one in the card settings.',
    );

    card.hass = { connection, callWS, locale: { language: 'en' }, devices: DEVICES };
    expect($$(card, '.room-name .name').map((t) => t.textContent)).toEqual(['Study']);
    // Another hass with the same devices draws nothing new.
    const plan = $(card, 'svg.plan');
    card.hass = { connection, callWS, locale: { language: 'en' }, devices: { ...DEVICES } };
    expect($(card, 'svg.plan')).toBe(plan);
  });

  it('shows the heat map and coverage of the room only', async () => {
    const card = await mountRoom('dev_study');
    connection.last.callback(LAYOUT);
    $(card, '.views button[data-view="heat_map"]').click();
    await flush();
    await flush();
    expect(aria(card)).toBe('Plan of Study. Longest stay: Desk, 10 min.');
    const legend = $(card, '.legend').textContent;
    expect(legend).toContain('10 min');
    expect(legend).not.toContain('3 h');

    $(card, '.views button[data-view="coverage"]').click();
    await flush();
    expect(aria(card)).toBe('Plan of Study. Seen by: Study sensor.');
  });

  it('draws nothing in the room when everything was elsewhere', async () => {
    heatAnswer = { ...HEAT, cells: [[60, 15, 10800, 1]], coverage: { sensor_bedroom: [[60, 15]] } };
    const card = await mount({ floor: 'entry_flat', room: 'dev_study', view: 'heat_map' }, 'en', {
      devices: DEVICES,
    });
    await flush();
    connection.last.callback(LAYOUT);
    expect($(card, '.note').textContent).toBe('Nothing has been collected yet.');
    expect(aria(card)).toBe('Plan of Study. Nothing has been collected yet.');
  });

  it('says a sensor was moved, but not when nothing in the room is drawn', async () => {
    heatAnswer = { ...HEAT, moved: true };
    const card = await mountRoom('dev_study');
    connection.last.callback(LAYOUT);
    $(card, '.views button[data-view="heat_map"]').click();
    await flush();
    await flush();
    expect($(card, '.moved').textContent).toMatch(/^A sensor was moved since .*2027\./);

    heatAnswer = { ...HEAT, moved: true, cells: [[60, 15, 10800, 1]] };
    const empty = await mount({ floor: 'entry_flat', room: 'dev_study', view: 'heat_map' }, 'en', {
      devices: DEVICES,
    });
    await flush();
    connection.last.callback(LAYOUT);
    expect($(empty, '.note').textContent).toBe('Nothing has been collected yet.');
    expect($(empty, '.moved')).toBeNull();
  });
});

describe('reload', () => {
  it('forgets the old state with the people, so no held circle flashes', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE);
    connection.last.callback({ type: 'gone' });

    const held = $$(card, '.plan circle.held');
    expect(held.map((c) => c.getAttribute('visibility'))).toEqual(['hidden', 'hidden']);
    expect($$(card, '.plan .place.occupied')).toHaveLength(0);
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan of Flat. Nobody seen. No place occupied.',
    );
  });
});

describe('version', () => {
  const RELOAD_EN =
    'The card and the integration have different versions. Reload the browser. ' +
    'If that does not help, restart Home Assistant.';
  const RELOAD_DE =
    'Karte und Integration haben verschiedene Versionen. Lade den Browser neu. ' +
    'Hilft das nicht, starte Home Assistant neu.';
  const { version: _, ...unversioned } = LAYOUT;
  const expectReload = (card, sentence) => {
    expect($(card, 'svg.plan')).toBeNull();
    expect($(card, '.views')).toBeNull();
    expect($(card, '.legend')).toBeNull();
    expect($(card, '.body').textContent).toBe(sentence);
  };

  it('asks to reload for another version, in English and German', async () => {
    const card = await mount();
    connection.last.callback({ ...LAYOUT, version: '0.0.1' });
    connection.last.callback(STATE);
    expectReload(card, RELOAD_EN);
    document.body.replaceChildren();

    const german = await mount({ floor: 'entry_flat' }, 'de');
    connection.last.callback({ ...LAYOUT, version: '9.9.9' });
    expectReload(german, RELOAD_DE);
  });

  it('asks to reload for a layout without a version', async () => {
    const card = await mount();
    connection.last.callback(unversioned);
    connection.last.callback(STATE);
    expectReload(card, RELOAD_EN);
  });

  it('follows the versions of an open page through an update and back', async () => {
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    connection.last.callback(LAYOUT);
    await flush();
    expect(heatCalls).toHaveLength(1);
    expect($(card, 'svg.plan')).not.toBeNull();

    // The connection subscribed again by itself and the integration is newer.
    connection.last.callback({ ...LAYOUT, version: '9.9.9' });
    connection.last.callback(STATE);
    expectReload(card, RELOAD_EN);
    // The heat map is not asked for meanwhile.
    vi.advanceTimersByTime(HEAT_REFRESH_MS * 2);
    expect(heatCalls).toHaveLength(1);

    // The right version again: the plan, the buttons and the heat map are back.
    connection.last.callback(LAYOUT);
    await flush();
    expect($(card, 'svg.plan')).not.toBeNull();
    expect($$(card, '.views button')).toHaveLength(3);
    expect(heatCalls).toHaveLength(2);
    $(card, '.views button[data-view="live"]').click();
    connection.last.callback(STATE);
    expect(live(card)).toHaveLength(1);
    expect(connection.subs).toHaveLength(1);
  });
});

describe('language', () => {
  it('renders again when the language of hass changes, not on every hass', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    const plan = $(card, 'svg.plan');
    card.hass = { connection, callWS, locale: { language: 'en' } };
    expect($(card, 'svg.plan')).toBe(plan);

    card.hass = { connection, callWS, locale: { language: 'de' } };
    expect($$(card, '.views button').map((b) => b.textContent)).toEqual([
      'Live',
      'Heatmap',
      'Abdeckung',
    ]);
    expect($(card, '.legend').textContent).toContain('Belegter Ort');
    expect($(card, '.views').getAttribute('aria-label')).toBe('Ansichten');
    expect(connection.subs).toHaveLength(1);
  });
});

describe('the places of the page', () => {
  it('has no beside attribute and empty slots on a dashboard', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    expect(card.hasAttribute('beside')).toBe(false);
    expect($(card, 'slot[name="floors"]').assignedNodes()).toEqual([]);
    expect($(card, 'slot[name="rooms"]').assignedNodes()).toEqual([]);
  });

  it('has the row above the plan: the slot for floors, then the views', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    const top = $(card, '.card-content > .top');
    expect([...top.children].map((node) => node.tagName.toLowerCase() + (node.className ? `.${node.className}` : ''))).toEqual([
      'slot',
      'div.views',
    ]);
    expect(top.nextElementSibling.className).toBe('body');
  });

  it('keeps the slot of the floors when the card shows only a sentence', async () => {
    const card = await mount({ floor: '' });
    expect($(card, '.top slot[name="floors"]')).not.toBeNull();
    expect($(card, '.views')).toBeNull();
  });

  it('has the legend first in .side, and .side after the plan', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    const side = $(card, '.body > .side');
    expect($(card, 'svg.plan').nextElementSibling).toBe(side);
    expect(side.firstElementChild.classList.contains('legend')).toBe(true);
    expect(side.firstElementChild.classList.contains('live')).toBe(true);
  });

  it('has the slot for the rooms only in Live', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    expect($(card, '.side slot[name="rooms"]')).not.toBeNull();
    $(card, '.views button[data-view="coverage"]').click();
    await flush();
    expect($(card, 'slot[name="rooms"]')).toBeNull();
    expect($(card, '.side > .legend').classList.contains('live')).toBe(false);
  });

  it('puts the layout rules in the style', async () => {
    const { STYLE } = await import('../custom_components/silly_walks/frontend/style.js');
    expect(STYLE).toContain(':host([beside]) .card-content { container: plan / inline-size; }');
    expect(STYLE).toContain('@container plan (min-width: 700px)');
    expect(STYLE).toContain('grid-template-columns: minmax(0, 1fr) 260px');
    expect(STYLE).toContain('.legend svg { width: 14px; height: 14px; flex: none; }');
  });
});

describe('focus', () => {
  it('keeps the focus on a view button pressed with the keyboard', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    const button = $(card, '.views button[data-view="coverage"]');
    button.focus();
    expect(card.shadowRoot.activeElement).toBe(button);

    button.click();
    await flush();
    // The same button, still on the page and still in focus.
    expect($(card, '.views button[data-view="coverage"]')).toBe(button);
    expect(button.isConnected).toBe(true);
    expect(card.shadowRoot.activeElement).toBe(button);
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('gives a rebuilt control the focus back once ha-card has updated', async () => {
    const card = await mount({ floor: 'entry_flat', view: 'coverage' });
    await flush();
    connection.last.callback(LAYOUT);
    let updated;
    $(card, 'ha-card').updateComplete = new Promise((resolve) => {
      updated = resolve;
    });
    const sensor = $$(card, '.plan .sensor')[0];
    sensor.focus();
    sensor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    // A browser may refuse the focus before ha-card has rendered; take it away.
    card.shadowRoot.activeElement?.blur();
    updated();
    await flush();
    await flush();
    expect(card.shadowRoot.activeElement).toBe($$(card, '.plan .sensor')[0]);
  });
});

describe('subscription', () => {
  it('subscribes to the floor once it is on the page', async () => {
    await mount();
    expect(connection.subs).toHaveLength(1);
    expect(connection.last.message).toEqual({ type: LIVE_COMMAND, entry_id: 'entry_flat' });
  });

  it('does not subscribe without a floor', async () => {
    const card = await mount({ floor: '' });
    expect(connection.subs).toHaveLength(0);
    expect($(card, '.card-content').textContent).toBe('Choose a floor in the card settings.');
  });

  it('unsubscribes when the card is removed', async () => {
    const card = await mount();
    card.remove();
    expect(connection.subs[0].unsubscribed).toBe(1);
    expect(connection.open).toHaveLength(0);
  });

  it('unsubscribes when removed before the subscription is confirmed', async () => {
    connection = new FakeConnection();
    const card = document.createElement(CARD_TAG);
    card.setConfig({ floor: 'entry_flat' });
    card.hass = { connection, locale: { language: 'en' } };
    document.body.appendChild(card);
    card.remove();
    await flush();
    await flush();
    expect(connection.subs[0].unsubscribed).toBe(1);
  });

  it('subscribes to the new floor when the floor changes', async () => {
    const card = await mount();
    card.setConfig({ floor: 'entry_attic' });
    await flush();
    expect(connection.subs[0].unsubscribed).toBe(1);
    expect(connection.open).toHaveLength(1);
    expect(connection.last.message.entry_id).toBe('entry_attic');
  });

  it('keeps the subscription when only the title changes', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    card.setConfig({ floor: 'entry_flat', title: 'Home' });
    expect(connection.subs).toHaveLength(1);
    expect($(card, 'svg.plan')).not.toBeNull();
  });

  it('says so after gone and subscribes again after 5 s', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE);
    connection.last.callback({ type: 'gone' });

    expect($(card, '.status').textContent).toBe(
      'The floor is not available. Trying again in 5 s.',
    );
    expect(live(card)).toHaveLength(0);
    expect(connection.open).toHaveLength(0);
    vi.advanceTimersByTime(RETRY_MS - 1);
    expect(connection.subs).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(connection.subs).toHaveLength(2);

    connection.last.callback(LAYOUT);
    expect($(card, '.status').textContent).toBe('');
  });

  it('tries again after an error', async () => {
    connection = new FakeConnection();
    connection.fail = { code: 'not_found', message: 'Floor not found' };
    const card = document.createElement(CARD_TAG);
    card.setConfig({ floor: 'entry_flat' });
    card.hass = { connection, locale: { language: 'en' } };
    document.body.appendChild(card);
    await flush();
    await flush();

    expect($(card, '.status').textContent).toBe(
      'No connection to the floor. Trying again in 5 s.',
    );
    vi.advanceTimersByTime(RETRY_MS);
    expect(connection.subs).toHaveLength(2);
  });

  it('does not try again when the user may not read the floor', async () => {
    connection = new FakeConnection();
    connection.fail = { code: 'unauthorized', message: 'Unauthorized' };
    const card = document.createElement(CARD_TAG);
    card.setConfig({ floor: 'entry_flat' });
    card.hass = { connection, locale: { language: 'en' } };
    document.body.appendChild(card);
    await flush();
    await flush();

    expect($(card, '.status').textContent).toBe('You may not see this floor.');
    vi.advanceTimersByTime(RETRY_MS * 3);
    expect(connection.subs).toHaveLength(1);
  });

  it('stops trying again once the card is removed', async () => {
    const card = await mount();
    connection.last.callback({ type: 'gone' });
    card.remove();
    vi.advanceTimersByTime(RETRY_MS * 2);
    expect(connection.subs).toHaveLength(1);
  });

  it('ignores messages of a subscription it has let go', async () => {
    const card = await mount();
    const old = connection.last;
    card.setConfig({ floor: 'entry_attic' });
    await flush();
    old.callback(LAYOUT);
    expect($(card, 'svg.plan')).toBeNull();
  });
});

describe('views', () => {
  const pressed = (card) =>
    $$(card, '.views button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => b.dataset.view);
  const open = async (card, view) => {
    $(card, `.views button[data-view="${view}"]`).click();
    await flush();
    await flush();
  };
  const note = (card) => $(card, '.note').textContent;

  /** A 2D context that keeps what was drawn. */
  function fakeCanvas() {
    const drawn = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
      createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: (image) => drawn.push(image),
    }));
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AA==');
    return drawn;
  }

  it('has three buttons, live pressed, and asks for no heat map', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    const buttons = $$(card, '.views button');
    expect(buttons.map((b) => b.textContent)).toEqual(['Live', 'Heat map', 'Coverage']);
    expect(buttons.every((b) => b.type === 'button')).toBe(true);
    expect(pressed(card)).toEqual(['live']);
    expect(heatCalls).toHaveLength(0);
  });

  it('is one group of buttons, chosen by mouse or keyboard', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    const bar = $(card, '.views');
    expect(bar.getAttribute('role')).toBe('group');
    const buttons = $$(card, '.views button');
    expect(buttons.every((b) => b.localName === 'button' && b.tabIndex === 0)).toBe(true);
    // Mouse.
    for (const view of ['heat_map', 'coverage', 'live']) {
      await open(card, view);
      expect(pressed(card)).toEqual([view]);
    }
    // Keyboard: a native button is activated with Enter or Space, which the
    // browser turns into a click on the focused button; the focus stays.
    for (const view of ['coverage', 'live']) {
      const button = $(card, `.views button[data-view="${view}"]`);
      button.focus();
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
      await flush();
      expect(pressed(card)).toEqual([view]);
      expect(card.shadowRoot.activeElement).toBe(button);
    }
    // The same buttons all along.
    expect($$(card, '.views button')).toEqual(buttons);
  });

  it('asks for the heat map when its view opens and keeps the live subscription', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    await open(card, 'heat_map');

    expect(pressed(card)).toEqual(['heat_map']);
    expect(heatCalls).toEqual([{ type: HEAT_COMMAND, entry_id: 'entry_flat' }]);
    expect(connection.open).toHaveLength(1);
    expect($(card, 'svg.plan').classList.contains('quiet')).toBe(true);
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan of Flat. Longest stay: Bed, 3 h.',
    );
    const legend = $(card, '.legend').textContent;
    expect(legend).toContain('5 s');
    expect(legend).toContain('3 h');
    expect(legend).toContain('walked through');
    expect(legend).toMatch(/since .*2027/);
    expect($$(card, '.legend input[type="checkbox"]').map((b) => b.checked)).toEqual([true, true]);
  });

  it('draws no people in the heat map, and again in live', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    await open(card, 'heat_map');
    connection.last.callback(STATE);
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan of Flat. Longest stay: Bed, 3 h.',
    );

    await open(card, 'live');
    connection.last.callback(STATE);
    expect($(card, 'svg.plan').classList.contains('quiet')).toBe(false);
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan of Flat. 1 person seen. Occupied rooms: Study, Bedroom. Occupied: Desk, Bed.',
    );
    expect($$(card, '.legend > span')).toHaveLength(6);
  });

  it('draws the cells as one pixelated image below the outlines', async () => {
    const drawn = fakeCanvas();
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    connection.last.callback(LAYOUT);

    const image = $(card, 'svg.plan > image.heat');
    expect(image).not.toBeNull();
    expect($(card, 'svg.plan').firstElementChild).toBe(image);
    expect(image.getAttribute('href')).toBe('data:image/png;base64,AA==');
    expect(image.getAttribute('style')).toContain('image-rendering: pixelated');
    expect(Number(image.getAttribute('width'))).toBeCloseTo(8);
    expect(Number(image.getAttribute('height'))).toBeCloseTo(5);
    expect(drawn.at(-1).width).toBe(80);
    expect(drawn.at(-1).height).toBe(50);
  });

  it('draws coverage in blocks of 0.3 m, with a wide place to tap a sensor', async () => {
    const drawn = fakeCanvas();
    const card = await mount({ floor: 'entry_flat', view: 'coverage' });
    await flush();
    connection.last.callback(LAYOUT);

    const image = drawn.at(-1);
    // 8 x 5 m in blocks of 0.3 m: 27 x 17 (cells cut by the edge count).
    expect(image.width).toBe(27);
    expect(image.height).toBe(17);
    const opaque = [...image.data].filter((v, i) => i % 4 === 3 && v > 0).length;
    // Cells (10,40), (30,20), (60,15) lie in three different blocks.
    expect(opaque).toBe(3);

    const tap = $(card, '.plan .sensor .tap');
    const width = Number($(card, 'svg.plan').getAttribute('viewBox').split(' ')[2]);
    // At 360 px for the plan's width, the diameter in pixels.
    expect((2 * Number(tap.getAttribute('r')) * 360) / width).toBeGreaterThanOrEqual(40);
  });

  it('keeps the outlines without a canvas', async () => {
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    connection.last.callback(LAYOUT);
    expect($(card, 'svg.plan image')).toBeNull();
    expect($$(card, '.room path')).toHaveLength(2);
    expect($(card, '.legend')).not.toBeNull();
  });

  it('switches a layer with its check box', async () => {
    const drawn = fakeCanvas();
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    connection.last.callback(LAYOUT);
    const filled = () => drawn.at(-1).data.filter((v, i) => i % 4 === 3 && v > 0).length;
    const all = filled();

    const walk = $(card, '.legend input[data-layer="walk"]');
    walk.checked = false;
    walk.dispatchEvent(new Event('change'));
    expect($(card, '.legend input[data-layer="walk"]').checked).toBe(false);
    // Without walks only the cells stayed in for 5 s or more remain.
    expect(filled()).toBe(3);
    expect(filled()).toBeLessThan(all);
    expect(heatCalls).toHaveLength(1);
  });

  it('opens with the view of the config', async () => {
    const card = await mount({ floor: 'entry_flat', view: 'coverage' });
    await flush();
    connection.last.callback(LAYOUT);
    expect(pressed(card)).toEqual(['coverage']);
    expect(heatCalls).toHaveLength(1);
    expect($(card, '.legend').textContent).toContain('Seen by 1 sensor');
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan of Flat. Seen by: Study sensor, Bedroom sensor.',
    );
  });

  describe('dark theme', () => {
    const swatches = (card) => $$(card, '.legend .swatch').map((s) => s.style.background);
    const LIGHT = ['rgb(202, 221, 245)', 'rgb(42, 120, 214)', 'rgb(23, 66, 118)'];
    const DARK = ['rgb(30, 80, 145)', 'rgb(66, 140, 226)', 'rgb(202, 221, 245)'];
    const hassWith = (themes) => ({ connection, callWS, locale: { language: 'en' }, themes });

    it('turns the three steps round: more is lighter', async () => {
      const drawn = fakeCanvas();
      const card = await mount({ floor: 'entry_flat', view: 'coverage' }, 'en', {
        themes: { darkMode: true },
      });
      await flush();
      connection.last.callback(LAYOUT);
      expect(swatches(card)).toEqual(DARK);
      const colours = new Set();
      const { data } = drawn.at(-1);
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3]) colours.add(`rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`);
      }
      expect([...colours].every((c) => DARK.includes(c))).toBe(true);
    });

    it('turns the ramp of the heat map round too, orange stays', async () => {
      const card = await mount({ floor: 'entry_flat', view: 'heat_map' }, 'en', {
        themes: { darkMode: true },
      });
      await flush();
      connection.last.callback(LAYOUT);
      expect($(card, '.legend .ramp').style.background).toContain(DARK.join(', '));
      expect(swatches(card)).toEqual(['rgb(231, 102, 36)']);
    });

    it('draws again when the theme changes with the card open, not on every hass', async () => {
      const drawn = fakeCanvas();
      const card = await mount({ floor: 'entry_flat', view: 'coverage' });
      await flush();
      connection.last.callback(LAYOUT);
      expect(swatches(card)).toEqual(LIGHT);
      const plan = $(card, 'svg.plan');
      card.hass = hassWith({ darkMode: false });
      expect($(card, 'svg.plan')).toBe(plan);

      const before = drawn.length;
      card.hass = hassWith({ darkMode: true });
      expect(swatches(card)).toEqual(DARK);
      expect(drawn.length).toBeGreaterThan(before);
      card.hass = hassWith({ darkMode: false });
      expect(swatches(card)).toEqual(LIGHT);
      expect(heatCalls).toHaveLength(1);
    });

    it('stays light when hass has no themes', async () => {
      const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
      await flush();
      connection.last.callback(LAYOUT);
      expect($(card, '.legend .ramp').style.background).toContain(LIGHT.join(', '));
    });
  });

  it('keeps the chosen view while the editor changes the title, not when it changes the view', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    await open(card, 'coverage');
    card.setConfig({ floor: 'entry_flat', title: 'Home' });
    expect(pressed(card)).toEqual(['coverage']);
    card.setConfig({ floor: 'entry_flat', title: 'Home', view: 'heat_map' });
    expect(pressed(card)).toEqual(['heat_map']);
  });

  it('shows only the cells of a tapped sensor, all again on a second tap', async () => {
    const card = await mount({ floor: 'entry_flat', view: 'coverage' });
    await flush();
    connection.last.callback(LAYOUT);

    $$(card, '.sensor')[1].dispatchEvent(new MouseEvent('click'));
    let sensors = $$(card, '.sensor');
    expect(sensors.map((s) => s.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    expect(sensors[0].classList.contains('dimmed')).toBe(true);
    expect($(card, '.legend').textContent).toContain('Seen by Bedroom sensor');
    expect($(card, '.legend').textContent).not.toContain('Seen by 1 sensor');
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan of Flat. Seen by: Bedroom sensor.',
    );

    $$(card, '.sensor')[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    sensors = $$(card, '.sensor');
    expect(sensors.map((s) => s.getAttribute('aria-pressed'))).toEqual(['false', 'false']);
    expect($(card, '.legend').textContent).toContain('Seen by 1 sensor');
  });

  it('says where to switch the heat map on', async () => {
    heatAnswer = HEAT_OFF;
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    connection.last.callback(LAYOUT);
    expect(note(card)).toBe("The heat map is off: switch it on under the floor's Reconfigure.");
    expect($(card, '.legend')).toBeNull();
    await open(card, 'coverage');
    expect(note(card)).toContain('Reconfigure');
  });

  it('says when nothing was collected yet, in German too', async () => {
    heatAnswer = HEAT_EMPTY;
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    connection.last.callback(LAYOUT);
    expect(note(card)).toBe('Nothing has been collected yet.');

    const german = await mount({ floor: 'entry_flat', view: 'coverage' }, 'de');
    await flush();
    connection.last.callback(LAYOUT);
    expect(note(german)).toBe('Es wurde noch nichts gesammelt.');
    expect($$(german, '.views button').map((b) => b.textContent)).toEqual([
      'Live',
      'Heatmap',
      'Abdeckung',
    ]);
  });

  it('says nothing was collected when every cell stayed under 5 s and nobody walked', async () => {
    heatAnswer = { ...HEAT_EMPTY, cells: [[10, 40, 4, 0], [30, 20, 0, 0]] };
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    connection.last.callback(LAYOUT);
    expect(note(card)).toBe('Nothing has been collected yet.');
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan of Flat. Nothing has been collected yet.',
    );
    expect($(card, '.legend')).toBeNull();
  });

  it('draws walked paths and does not say that nothing was collected', async () => {
    const drawn = fakeCanvas();
    heatAnswer = { ...HEAT_EMPTY, cells: [[30, 20, 0, 4], [31, 20, 3, 0]] };
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    connection.last.callback(LAYOUT);
    expect(note(card)).toBe('');
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan of Flat. Walked through, no long stay.',
    );
    const opaque = [...drawn.at(-1).data].filter((v, i) => i % 4 === 3 && v > 0).length;
    expect(opaque).toBe(1);
    expect($(card, '.legend')).not.toBeNull();
  });

  describe('a moved sensor', () => {
    const moved = (card) => $(card, '.moved')?.textContent ?? null;

    it('is said under the plan of the heat map, with the date', async () => {
      heatAnswer = { ...HEAT, moved: true };
      const card = await mount({ floor: 'entry_flat', view: 'heat_map' }, 'en-GB');
      await flush();
      connection.last.callback(LAYOUT);
      expect(moved(card)).toBe(
        'A sensor was moved since 2 January 2027. Part of this picture is from its old ' +
          "position. The floor's button Delete heat map starts it again.",
      );
      expect($(card, '.moved').previousElementSibling.classList.contains('legend')).toBe(true);
      expect(note(card)).toBe('');
    });

    it('is said in German', async () => {
      heatAnswer = { ...HEAT, moved: true };
      const card = await mount({ floor: 'entry_flat', view: 'heat_map' }, 'de');
      await flush();
      connection.last.callback(LAYOUT);
      expect(moved(card)).toBe(
        'Seit 2. Januar 2027 wurde ein Sensor verschoben. Ein Teil dieses Bildes stammt von ' +
          'seiner alten Position. Der Knopf «Heatmap löschen» des Geschosses beginnt neu.',
      );
    });

    it('is said without a date when there is none', async () => {
      heatAnswer = { ...HEAT, moved: true, since: null };
      const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
      await flush();
      connection.last.callback(LAYOUT);
      expect(moved(card)).toBe(
        'A sensor was moved. Part of this picture is from its old position. ' +
          "The floor's button Delete heat map starts it again.",
      );
    });

    it('is not said without it, nor in Coverage, nor when nothing is drawn', async () => {
      heatAnswer = { ...HEAT, moved: false };
      const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
      await flush();
      connection.last.callback(LAYOUT);
      expect(moved(card)).toBeNull();

      heatAnswer = { ...HEAT, moved: true };
      const coverage = await mount({ floor: 'entry_flat', view: 'coverage' });
      await flush();
      connection.last.callback(LAYOUT);
      expect(moved(coverage)).toBeNull();

      heatAnswer = { ...HEAT_EMPTY, moved: true };
      const empty = await mount({ floor: 'entry_flat', view: 'heat_map' });
      await flush();
      connection.last.callback(LAYOUT);
      expect(moved(empty)).toBeNull();
      expect(note(empty)).toBe('Nothing has been collected yet.');
    });
  });

  it('says when the heat map could not be loaded', async () => {
    heatAnswer = Object.assign(new Error('boom'), { code: 'unknown_error' });
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    expect(note(card)).toBe('The heat map could not be loaded.');
  });

  // The timer would keep the map from before `gone`, so the new layout asks at once.
  const asksAgainAfterGone = async (view) => {
    await mount({ floor: 'entry_flat', view });
    connection.last.callback(LAYOUT);
    expect(heatCalls).toHaveLength(1);
    connection.last.callback({ type: 'gone' });
    vi.advanceTimersByTime(RETRY_MS);
    expect(heatCalls).toHaveLength(1);
    connection.last.callback(LAYOUT);
    expect(heatCalls).toHaveLength(2);
    expect(heatCalls.at(-1)).toEqual({ type: HEAT_COMMAND, entry_id: 'entry_flat' });
  };

  it('asks for the heat map again at once after the floor comes back', async () => {
    await asksAgainAfterGone('heat_map');
  });

  it('asks for the coverage again at once after the floor comes back', async () => {
    await asksAgainAfterGone('coverage');
  });

  it('makes no further heat map request after unauthorized', async () => {
    connection = new FakeConnection();
    connection.fail = { code: 'unauthorized', message: 'Unauthorized' };
    heatCalls = [];
    const card = document.createElement(CARD_TAG);
    card.setConfig({ floor: 'entry_flat', view: 'heat_map' });
    card.hass = { connection, callWS, locale: { language: 'en' } };
    document.body.appendChild(card);
    await flush();
    await flush();

    expect($(card, '.status').textContent).toBe('You may not see this floor.');
    const calls = heatCalls.length;
    expect(calls).toBeGreaterThan(0);
    vi.advanceTimersByTime(HEAT_REFRESH_MS * 3);
    expect(heatCalls).toHaveLength(calls);
    $(card, '.views button[data-view="live"]').click();
    $(card, '.views button[data-view="heat_map"]').click();
    vi.advanceTimersByTime(HEAT_REFRESH_MS);
    expect(heatCalls).toHaveLength(calls);
  });

  it('makes no further heat map request by the timer when the heat map is unauthorized', async () => {
    heatAnswer = Object.assign(new Error('denied'), { code: 'unauthorized' });
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    expect(note(card)).toBe('You may not see this floor.');
    const calls = heatCalls.length;
    vi.advanceTimersByTime(HEAT_REFRESH_MS * 3);
    expect(heatCalls).toHaveLength(calls);
    connection.last.callback(LAYOUT);
    $(card, '.views button[data-view="live"]').click();
    $(card, '.views button[data-view="heat_map"]').click();
    vi.advanceTimersByTime(HEAT_REFRESH_MS);
    expect(heatCalls).toHaveLength(calls);
  });

  it('asks again after a reload even when the heat map was unauthorized', async () => {
    heatAnswer = Object.assign(new Error('denied'), { code: 'unauthorized' });
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    const calls = heatCalls.length;
    vi.advanceTimersByTime(HEAT_REFRESH_MS);
    expect(heatCalls).toHaveLength(calls);
    heatAnswer = HEAT;
    connection.last.callback({ type: 'gone' });
    vi.advanceTimersByTime(RETRY_MS);
    connection.last.callback(LAYOUT);
    expect(heatCalls).toHaveLength(calls + 1);
    await flush();
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan of Flat. Longest stay: Bed, 3 h.',
    );
  });

  it('asks again after an error that is not unauthorized', async () => {
    heatAnswer = Object.assign(new Error('boom'), { code: 'unknown_error' });
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    expect(note(card)).toBe('The heat map could not be loaded.');
    const calls = heatCalls.length;
    vi.advanceTimersByTime(HEAT_REFRESH_MS);
    expect(heatCalls).toHaveLength(calls + 1);
  });

  it('asks again every 5 minutes while the view stays open', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    await open(card, 'heat_map');
    expect(heatCalls).toHaveLength(1);
    vi.advanceTimersByTime(HEAT_REFRESH_MS - 1);
    expect(heatCalls).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(heatCalls).toHaveLength(2);
    // Between the two heat views the timer goes on.
    await open(card, 'coverage');
    expect(heatCalls).toHaveLength(2);
    vi.advanceTimersByTime(HEAT_REFRESH_MS);
    expect(heatCalls).toHaveLength(3);
  });

  it('stops asking when the view closes', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    await open(card, 'heat_map');
    await open(card, 'live');
    vi.advanceTimersByTime(HEAT_REFRESH_MS * 3);
    expect(heatCalls).toHaveLength(1);
  });

  // The old timer must go: left running, it asks again early once the view
  // is back, and the new timer then asks a second time.
  it('forgets the timer when the view goes back to Live', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    await open(card, 'heat_map');
    vi.advanceTimersByTime(HEAT_REFRESH_MS / 2);
    await open(card, 'live');
    vi.advanceTimersByTime(HEAT_REFRESH_MS / 4);
    await open(card, 'heat_map');
    expect(heatCalls).toHaveLength(2);
    // Past the first timer's time, before the second's.
    vi.advanceTimersByTime(HEAT_REFRESH_MS / 2);
    expect(heatCalls).toHaveLength(2);
    vi.advanceTimersByTime(HEAT_REFRESH_MS / 2);
    expect(heatCalls).toHaveLength(3);
  });

  it('forgets the timer when the card is removed', async () => {
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    vi.advanceTimersByTime(HEAT_REFRESH_MS / 2);
    card.remove();
    vi.advanceTimersByTime(HEAT_REFRESH_MS / 4);
    document.body.appendChild(card);
    expect(heatCalls).toHaveLength(2);
    vi.advanceTimersByTime(HEAT_REFRESH_MS / 2);
    expect(heatCalls).toHaveLength(2);
    vi.advanceTimersByTime(HEAT_REFRESH_MS / 2);
    expect(heatCalls).toHaveLength(3);
  });

  it('stops asking when the card is removed, and asks again when it is back', async () => {
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    expect(heatCalls).toHaveLength(1);
    card.remove();
    vi.advanceTimersByTime(HEAT_REFRESH_MS * 3);
    expect(heatCalls).toHaveLength(1);
    document.body.appendChild(card);
    expect(heatCalls).toHaveLength(2);
  });

  it('drops an answer for a floor it has let go', async () => {
    connection = new FakeConnection();
    const pending = [];
    const card = document.createElement(CARD_TAG);
    card.setConfig({ floor: 'entry_flat', view: 'heat_map' });
    card.hass = {
      connection,
      locale: { language: 'en' },
      callWS: (message) => new Promise((resolve) => pending.push({ message, resolve })),
    };
    document.body.appendChild(card);
    card.setConfig({ floor: 'entry_attic', view: 'heat_map' });
    connection.last.callback(LAYOUT);
    expect(pending.map((p) => p.message.entry_id)).toEqual(['entry_flat', 'entry_attic']);

    // The new floor answers first, the old one late.
    pending[1].resolve(structuredClone(HEAT));
    await flush();
    pending[0].resolve(HEAT_OFF);
    await flush();
    expect(note(card)).toBe('');
    expect($(card, '.legend').textContent).toContain('walked through');
  });
});

describe('coverage per room', () => {
  const DEVICES = {
    dev_study: {
      identifiers: [['silly_walks', 'room_study']],
      config_entries: ['entry_flat'],
      model: 'Room',
    },
  };
  /** The card in the coverage view with HEAT_COVERAGE. */
  const mountCoverage = async (config = {}, layout = LAYOUT_COVERAGE, language = 'en') => {
    heatAnswer = HEAT_COVERAGE;
    const card = await mount({ floor: 'entry_flat', view: 'coverage', ...config }, language, {
      devices: DEVICES,
    });
    await flush();
    connection.last.callback(layout);
    return card;
  };
  /** The list as text: each room with its sensors. */
  const rows = (card) =>
    $$(card, '.room-coverage > ul > li').map((item) => [
      item.querySelector('span').textContent,
      [...item.querySelectorAll('li')].map((line) => line.textContent),
    ]);

  it('lists each room with its sensors in the order of the layout, below the plan', async () => {
    const card = await mountCoverage();
    expect($(card, '.room-coverage p').textContent).toBe(
      'The part of the drawn area where somebody has been seen so far. ' +
        'Nobody walks on furniture, so it stays below 100 %.',
    );
    // The sensors in each room's `sensors`: the door sensor in both. What the
    // hall and the bedroom sensor saw in the study does not count.
    expect(rows(card)).toEqual([
      ['Study: 48 % so far seen', ['Study sensor 48 %', 'Door sensor 1 %']],
      ['Bedroom: 75 % so far seen', ['Bedroom sensor 75 %', 'Door sensor 1 %']],
    ]);
    // A real list after the plan, and not in the picture's label.
    const list = $(card, '.room-coverage > ul');
    expect(list.tagName).toBe('UL');
    const plan = $(card, 'svg.plan');
    expect(plan.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(plan.getAttribute('aria-label')).toBe(
      'Plan of Flat. Seen by: Study sensor, Hall sensor, Bedroom sensor, Door sensor.',
    );
  });

  it('says so for a room no sensor sees', async () => {
    const hall = {
      id: 'room_hall',
      name: 'Hall',
      boxes: [{ x_from: 8, y_from: 0, x_to: 10, y_to: 5 }],
      sensors: [],
    };
    const card = await mountCoverage({}, { ...LAYOUT_COVERAGE, rooms: [...LAYOUT.rooms, hall] });
    expect(rows(card).at(-1)).toEqual(['Hall: No sensor sees this room.', []]);
  });

  it('writes names as text, never as markup', async () => {
    const sensors = LAYOUT_COVERAGE.sensors.map((s, i) => (i ? s : { ...s, name: '<b>x</b>' }));
    const card = await mountCoverage({}, { ...LAYOUT_COVERAGE, sensors });
    expect(rows(card)[0][1][0]).toBe('<b>x</b> 48 %');
    expect($(card, '.room-coverage b')).toBeNull();
  });

  it('shows only the room of the option Room, with the cells drawn in it', async () => {
    const card = await mountCoverage({ room: 'dev_study' });
    // The door sensor's block reaches over the wall from the bedroom: the same
    // numbers as on the card of the whole floor.
    expect(rows(card)).toEqual([['Study: 48 % so far seen', ['Study sensor 48 %', 'Door sensor 1 %']]]);
    expect($$(card, '.plan .sensor title').map((t) => t.textContent)).toEqual([
      'Study sensor',
      'Door sensor',
    ]);
  });

  it('speaks German', async () => {
    const card = await mountCoverage({}, LAYOUT_COVERAGE, 'de');
    expect(rows(card)[1][0]).toBe('Bedroom: 75 % bisher gesehen');
    expect($(card, '.room-coverage p').textContent).toContain('bisher jemand gesehen');
  });

  it('is gone in the other views, and without rooms', async () => {
    const card = await mountCoverage();
    expect($(card, '.room-coverage')).not.toBeNull();
    $(card, '.views button[data-view="heat_map"]').click();
    await flush();
    expect($(card, '.room-coverage')).toBeNull();
    $(card, '.views button[data-view="live"]').click();
    await flush();
    expect($(card, '.room-coverage')).toBeNull();
    $(card, '.views button[data-view="coverage"]').click();
    await flush();
    await flush();
    expect($(card, '.room-coverage')).not.toBeNull();
    document.body.replaceChildren();

    const bare = await mountCoverage({}, { ...LAYOUT_COVERAGE, rooms: [] });
    expect($(bare, '.room-coverage')).toBeNull();
  });

  it('has no list, only the sentence, with the heat map off or empty', async () => {
    for (const [answer, sentence] of [
      [HEAT_OFF, 'Reconfigure'],
      [HEAT_EMPTY, 'Nothing has been collected yet.'],
    ]) {
      heatAnswer = answer;
      const card = await mount({ floor: 'entry_flat', view: 'coverage' });
      await flush();
      connection.last.callback(LAYOUT_COVERAGE);
      expect($(card, '.note').textContent).toContain(sentence);
      expect($(card, '.room-coverage')).toBeNull();
      document.body.replaceChildren();
    }
  });
});

describe('the form', () => {
  /** hass.devices of two floors, one room renamed by the user. */
  const DEVICES = {
    dev_study: {
      identifiers: [['silly_walks', 'room_study']],
      config_entries: ['entry_flat'],
      model: 'Room',
      name: 'Study',
    },
    dev_bedroom: {
      identifiers: [['silly_walks', 'room_bedroom']],
      config_entries: ['entry_flat'],
      model: 'Room',
      name: 'Bedroom',
      name_by_user: 'Alex sleeps here',
    },
    dev_attic: {
      identifiers: [['silly_walks', 'room_attic']],
      config_entries: ['entry_top'],
      model: 'Room',
      name: 'Attic',
    },
  };
  const hassWith = (language = 'en', devices = DEVICES) => ({ locale: { language }, devices });

  function openEditor(config, hass = hassWith()) {
    const editor = customElements.get(CARD_TAG).getConfigElement();
    expect(editor.localName).toBe(EDITOR_TAG);
    editor.setConfig(config);
    editor.hass = hass;
    document.body.appendChild(editor);
    const changes = [];
    editor.addEventListener('config-changed', (event) => changes.push(event));
    return { editor, changes };
  }
  const form = (editor) => editor.shadowRoot.querySelector('ha-form');
  const rooms = (editor) =>
    form(editor).schema.find((f) => f.name === 'room')?.selector.select.options.map((o) => o.label);
  const send = (editor, value) =>
    form(editor).dispatchEvent(new CustomEvent('value-changed', { detail: { value } }));

  afterEach(() => {
    document.body.replaceChildren();
  });

  // First: once ha-form is defined it cannot be taken back.
  it('says so when ha-form cannot be loaded, and throws nothing', async () => {
    expect(window.loadCardHelpers).toBeUndefined();
    const { editor } = openEditor({ floor: 'entry_flat' }, hassWith('de'));
    expect(form(editor)).toBeNull();
    await flush();
    await flush();
    expect(editor.shadowRoot.textContent).toBe(
      'Das Formular konnte nicht geladen werden. Bearbeite die Karte im Code-Editor.',
    );
  });

  it('shows ha-form once Home Assistant has loaded it', async () => {
    const { editor } = openEditor({ floor: 'entry_flat' });
    await flush();
    customElements.define('ha-form', class extends HTMLElement {});
    await flush();
    expect(form(editor)).not.toBeNull();
    expect(editor.shadowRoot.textContent).toBe('');
  });

  it('hands hass, data, schema and labels to ha-form', () => {
    const hass = hassWith();
    const config = { type: 'custom:silly-walks-card', floor: 'entry_flat' };
    const { editor } = openEditor(config, hass);
    const haForm = form(editor);
    expect(haForm.hass).toBe(hass);
    expect(haForm.data).toEqual(config);
    expect(haForm.schema.map((f) => haForm.computeLabel(f))).toEqual([
      'Floor',
      'Room',
      'First view',
      'Title',
    ]);
    expect(rooms(editor)).toEqual(['Alex sleeps here', 'Study']);
  });

  it('labels the fields in German', () => {
    const { editor } = openEditor({ floor: 'entry_flat' }, hassWith('de'));
    const haForm = form(editor);
    expect(haForm.schema.map((f) => haForm.computeLabel(f))).toEqual([
      'Stockwerk',
      'Raum',
      'Erste Ansicht',
      'Titel',
    ]);
  });

  it('follows the chosen floor', () => {
    const { editor, changes } = openEditor({ floor: 'entry_flat' });
    send(editor, { floor: 'entry_top' });
    expect(rooms(editor)).toEqual(['Attic']);
    expect(changes.at(-1).detail.config).toEqual({ floor: 'entry_top' });
    send(editor, { floor: 'entry_none' });
    expect(rooms(editor)).toBeUndefined();
  });

  it('removes a room of another floor and keeps unknown keys', () => {
    const config = {
      type: 'custom:silly-walks-card',
      floor: 'entry_flat',
      room: 'dev_study',
      grid_options: { columns: 12 },
      visibility: [{ condition: 'screen' }],
    };
    const { editor, changes } = openEditor(config);
    send(editor, { ...config, floor: 'entry_top' });
    const [change] = changes;
    expect(change.bubbles).toBe(true);
    expect(change.composed).toBe(true);
    expect(change.detail.config).toEqual({
      type: 'custom:silly-walks-card',
      floor: 'entry_top',
      grid_options: { columns: 12 },
      visibility: [{ condition: 'screen' }],
    });
    expect(form(editor).data).toEqual(change.detail.config);
  });

  it('keeps a room that no longer exists visible as chosen', () => {
    const { editor } = openEditor({ floor: 'entry_flat', room: 'dev_old' });
    expect(rooms(editor)).toEqual(['Alex sleeps here', 'Study', 'Room no longer exists']);
  });

  it('works before hass.devices are there', () => {
    const { editor, changes } = openEditor(
      { floor: 'entry_flat', room: 'dev_study' },
      { locale: { language: 'en' } },
    );
    expect(rooms(editor)).toBeUndefined();
    send(editor, { floor: 'entry_flat', room: 'dev_study', title: 'Up' });
    expect(changes.at(-1).detail.config).toEqual({
      floor: 'entry_flat',
      room: 'dev_study',
      title: 'Up',
    });
    editor.hass = hassWith();
    expect(rooms(editor)).toEqual(['Alex sleeps here', 'Study']);
  });

  it('keeps the schema while hass changes without new rooms', () => {
    const { editor } = openEditor({ floor: 'entry_flat' });
    const schema = form(editor).schema;
    editor.hass = hassWith('en', { ...DEVICES });
    expect(form(editor).schema).toBe(schema);
  });

  it('registers the editor once, even when the module is loaded again', async () => {
    const again = await import(
      '../custom_components/silly_walks/frontend/silly-walks-card.js?again'
    );
    expect(customElements.get(EDITOR_TAG)).not.toBe(again.SillyWalksCardEditor);
  });
});
