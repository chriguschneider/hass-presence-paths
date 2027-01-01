// @vitest-environment jsdom
// The status field of Today (issue #159): each first and second line, the
// states, both languages, and that the field keeps its nodes.
import { describe, expect, it } from 'vitest';
import {
  create,
  detail,
  headline,
  needs,
  roomCounts,
  statusOf,
  timeText,
} from '../custom_components/silly_walks/frontend/page/status.js';
import { floor, message, repair, room, sensor } from './page.data.js';

const EN = { language: 'en', locale: { language: 'en', time_format: '24' } };
const DE = { language: 'de', locale: { language: 'de', time_format: '24' } };

const rooms = (...states) => states.map((occupied, i) => room(`room${i}`, occupied));

describe('the first line', () => {
  it.each([
    // 1: a room is occupied
    [
      '3 of 8, nothing unknown',
      [floor('a', { rooms: rooms(true, true, true, false, false, false, false, false) })],
      '3 of 8 rooms occupied',
      '3 von 8 Räumen belegt',
    ],
    [
      '1 of 3, 2 unknown',
      [floor('a', { rooms: rooms(true, null, null) })],
      '1 of 3 rooms occupied, 2 unknown',
      '1 von 3 Räumen belegt, 2 unbekannt',
    ],
    [
      'one of one room',
      [floor('a', { rooms: rooms(true) })],
      '1 of 1 room occupied',
      '1 von 1 Raum belegt',
    ],
    [
      'over two floors',
      [floor('a', { rooms: rooms(true, false) }), floor('b', { rooms: rooms(true, null, false) })],
      '2 of 5 rooms occupied, 1 unknown',
      '2 von 5 Räumen belegt, 1 unbekannt',
    ],
    [
      'a floor without rooms counts no room, beside one with rooms',
      [floor('a', { occupied: true }), floor('b', { rooms: rooms(true, false) })],
      '1 of 2 rooms occupied',
      '1 von 2 Räumen belegt',
    ],
    // 2: a floor is occupied but none of its rooms
    [
      'the floor holds it',
      [floor('a', { occupied: true, rooms: rooms(false, false) })],
      'Somebody is there',
      'Jemand ist da',
    ],
    [
      'the floor holds it, a room unknown',
      [floor('a', { occupied: true, rooms: rooms(false, null) })],
      'Somebody is there, 1 unknown',
      'Jemand ist da, 1 unbekannt',
    ],
    [
      'a floor without rooms, occupied, alone',
      [floor('a', { occupied: true })],
      'Somebody is there',
      'Jemand ist da',
    ],
    [
      'a floor without rooms, occupied, beside an empty one with rooms',
      [floor('a', { occupied: true }), floor('b', { rooms: rooms(false, false) })],
      'Somebody is there',
      'Jemand ist da',
    ],
    [
      'a floor without rooms, empty, beside one with an unknown room',
      [floor('a', { occupied: false }), floor('b', { rooms: rooms(false, null) })],
      'No room occupied, 1 unknown',
      'Kein Raum belegt, 1 unbekannt',
    ],
    [
      'a floor without rooms, unknown, beside one with empty rooms',
      [floor('a', { occupied: null }), floor('b', { rooms: rooms(false) })],
      'No room occupied',
      'Kein Raum belegt',
    ],
    [
      'a floor without rooms, unknown, beside one with unknown rooms',
      [floor('a', { occupied: null }), floor('b', { rooms: rooms(null) })],
      'Nothing is known right now',
      'Im Moment ist nichts bekannt',
    ],
    // 3: every room unknown, or nothing loaded
    [
      'every room unknown',
      [floor('a', { rooms: rooms(null, null) })],
      'Nothing is known right now',
      'Im Moment ist nichts bekannt',
    ],
    [
      'a floor without rooms, unknown',
      [floor('a', { occupied: null })],
      'Nothing is known right now',
      'Im Moment ist nichts bekannt',
    ],
    [
      'nothing loaded',
      [floor('a', { loaded: false }), floor('b', { loaded: false })],
      'Nothing is known right now',
      'Im Moment ist nichts bekannt',
    ],
    // 4: nothing occupied
    ['no room occupied', [floor('a', { rooms: rooms(false, false) })], 'No room occupied', 'Kein Raum belegt'],
    [
      'no room occupied, 2 unknown',
      [floor('a', { rooms: rooms(false, null, null) })],
      'No room occupied, 2 unknown',
      'Kein Raum belegt, 2 unbekannt',
    ],
    [
      'a floor without rooms, empty: there are no rooms',
      [floor('a', { occupied: false })],
      'Nobody is there',
      'Niemand ist da',
    ],
    [
      'a floor that is not loaded counts nothing',
      [floor('a', { rooms: rooms(false, false) }), floor('b', { loaded: false })],
      'No room occupied',
      'Kein Raum belegt',
    ],
  ])('%s', (_name, floors, en, de) => {
    const overview = message({ floors });
    expect(headline(overview, EN)).toBe(en);
    expect(headline(overview, DE)).toBe(de);
    expect(`${en} ${de}`).not.toMatch(/empty|leer/i);
  });

  it('never adds up the people of rooms', () => {
    const counts = roomCounts(message({ floors: [floor('a', { rooms: rooms(true, null) })] }));
    expect(counts).toEqual({ floors: 1, rooms: 2, occupied: 1, unknown: 1, floorOnly: false, bare: 0, bareUnknown: 0 });
  });

  it('counts a floor without rooms as no room, and never as unknown ones', () => {
    const counts = roomCounts(message({ floors: [floor('a', { occupied: null }), floor('b', { rooms: rooms(true) })] }));
    expect(counts).toMatchObject({ floors: 2, rooms: 1, occupied: 1, unknown: 0, bare: 1, bareUnknown: 1 });
  });
});

