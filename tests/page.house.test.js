// @vitest-environment jsdom
// The house of Today (issue #160): the summary of each floor, the windows with
// their shape, name and word, both languages, and that new states add no node.
import { describe, expect, it } from 'vitest';
import {
  PLAN_PATH,
  WINDOW_STATES,
  create,
  section,
  summary,
  windowsOf,
} from '../custom_components/silly_walks/frontend/page/house.js';
import { floor, message, room, sensor } from './page.data.js';

const EN = { language: 'en', locale: { language: 'en' } };
const DE = { language: 'de', locale: { language: 'de' } };

const rooms = (...states) => states.map((occupied, i) => room(`room${i}`, occupied));

describe('the summary of a floor', () => {
  it.each([
    // 1: not loaded
    ['not loaded', floor('a', { loaded: false }), 'Not available', 'Nicht verfügbar'],
    // 2: no sensor, whatever the rooms say
    ['no sensor', floor('a', { rooms: rooms(true, false), sensors: [] }), 'No sensor', 'Kein Sensor'],
    ['no sensor, no rooms', floor('a', { occupied: null, sensors: [] }), 'No sensor', 'Kein Sensor'],
    // 3: a room is occupied
    ['2 of 4', floor('a', { rooms: rooms(true, true, false, false) }), '2 of 4 rooms occupied', '2 von 4 Räumen belegt'],
    [
      '1 of 3, 1 unknown',
      floor('a', { rooms: rooms(true, null, false) }),
      '1 of 3 rooms occupied, 1 unknown',
      '1 von 3 Räumen belegt, 1 unbekannt',
    ],
    ['1 of 1', floor('a', { rooms: rooms(true) }), '1 of 1 room occupied', '1 von 1 Raum belegt'],
    // 4: the floor is occupied, its door holds it
    [
      'the floor holds it',
      floor('a', { occupied: true, rooms: rooms(false, false) }),
      'Somebody is on this floor',
      'Jemand ist auf diesem Stockwerk',
    ],
    [
      'the floor holds it, 2 unknown',
      floor('a', { occupied: true, rooms: rooms(false, null, null) }),
      'Somebody is on this floor, 2 unknown',
      'Jemand ist auf diesem Stockwerk, 2 unbekannt',
    ],
    [
      'a floor without rooms, occupied',
      floor('a', { occupied: true }),
      'Somebody is on this floor',
      'Jemand ist auf diesem Stockwerk',
    ],
    // 5: the floor is unknown
    ['the floor is unknown', floor('a', { occupied: null, rooms: rooms(false, null) }), 'Unknown', 'Unbekannt'],
    ['a floor without rooms, unknown', floor('a', { occupied: null }), 'Unknown', 'Unbekannt'],
    // 6: empty
    ['empty', floor('a', { rooms: rooms(false, false) }), 'Empty', 'Leer'],
    ['empty, 1 unknown', floor('a', { rooms: rooms(false, null) }), 'Empty, 1 unknown', 'Leer, 1 unbekannt'],
    ['a floor without rooms, empty', floor('a'), 'Empty', 'Leer'],
  ])('%s', (_, current, en, de) => {
    expect(summary(current, EN)).toBe(en);
    expect(summary(current, DE)).toBe(de);
  });

  it('shows no number of people', () => {
    const current = floor('a', { rooms: [{ ...room('study', true), people: 3 }] });
    expect(summary(current, EN)).not.toMatch(/3/);
  });
});

describe('the windows of a floor', () => {
  it('are its rooms in the order of the message', () => {
    const current = floor('a', { rooms: [room('study', true), room('bedroom', false), room('hall', null)] });
    expect(windowsOf(current, EN)).toEqual([
      { id: 'study', name: 'Study', state: 'occupied' },
      { id: 'bedroom', name: 'Bedroom', state: 'empty' },
      { id: 'hall', name: 'Hall', state: 'unknown' },
    ]);
  });

  it('are one for the whole floor without rooms', () => {
    expect(windowsOf(floor('a', { occupied: true }), DE)).toEqual([
      { id: null, name: 'Ganzes Stockwerk', state: 'occupied' },
    ]);
  });

  it('are unknown without a sensor', () => {
    const current = floor('a', { rooms: rooms(true, false), sensors: [] });
    expect(windowsOf(current, EN).map((window) => window.state)).toEqual(['unknown', 'unknown']);
  });

  it('keep every state in one table, each with a word and never only a colour', () => {
    expect(Object.keys(WINDOW_STATES)).toEqual(['occupied', 'empty', 'unknown']);
    for (const look of Object.values(WINDOW_STATES)) expect(look.word).toBeTruthy();
  });
});

function draw(part, overview, hass = EN) {
  part.update({ hass, overview, data: null, path: [], narrow: false });
  return part.node;
}

const HOUSE = message({
  floors: [
    floor('upstairs', { rooms: [room('study', true), room('bedroom', false), room('attic', null)] }),
    floor('ground', { occupied: false }),
  ],
});

