// @vitest-environment jsdom
// The room cards of Today (issue #195): the line beside each floor, the state
// of each card, since when, the symbols, both languages, and that new states
// add no node and keep the focus.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CARD_STATES,
  cardState,
  cardWord,
  cardsOf,
  create,
  floorLine,
  roomHref,
  section,
  sinceText,
} from '../custom_components/silly_walks/frontend/page/house.js';
import { SYMBOLS, chosenSymbol, floorFallback } from '../custom_components/silly_walks/frontend/page/icons.js';
import { floor, message, room, sensor } from './page.data.js';

const EN = { language: 'en', locale: { language: 'en', time_format: '24' } };
const DE = { language: 'de', locale: { language: 'de', time_format: '24' } };

const rooms = (...states) => states.map((occupied, i) => room(`room${i}`, occupied));
const at = (y, m, d, h = 0, min = 0) => new Date(y, m, d, h, min).getTime() / 1000;
const NOW = new Date(2027, 0, 1, 16, 0).getTime();

afterEach(() => {
  document.body.replaceChildren();
});

describe('the line beside the name of a floor', () => {
  it.each([
    ['not loaded', floor('a', { loaded: false }), 'not available', 'nicht verfügbar'],
    ['no sensor', floor('a', { rooms: rooms(true, false), sensors: [] }), 'no sensor', 'kein Sensor'],
    ['no sensor, no rooms', floor('a', { occupied: null, sensors: [] }), 'no sensor', 'kein Sensor'],
    ['no rooms: the card says it', floor('a', { occupied: true }), '', ''],
    ['2 occupied', floor('a', { rooms: rooms(true, true, false, false) }), '2 occupied', '2 belegt'],
    ['1 occupied, 1 unknown', floor('a', { rooms: rooms(true, null, false) }), '1 occupied', '1 belegt'],
    [
      'the floor holds it',
      floor('a', { occupied: true, rooms: rooms(false, false) }),
      'somebody is here',
      'jemand ist da',
    ],
    ['every room empty', floor('a', { rooms: rooms(false, false) }), 'empty', 'leer'],
    ['every room unknown', floor('a', { occupied: null, rooms: rooms(null, null) }), 'unknown', 'unbekannt'],
    ['some empty, some unknown', floor('a', { rooms: rooms(false, null) }), 'nobody seen', 'niemand gesehen'],
  ])('%s', (_, current, en, de) => {
    expect(floorLine(current, EN)).toBe(en);
    expect(floorLine(current, DE)).toBe(de);
  });

  it('shows no number of people', () => {
    const current = floor('a', { rooms: [{ ...room('study', true), people: 3 }] });
    expect(floorLine(current, EN)).toBe('1 occupied');
  });
});

describe('rooms from signals and groups (ADR-0012)', () => {
  const signal = (state = 'off') => ({ name: 'Motion', state, since: null });
  const group = (name, groupName, list) => ({
    ...floor(name, { sensors: [], rooms: list }),
    plan: false,
    group: groupName,
  });
  const bare = (id, occupied, extra = {}) => ({ ...room(id, occupied), sensors: [], signals: [], ...extra });

  it.each([
    ['occupied', true, 'occupied'],
    ['empty', false, 'empty'],
    ['unknown', null, 'unknown'],
  ])('a card from signals is %s, never none', (_, occupied, state) => {
    expect(cardState(occupied, [], [signal()])).toBe(state);
  });

  it('is none only without sensors and without signals', () => {
    expect(cardState(null, [], [])).toBe('none');
    expect(cardState(null, [], undefined)).toBe('none');
  });

  it('draws the headings of both groups in both languages, with the home symbol', () => {
    const floors = [
      group('other', 'other', [bare('hall', true, { signals: [signal('on')] })]),
      group('outdoors', 'outdoors', [bare('garden', false, { signals: [signal()] })]),
    ];
    const part = create();
    document.body.appendChild(part.node);
    part.update({ hass: EN, overview: message({ floors }), prefix: '/silly_walks' });
    const headings = () => [...part.node.querySelectorAll('h2 > span')].map((n) => n.textContent);
    expect(headings()).toEqual(['Other rooms', 'Outdoors']);
    part.update({ hass: DE, overview: message({ floors }), prefix: '/silly_walks' });
    expect(headings()).toEqual(['Weitere Räume', 'Draussen']);
    expect(floorFallback(null)).toBe('home');
  });

  it('gives a group without rooms no whole-floor card', () => {
    expect(cardsOf(group('other', 'other', []))).toEqual([]);
  });

  it('says "no sensor" when no room has a sensor or a signal, else not', () => {
    expect(floorLine(floor('a', { rooms: [bare('x', null)] }), EN)).toBe('no sensor');
    const seen = { ...floor('a', { rooms: [bare('x', null, { signals: [signal()] })] }) };
    expect(floorLine(seen, EN)).toBe('unknown');
    const only = group('other', 'other', [bare('x', false, { signals: [signal()] })]);
    expect(floorLine(only, EN)).toBe('empty');
  });

  it('keeps the nodes and the focus over 100 messages with other states', () => {
    const make = (occupied) => [group('other', 'other', [bare('hall', occupied, { signals: [signal()] })])];
    const part = create();
    document.body.appendChild(part.node);
    part.update({ hass: EN, overview: message({ floors: make(false) }), prefix: '/silly_walks' });
    const link = part.node.querySelector('a.room');
    link.focus();
    const count = part.node.querySelectorAll('*').length;
    for (let i = 0; i < 100; i += 1) {
      part.update({ hass: EN, overview: message({ floors: make([true, false, null][i % 3]) }), prefix: '/silly_walks' });
    }
    expect(part.node.querySelectorAll('*').length).toBe(count);
    expect(part.node.querySelector('a.room')).toBe(link);
    expect(document.activeElement).toBe(link);
  });
});

