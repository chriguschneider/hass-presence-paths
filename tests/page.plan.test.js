// @vitest-environment jsdom
// The tab Plan (ADR-0011): the card of one floor, large. One element, the
// floor from the address, the choice of floors, and that leaving the tab ends
// the card's subscription.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { floor, message, room } from './page.data.js';

let plan;
let PAGE_TAG;
let LIVE_COMMAND;

beforeAll(async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  plan = await import('../custom_components/silly_walks/frontend/page/plan.js');
  ({ PAGE_TAG } = await import('../custom_components/silly_walks/frontend/silly-walks-page.js'));
  ({ LIVE_COMMAND } = await import('../custom_components/silly_walks/frontend/silly-walks-card.js'));
});

afterEach(() => {
  document.body.replaceChildren();
});

/** A connection that counts the open subscriptions of the card by floor. */
function connectionOf(overview) {
  const connection = {
    live: [],
    open: 0,
    callbacks: new Set(),
    subscribeMessage(callback, payload) {
      if (payload.type === LIVE_COMMAND) {
        connection.live.push(payload.entry_id);
        connection.open += 1;
        return Promise.resolve(() => {
          connection.open -= 1;
        });
      }
      connection.callbacks.add(callback);
      callback(overview);
      return Promise.resolve(() => connection.callbacks.delete(callback));
    },
    callWS: () => Promise.resolve({}),
  };
  return connection;
}

function hassOf(connection, language = 'en') {
  return { connection, connected: true, language, locale: { language }, user: { is_admin: true }, states: {} };
}

function floors(...ids) {
  return ids.map((id) => floor(id, { rooms: [room('study', false)] }));
}

/** The tab in a document, with a way to give it a new context. */
function open(ids, path = [], { language = 'en', names } = {}) {
  const tab = plan.create();
  document.body.appendChild(tab.node);
  const state = { list: floors(...ids), path, connection: connectionOf(message({ floors: floors(...ids) })) };
  if (names) state.list.forEach((item, i) => (item.name = names[i]));
  const hass = hassOf(state.connection, language);
  const push = (next = {}) => {
    Object.assign(state, next);
    tab.update({
      hass,
      overview: message({ floors: state.list }),
      data: undefined,
      path: state.path,
      narrow: false,
      prefix: '/silly_walks',
    });
  };
  push();
  return { tab, state, push, hass };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));
const cardOf = (tab) => tab.node.querySelector('silly-walks-card');
const linksOf = (tab) => [...tab.node.querySelectorAll('.choice > a')];

describe('groups of areas (ADR-0012)', () => {
  it('offers only floors with a plan', () => {
    const { tab, state, push } = open(['up', 'down']);
    state.list = [
      ...state.list,
      { ...floor('other', { rooms: [room('hall', true)] }), plan: false, group: 'other' },
    ];
    push();
    expect(linksOf(tab).map((a) => a.textContent)).toEqual(['up', 'down']);
    push({ path: ['other'] });
    expect(tab.node.textContent).toContain('This floor does not exist');
  });

  it('has no tab when there is no floor with a plan', async () => {
    const { TABS } = await import('../custom_components/silly_walks/frontend/page/tabs.js');
    const tab = TABS.find((one) => one.id === 'plan');
    const group = { ...floor('other', { rooms: [room('hall', true)] }), plan: false, group: 'other' };
    expect(tab.visible({ overview: message({ floors: [group] }) })).toBe(false);
    expect(tab.visible({ overview: message({ floors: [group, floor('flat')] }) })).toBe(true);
  });
});