describe('groups and rooms without anything (ADR-0012)', () => {
  const signal = { name: 'Motion', state: 'off', since: null };
  const outdoors = (occupied) => ({
    ...floor('outdoors', { sensors: [], rooms: [{ ...room('garden', occupied), sensors: [], signals: [signal] }] }),
    plan: false,
    group: 'outdoors',
  });

  it('leaves outdoors out of the status line', () => {
    const inside = floor('a', { rooms: rooms(false, false) });
    const quiet = message({ floors: [inside, outdoors(false)] });
    const busy = message({ floors: [inside, outdoors(true)] });
    expect(headline(busy, EN)).toBe(headline(quiet, EN));
    expect(headline(busy, EN)).toBe('No room occupied');
    expect(roomCounts(busy).rooms).toBe(2);
  });

  it('counts a room without sensors and signals neither as room nor as unknown', () => {
    const empty = { ...room('attic', null), sensors: [], signals: [] };
    const current = floor('a', { rooms: [...rooms(true), empty] });
    expect(roomCounts(message({ floors: [current] }))).toMatchObject({ rooms: 1, unknown: 0, occupied: 1 });
    expect(headline(message({ floors: [current] }), EN)).toBe('1 of 1 room occupied');
  });

  it('counts a room from signals that is unknown', () => {
    const unknown = { ...room('hall', null), sensors: [], signals: [signal] };
    const current = floor('a', { rooms: [...rooms(true), unknown] });
    expect(headline(message({ floors: [current] }), EN)).toBe('1 of 2 rooms occupied, 1 unknown');
  });
});

describe('the second line and the state', () => {
  const quiet = [floor('a', { rooms: rooms(false) })];

  it.each([
    [
      'a repair that is an error',
      { floors: quiet, repairs: [repair('a', 'error')] },
      'problem',
      'One thing needs you',
      'Ein Punkt braucht dich',
    ],
    [
      'a critical repair and a silent sensor',
      { floors: [floor('a', { sensors: [sensor('s', 1)] })], repairs: [repair('a', 'critical')] },
      'problem',
      '2 things need you',
      '2 Punkte brauchen dich',
    ],
    [
      'one silent sensor and nothing else',
      { floors: [floor('a', { sensors: [sensor('s', 1700000000), sensor('t')] })] },
      'note',
      'One sensor is silent',
      'Ein Sensor meldet sich nicht',
    ],
    [
      'one repair that is a warning',
      { floors: quiet, repairs: [repair('a')] },
      'note',
      'One thing needs you',
      'Ein Punkt braucht dich',
    ],
    [
      'one floor that is not loaded',
      { floors: [...quiet, floor('b', { loaded: false })] },
      'note',
      'One thing needs you',
      'Ein Punkt braucht dich',
    ],
    [
      'a repair, a silent sensor and a floor not loaded',
      {
        floors: [floor('a', { sensors: [sensor('s', 0)] }), floor('b', { loaded: false })],
        repairs: [repair('a')],
      },
      'note',
      '3 things need you',
      '3 Punkte brauchen dich',
    ],
    [
      'everything unknown, nothing needs you',
      { floors: [floor('a', { rooms: rooms(null) })] },
      'unknown',
      'All sensors report',
      'Alle Sensoren melden sich',
    ],
    ['all is well', { floors: quiet }, 'fine', 'All sensors report', 'Alle Sensoren melden sich'],
    ['all is well without any sensor', { floors: [floor('a', { rooms: rooms(false), sensors: [] })] }, 'fine', null, null],
  ])('%s', (_name, parts, state, en, de) => {
    const overview = message(parts);
    expect(detail(overview, EN)).toEqual({ state, text: en });
    expect(detail(overview, DE)).toEqual({ state, text: de });
  });

  it('counts each repair, each silent sensor and each floor not loaded', () => {
    const overview = message({
      floors: [floor('a', { sensors: [sensor('s', 5), sensor('t', 6), sensor('u')] }), floor('b', { loaded: false })],
      repairs: [repair('a'), repair('a', 'error')],
    });
    expect(needs(overview)).toEqual({ count: 5, silent: 2, sensors: 3, problem: true });
  });
});

