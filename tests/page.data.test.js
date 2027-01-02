// @vitest-environment jsdom
// The data of the page (issue #159): the subscription to silly_walks/overview,
// loading, errors, old data, a floor that is reloaded, no floor, another
// version, the layout of Today and the number on its tab.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLAT, fakeConnection, floor, message, repair, room, sensor } from './page.data.js';

let PAGE_TAG;
let SECTIONS;
let data;
let cardTexts;

beforeAll(async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  ({ PAGE_TAG } = await import('../custom_components/silly_walks/frontend/silly-walks-page.js'));
  ({ SECTIONS } = await import('../custom_components/silly_walks/frontend/page/today.js'));
  data = await import('../custom_components/silly_walks/frontend/page/data.js');
  ({ TEXTS: cardTexts } = await import('../custom_components/silly_walks/frontend/texts.js'));
});

function hassOf({ connection, language = 'en', admin = true, connected = true } = {}) {
  return {
    connection,
    connected,
    language,
    locale: { language, time_format: '24' },
    user: { is_admin: admin },
    themes: { darkMode: false },
    dockedSidebar: 'docked',
    states: {},
  };
}

function mount({ connection = fakeConnection(FLAT), narrow = false, path = '', ...options } = {}) {
  const page = document.createElement(PAGE_TAG);
  page.narrow = narrow;
  page.route = { prefix: '/silly_walks', path };
  page.hass = hassOf({ connection, ...options });
  document.body.appendChild(page);
  return { page, connection };
}

const $ = (page, selector) => page.shadowRoot.querySelector(selector);
const $$ = (page, selector) => [...page.shadowRoot.querySelectorAll(selector)];
const headline = (page) => $(page, '.status strong')?.textContent;
// The plain line; the expression beside it has a test of its own.
const second = (page) => $(page, '.status p > span:first-child')?.textContent;
const todayLink = (page) => $(page, '#tab-today');
const tabIds = (page) => $$(page, '[role="tab"]').map((link) => link.id.slice(4));
const flush = () => vi.advanceTimersByTimeAsync(0);

/** Watches a part of the shadow root; `added()` are the nodes put in since. */
function watch(node) {
  const records = [];
  const observer = new MutationObserver((list) => records.push(...list));
  observer.observe(node, { subtree: true, childList: true, characterData: true, attributes: true });
  return {
    all() {
      records.push(...observer.takeRecords());
      return records;
    },
    added() {
      return this.all().flatMap((record) => [...record.addedNodes]);
    },
    stop: () => observer.disconnect(),
  };
}

const restores = [];

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2027, 0, 1, 14, 2, 0) });
});

afterEach(() => {
  document.body.replaceChildren();
  while (restores.length) restores.pop()();
  vi.useRealTimers();
});

describe('holdFloors', () => {
  const loaded = floor('a', { rooms: [room('study', true)] });
  const reloading = floor('a', { loaded: false });

  it('keeps the last picture of a floor that is reloaded, for 10 s', () => {
    const shown = new Map([['a', loaded]]);
    const first = data.holdFloors([reloading], shown, new Map(), 1000);
    expect(first.floors).toEqual([loaded]);
    expect(first.held).toEqual(new Map([['a', 1000]]));
    const later = data.holdFloors([reloading], new Map([['a', loaded]]), first.held, 1000 + 9999);
    expect(later.floors).toEqual([loaded]);
    const gone = data.holdFloors([reloading], new Map([['a', loaded]]), first.held, 1000 + data.RELOAD_HOLD_MS);
    expect(gone.floors).toEqual([reloading]);
    expect(gone.held.size).toBe(0);
  });

  it('shows a floor as it is that was not loaded before', () => {
    expect(data.holdFloors([reloading], new Map(), new Map(), 0).floors).toEqual([reloading]);
    expect(data.holdFloors([reloading], new Map([['a', reloading]]), new Map(), 0).floors).toEqual([reloading]);
  });
});