describe('the box', () => {
  it('is in the right column, when there is a floor', () => {
    expect(section.place).toBe('right');
    expect(section.visible({ overview: null })).toBe(false);
    expect(section.visible({ overview: message() })).toBe(false);
    expect(section.visible({ overview: HOUSE })).toBe(true);
  });

  it('has a heading, a roof and two floors in the order of the message', () => {
    const node = draw(create(), HOUSE);
    expect(node.tagName).toBe('SECTION');
    expect(node.classList.contains('box')).toBe(true);
    expect(node.querySelector('h2').textContent).toBe('The house');
    expect(node.querySelector('svg.roof').getAttribute('aria-hidden')).toBe('true');
    const rows = [...node.querySelectorAll('ul.floors > li')];
    expect(rows.map((row) => row.querySelector('.floor-name').textContent)).toEqual(['upstairs', 'ground']);
    expect(rows.map((row) => row.querySelector('.small').textContent)).toEqual([
      '1 of 3 rooms occupied, 1 unknown',
      'Empty',
    ]);
    const link = rows[0].querySelector('a.floor-name');
    expect(link.getAttribute('href')).toBe(`${PLAN_PATH}/upstairs`);
    expect(PLAN_PATH).toBe('/silly_walks/plan');
  });

  it('draws each state with its shape and word, the name in title', () => {
    const node = draw(create(), HOUSE);
    const windows = [...node.querySelectorAll('ul.floors > li')[0].querySelectorAll('ul.windows > li')];
    const seen = windows.map((window) => ({
      className: window.className,
      name: window.querySelector('.name').textContent,
      title: window.title,
      word: window.querySelector('.word').textContent,
      person: !window.querySelector('svg').hasAttribute('hidden'),
      question: !window.querySelector('.question').hidden,
      shape: !window.querySelector('.shape').hidden,
    }));
    expect(seen).toEqual([
      { className: 'window occupied', name: 'Study', title: 'Study', word: 'Occupied', person: true, question: false, shape: true },
      { className: 'window', name: 'Bedroom', title: 'Bedroom', word: 'Empty', person: false, question: false, shape: false },
      { className: 'window unknown', name: 'Attic', title: 'Attic', word: 'Unknown', person: false, question: true, shape: true },
    ]);
  });

  it('gives a floor without rooms one window for the whole floor', () => {
    const node = draw(create(), HOUSE);
    const windows = node.querySelectorAll('ul.floors > li')[1].querySelectorAll('ul.windows > li');
    expect(windows.length).toBe(1);
    expect(windows[0].querySelector('.name').textContent).toBe('Whole floor');
    expect(windows[0].querySelector('.word').textContent).toBe('Empty');
  });

  it('shows a floor without a sensor with unknown windows', () => {
    const overview = message({ floors: [floor('cellar', { rooms: rooms(true, false), sensors: [] })] });
    const node = draw(create(), overview);
    expect(node.querySelector('.small').textContent).toBe('No sensor');
    const classes = [...node.querySelectorAll('ul.windows > li')].map((window) => window.className);
    expect(classes).toEqual(['window unknown', 'window unknown']);
  });

  it('shows a floor that is not loaded without windows', () => {
    const overview = message({ floors: [floor('cellar', { loaded: false })] });
    const node = draw(create(), overview);
    expect(node.querySelector('.small').textContent).toBe('Not available');
    expect(node.querySelectorAll('ul.windows > li').length).toBe(0);
    expect(node.querySelector('ul.windows').hidden).toBe(true);
  });

  it('writes a name with markup as text', () => {
    const overview = message({
      floors: [{ ...floor('x', { rooms: [{ id: 'r', name: '<b>Den</b>', occupied: true }] }), name: '<b>Top</b>' }],
    });
    const node = draw(create(), overview);
    expect(node.querySelector('b')).toBeNull();
    expect(node.querySelector('.floor-name').textContent).toBe('<b>Top</b>');
    expect(node.querySelector('.window .name').textContent).toBe('<b>Den</b>');
  });

  it('speaks German', () => {
    const node = draw(create(), HOUSE, DE);
    expect(node.querySelector('h2').textContent).toBe('Das Haus');
    const words = [...node.querySelectorAll('.window .word')].map((word) => word.textContent);
    expect(words).toEqual(['Belegt', 'Leer', 'Unbekannt', 'Leer']);
    expect([...node.querySelectorAll('.small')].map((line) => line.textContent)).toEqual([
      '1 von 3 Räumen belegt, 1 unbekannt',
      'Leer',
    ]);
    expect(node.querySelectorAll('.window .name')[3].textContent).toBe('Ganzes Stockwerk');
  });

  it('adds no node for 100 states, and makes them again only for new rooms', () => {
    const part = create();
    const states = [true, false, null];
    const overviewAt = (i) =>
      message({
        floors: [
          floor('upstairs', {
            occupied: states[(i + 1) % 3],
            rooms: [room('study', states[i % 3]), room('bedroom', states[(i + 2) % 3])],
            sensors: i % 5 === 0 ? [] : [sensor('s1')],
          }),
          floor('ground', { occupied: states[i % 3] }),
        ],
      });
    draw(part, overviewAt(0));
    const nodes = [...part.node.querySelectorAll('*')];
    const added = [];
    const observer = new MutationObserver((list) => added.push(...list.flatMap((record) => [...record.addedNodes])));
    observer.observe(part.node, { subtree: true, childList: true });
    for (let i = 0; i < 100; i += 1) draw(part, overviewAt(i), i % 2 ? EN : DE);
    observer.takeRecords().forEach((record) => added.push(...record.addedNodes));
    expect(added).toEqual([]);
    expect([...part.node.querySelectorAll('*')]).toEqual(nodes);

    const renamed = overviewAt(0);
    renamed.floors[0].rooms[0] = room('office', true);
    draw(part, renamed);
    observer.disconnect();
    expect(part.node.querySelector('.window .name').textContent).toBe('Office');
    expect([...part.node.querySelectorAll('*')]).not.toEqual(nodes);
  });
});