describe('old data', () => {
  const at = new Date(2027, 0, 1, 14, 2).getTime();

  it('says since when, as unknown, in both languages', () => {
    const overview = message({ floors: [floor('a', { rooms: rooms(true) })] });
    expect(statusOf(overview, EN, at)).toEqual({
      state: 'unknown',
      headline: 'No data since 14:02',
      text: 'What you see is from then.',
    });
    expect(statusOf(overview, DE, at)).toEqual({
      state: 'unknown',
      headline: 'Keine Daten seit 14:02',
      text: 'Was du siehst, ist von dann.',
    });
  });

  it('writes the time in the format of the user', () => {
    expect(timeText(at, { locale: { language: 'en', time_format: '12' } })).toMatch(/^0?2:02\s?PM$/i);
    expect(timeText(at, { locale: { language: 'de', time_format: 'language' } })).toBe('14:02');
  });
});

describe('the field', () => {
  const OVERVIEWS = [
    message({ floors: [floor('a', { rooms: rooms(false) })] }),
    message({ floors: [floor('a', { rooms: rooms(true, null) })], repairs: [repair('a', 'error')] }),
    message({ floors: [floor('a', { rooms: rooms(null), sensors: [sensor('s', 3)] })] }),
    message({ floors: [floor('a', { rooms: rooms(null) })] }),
    message({ floors: [floor('a', { rooms: rooms(false), sensors: [] })] }),
  ];

  function draw(field, overview, hass = EN, since = null) {
    field.update({ overview, hass, data: { since } });
  }

  it('is a status region with the state in its classes and its sign', () => {
    const field = create();
    draw(field, OVERVIEWS[0]);
    expect(field.node.getAttribute('role')).toBe('status');
    expect(field.node.className).toBe('status wide ok');
    expect(field.node.querySelector('.mark').className).toBe('mark ok');
    expect(field.node.querySelector('strong').textContent).toBe('No room occupied');
    expect(field.node.querySelector('p > span').textContent).toBe('All sensors report');

    draw(field, OVERVIEWS[1]);
    expect(field.node.className).toBe('status wide problem');
    draw(field, OVERVIEWS[2]);
    expect(field.node.className).toBe('status wide notice');
    expect(field.node.querySelector('p').textContent).toBe('One sensor is silent');

    draw(field, OVERVIEWS[3]);
    expect(field.node.className).toBe('status wide');
    expect(field.node.querySelector('.mark').className).toBe('mark unknown');
    expect(field.node.querySelector('svg').hasAttribute('hidden')).toBe(true);
    expect(field.node.querySelector('.mark > span').hidden).toBe(false);
    expect(field.node.querySelector('.mark > span').textContent).toBe('?');

    draw(field, OVERVIEWS[4]);
    expect(field.node.querySelector('p').hidden).toBe(true);
  });

  it('100 messages with other states add no node, and it speaks only on a change', () => {
    const field = create();
    document.body.appendChild(field.node);
    draw(field, OVERVIEWS[0]);
    const nodes = [...field.node.querySelectorAll('*')];
    const observer = new MutationObserver(() => {});
    observer.observe(field.node, { subtree: true, childList: true, characterData: true, attributes: true });
    for (let i = 0; i < 100; i += 1) draw(field, OVERVIEWS[i % OVERVIEWS.length], i % 3 ? EN : DE);
    const records = observer.takeRecords();
    expect(records.filter((record) => record.type === 'childList')).toEqual([]);
    expect([...field.node.querySelectorAll('*')]).toEqual(nodes);
    // The same message again writes nothing.
    draw(field, OVERVIEWS[0]);
    observer.takeRecords();
    draw(field, OVERVIEWS[0]);
    expect(observer.takeRecords()).toEqual([]);
    observer.disconnect();
  });
});