describe('the subscription', () => {
  it('asks for the overview once, in the document and with hass', async () => {
    const connection = fakeConnection('wait');
    const page = document.createElement(PAGE_TAG);
    page.hass = hassOf({ connection });
    expect(connection.subscribed).toBe(0);
    document.body.appendChild(page);
    page.hass = hassOf({ connection });
    page.narrow = true;
    await flush();
    expect(connection.subscribed).toBe(1);
    expect(connection.payload).toEqual({ type: 'silly_walks/overview' });
  });

  it('taken out and put back: one open subscription, not two', async () => {
    const { page, connection } = mount();
    await flush();
    expect(connection.open).toBe(1);
    page.remove();
    await flush();
    expect(connection.open).toBe(0);
    document.body.appendChild(page);
    await flush();
    expect(connection.open).toBe(1);
    expect(connection.subscribed).toBe(2);
    expect(headline(page)).toBe('No room occupied');
  });

  it('put back before the answer came: still only one', async () => {
    const { page, connection } = mount();
    page.remove();
    document.body.appendChild(page);
    await flush();
    expect(connection.open).toBe(1);
  });

  it('after an error asks again in 5 s, and once', async () => {
    const connection = fakeConnection('fail');
    mount({ connection });
    await flush();
    expect(connection.subscribed).toBe(1);
    await vi.advanceTimersByTimeAsync(data.RETRY_MS - 1);
    expect(connection.subscribed).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(connection.subscribed).toBe(2);
    await vi.advanceTimersByTimeAsync(data.RETRY_MS);
    expect(connection.subscribed).toBe(3);
  });

  it('asks no more once it left the document', async () => {
    const connection = fakeConnection('fail');
    const { page } = mount({ connection });
    await flush();
    page.remove();
    await vi.advanceTimersByTimeAsync(3 * data.RETRY_MS);
    expect(connection.subscribed).toBe(1);
  });
});

describe('before the first message', () => {
  it('shows nothing for 1 s, then quiet shapes read as Loading', async () => {
    const { page } = mount({ connection: fakeConnection('wait') });
    await vi.advanceTimersByTimeAsync(999);
    expect($(page, '#panel').children.length).toBe(1);
    expect($(page, '.shapes')).toBeNull();
    expect($(page, '.status')).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect($$(page, '.shapes .loading')).toHaveLength(2);
    expect($(page, '.shapes .sr-only').textContent).toBe('Loading');
  });

  it('in German', async () => {
    const { page } = mount({ connection: fakeConnection('wait'), language: 'de' });
    await vi.advanceTimersByTimeAsync(1000);
    expect($(page, '.shapes .sr-only').textContent).toBe('Wird geladen');
  });

  it('an error: the box with Try again, which asks at once', async () => {
    const connection = fakeConnection('fail');
    const { page } = mount({ connection });
    await flush();
    const box = $(page, '.box.problem');
    expect(box.querySelector('.mark.problem svg')).not.toBeNull();
    expect(box.querySelector('strong').textContent).toBe('The floors could not be loaded.');
    expect(box.querySelector('.small').textContent).toBe('Home Assistant does not answer.');
    const button = box.querySelector('button');
    expect(button.textContent).toBe('Try again');
    connection.answer = FLAT;
    button.click();
    await flush();
    expect(connection.subscribed).toBe(2);
    expect($(page, '.box.problem')).toBeNull();
    expect(headline(page)).toBe('No room occupied');
    // The retry that was due does not ask a second time.
    await vi.advanceTimersByTimeAsync(data.RETRY_MS);
    expect(connection.subscribed).toBe(2);
  });

  it('an error in German', async () => {
    const { page } = mount({ connection: fakeConnection('fail'), language: 'de' });
    await flush();
    expect($(page, '.box.problem strong').textContent).toBe('Die Stockwerke konnten nicht geladen werden.');
    expect($(page, '.box.problem .small').textContent).toBe('Home Assistant antwortet nicht.');
    expect($(page, '.box.problem button').textContent).toBe('Nochmals');
  });
});