describe('the state of a card', () => {
  it.each([
    [true, ['s'], 'occupied'],
    [false, ['s'], 'empty'],
    [null, ['s'], 'unknown'],
    [undefined, ['s'], 'unknown'],
    [null, [], 'none'],
    [true, [], 'occupied'],
  ])('occupied %s with sensors %j is %s', (occupied, ids, state) => {
    expect(cardState(occupied, ids.map((id) => sensor(id)))).toBe(state);
  });

  it('is silent when a sensor that sees the room is silent', () => {
    expect(cardState(null, [sensor('a'), sensor('b', 1700000000)])).toBe('silent');
    expect(cardState(false, [sensor('b', 1700000000)])).toBe('empty');
  });

  it('keeps state, class, mark and word in one table', () => {
    expect(Object.keys(CARD_STATES)).toEqual(['occupied', 'asleep', 'empty', 'silent', 'none', 'unknown']);
    for (const look of Object.values(CARD_STATES)) {
      expect(look.word).toBeTruthy();
      expect(look.className.startsWith('room')).toBe(true);
    }
  });
});

describe('since when', () => {
  it('is the time today', () => {
    expect(sinceText(at(2027, 0, 1, 14, 5), EN, NOW)).toBe('14:05');
  });

  it('is "yesterday" yesterday', () => {
    expect(sinceText(at(2026, 11, 31, 23, 50), EN, NOW)).toBe('yesterday');
    expect(sinceText(at(2026, 11, 31, 23, 50), DE, NOW)).toBe('gestern');
  });

  it('is the day earlier', () => {
    expect(sinceText(at(2026, 11, 24, 9, 0), EN, NOW)).toBe('24 Dec');
    expect(sinceText(at(2026, 11, 24, 9, 0), DE, NOW)).toMatch(/^24\. Dez/);
  });

  it('is nothing without a time', () => {
    expect(sinceText(null, EN, NOW)).toBe('');
    expect(sinceText(undefined, EN, NOW)).toBe('');
  });
});