describe('the card', () => {
  it('is the element of the card with the floor, and gets every new hass', () => {
    const { tab, state } = open(['flat']);
    const card = cardOf(tab);
    expect(card.tagName.toLowerCase()).toBe('silly-walks-card');
    expect(card._config.floor).toBe('flat');
    expect(state.connection.live).toEqual(['flat']);
    const next = { ...card.hass };
    card.setConfig = vi.fn();
    tab.update({ hass: next, overview: message({ floors: state.list }), path: [], prefix: '/silly_walks' });
    expect(card.hass).toBe(next);
    expect(card.setConfig).not.toHaveBeenCalled();
  });

  it('has no chooser with one floor', () => {
    const { tab } = open(['flat']);
    expect(tab.node.querySelector('.floors')).toBeNull();
  });

  it('has no class of its own: head and content stand in the middle as on every tab', () => {
    const { tab } = open(['flat']);
    expect(tab.node.className).toBe('content');
    expect(cardOf(tab).classList.contains('wide')).toBe(true);
  });
});

describe('the floor of the address', () => {
  it('is the first one without an id', () => {
    const { tab } = open(['up', 'down']);
    expect(cardOf(tab)._config.floor).toBe('up');
  });

  it('is the one named', () => {
    const { tab } = open(['up', 'down'], ['down']);
    expect(cardOf(tab)._config.floor).toBe('down');
  });

  it.each([
    ['en', 'This floor does not exist, or you may not see it.'],
    ['de', 'Dieses Stockwerk gibt es nicht, oder du darfst es nicht sehen.'],
  ])('says so for an unknown id (%s), with the other floors to choose', (language, sentence) => {
    const { tab, state } = open(['up', 'down'], ['gone'], { language });
    expect(cardOf(tab)).toBeNull();
    expect(tab.node.querySelector('.box p').textContent).toBe(sentence);
    expect(linksOf(tab).map((link) => link.getAttribute('href'))).toEqual([
      '/silly_walks/plan/up',
      '/silly_walks/plan/down',
    ]);
    expect(tab.node.querySelector('[aria-current]')).toBeNull();
    expect(state.connection.live).toEqual([]);
  });

  it('offers the only floor to somebody who named another', () => {
    const { tab } = open(['up'], ['gone']);
    expect(linksOf(tab)).toHaveLength(1);
    expect(cardOf(tab)).toBeNull();
  });
});

