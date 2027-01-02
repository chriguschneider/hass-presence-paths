// @vitest-environment jsdom
// Setup > Rooms (ADR-0015): the list of areas grouped by floor, and the page of
// one area with its two switches and its signals. Invented areas only.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { floor, message, room, sensor } from './page.data.js';

let setup;
let roomsModule;
let today;

beforeAll(async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  setup = await import('../custom_components/silly_walks/frontend/page/setup.js');
  roomsModule = await import('../custom_components/silly_walks/frontend/page/setup-rooms.js');
  today = await import('../custom_components/silly_walks/frontend/page/today.js');
});

afterEach(() => {
  document.body.replaceChildren();
});

const AREAS = {
  floors: [
    {
      id: 'up',
      name: 'Upstairs',
      level: 1,
      has_plan: true,
      hidden: false,
      areas: [
        { id: 'study', name: 'Study <b>', hidden: false, outdoors: false, saved: true },
        { id: 'nook', name: 'Nook', hidden: false, outdoors: false, saved: false },
        { id: 'attic', name: 'Attic', hidden: true, outdoors: false, saved: false },
      ],
    },
    { id: 'cellar', name: 'Cellar', level: null, has_plan: true, hidden: false, areas: [] },
  ],
  other: [
    { id: 'garden', name: 'Garden', hidden: false, outdoors: true, saved: true },
    { id: 'shed', name: 'Shed', hidden: false, outdoors: false, saved: false },
  ],
};

const signal = (id, extra = {}) => ({ entity_id: id, role: 'present', minutes: 5, min_minutes: 0, detector: true, ...extra });

const OVERVIEW = message({
  floors: [
    floor('flat', {
      rooms: [
        room('study', false, { area: 'study', icon: 'mdi:desk', sensors: ['flat_1'], signals: [] }),
        room('nook', false, { area: 'nook', sensors: [], signals: [signal('binary_sensor.a'), signal('binary_sensor.b')] }),
        room('garden', false, {
          area: 'garden',
          sensors: [],
          signals: [signal('light.lamp', { detector: false, domain: 'light' })],
        }),
      ],
      sensors: [sensor('flat_1')],
    }),
  ],
});

function wsOf(extra = {}, areas = AREAS) {
  const calls = [];
  const callWS = vi.fn((msg) => {
    calls.push(msg);
    if (extra[msg.type]) return extra[msg.type](msg);
    if (msg.type === 'silly_walks/areas') return Promise.resolve(areas);
    if (msg.type === 'silly_walks/room') return Promise.resolve({ drawn: false, signals: [signal('binary_sensor.desk')], candidates: [] });
    return Promise.resolve({});
  });
  callWS.calls = calls;
  return callWS;
}

function hassOf({ language = 'en', admin = true, callWS = wsOf() } = {}) {
  return {
    language,
    locale: { language },
    user: { is_admin: admin },
    states: { 'binary_sensor.desk': { state: 'on', attributes: { friendly_name: 'Desk' } } },
    panels: { silly_walks: { require_admin: true, show_in_sidebar: true } },
    callWS,
  };
}

