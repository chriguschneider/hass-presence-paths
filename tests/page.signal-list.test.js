// @vitest-environment jsdom
// "Add a signal" (issue #213): a list of our own, first what is in the room, on
// request everything, with a search. Invented room, invented entities.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { create } from '../custom_components/silly_walks/frontend/page/today.js';
import { SYMBOLS, signalKind } from '../custom_components/silly_walks/frontend/page/icons.js';
import { filterCandidates, ROWS_MAX } from '../custom_components/silly_walks/frontend/page/signal-list.js';
import { floor, message, room } from './page.data.js';

const candidate = (id, extra = {}) => ({
  entity_id: id,
  role: 'present',
  minutes: 5,
  min_minutes: 0,
  detector: true,
  here: false,
  ...extra,
});

function hassOf({ language = 'en', answers = {}, states = {} } = {}) {
  const calls = [];
  return {
    language,
    locale: { language, time_format: '24' },
    user: { is_admin: true },
    states,
    calls,
    callWS: vi.fn((msg) => {
      calls.push(msg);
      const answer = answers[msg.type];
      return Promise.resolve(typeof answer === 'function' ? answer(msg) : (answer ?? {}));
    }),
  };
}

const overview = () =>
  message({ floors: [floor('flat', { rooms: [room('study', false, { area: 'study_area' })] })] });

const mounted = [];
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function open(hass) {
  const part = create();
  document.body.appendChild(part.node);
  part.update({
    hass,
    overview: overview(),
    data: { waiting: false },
    path: ['study', 'setup'],
    prefix: '/silly_walks',
    narrow: false,
  });
  mounted.push(part);
  await flush();
  return part;
}
afterEach(() => {
  while (mounted.length) mounted.pop().stop();
  document.body.replaceChildren();
});

const $ = (part, selector) => part.node.querySelector(selector);
const $$ = (part, selector) => [...part.node.querySelectorAll(selector)];
const addButton = (part) => $(part, '.signal-list').previousElementSibling;
const boxOpen = (part) => !$(part, '.signal-list').hidden;
const candidateRows = (part) => $$(part, '.candidates > .row');
const loaded = (candidates, signals = []) => ({
  'silly_walks/room': { name: 'Study', drawn: false, signals, candidates },
});
const byText = (part, text) => $$(part, 'button').find((one) => one.textContent === text);
const type = (part, value) => {
  const input = $(part, '.signal-list input');
  input.value = value;
  input.dispatchEvent(new Event('input'));
};

const states = {
  'binary_sensor.desk': { state: 'on', attributes: { friendly_name: 'Desk presence' } },
  'light.lamp': { state: 'off', attributes: { friendly_name: 'Reading <b>lamp</b>' } },
  'binary_sensor.hall': { state: 'off', attributes: { friendly_name: 'Hall motion' } },
};
const three = [
  candidate('binary_sensor.desk', { here: true }),
  candidate('light.lamp', { here: true, role: 'holds', minutes: 30 }),
  candidate('binary_sensor.hall'),
];

describe('filterCandidates', () => {
  const nameOf = (id) => id;
  it('offers only `here` until everything is asked for, and never a chosen signal', () => {
    expect(filterCandidates(three, { nameOf }).map((one) => one.entity_id)).toEqual([
      'binary_sensor.desk',
      'light.lamp',
    ]);
    expect(filterCandidates(three, { nameOf, everything: true, taken: ['light.lamp'] }).length).toBe(2);
  });

  it('needs every word, in name or id, without case', () => {
    const nameFor = (id) => (id === 'binary_sensor.hall' ? 'Hall Motion' : id);
    const all = { nameOf: nameFor, everything: true };
    expect(filterCandidates(three, { ...all, query: 'HALL motion' }).length).toBe(1);
    expect(filterCandidates(three, { ...all, query: 'binary hall' }).length).toBe(1);
    expect(filterCandidates(three, { ...all, query: 'hall lamp' }).length).toBe(0);
  });
});