describe('the choice of floors', () => {
  it('is a group of links, the open one with aria-current, for two to five floors', () => {
    const { tab } = open(['a', 'b', 'c'], ['b']);
    const links = linksOf(tab);
    expect(links.map((link) => link.textContent)).toEqual(['a', 'b', 'c']);
    expect(links.map((link) => link.getAttribute('aria-current'))).toEqual([null, 'page', null]);
    expect(tab.node.querySelector('select')).toBeNull();
    expect(tab.node.querySelector('.floors').getAttribute('aria-label')).toBe('Floor');
  });

  it('is a select with a name for more than five, and choosing clicks a link', () => {
    const { tab } = open(['a', 'b', 'c', 'd', 'e', 'f'], ['c']);
    const select = tab.node.querySelector('select');
    expect(tab.node.querySelector('.choice')).toBeNull();
    expect(select.value).toBe('c');
    const label = tab.node.querySelector('label');
    expect(label.textContent).toBe('Floor');
    expect(label.htmlFor).toBe(select.id);
    expect(label.compareDocumentPosition(select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const clicked = [];
    tab.node.addEventListener('click', (event) => {
      event.preventDefault();
      clicked.push(event.target.getAttribute('href'));
    });
    select.value = 'e';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(clicked).toEqual(['/silly_walks/plan/e']);
  });

  it('is named in German', () => {
    const { tab } = open(['a', 'b'], [], { language: 'de' });
    expect(tab.node.querySelector('.floors').getAttribute('aria-label')).toBe('Stockwerk');
  });

  it('follows the prefix of the page', () => {
    const { tab, hass } = open(['a', 'b']);
    tab.update({ hass, overview: message({ floors: floors('a', 'b') }), path: [], prefix: '/elsewhere' });
    expect(linksOf(tab)[1].getAttribute('href')).toBe('/elsewhere/plan/b');
  });
});

describe('beside the plan', () => {
  it('puts the choice of floors in the slot of the card with two floors', () => {
    const { tab } = open(['up', 'down']);
    const chooser = tab.node.querySelector('.floors');
    expect(chooser.parentNode).toBe(cardOf(tab));
    expect(chooser.getAttribute('slot')).toBe('floors');
  });

  it('has none with one floor, and above the sentence for an unknown floor', () => {
    expect(open(['up']).tab.node.querySelector('.floors')).toBeNull();
    const { tab } = open(['up', 'down'], ['gone']);
    const chooser = tab.node.querySelector('.floors');
    expect(chooser.parentNode).toBe(tab.node);
    expect(chooser.nextElementSibling.classList.contains('box')).toBe(true);
  });

  it('lists the rooms with their words and the address of their pages', () => {
    const list = [floor('flat', { rooms: [room('study', true), room('hall', false), room('loft', null)] })];
    const { tab } = open(['flat']);
    const { hass } = { hass: cardOf(tab).hass };
    tab.update({ hass, overview: message({ floors: list }), path: [], narrow: false, prefix: '/silly_walks' });
    const section = cardOf(tab).querySelector('section[slot="rooms"]');
    expect(section.querySelector('h2').textContent).toBe('Rooms');
    const rows = [...section.querySelectorAll('a.row')];
    expect(rows.map((row) => row.querySelector('.text').textContent)).toEqual(['Study', 'Hall', 'Loft']);
    expect(rows.map((row) => row.querySelector('.small').textContent)).toEqual(['Occupied', 'Empty', 'Unknown']);
    expect(rows.map((row) => row.getAttribute('href'))).toEqual([
      '/silly_walks/today/study',
      '/silly_walks/today/hall',
      '/silly_walks/today/loft',
    ]);
  });

  it('says Asleep for a room where somebody sleeps, never Unknown', () => {
    for (const [language, word] of [
      ['en', 'Asleep'],
      ['de', 'Schläft'],
    ]) {
      const { tab, hass } = open(['flat'], [], { language });
      const list = [floor('flat', { rooms: [room('study', true, { asleep: true }), room('hall', null, { asleep: true })] })];
      tab.update({ hass, overview: message({ floors: list }), path: [], narrow: false, prefix: '/silly_walks' });
      const words = [...tab.node.querySelectorAll('section[slot="rooms"] .small')].map((n) => n.textContent);
      expect(words).toEqual([word, word]);
      document.body.replaceChildren();
    }
  });

  it('says it in German', () => {
    const { tab, state } = open(['flat'], [], { language: 'de' });
    state.list = [floor('flat', { rooms: [room('study', true), room('hall', false), room('loft', null)] })];
    const { hass } = { hass: cardOf(tab).hass };
    tab.update({ hass, overview: message({ floors: state.list }), path: [], narrow: false, prefix: '/silly_walks' });
    const section = cardOf(tab).querySelector('section[slot="rooms"]');
    expect(section.querySelector('h2').textContent).toBe('Räume');
    expect([...section.querySelectorAll('.small')].map((node) => node.textContent)).toEqual([
      'Belegt',
      'Leer',
      'Unbekannt',
    ]);
  });

  it('has no list without rooms, and only unknown rooms without a sensor', () => {
    const { tab, hass } = open(['flat']);
    const update = (list) =>
      tab.update({ hass, overview: message({ floors: list }), path: [], narrow: false, prefix: '/silly_walks' });
    update([floor('flat', { rooms: [] })]);
    expect(tab.node.querySelector('section[slot="rooms"]')).toBeNull();
    update([floor('flat', { rooms: [room('study', null, { sensors: [] })], sensors: [] })]);
    const words = [...tab.node.querySelectorAll('section[slot="rooms"] .small')].map((n) => n.textContent);
    expect(words).toEqual(['Unknown']);
  });

  it('changes the word and keeps the nodes for a new message', () => {
    const { tab, hass } = open(['flat']);
    const update = (occupied) =>
      tab.update({
        hass,
        overview: message({ floors: [floor('flat', { rooms: [room('study', occupied)] })] }),
        path: [],
        narrow: false,
        prefix: '/silly_walks',
      });
    update(false);
    const row = tab.node.querySelector('a.row');
    expect(row.querySelector('.small').textContent).toBe('Empty');
    update(true);
    expect(tab.node.querySelector('a.row')).toBe(row);
    expect(row.querySelector('.small').textContent).toBe('Occupied');
  });

  it('sets beside on the card while the page is not narrow', () => {
    const { tab, hass, state } = open(['flat']);
    const update = (narrow) =>
      tab.update({ hass, overview: message({ floors: state.list }), path: [], narrow, prefix: '/silly_walks' });
    update(false);
    expect(cardOf(tab).hasAttribute('beside')).toBe(true);
    update(true);
    expect(cardOf(tab).hasAttribute('beside')).toBe(false);
  });
});

describe('changing the floor', () => {
  it('keeps the element, has one open subscription and keeps the chosen view', async () => {
    const { tab, state, push } = open(['up', 'down']);
    const card = cardOf(tab);
    card._view = 'heat';
    await flush();
    push({ path: ['down'] });
    expect(cardOf(tab)).toBe(card);
    expect(card._config.floor).toBe('down');
    expect(card._view).toBe('heat');
    await flush();
    expect(state.connection.live).toEqual(['up', 'down']);
    expect(state.connection.open).toBe(1);
  });

  it('keeps the links, so the focus stays', () => {
    const { tab, push } = open(['up', 'down']);
    const before = linksOf(tab);
    push({ path: ['down'] });
    expect(linksOf(tab)).toEqual(before);
    expect(before.map((link) => link.getAttribute('aria-current'))).toEqual([null, 'page']);
  });

  it('does not set the config again for a new message', () => {
    const { tab, state, push } = open(['up', 'down']);
    push({ list: floors('up', 'down') });
    expect(state.connection.live).toEqual(['up']);
    expect(cardOf(tab)).not.toBeNull();
  });

  it('renames a floor in its link when a new message says so', async () => {
    const { tab, state, push } = open(['up', 'down']);
    const link = linksOf(tab)[0];
    const list = floors('up', 'down');
    list[0].name = 'Attic';
    push({ list });
    await flush();
    expect(linksOf(tab)[0]).toBe(link);
    expect(link.textContent).toBe('Attic');
    expect(state.connection.open).toBe(1);
  });

  it('goes on with the element after an unknown floor', async () => {
    const { tab, state, push } = open(['up', 'down']);
    const card = cardOf(tab);
    await flush();
    push({ path: ['gone'] });
    await flush();
    expect(state.connection.open).toBe(0);
    push({ path: ['up'] });
    await flush();
    expect(cardOf(tab)).toBe(card);
    expect(state.connection.open).toBe(1);
  });
});

describe('leaving the tab', () => {
  it('takes the card out of the document and ends its subscription', async () => {
    const { tab, state } = open(['up', 'down']);
    const card = cardOf(tab);
    await flush();
    expect(state.connection.open).toBe(1);
    tab.stop();
    expect(card.isConnected).toBe(false);
    await flush();
    expect(state.connection.open).toBe(0);
  });
});

describe('in the page', () => {
  it('shows the floor of the address and stops the card when the tab is left', async () => {
    const connection = connectionOf(message({ floors: floors('up', 'down') }));
    const page = document.createElement(PAGE_TAG);
    page.route = { prefix: '/silly_walks', path: '/plan/down' };
    page.hass = hassOf(connection);
    document.body.appendChild(page);
    const card = page.shadowRoot.querySelector('#panel silly-walks-card');
    expect(card._config.floor).toBe('down');
    expect(page.shadowRoot.querySelector('.floors a[aria-current="page"]').getAttribute('href')).toBe(
      '/silly_walks/plan/down',
    );
    await flush();
    expect(connection.open).toBe(1);
    page.route = { prefix: '/silly_walks', path: '/today' };
    expect(page.shadowRoot.querySelector('silly-walks-card')).toBeNull();
    await flush();
    expect(connection.open).toBe(0);
  });
});