describe('no floor', () => {
  const NONE = message();

  it('for an admin: one sentence and the way to add one', () => {
    const { page } = mount({ connection: fakeConnection(NONE) });
    expect($(page, '.empty svg.logo')).not.toBeNull();
    expect($(page, '.empty p').textContent).toBe('There is no floor yet.');
    const link = $(page, '.empty a.button.main');
    expect(link.hidden).toBe(false);
    expect(link.textContent).toBe('Add a floor');
    expect(link.getAttribute('href')).toBe('/config/integrations/integration/silly_walks');
    expect(tabIds(page)).toEqual(['today', 'setup']);
  });

  it('for somebody else: another sentence, no button', () => {
    const { page } = mount({ connection: fakeConnection(NONE), admin: false });
    expect($(page, '.empty p').textContent).toBe('There is no floor you may see.');
    expect($(page, '.empty a').hidden).toBe(true);
    expect(tabIds(page)).toEqual(['today']);
  });

  it('in German', () => {
    const admin = mount({ connection: fakeConnection(NONE), language: 'de' }).page;
    expect($(admin, '.empty p').textContent).toBe('Es gibt noch kein Stockwerk.');
    expect($(admin, '.empty a').textContent).toBe('Stockwerk hinzufügen');
    const user = mount({ connection: fakeConnection(NONE), language: 'de', admin: false }).page;
    expect($(user, '.empty p').textContent).toBe('Es gibt kein Stockwerk, das du sehen darfst.');
  });

  it('shows the tab Plan as soon as there is a floor', () => {
    const { page, connection } = mount({ connection: fakeConnection(NONE) });
    connection.send(FLAT);
    expect(tabIds(page)).toEqual(['today', 'plan', 'setup']);
  });
});

describe('a user who is switched off (ADR-0015)', () => {
  const DENIED = { ...message(), denied: true };

  it('gets the logo and one sentence instead of Today, and no other tab', () => {
    const { page } = mount({ connection: fakeConnection(DENIED), admin: false });
    expect($(page, '.empty svg.logo')).not.toBeNull();
    expect($(page, '.empty p').textContent).toBe('You may not see this page.');
    expect($(page, '.empty a')).toBeNull();
    expect(tabIds(page)).toEqual(['today']);
  });

  it('speaks German', () => {
    const { page } = mount({ connection: fakeConnection(DENIED), admin: false, language: 'de' });
    expect($(page, '.empty p').textContent).toBe('Diese Seite darfst du nicht sehen.');
  });

  it('shows no Plan, People or Setup, whatever else the message holds', () => {
    const { page } = mount({ connection: fakeConnection({ ...FLAT, denied: true }) });
    expect($(page, '.empty p').textContent).toBe('You may not see this page.');
    expect(tabIds(page)).toEqual(['today']);
  });

  it('is the page as before, without a reload, when the user is switched on again', () => {
    const { page, connection } = mount({ connection: fakeConnection(DENIED), admin: false });
    const tabNode = $(page, '#panel');
    connection.send({ ...FLAT, denied: false });
    expect($(page, '.empty')).toBeNull();
    expect(tabIds(page)).toEqual(['today', 'plan']);
    expect($(page, '#panel')).toBe(tabNode);
    connection.send({ ...FLAT, denied: true });
    expect($(page, '.empty p').textContent).toBe('You may not see this page.');
    expect(tabIds(page)).toEqual(['today']);
  });
});