describe('the list of signals to add', () => {
  it('is closed at first, and opens with only what is in this room', async () => {
    const part = await open(hassOf({ states, answers: loaded(three) }));
    expect(addButton(part).textContent).toBe('Add a signal');
    expect(boxOpen(part)).toBe(false);
    addButton(part).click();
    expect(boxOpen(part)).toBe(true);
    expect($(part, '.signal-list h4').textContent).toBe('In this room');
    expect(candidateRows(part).length).toBe(2);
    expect(candidateRows(part)[0].querySelector('.small').textContent).toBe('binary_sensor.desk');
  });

  it('shows everything after the button, and searches name and id', async () => {
    const part = await open(hassOf({ states, answers: loaded(three) }));
    addButton(part).click();
    byText(part, 'Show everything from Home Assistant').click();
    expect(candidateRows(part).length).toBe(3);
    type(part, 'hall');
    expect(candidateRows(part).length).toBe(1);
    type(part, 'LIGHT.');
    expect(candidateRows(part).length).toBe(1);
    type(part, 'nothing like it');
    expect(candidateRows(part).length).toBe(0);
  });

  it('writes names as text, never as markup', async () => {
    const part = await open(hassOf({ states, answers: loaded(three) }));
    addButton(part).click();
    expect($(part, '.candidates b')).toBeNull();
    expect(candidateRows(part)[1].querySelector('strong').textContent).toBe('Reading <b>lamp</b>');
  });

  it('cuts at 50 rows and says how many more', async () => {
    const many = Array.from({ length: 53 }, (_, i) => candidate(`sensor.s${i}`, { here: true }));
    const part = await open(hassOf({ answers: loaded(many) }));
    addButton(part).click();
    expect(candidateRows(part).length).toBe(ROWS_MAX);
    expect($(part, '.signal-list .small:not(.candidates .small)').textContent).toBe('3 more, search to narrow');
  });

  it('saves the defaults of the tapped signal, closes, and focuses the new row', async () => {
    const hass = hassOf({ states, answers: loaded(three) });
    const part = await open(hass);
    addButton(part).click();
    candidateRows(part)[1].click();
    await flush();
    const save = hass.calls.find((call) => call.type === 'silly_walks/room/save');
    expect(save.area_id).toBe('study_area');
    expect(save.signals).toEqual([{ entity_id: 'light.lamp', role: 'holds', minutes: 30 }]);
    expect(boxOpen(part)).toBe(false);
    const row = $(part, '.row.signal');
    expect(document.activeElement).toBe(row);
    // A signal already chosen is not offered again.
    addButton(part).click();
    expect(candidateRows(part).map((one) => one.querySelector('.small').textContent)).toEqual([
      'binary_sensor.desk',
    ]);
  });

  it('goes back to the button on Escape', async () => {
    const part = await open(hassOf({ states, answers: loaded(three) }));
    addButton(part).click();
    $(part, '.signal-list input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(boxOpen(part)).toBe(false);
    expect(document.activeElement).toBe(addButton(part));
  });

  it('is off with 20 signals and says so', async () => {
    const chosen = Array.from({ length: 20 }, (_, i) => candidate(`sensor.c${i}`));
    const hass = hassOf({ answers: loaded(three, chosen) });
    const part = await open(hass);
    expect(addButton(part).textContent).toBe('At most 20 signals');
    expect(addButton(part).getAttribute('aria-disabled')).toBe('true');
    addButton(part).click();
    expect(boxOpen(part)).toBe(false);
  });

  it('speaks German', async () => {
    const part = await open(hassOf({ language: 'de', states, answers: loaded(three) }));
    expect(addButton(part).textContent).toBe('Signal hinzufügen');
    addButton(part).click();
    expect($(part, '.signal-list h4').textContent).toBe('In diesem Raum');
    expect($(part, '.signal-list input').getAttribute('aria-label')).toBe('Suchen');
    expect(byText(part, 'Alles aus Home Assistant zeigen')).toBeTruthy();
  });
});

describe('the list when every detector of the room is taken', () => {
  const taken = () => loaded([candidate('binary_sensor.hall')], [candidate('binary_sensor.desk')]);
  const nothingLine = (part) =>
    $$(part, '.signal-list div.small').find((one) => one.textContent === 'Nothing found.');

  it('shows no empty group and no "Nothing found" without a search', async () => {
    const part = await open(hassOf({ states, answers: taken() }));
    addButton(part).click();
    expect($(part, '.signal-list h4').hidden).toBe(true);
    expect($(part, '.candidates').hidden).toBe(true);
    expect(nothingLine(part).hidden).toBe(true);
    expect(byText(part, 'Show everything from Home Assistant').hidden).toBe(false);
  });

  it('says "Nothing found" for a search', async () => {
    const part = await open(hassOf({ states, answers: taken() }));
    addButton(part).click();
    type(part, 'no such thing');
    expect(nothingLine(part).hidden).toBe(false);
    expect($(part, '.signal-list h4').hidden).toBe(false);
  });
});

describe('the symbol of a signal', () => {
  const table = [
    ['binary_sensor', 'motion', 'motion'],
    ['binary_sensor', 'presence', 'presence'],
    ['binary_sensor', 'occupancy', 'presence'],
    ['binary_sensor', 'door', 'door'],
    ['binary_sensor', 'window', 'door'],
    ['binary_sensor', 'garage_door', 'garage'],
    ['binary_sensor', 'lock', 'lock'],
    ['lock', null, 'lock'],
    ['event', 'motion', 'tap'],
    ['button', null, 'tap'],
    ['input_button', null, 'tap'],
    ['switch', 'outlet', 'lamp'],
    ['light', null, 'lamp'],
    ['media_player', 'tv', 'television'],
    ['media_player', null, 'television'],
    ['binary_sensor', 'moving', 'radar'],
    ['binary_sensor', null, 'radar'],
    ['input_boolean', null, 'radar'],
    ['fan', null, 'radar'],
    ['toString', 'constructor', 'radar'],
    ['something_new', undefined, 'radar'],
    [undefined, undefined, 'radar'],
  ];

  it.each(table)('%s of class %s is %s', (domain, deviceClass, kind) => {
    expect(signalKind(domain, deviceClass)).toBe(kind);
    expect(SYMBOLS[kind]).toMatch(/^M/);
  });

  it('is the same on the list, in the setup and on the page of the room', async () => {
    const door = { domain: 'binary_sensor', device_class: 'door' };
    const drawn = (node) => node.querySelector('[aria-hidden="true"] path').getAttribute('d');
    const hass = hassOf({ states, answers: loaded([candidate('binary_sensor.hall', { here: true, ...door })]) });
    const part = await open(hass);
    addButton(part).click();
    expect(drawn(candidateRows(part)[0])).toBe(SYMBOLS.door);
    candidateRows(part)[0].click();
    await flush();
    expect(drawn($(part, '.row.signal'))).toBe(SYMBOLS.door);

    const page = create();
    mounted.push(page);
    const signals = [{ name: 'Door', state: 'off', ...door }];
    page.update({
      hass: hassOf(),
      overview: message({ floors: [floor('flat', { rooms: [room('study', false, { signals })] })] }),
      data: { waiting: false },
      path: ['study'],
      prefix: '/silly_walks',
      narrow: false,
    });
    const row = [...page.node.querySelectorAll('.row')].find(
      (one) => one.querySelector('strong').textContent === 'Door',
    );
    expect(drawn(row)).toBe(SYMBOLS.door);
  });
});