const flush = async () => {
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const contextOf = (hass, path, overview = OVERVIEW) => ({ hass, overview, data: null, path, narrow: false, prefix: '/silly_walks' });

async function open(hass, path) {
  const tab = setup.create();
  document.body.appendChild(tab.node);
  tab.update(contextOf(hass, path));
  await flush();
  return tab;
}

const toggle = (input, value) => {
  input.checked = value;
  input.dispatchEvent(new Event('change'));
};
const boxes = (tab) => [...tab.node.querySelectorAll('section.box')];
const titles = (tab) => boxes(tab).map((box) => box.querySelector('h3')?.textContent ?? '');
const rowOf = (tab, id) => tab.node.querySelector(`a.row[href="/silly_walks/setup/rooms/${id}"]`);
const small = (row) => row.querySelector('.small').textContent;

describe('the list of rooms', () => {
  it('has a box per floor, then those without a floor, then not shown', async () => {
    const tab = await open(hassOf(), ['rooms']);
    expect(tab.node.querySelector('h2').textContent).toBe('Rooms');
    expect(tab.node.querySelector('.way-back a').getAttribute('href')).toBe('/silly_walks/setup');
    // The floor without visible areas has no box; the cards with switches are no boxes of the list.
    expect(titles(tab)).toEqual(['Upstairs', 'Areas without a floor', 'Not shown', '']);
    const rows = [...boxes(tab)[0].querySelectorAll('a.row')];
    expect(rows.map((row) => row.querySelector('strong').textContent)).toEqual(['Study <b>', 'Nook']);
    expect(tab.node.querySelector('b')).toBeNull();
    expect(rows[0].querySelector('.round')).not.toBeNull();
    expect(rows[0].querySelector('.arrow')).not.toBeNull();
  });

  it('says what is known of each room in its second line', async () => {
    const tab = await open(hassOf(), ['rooms']);
    expect(small(rowOf(tab, 'study'))).toBe('Presence sensor');
    expect(small(rowOf(tab, 'nook'))).toBe('2 detectors');
    expect(small(rowOf(tab, 'garden'))).toBe('1 signal · outdoors');
    expect(small(rowOf(tab, 'shed'))).toBe('No signal');
    expect(small(rowOf(tab, 'attic'))).toBe('No signal');
  });

  it('puts hidden areas last and dims them', async () => {
    const tab = await open(hassOf(), ['rooms']);
    const last = boxes(tab).find((box) => box.querySelector('h3')?.textContent === 'Not shown');
    expect([...last.querySelectorAll('a.row')].map((row) => row.getAttribute('href'))).toEqual(['/silly_walks/setup/rooms/attic']);
    expect(rowOf(tab, 'attic').style.opacity).toBe('0.6');
    expect(rowOf(tab, 'study').style.opacity).toBe('');
  });

  it('speaks German', async () => {
    const tab = await open(hassOf({ language: 'de' }), ['rooms']);
    expect(tab.node.querySelector('h2').textContent).toBe('Räume');
    expect(titles(tab)).toEqual(['Upstairs', 'Bereiche ohne Stockwerk', 'Nicht angezeigt', '']);
    expect(small(rowOf(tab, 'nook'))).toBe('2 Melder');
    expect(small(rowOf(tab, 'garden'))).toBe('1 Signal · draussen');
    expect(small(rowOf(tab, 'shed'))).toBe('Kein Signal');
    expect(tab.node.textContent).toContain('Melder übernehmen');
    expect(tab.node.textContent).toContain('Bereich in Home Assistant hinzufügen');
  });

  it('has the button to take over detectors, and the link to add an area at the very end', async () => {
    const callWS = wsOf({ 'silly_walks/areas/take_detectors': () => Promise.resolve({ rooms: 3 }) });
    const tab = await open(hassOf({ callWS }), ['rooms']);
    expect(tab.node.textContent).toContain('Every room that was never set up counts its motion and presence detectors.');
    tab.node.querySelector('button').click();
    await flush();
    expect(callWS).toHaveBeenCalledWith({ type: 'silly_walks/areas/take_detectors' });
    expect(tab.node.querySelector('[role="status"]').textContent).toBe('3 rooms set up');
    const last = tab.node.lastElementChild;
    expect(last.className).toBe('button plain');
    expect(last.getAttribute('href')).toBe('/config/areas/dashboard');
    expect(last.textContent).toBe('Add an area in Home Assistant');
  });

  it('says so when Home Assistant has no area', async () => {
    const tab = await open(hassOf({ callWS: wsOf({}, { floors: [], other: [] }) }), ['rooms']);
    expect(tab.node.textContent).toContain('Home Assistant has no areas yet.');
    const de = await open(hassOf({ language: 'de', callWS: wsOf({}, { floors: [], other: [] }) }), ['rooms']);
    expect(de.node.textContent).toContain('Home Assistant hat noch keine Bereiche.');
  });

  it('asks nothing of a user who is no admin, and shows nothing', async () => {
    const callWS = wsOf();
    const tab = await open(hassOf({ admin: false, callWS }), ['rooms']);
    expect(callWS).not.toHaveBeenCalled();
    expect(tab.node.children.length).toBe(0);
  });
});

describe('the page of one area', () => {
  it('has the box On the page above the signals, and the way back to the list', async () => {
    const tab = await open(hassOf(), ['rooms', 'study']);
    expect(tab.node.querySelector('h2').textContent).toBe('Study <b>');
    expect(tab.node.querySelector('.way-back a').getAttribute('href')).toBe('/silly_walks/setup/rooms');
    const kids = [...tab.node.children].map((one) => one.className);
    expect(kids).toEqual(['wide way-back', 'box wide', 'answer wide', 'box two-thirds', 'box third', 'button plain']);
    const box = tab.node.querySelector('.box.wide');
    expect(box.querySelector('h3').textContent).toBe('On the page');
    expect(box.textContent).toContain('Not shown, it does not count');
    expect(box.textContent).toContain('Stands at the end and does not count for the floor');
    expect(tab.node.querySelector('.two-thirds h3').textContent).toBe('How do you know somebody is here?');
    const link = tab.node.lastElementChild;
    expect(link.getAttribute('href')).toBe('/config/areas/dashboard');
    expect(link.textContent).toBe('Name and symbol: change the area in Home Assistant');
  });

  it('speaks German', async () => {
    const tab = await open(hassOf({ language: 'de' }), ['rooms', 'study']);
    const box = tab.node.querySelector('.box.wide');
    expect(box.querySelector('h3').textContent).toBe('Auf der Seite');
    expect(box.textContent).toContain('Nicht angezeigt zählt er auch nicht');
    expect(box.textContent).toContain('Steht zuletzt und zählt nicht zum Stockwerk');
    expect(tab.node.lastElementChild.textContent).toBe('Name und Symbol: Bereich in Home Assistant ändern');
  });

  it('shows what is set, also for a hidden area', async () => {
    const garden = await open(hassOf(), ['rooms', 'garden']);
    const [show, out] = garden.node.querySelectorAll('.box.wide input.switch');
    expect([show.checked, out.checked]).toEqual([true, true]);
    const attic = await open(hassOf(), ['rooms', 'attic']);
    expect(attic.node.querySelector('h2').textContent).toBe('Attic');
    expect(attic.node.querySelector('.box.wide input.switch').checked).toBe(false);
  });

  it('sends the three whole lists for each switch and keeps the focus', async () => {
    const callWS = wsOf();
    const tab = await open(hassOf({ callWS }), ['rooms', 'study']);
    const [show, out] = tab.node.querySelectorAll('.box.wide input.switch');
    show.focus();
    toggle(show, false);
    expect(tab.node.querySelector('.answer').textContent).toBe('Saving');
    await flush();
    expect(callWS).toHaveBeenCalledWith({
      type: 'silly_walks/areas/save',
      hidden_floors: [],
      hidden_areas: ['attic', 'study'],
      outdoor_areas: ['garden'],
    });
    expect(tab.node.querySelector('.answer').textContent).toBe('Saved');
    expect(document.activeElement).toBe(show);
    toggle(out, true);
    await flush();
    expect(callWS).toHaveBeenCalledWith({
      type: 'silly_walks/areas/save',
      hidden_floors: [],
      hidden_areas: ['attic'],
      outdoor_areas: ['garden', 'study'],
    });
  });

  it('sends the lists of a floor that is hidden as they are', async () => {
    const areas = { ...AREAS, floors: [{ ...AREAS.floors[0], hidden: true }, AREAS.floors[1]] };
    const callWS = wsOf({}, areas);
    const tab = await open(hassOf({ callWS }), ['rooms', 'garden']);
    toggle(tab.node.querySelectorAll('.box.wide input.switch')[1], false);
    await flush();
    expect(callWS).toHaveBeenCalledWith({
      type: 'silly_walks/areas/save',
      hidden_floors: ['up'],
      hidden_areas: ['attic'],
      outdoor_areas: [],
    });
  });

  it('goes back and says why when saving fails', async () => {
    const callWS = wsOf({ 'silly_walks/areas/save': () => Promise.reject({ message: 'No way' }) });
    const tab = await open(hassOf({ callWS }), ['rooms', 'study']);
    const [, out] = tab.node.querySelectorAll('.box.wide input.switch');
    toggle(out, true);
    await flush();
    expect(out.checked).toBe(false);
    const line = tab.node.querySelector('.answer');
    expect(line.textContent).toBe('Not saved. No way');
    expect(line.className).toContain('problem');
    expect(line.getAttribute('role')).toBe('status');
  });

  it('says that Home Assistant does not answer when there is no reason', async () => {
    const callWS = wsOf({ 'silly_walks/areas/save': () => Promise.reject(new Error('')) });
    const tab = await open(hassOf({ callWS }), ['rooms', 'study']);
    toggle(tab.node.querySelector('.box.wide input.switch'), false);
    await flush();
    expect(tab.node.querySelector('.answer').textContent).toBe('Not saved. Home Assistant does not answer.');
  });

  it('keeps the signals working: it reads and saves them by the area', async () => {
    const callWS = wsOf();
    const tab = await open(hassOf({ callWS }), ['rooms', 'study']);
    expect(callWS).toHaveBeenCalledWith({ type: 'silly_walks/room', area_id: 'study' });
    expect(tab.node.querySelector('.signal strong').textContent).toBe('Desk');
    const holds = tab.node.querySelector('.signal input[value="holds"]');
    holds.checked = true;
    holds.dispatchEvent(new Event('change'));
    await flush();
    expect(callWS).toHaveBeenCalledWith({
      type: 'silly_walks/room/save',
      area_id: 'study',
      signals: [{ entity_id: 'binary_sensor.desk', role: 'holds', minutes: 5 }],
    });
    expect(tab.node.querySelector('.two-thirds .answer').textContent).toBe('Saved');
  });

  it('says so for an area that does not exist', async () => {
    const tab = await open(hassOf(), ['rooms', 'nowhere']);
    expect(tab.node.textContent).toContain('This room does not exist, or you may not see it.');
    expect(tab.node.querySelector('.box.wide h3')).toBeNull();
  });

  it('goes to the heading when opened from the list, and back to the row', async () => {
    const hass = hassOf();
    const tab = setup.create();
    document.body.appendChild(tab.node);
    tab.update(contextOf(hass, ['rooms']));
    await flush();
    tab.update(contextOf(hass, ['rooms', 'nook']));
    await flush();
    expect(document.activeElement).toBe(tab.node.querySelector('h2'));
    tab.update(contextOf(hass, ['rooms']));
    await flush();
    expect(document.activeElement).toBe(rowOf(tab, 'nook'));
  });

  it('shows the list as Home Assistant has it after coming back', async () => {
    const hass = hassOf();
    const tab = setup.create();
    document.body.appendChild(tab.node);
    tab.update(contextOf(hass, ['rooms', 'shed']));
    await flush();
    toggle(tab.node.querySelector('.box.wide input.switch'), false);
    await flush();
    tab.update(contextOf(hass, ['rooms']));
    await flush();
    expect(hass.callWS.mock.calls.filter(([msg]) => msg.type === 'silly_walks/areas').length).toBeGreaterThan(1);
  });

  it('shows nothing to a user who is no admin', async () => {
    const callWS = wsOf();
    const tab = await open(hassOf({ admin: false, callWS }), ['rooms', 'study']);
    expect(callWS).not.toHaveBeenCalled();
    expect(tab.node.children.length).toBe(0);
  });
});

describe('the setup of a room under Today', () => {
  it('stays, with the same box and the way back to the room', async () => {
    const callWS = wsOf();
    const hass = hassOf({ callWS });
    const part = today.create();
    document.body.appendChild(part.node);
    part.update({ ...contextOf(hass, ['study', 'setup']), data: { waiting: false } });
    await flush();
    const kids = [...part.node.children].map((one) => one.className);
    expect(kids).toEqual(['wide way-back', 'box wide', 'answer wide', 'box two-thirds', 'box third', 'button plain']);
    expect(part.node.querySelector('.way-back a').getAttribute('href')).toBe('/silly_walks/today/study');
    const [show] = part.node.querySelectorAll('.box.wide input.switch');
    toggle(show, false);
    await flush();
    expect(callWS).toHaveBeenCalledWith(expect.objectContaining({ type: 'silly_walks/areas/save', hidden_areas: ['attic', 'study'] }));
    part.stop?.();
  });
});

describe('detailOf', () => {
  it('prefers the sensor, then detectors, then other signals', () => {
    const texts = roomsModule.TEXTS.en;
    expect(roomsModule.detailOf({ sensors: ['a'], signals: [signal('x')] }, false, texts)).toBe('Presence sensor');
    expect(roomsModule.detailOf({ sensors: [], signals: [signal('x')] }, false, texts)).toBe('1 detector');
    expect(roomsModule.detailOf({ sensors: [], signals: [signal('l', { detector: false })] }, true, texts)).toBe('1 signal · outdoors');
    expect(roomsModule.detailOf(null, false, texts)).toBe('No signal');
  });
});

describe('two quick switches (#346)', () => {
  function held() {
    const saves = [];
    const loads = [];
    const hass = {
      callWS: vi.fn((msg) => {
        let resolve;
        const promise = new Promise((done) => {
          resolve = done;
        });
        (msg.type === roomsModule.COMMAND_SAVE ? saves : loads).push({ msg, resolve });
        return promise;
      }),
    };
    const store = roomsModule.createStore();
    store.use({ hass });
    store.data = { floors: [], other: [] };
    store.working = { floors: new Set(), areas: new Set(), outdoors: new Set() };
    return { store, saves, loads };
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const hiddenArea = (id) => ({ id, hidden: true, outdoors: false });

  it('keeps both switches when an older list answer comes late', async () => {
    const { store, saves, loads } = held();
    store.save((next) => next.areas.add('a'));
    await flush();
    saves[0].resolve({});
    await flush();
    // The list is being read again; switch B is pressed before it is back.
    expect(loads).toHaveLength(1);
    store.save((next) => next.areas.add('b'));
    await flush();
    loads[0].resolve({ floors: [], other: [hiddenArea('a')] });
    await flush();
    expect(store.working.areas.has('b')).toBe(true);
    expect(saves).toHaveLength(2);
    expect([...saves[1].msg.hidden_areas].sort()).toEqual(['a', 'b']);
    saves[1].resolve({});
    await flush();
    loads[1].resolve({ floors: [], other: [hiddenArea('a'), hiddenArea('b')] });
    await flush();
    expect([...store.working.areas].sort()).toEqual(['a', 'b']);
  });

  it('sends a press during a save afterwards, with both', async () => {
    const { store, saves } = held();
    store.save((next) => next.areas.add('a'));
    await flush();
    store.save((next) => next.outdoors.add('b'));
    await flush();
    expect(saves).toHaveLength(1);
    saves[0].resolve({});
    await flush();
    expect(saves).toHaveLength(2);
    expect(saves[1].msg.hidden_areas).toEqual(['a']);
    expect(saves[1].msg.outdoor_areas).toEqual(['b']);
  });
});