describe('the cards of a floor', () => {
  const since = at(2027, 0, 1, 14, 5);
  const current = floor('a', {
    rooms: [
      room('study', true, { since }),
      room('bedroom', false, { since: at(2027, 0, 1, 15, 48) }),
      room('hall', null, { sensors: ['a_1'] }),
      room('attic', null, { sensors: [] }),
    ],
    sensors: [sensor('a_1'), sensor('a_2', at(2027, 0, 1, 15, 40))],
  });

  it('are its rooms in the order of the message', () => {
    expect(cardsOf(current).map((card) => [card.id, card.state])).toEqual([
      ['study', 'occupied'],
      ['bedroom', 'empty'],
      ['hall', 'unknown'],
      ['attic', 'none'],
    ]);
  });

  it('stay in the order of the message when a later one is occupied', () => {
    const later = floor('a', { rooms: rooms(false, null, true) });
    const node = draw(create(), message({ floors: [later] })).querySelectorAll('.room strong');
    expect([...node].map((n) => n.textContent)).toEqual(['Room0', 'Room1', 'Room2']);
  });

  it('say the word and since when, both languages', () => {
    const [study, bedroom, hall, attic] = cardsOf(current);
    expect(cardWord(study, EN, NOW)).toBe('Occupied since 14:05');
    expect(cardWord(bedroom, EN, NOW)).toBe('Empty since 15:48');
    expect(cardWord(hall, EN, NOW)).toBe('Unknown');
    expect(cardWord(attic, EN, NOW)).toBe('No sensor');
    expect(cardWord(study, DE, NOW)).toBe('Belegt seit 14:05');
    expect(cardWord(bedroom, DE, NOW)).toBe('Leer seit 15:48');
    expect(cardWord(hall, DE, NOW)).toBe('Unbekannt');
    expect(cardWord(attic, DE, NOW)).toBe('Kein Sensor');
  });

  it('say only the word without a time', () => {
    const [study] = cardsOf(floor('a', { rooms: [room('study', true)] }));
    expect(cardWord(study, EN, NOW)).toBe('Occupied');
    expect(cardWord(study, DE, NOW)).toBe('Belegt');
  });

  it('say since when of a silent sensor', () => {
    const silent = floor('a', {
      rooms: [room('hall', null)],
      sensors: [sensor('a_1', at(2027, 0, 1, 15, 40))],
    });
    const [card] = cardsOf(silent);
    expect(card.state).toBe('silent');
    expect(cardWord(card, EN, NOW)).toBe('Unknown since 15:40');
    expect(cardWord(card, DE, NOW)).toBe('Unbekannt seit 15:40');
  });

  it('are one for a floor without rooms, with its own state and all its sensors', () => {
    const whole = (occupied, extra = {}) => cardsOf(floor('f', { occupied, since, ...extra }))[0];
    expect(whole(true).state).toBe('occupied');
    expect(whole(true).whole).toBe(true);
    expect(cardWord(whole(true), EN, NOW)).toBe('Somebody is here since 14:05');
    expect(cardWord(whole(true), DE, NOW)).toBe('Jemand ist da seit 14:05');
    expect(cardWord(whole(false), EN, NOW)).toBe('Empty since 14:05');
    expect(cardWord(whole(null), EN, NOW)).toBe('Unknown');
    expect(whole(null, { sensors: [] }).state).toBe('none');
    expect(whole(null, { sensors: [sensor('x', 5)] }).state).toBe('silent');
    expect(cardsOf(floor('f')).length).toBe(1);
  });

  it('gives a floor without rooms the oldest offline_since when silent', () => {
    const oldest = at(2027, 0, 1, 15, 40);
    const newer = at(2027, 0, 1, 15, 50);
    const silent = floor('f', {
      occupied: null,
      sensors: [sensor('a'), sensor('b', newer), sensor('c', oldest)],
    });
    const [card] = cardsOf(silent);
    expect(card.state).toBe('silent');
    expect(card.since).toBe(oldest);
    expect(cardWord(card, EN, NOW)).toBe('Unknown since 15:40');
    expect(cardWord(card, DE, NOW)).toBe('Unbekannt seit 15:40');

    // A known state keeps the floor's own since even while a sensor is silent.
    const knownFloor = floor('f', {
      occupied: false,
      since,
      sensors: [sensor('a'), sensor('b', oldest)],
    });
    const [empty] = cardsOf(knownFloor);
    expect(empty.state).toBe('empty');
    expect(empty.since).toBe(since);

    // Without a silent sensor an unknown floor has no since.
    const [unknown] = cardsOf(floor('f', { occupied: null, sensors: [sensor('a')] }));
    expect(unknown.state).toBe('unknown');
    expect(unknown.since).toBeNull();
  });
});

function draw(part, overview, hass = EN, extra = {}) {
  if (!part.node.isConnected) document.body.appendChild(part.node);
  part.update({ hass, overview, data: null, path: [], narrow: false, ...extra });
  return part.node;
}

const HOUSE = message({
  floors: [
    floor('upstairs', {
      level: 1,
      rooms: [room('study', true), room('bedroom', false), room('attic', null, { sensors: [] })],
    }),
    floor('ground', { occupied: false }),
  ],
});

