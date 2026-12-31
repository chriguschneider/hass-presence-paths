// @vitest-environment jsdom
// The card in a DOM with a fake WebSocket connection: what it draws from
// the messages, and when it subscribes and lets go.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CARD_TAG,
  HEAT_COMMAND,
  HEAT_REFRESH_MS,
  HOLD_MS,
  LIVE_COMMAND,
  RETRY_MS,
} from '../custom_components/silly_walks/frontend/silly-walks-card.js';
import { HEAT, HEAT_EMPTY, HEAT_OFF, LAYOUT, STATE, stateWith } from './card.data.js';

/** Stands in for hass.connection; every call is one subscription. */
class FakeConnection {
  constructor() {
    this.subs = [];
    this.fail = null;
  }

  subscribeMessage(callback, message) {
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

async function mount(config = { floor: 'entry_flat' }, language = 'en') {
  connection = new FakeConnection();
  heatCalls = [];
  const card = document.createElement(CARD_TAG);
  card.setConfig(config);
  card.hass = { connection, callWS, locale: { language } };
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
    expect($$(card, '.room rect')).toHaveLength(3);
    expect($$(card, '.room text').map((t) => t.textContent)).toEqual(['Study', 'Bedroom']);
    expect($$(card, '.plan .place')).toHaveLength(2);
    expect($$(card, '.sensor')).toHaveLength(2);
    expect($$(card, '.legend > span')).toHaveLength(3);
    expect(live(card)).toHaveLength(0);
  });

  it('draws the state: people, occupied places, counts, held places, offline sensors', async () => {
    const card = await mount();
    connection.last.callback(LAYOUT);
    connection.last.callback(STATE);

    expect(live(card)).toHaveLength(1);
    expect(live(card)[0].style.transform).toBe('translate(1.2px, -4px)');
    expect($$(card, '.plan .place.occupied')).toHaveLength(2);
    expect($$(card, '.place .count').map((t) => t.textContent)).toEqual(['', '2']);
    const held = $$(card, '.plan circle.held');
    expect(held.map((c) => c.getAttribute('visibility'))).toEqual(['hidden', 'visible']);
    expect($$(card, '.sensor.offline')).toHaveLength(1);
    expect($(card, 'svg.plan').getAttribute('aria-label')).toBe(
      'Plan of Flat. 1 person seen. Occupied: Desk, Bed.',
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
    expect($(card, '.room text').textContent).toBe('<b>Study</b>');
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
      'Plan von Flat. Niemand gesehen. Kein Platz besetzt.',
    );
    expect($(card, '.legend').textContent).toContain('Nicht gesehen, noch da');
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
      'Plan of Flat. 1 person seen. Occupied: Desk, Bed.',
    );
    expect($$(card, '.legend > span')).toHaveLength(3);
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

  it('keeps the outlines without a canvas', async () => {
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    connection.last.callback(LAYOUT);
    expect($(card, 'svg.plan image')).toBeNull();
    expect($$(card, '.room rect')).toHaveLength(3);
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

  it('says when the heat map could not be loaded', async () => {
    heatAnswer = Object.assign(new Error('boom'), { code: 'unknown_error' });
    const card = await mount({ floor: 'entry_flat', view: 'heat_map' });
    await flush();
    expect(note(card)).toBe('The heat map could not be loaded.');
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