describe('another version', () => {
  it('shows the sentences of the card and nothing else below the header', () => {
    const { page, connection } = mount({ connection: fakeConnection(message({ ...FLAT, version: '0.0.1' })) });
    expect($(page, '#panel').textContent).toBe(cardTexts.en.version);
    expect($(page, '.status')).toBeNull();
    connection.send(FLAT);
    expect(headline(page)).toBe('No room occupied');
    expect($$(page, '[role="tabpanel"]')).toHaveLength(1);
    expect($(page, '#panel').textContent).not.toContain(cardTexts.en.version);
  });

  it('in German', () => {
    const { page } = mount({ connection: fakeConnection(message({ version: '0.0.1' })), language: 'de' });
    expect($(page, '#panel').textContent).toBe(cardTexts.de.version);
  });
});

describe('a floor that is reloaded', () => {
  const SEEN = message({ floors: [floor('flat', { rooms: [room('study', true), room('bedroom', false)] })] });
  const RELOADING = message({ floors: [floor('flat', { loaded: false })] });

  it('keeps its picture at 9 s and is not loaded after 10 s', async () => {
    const { page, connection } = mount({ connection: fakeConnection(SEEN) });
    connection.send(RELOADING);
    await vi.advanceTimersByTimeAsync(9000);
    expect(headline(page)).toBe('1 of 2 rooms occupied');
    expect(second(page)).toBe('All sensors report');
    expect($(page, '.count').hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(headline(page)).toBe('Nothing is known right now');
    expect(second(page)).toBe('One thing needs you');
    expect($(page, '.count').textContent).toBe('1');
  });

  it('back after 2 s: nothing was drawn in between', async () => {
    const { page, connection } = mount({ connection: fakeConnection(SEEN) });
    const changes = watch(page.shadowRoot);
    connection.send(RELOADING);
    await vi.advanceTimersByTimeAsync(2000);
    connection.send(SEEN);
    await vi.advanceTimersByTimeAsync(20000);
    expect(changes.all()).toEqual([]);
    changes.stop();
  });
});

describe('a lost connection', () => {
  it('keeps the picture; after 10 s the line says since when, the next message ends it', async () => {
    const { page, connection } = mount();
    await vi.advanceTimersByTimeAsync(60000); // lost at 14:03
    page.hass = hassOf({ connection, connected: false });
    await vi.advanceTimersByTimeAsync(9999);
    expect(headline(page)).toBe('No room occupied');
    expect($(page, '.status').className).toBe('status wide ok');
    await vi.advanceTimersByTimeAsync(1);
    expect(headline(page)).toBe('No data since 14:03');
    expect(second(page)).toBe('What you see is from then.');
    expect($(page, '.status').className).toBe('status wide');
    expect($(page, '.status .mark').className).toBe('mark unknown');
    page.hass = hassOf({ connection });
    expect(headline(page)).toBe('No data since 14:03');
    connection.send(FLAT);
    expect(headline(page)).toBe('No room occupied');
  });

  it('in German', async () => {
    const { page, connection } = mount({ language: 'de' });
    page.hass = hassOf({ connection, connected: false, language: 'de' });
    await vi.advanceTimersByTimeAsync(10000);
    expect(headline(page)).toBe('Keine Daten seit 14:02');
    expect(second(page)).toBe('Was du siehst, ist von dann.');
  });

  it('a subscription that fails after there was data keeps the picture too', async () => {
    const { page, connection } = mount();
    page.remove();
    connection.answer = 'fail';
    document.body.appendChild(page);
    await flush();
    expect(headline(page)).toBe('No room occupied');
    expect($(page, '.box.problem')).toBeNull();
    await vi.advanceTimersByTimeAsync(10000);
    expect(headline(page)).toBe('No data since 14:02');
    connection.answer = FLAT;
    await vi.advanceTimersByTimeAsync(data.RETRY_MS);
    expect(headline(page)).toBe('No room occupied');
  });

  it('shows the old-data note on a room page after 10 s and clears it on the next message', async () => {
    const { page, connection } = mount({ path: '/today/study' });
    await vi.advanceTimersByTimeAsync(60000); // lost at 14:03
    page.hass = hassOf({ connection, connected: false });
    await vi.advanceTimersByTimeAsync(9999);
    expect($$(page, 'section.status')).toHaveLength(1);
    expect([...$$(page, 'section.status strong')].at(-1).textContent).toBe('Empty');
    await vi.advanceTimersByTimeAsync(1);
    expect($(page, 'section.status strong').textContent).toBe('No data since 14:03');
    expect($(page, 'section.status p').textContent).toBe('What you see is from then.');
    expect([...$$(page, 'section.status strong')].at(-1).textContent).toBe('Empty');
    connection.send(FLAT);
    expect($$(page, 'section.status')).toHaveLength(1);
    expect([...$$(page, 'section.status strong')].at(-1).textContent).toBe('Empty');
  });

  it('still announces the loss after stop() and a new connect()', async () => {
    const onChange = vi.fn();
    const overview = data.createOverview(onChange);
    const connection = fakeConnection(FLAT);
    overview.connect(hassOf({ connection }));
    await flush();
    const offline = hassOf({ connection, connected: false });
    overview.connect(offline);
    await vi.advanceTimersByTimeAsync(4000);
    overview.stop();
    connection.answer = 'wait';
    overview.connect(offline);
    await flush();
    onChange.mockClear();
    await vi.advanceTimersByTimeAsync(data.RELOAD_HOLD_MS - 4000);
    expect(onChange).toHaveBeenCalled();
    expect(overview.snapshot().since).not.toBeNull();
    overview.stop();
  });

  it('clears the lost timer on stop() and does not call onChange', async () => {
    const onChange = vi.fn();
    const overview = data.createOverview(onChange);
    const connection = fakeConnection(FLAT);
    overview.connect(hassOf({ connection }));
    await flush();
    expect(onChange).toHaveBeenCalledTimes(1);
    onChange.mockClear();

    overview.connect(hassOf({ connection, connected: false }));
    expect(vi.getTimerCount()).toBe(1);

    overview.stop();
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(data.RELOAD_HOLD_MS * 2);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('clears both retry and lost timers on stop() after a failed resubscription', async () => {
    const onChange = vi.fn();
    const overview = data.createOverview(onChange);
    const connection = fakeConnection(FLAT);
    overview.connect(hassOf({ connection }));
    await flush();
    overview.stop();

    connection.answer = 'fail';
    overview.connect(hassOf({ connection }));
    await flush();
    onChange.mockClear();
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    overview.stop();
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(Math.max(data.RELOAD_HOLD_MS, data.RETRY_MS) * 2);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('the layout of Today', () => {
  /** Makes a section of SECTIONS visible with a node to find. */
  function show(id) {
    const section = SECTIONS.find((candidate) => candidate.id === id);
    const { visible, create } = section;
    section.visible = () => true;
    section.create = () => {
      const node = document.createElement('section');
      node.className = `box shown-${id}`;
      return { node, update: () => {}, stop: () => {} };
    };
    restores.push(() => Object.assign(section, { visible, create }));
  }

  it('has the status, needs, the household and the rooms in this order, with no column', () => {
    expect(SECTIONS.map((section) => section.id)).toEqual(['status', 'needs', 'household', 'house']);
    for (const section of SECTIONS) expect(section.place).toBeUndefined();
  });

  it('is one column: each section over the whole width, with Needs you', () => {
    show('needs');
    show('house');
    const { page } = mount();
    const content = $(page, '#panel');
    expect([...content.children].map((node) => node.className)).toEqual([
      'status wide ok',
      'box shown-needs',
      'box shown-house',
    ]);
  });

  it('is one column without Needs you', () => {
    show('house');
    const { page } = mount();
    const content = $(page, '#panel');
    expect([...content.children].map((node) => node.className)).toEqual(['status wide ok', 'box shown-house']);
  });

  it('really makes each real section wide', () => {
    const { page } = mount();
    expect($$(page, '#panel > *').every((node) => node.classList.contains('wide'))).toBe(true);
  });

  it('narrow: one below the other in the order of SECTIONS', () => {
    show('needs');
    show('house');
    const { page } = mount({ narrow: true });
    expect($(page, '.narrow > .frame')).not.toBeNull();
    const order = $$(page, '#panel section').map((node) => node.className.split(' ').pop());
    expect(order).toEqual(['ok', 'shown-needs', 'shown-house']);
  });
});

describe('the number on Today', () => {
  const quiet = [floor('flat', { rooms: [room('study', false)] })];
  const ONE = message({ floors: quiet, repairs: [repair('flat')] });
  const THREE = message({
    floors: [floor('flat', { rooms: [room('study', false)], sensors: [sensor('a', 1), sensor('b', 2)] })],
    repairs: [repair('flat')],
  });

  it('is none at 0, then 1 and 3, without new nodes and without losing the focus', () => {
    const { page, connection } = mount();
    const link = todayLink(page);
    const mark = link.querySelector('.count');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(mark.hidden).toBe(true);
    expect(link.hasAttribute('aria-label')).toBe(false);
    link.focus();
    const changes = watch(page.shadowRoot);

    connection.send(ONE);
    expect(mark.hidden).toBe(false);
    expect(mark.textContent).toBe('1');
    expect(link.getAttribute('aria-label')).toBe('Today, 1 thing needs you');

    connection.send(THREE);
    expect(mark.textContent).toBe('3');
    expect(link.getAttribute('aria-label')).toBe('Today, 3 things need you');

    connection.send(FLAT);
    expect(mark.hidden).toBe(true);
    expect(link.hasAttribute('aria-label')).toBe(false);

    connection.send(THREE);
    expect(todayLink(page)).toBe(link);
    expect(page.shadowRoot.activeElement).toBe(link);
    expect(changes.added().filter((node) => node.nodeType === 1 && link.contains(node))).toEqual([]);
    expect($$(page, '#tab-today .count')).toHaveLength(1);
    changes.stop();
  });

  it('is named in German', () => {
    const twice = message({ floors: quiet, repairs: [repair('flat'), repair('flat')] });
    const { page } = mount({ connection: fakeConnection(twice), language: 'de' });
    expect(todayLink(page).getAttribute('aria-label')).toBe('Heute, 2 Punkte brauchen dich');
    page.hass = hassOf({ connection: fakeConnection(twice), language: 'en' });
    expect(todayLink(page).getAttribute('aria-label')).toBe('Today, 2 things need you');
  });
});

describe('many messages', () => {
  it('100 messages with other states add no node', () => {
    // The same things need somebody in each state, so the rows stay; what
    // changes are the rooms and the second line of the status.
    const needy = { repairs: [repair('flat', 'error')] };
    const states = [
      message({ floors: [floor('flat', { rooms: [room('study', false), room('bedroom', false)], sensors: [sensor('s', 4), sensor('t')] })], ...needy }),
      message({ floors: [floor('flat', { rooms: [room('study', true), room('bedroom', null)], sensors: [sensor('s', 4), sensor('t')] })], ...needy }),
      message({ floors: [floor('flat', { rooms: [room('study', null), room('bedroom', null)], sensors: [sensor('s', 4), sensor('t')] })], ...needy }),
      message({ floors: [floor('flat', { occupied: true, rooms: [room('study', false), room('bedroom', false)], sensors: [sensor('s', 4), sensor('t')] })], ...needy }),
    ];
    const { page, connection } = mount();
    for (const state of states) connection.send(state);
    const before = $$(page, '*');
    const changes = watch(page.shadowRoot);
    for (let i = 0; i < 100; i += 1) connection.send(states[i % states.length]);
    expect(changes.added().filter((node) => node.nodeType === 1)).toEqual([]);
    expect($$(page, '*')).toEqual(before);
    changes.stop();
  });
});