describe('the section', () => {
  it('is the whole width, when there is a floor', () => {
    expect(section.place).toBeUndefined();
    expect(section.visible({ overview: null })).toBe(false);
    expect(section.visible({ overview: message() })).toBe(false);
    expect(section.visible({ overview: HOUSE })).toBe(true);
    expect(create().node.className).toBe('wide floor-list');
  });

  it('has one labelled section per floor in the order of the message', () => {
    const node = draw(create(), HOUSE);
    const floors = [...node.children];
    expect(floors.map((f) => f.tagName)).toEqual(['SECTION', 'SECTION']);
    expect(floors.map((f) => f.querySelector('.top h2').textContent)).toEqual(['upstairs', 'ground']);
    for (const f of floors) expect(f.getAttribute('aria-labelledby')).toBe(f.querySelector('h2').id);
    expect(floors.map((f) => f.querySelector('.top .small').textContent)).toEqual(['1 occupied', '']);
  });

  it('draws each card: class, name, word, mark, address', () => {
    const node = draw(create(), HOUSE, EN, { prefix: '/silly_walks' });
    const cards = [...node.querySelectorAll('ul.rooms > li > a.room')];
    expect(cards.map((c) => [c.className, c.querySelector('strong').textContent, c.querySelector('.small').textContent])).toEqual([
      ['room in', 'Study', 'Occupied'],
      ['room', 'Bedroom', 'Empty'],
      ['room unknown-area', 'Attic', 'No sensor'],
      ['room', 'Whole floor', 'Empty'],
    ]);
    expect(cards.map((c) => c.getAttribute('href'))).toEqual([
      '/silly_walks/today/study',
      '/silly_walks/today/bedroom',
      '/silly_walks/today/attic',
      '/silly_walks/today/ground',
    ]);
    const marks = cards.map((c) => c.querySelector('.round > .mark'));
    expect(marks.map((m) => m.hidden)).toEqual([false, true, true, true]);
    expect(marks[0].className).toBe('mark little ok');
    expect(cards[0].querySelector('.round').getAttribute('aria-hidden')).toBe('true');
  });

  it('shows a moon on a room where somebody sleeps, in both languages, and moves no card', () => {
    const make = (asleep) =>
      message({ floors: [floor('a', { rooms: [room('hall', false), room('den', true, { asleep }), room('loft', false)] })] });
    const part = create();
    document.body.appendChild(part.node);
    part.update({ hass: EN, overview: make(false), prefix: '/silly_walks' });
    const cards = [...part.node.querySelectorAll('a.room')];
    const order = cards.map((c) => c.getAttribute('href'));
    cards[1].focus();
    part.update({ hass: EN, overview: make(true), prefix: '/silly_walks' });
    expect([...part.node.querySelectorAll('a.room')]).toEqual(cards);
    expect(cards.map((c) => c.getAttribute('href'))).toEqual(order);
    expect(cards[1].className).toBe('room in');
    expect(cards[1].querySelector('.small').textContent).toBe('Asleep');
    const mark = cards[1].querySelector('.round > .mark');
    expect(mark.hidden).toBe(false);
    expect(mark.querySelector('path').getAttribute('d')).toBe(SYMBOLS.night);
    expect(document.activeElement).toBe(cards[1]);
    part.update({ hass: DE, overview: make(true), prefix: '/silly_walks' });
    expect(cards[1].querySelector('.small').textContent).toBe('Schläft');
    part.update({ hass: EN, overview: make(false), prefix: '/silly_walks' });
    expect(cards[1].querySelector('.small').textContent).toBe('Occupied');
    expect(mark.querySelector('path').getAttribute('d')).toBe(SYMBOLS.person);
    expect(document.activeElement).toBe(cards[1]);
  });

  it('marks a silent card with the exclamation mark only', () => {
    const overview = message({
      floors: [floor('a', { rooms: [room('hall', null), room('den', null, { sensors: [] })], sensors: [sensor('a_1', 5)] })],
    });
    const cards = [...draw(create(), overview).querySelectorAll('a.room')];
    expect(cards.map((c) => c.className)).toEqual(['room unknown-area', 'room unknown-area']);
    const [silent, none] = cards.map((c) => c.querySelector('.mark'));
    expect(silent.hidden).toBe(false);
    expect(silent.className).toBe('mark little notice');
    expect(none.hidden).toBe(true);
  });

  it('shows a floor that is not loaded without cards', () => {
    const node = draw(create(), message({ floors: [floor('cellar', { loaded: false })] }));
    expect(node.querySelector('.top .small').textContent).toBe('not available');
    expect(node.querySelectorAll('li').length).toBe(0);
    expect(node.querySelector('ul.rooms').hidden).toBe(true);
  });

  it('writes a name with markup as text', () => {
    const overview = message({
      floors: [{ ...floor('x', { rooms: [{ id: 'r', name: '<b>Den</b>', occupied: true, sensors: ['x_1'] }] }), name: '<b>Top</b>' }],
    });
    const node = draw(create(), overview);
    expect(node.querySelector('b')).toBeNull();
    expect(node.querySelector('h2').textContent).toBe('<b>Top</b>');
    expect(node.querySelector('a.room strong').textContent).toBe('<b>Den</b>');
  });

  it('speaks German', () => {
    const node = draw(create(), HOUSE, DE);
    expect([...node.querySelectorAll('.room .small')].map((s) => s.textContent)).toEqual([
      'Belegt',
      'Leer',
      'Kein Sensor',
      'Leer',
    ]);
    expect(node.querySelectorAll('a.room strong')[3].textContent).toBe('Ganzes Stockwerk');
    expect(node.querySelector('.top .small').textContent).toBe('1 belegt');
  });

  it('adds no node for 100 messages with other states, and keeps the focus', () => {
    const part = create();
    const states = [true, false, null];
    const overviewAt = (i) =>
      message({
        floors: [
          floor('upstairs', {
            occupied: states[(i + 1) % 3],
            rooms: [room('study', states[i % 3], { since: i }), room('bedroom', states[(i + 2) % 3])],
            sensors: i % 5 === 0 ? [sensor('s1', 7)] : [sensor('s1')],
          }),
          floor('ground', { occupied: states[i % 3] }),
        ],
      });
    draw(part, overviewAt(0));
    const nodes = [...part.node.querySelectorAll('*')];
    const link = part.node.querySelector('a.room');
    link.focus();
    const added = [];
    const observer = new MutationObserver((list) => added.push(...list.flatMap((record) => [...record.addedNodes])));
    observer.observe(part.node, { subtree: true, childList: true });
    for (let i = 0; i < 100; i += 1) draw(part, overviewAt(i), i % 2 ? EN : DE);
    observer.takeRecords().forEach((record) => added.push(...record.addedNodes));
    expect(added).toEqual([]);
    expect([...part.node.querySelectorAll('*')]).toEqual(nodes);
    expect(document.activeElement).toBe(link);

    const renamed = overviewAt(0);
    renamed.floors[0].rooms[0] = room('office', true);
    draw(part, renamed);
    observer.disconnect();
    expect(part.node.querySelector('a.room strong').textContent).toBe('Office');
  });
});

