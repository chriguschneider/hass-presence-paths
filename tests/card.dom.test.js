// @vitest-environment jsdom
// The card in a DOM with a fake WebSocket connection: what it draws from
// the messages, and when it subscribes and lets go.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CARD_TAG,
  HOLD_MS,
  LIVE_COMMAND,
  RETRY_MS,
} from '../custom_components/silly_walks/frontend/silly-walks-card.js';
import { LAYOUT, STATE, stateWith } from './card.data.js';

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

async function mount(config = { floor: 'entry_flat' }, language = 'en') {
  connection = new FakeConnection();
  const card = document.createElement(CARD_TAG);
  card.setConfig(config);
  card.hass = { connection, locale: { language } };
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
});

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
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