describe('the address of a card', () => {
  it('is the id of the room or of the whole floor, escaped', () => {
    expect(roomHref('/silly_walks', 'study')).toBe('/silly_walks/today/study');
    expect(roomHref('/x', 'a b')).toBe('/x/today/a%20b');
    expect(roomHref('', 'study')).toBe('/silly_walks/today/study');
  });
});

describe('the symbols', () => {
  it('are the fallback while ha-icon is not defined', () => {
    expect(customElements.get('ha-icon')).toBeUndefined();
    const node = chosenSymbol('mdi:sofa', 'home');
    expect(node.tagName.toLowerCase()).toBe('svg');
    expect(node.firstChild.getAttribute('d')).toBe(chosenSymbol(null, 'home').firstChild.getAttribute('d'));
  });

  it('have their own fallback for each level of a floor', () => {
    const levels = [0, 1, 2, 3, -1, null, 7].map(floorFallback);
    expect(levels).toEqual(['floor0', 'floor1', 'floor2', 'floor3', 'floor-1', 'home', 'home']);
    const paths = [0, 1, 2, 3, -1].map((level) => chosenSymbol(null, floorFallback(level)).firstChild.getAttribute('d'));
    expect(new Set(paths).size).toBe(5);
  });

  // Last: a custom element cannot be undefined again.
  it('are drawn by ha-icon when it is defined and a name is chosen', () => {
    customElements.define('ha-icon', class extends HTMLElement {});
    const node = chosenSymbol('mdi:sofa', 'area');
    expect(node.tagName).toBe('HA-ICON');
    expect(node.icon).toBe('mdi:sofa');
    expect(node.getAttribute('aria-hidden')).toBe('true');
    expect(node.className).toBe('symbol');
    // Without a name, or one that is no name of an icon, the fallback is drawn.
    expect(chosenSymbol(null, 'area').tagName.toLowerCase()).toBe('svg');
    expect(chosenSymbol('sofa', 'area').tagName.toLowerCase()).toBe('svg');
  });
});
