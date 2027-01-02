// @vitest-environment jsdom
// The home and the people on Today (issue #287): the words, the tiles, the
// status field with a household, and that nothing changes without one.
import { afterEach, describe, expect, it } from 'vitest';
import {
  TEXTS,
  homeLines,
  homeReason,
  personReason,
  section,
  statusWord,
  wordSince,
} from '../custom_components/silly_walks/frontend/page/household.js';
import { TEXTS as QUIPS, quipOf } from '../custom_components/silly_walks/frontend/page/quips.js';
import { SECTIONS } from '../custom_components/silly_walks/frontend/page/today.js';
import { create as createStatus, statusOf } from '../custom_components/silly_walks/frontend/page/status.js';
import { floor, household, message, person, room, sensor } from './page.data.js';

const hassOf = (language = 'en') => ({ language, locale: { language, time_format: '24' } });
const EN = hassOf('en');
const DE = hassOf('de');
const ALEX = person('p1', 'Alex', 'home', { color: '#cc3366' });
const ROBIN = person('p2', 'Robin', 'asleep');
const SAM = person('p3', 'Sam', 'away');

const FLOORS = [floor('flat', { rooms: [room('study', true), room('bedroom', false)] })];
const overviewOf = (withHousehold, extra = {}) => ({ ...message({ floors: FLOORS, household: withHousehold }), ...extra });

afterEach(() => document.body.replaceChildren());

function drawn(overview, hass = EN, extra = {}) {
  const part = section.create();
  document.body.appendChild(part.node);
  part.update({ overview, hass, prefix: '/silly_walks', ...extra });
  return part;
}

describe('the words', () => {
  it('have the same keys in both languages', () => {
    expect(Object.keys(TEXTS.de)).toEqual(Object.keys(TEXTS.en));
  });

  it.each([
    ['home', 'At home', 'Zu Hause'],
    ['asleep', 'Asleep', 'Schläft'],
    ['away', 'Away', 'Weg'],
    ['holidays', 'Holidays', 'Ferien'],
    [null, 'Unknown', 'Unbekannt'],
  ])('status %s', (status, en, de) => {
    expect(statusWord(status, EN)).toBe(en);
    expect(statusWord(status, DE)).toBe(de);
  });

  it('puts since when after the word, in both languages', () => {
    const since = new Date(2027, 0, 2, 9, 5).getTime() / 1000;
    const now = new Date(2027, 0, 2, 12, 0).getTime();
    expect(wordSince('asleep', since, EN, now)).toBe('Asleep since 09:05');
    expect(wordSince('asleep', since, DE, now)).toBe('Schläft seit 09:05');
    expect(wordSince('asleep', null, EN, now)).toBe('Asleep');
    expect(wordSince(null, since, EN, now)).toBe('Unknown');
  });

  it.each([
    [{ reason: 'home', can_stay_behind: false }, 'Home Assistant sees them at home', 'Home Assistant sieht sie zu Hause'],
    [
      { reason: 'home', can_stay_behind: true },
      'The signal is here, it may have been left behind',
      'Das Signal ist da, es kann liegen geblieben sein',
    ],
    [{ reason: 'leaving' }, 'Gone for a moment, still counts as at home', 'Kurz weg, zählt noch als zu Hause'],
    [{ reason: 'away' }, 'Home Assistant says away', 'Laut Home Assistant weg'],
    [{ reason: 'asleep' }, 'The sleep signal is on', 'Das Schlaf-Zeichen ist an'],
    [{ reason: 'by_hand' }, 'Set by hand', 'Von Hand gesetzt'],
    [
      { reason: 'asleep', sleep_mode: 'signs', sleep: { reason: 'signs' } },
      'In bed, and a sign of their own',
      'Im Bett, und ein eigenes Zeichen',
    ],
    [{ reason: 'asleep', sleep_mode: 'signs', sleep: { reason: 'by_hand' } }, 'Set by hand', 'Von Hand gesetzt'],
    [{ reason: 'asleep', sleep_mode: 'entity', sleep: null }, 'The sleep signal is on', 'Das Schlaf-Zeichen ist an'],
    [{ reason: 'no_data' }, 'No data from Home Assistant', 'Keine Daten aus Home Assistant'],
    [{ reason: 'something else' }, '', ''],
  ])('reason of a person %j', (one, en, de) => {
    expect(personReason(one, EN)).toBe(en);
    expect(personReason(one, DE)).toBe(de);
  });

  it.each([
    ['somebody', 'Alex came home', 'Alex kam heim'],
    ['visitors', 'Visitors are here', 'Besuch ist da'],
    ['perhaps_empty', 'Only signals that can stay behind are here', 'Nur Signale, die liegen bleiben können, sind da'],
    ['all_asleep', 'Alex was the last to fall asleep', 'Alex ist zuletzt eingeschlafen'],
    ['nobody', 'Nobody is there', 'Niemand ist da'],
    ['holidays', 'Set by hand', 'Von Hand gesetzt'],
    ['left', '"We are leaving" was pressed', '«Wir gehen» gedrückt'],
    ['still_here', 'Alex is still here', 'Alex ist noch da'],
    ['unheard of', '', ''],
  ])('reason of the home %s', (reason, en, de) => {
    const one = household({ people: [ALEX], home: { reason, person: 'p1' } });
    expect(homeReason(one, EN)).toBe(en);
    expect(homeReason(one, DE)).toBe(de);
  });
});

describe('the row of tiles', () => {
  it('is in SECTIONS after needs and before the rooms', () => {
    const ids = SECTIONS.map((one) => one.id);
    expect(ids.indexOf('household')).toBe(ids.indexOf('needs') + 1);
    expect(ids.indexOf('household')).toBeLessThan(ids.indexOf('house'));
  });

  it('is only there with a household', () => {
    expect(section.visible({ overview: overviewOf(undefined) })).toBe(false);
    expect(section.visible({ overview: overviewOf(null) })).toBe(false);
    expect(section.visible({ overview: overviewOf(household()) })).toBe(true);
  });

  it('shows the home, the people in order, and the visitors, in English', () => {
    const one = household({
      status: 'asleep',
      visitors: true,
      people: [ALEX, ROBIN, SAM],
      home: { reason: 'all_asleep', person: 'p2', perhaps_empty: true },
    });
    const part = drawn(overviewOf(one));
    expect(part.node.querySelector('h2.small').textContent).toBe('House and people');
    const tiles = [...part.node.querySelectorAll('.people > a.box')];
    expect(tiles.map((tile) => tile.getAttribute('href'))).toEqual([
      '/silly_walks/today/~home',
      '/silly_walks/people/p1',
      '/silly_walks/people/p2',
      '/silly_walks/people/p3',
      '/silly_walks/people',
    ]);
    const words = tiles.map((tile) => [...tile.querySelectorAll('strong, .text > span')].map((n) => n.textContent));
    expect(words[0]).toEqual(['House', 'Asleep', 'Robin was the last to fall asleep', 'Perhaps empty']);
    expect(words[1]).toEqual(['Alex', 'At home', '', '']);
    expect(words[2]).toEqual(['Robin', 'Asleep', '', '']);
    expect(words[3]).toEqual(['Sam', 'Away', '', '']);
    expect(words[4]).toEqual(['Visitors', 'Here', '', '']);
    const badge = tiles[1].querySelector('span.person');
    expect(badge.textContent).toBe('A');
    expect(badge.style.getPropertyValue('--person')).toBe('#cc3366');
  });

  it('shows the same in German, with nobody as visitors', () => {
    const one = household({ status: 'away', people: [SAM] });
    const part = drawn(overviewOf(one), DE);
    expect(part.node.querySelector('h2').textContent).toBe('Haus und Personen');
    const tiles = [...part.node.querySelectorAll('.people > a.box')];
    expect(tiles[0].textContent).toContain('Haus');
    expect(tiles[0].textContent).toContain('Weg');
    expect(tiles[1].textContent).toContain('Sam');
    expect(tiles[2].textContent).toContain('Besuch');
    expect(tiles[2].textContent).toContain('Niemand');
  });

  it.each([
    ['home', 'M10,20V14'],
    ['asleep', 'M17.75,4.09'],
    ['away', 'M14.12,10H19'],
    ['holidays', 'M14.12,10H19'],
    [null, 'M10,20V14'],
  ])('draws the symbol of the home at %s', (status, start) => {
    const part = drawn(overviewOf(household({ status })));
    const path = part.node.querySelector('.people > a.box .round path');
    expect(path.getAttribute('d').startsWith(start)).toBe(true);
  });

  it('says every status of a person on the tile, in both languages', () => {
    const people = [person('a', 'Alex', 'home'), person('b', 'Robin', 'asleep'), person('c', 'Sam', 'away'), person('d', 'Kim', null)];
    const one = household({ people });
    for (const [hass, expected] of [
      [EN, ['At home', 'Asleep', 'Away', 'Unknown']],
      [DE, ['Zu Hause', 'Schläft', 'Weg', 'Unbekannt']],
    ]) {
      const part = drawn(overviewOf(one), hass);
      const tiles = [...part.node.querySelectorAll('.people > a.box')].slice(1, 5);
      expect(tiles.map((tile) => tile.querySelector('.text > span').textContent)).toEqual(expected);
      part.node.remove();
    }
  });

  it('writes names as text, never as markup, and ignores a colour that is none', () => {
    const bad = person('x', '<img src=x onerror=alert(1)>', 'home', { color: 'red; background: url(x)' });
    const part = drawn(overviewOf(household({ people: [bad] })));
    expect(part.node.querySelector('img')).toBeNull();
    expect(part.node.querySelectorAll('.people > a.box')[1].querySelector('strong').textContent).toBe('<img src=x onerror=alert(1)>');
    expect(part.node.querySelector('span.person').style.getPropertyValue('--person')).toBe('var(--accent)');
  });

  it('100 messages with other states add no node and keep the focus', () => {
    const states = ['home', 'asleep', 'away', null];
    const one = (i) =>
      household({
        status: states[i % 4] ?? 'holidays',
        visitors: i % 2 === 0,
        people: [person('p1', 'Alex', states[i % 4]), person('p2', 'Robin', states[(i + 1) % 4])],
        home: { perhaps_empty: i % 3 === 0, reason: ['nobody', 'visitors', 'left'][i % 3] },
      });
    const part = drawn(overviewOf(one(0)));
    const tile = part.node.querySelectorAll('.people > a.box')[1];
    tile.focus();
    const nodes = [...part.node.querySelectorAll('*')];
    const observer = new MutationObserver(() => {});
    observer.observe(part.node, { subtree: true, childList: true });
    for (let i = 0; i < 100; i += 1) {
      part.update({ overview: overviewOf(one(i)), hass: i % 2 ? EN : DE, prefix: '/silly_walks' });
    }
    expect(observer.takeRecords().filter((record) => record.type === 'childList')).toEqual([]);
    expect([...part.node.querySelectorAll('*')]).toEqual(nodes);
    expect(document.activeElement).toBe(tile);
  });
});

describe('the status field with a household', () => {
  const today = (overview, hass = EN) => statusOf(overview, hass);

  it('is as before without a household', () => {
    const plain = message({ floors: FLOORS });
    expect(today(plain)).toEqual(today({ ...plain, household: null }));
    expect(today(plain).headline).toBe('1 of 2 rooms occupied');
    expect(today(overviewOf(household({ status: null })))).toEqual(today(plain));
  });

  it('puts the word of the home first, then the rooms', () => {
    const status = today(overviewOf(household({ status: 'home' })));
    expect(status.headline).toBe('At home');
    expect(status.text).toBe('1 of 2 rooms occupied · All sensors report');
    expect(status.state).toBe('fine');
    expect(today(overviewOf(household({ status: 'home' })), DE).headline).toBe('Zu Hause');
  });

  it('says "Perhaps empty" first at home', () => {
    const one = household({ status: 'home', home: { perhaps_empty: true } });
    expect(today(overviewOf(one)).text).toBe('Perhaps empty · 1 of 2 rooms occupied · All sensors report');
  });

  it('says everybody is asleep, or else the rooms', () => {
    const all = household({ status: 'asleep', home: { reason: 'all_asleep', person: 'p1' }, people: [ALEX] });
    expect(today(overviewOf(all))).toMatchObject({ headline: 'Asleep', text: 'Everybody is asleep' });
    expect(today(overviewOf(all), DE)).toMatchObject({ headline: 'Schläft', text: 'Alle schlafen' });
    const some = household({ status: 'asleep', home: { reason: 'nobody' } });
    expect(today(overviewOf(some)).text).toBe('1 of 2 rooms occupied · All sensors report');
  });

  it('says nobody is there when away and on holidays', () => {
    expect(today(overviewOf(household({ status: 'away' })))).toMatchObject({ headline: 'Away', text: 'Nobody is there' });
    expect(today(overviewOf(household({ status: 'holidays' })))).toMatchObject({
      headline: 'Holidays',
      text: 'Nobody is there until somebody comes home',
    });
    expect(today(overviewOf(household({ status: 'away' })), DE).text).toBe('Niemand ist da');
    expect(today(overviewOf(household({ status: 'holidays' })), DE).text).toBe('Niemand ist da, bis jemand heimkommt');
  });

  it('adds what needs somebody, and keeps the colour', () => {
    const silent = floor('flat', { rooms: [room('study', false)], sensors: [sensor('s1', 1000)] });
    const overview = { ...message({ floors: [silent], household: household({ status: 'away' }) }) };
    expect(today(overview)).toEqual({
      state: 'note',
      headline: 'Away',
      text: 'Nobody is there · One sensor is silent',
    });
  });

  it('leaves old data to the old sentence', () => {
    const status = statusOf(overviewOf(household({ status: 'away' })), EN, 1000);
    expect(status.headline).toMatch(/^No data since /);
  });

  it('has expressions for away, holidays and asleep, none when plain', () => {
    expect(QUIPS.en.away).toBe('Ministry closed');
    expect(QUIPS.en.holidays).toBe("Where's Kevin?");
    expect(QUIPS.de.away).toBe('Ministerium geschlossen');
    expect(QUIPS.de.holidays).toBe('Ist Kevin dabei?');
    expect(quipOf('away', EN, true)).toBe('');
    const field = (status, hass = EN, extra = {}) => {
      const one = createStatus();
      one.update({ overview: overviewOf(household({ status }), extra), hass, data: {} });
      return one.node.querySelector('.quip').textContent;
    };
    expect(field('away')).toBe(' · Ministry closed');
    expect(field('holidays')).toBe(" · Where's Kevin?");
    expect(field('away', DE)).toBe(' · Ministerium geschlossen');
    expect(field('holidays', DE)).toBe(' · Ist Kevin dabei?');
    expect(field('away', EN, { plain: true })).toBe('');
    expect(field('asleep')).toBe(' · Good night, John-Boy');
    expect(field('asleep', DE)).toBe(' · Gute Nacht, John-Boy');
    expect(field('asleep', EN, { plain: true })).toBe('');
    expect(field('home')).toBe(' · All walks approved');
  });

  it('keeps its nodes over 100 messages with and without a household', () => {
    const field = createStatus();
    document.body.appendChild(field.node);
    const states = ['home', 'asleep', 'away', 'holidays', null];
    field.update({ overview: overviewOf(household({ status: 'home' })), hass: EN, data: {} });
    const nodes = [...field.node.querySelectorAll('*')];
    for (let i = 0; i < 100; i += 1) {
      const status = states[i % 5];
      field.update({ overview: overviewOf(i % 7 === 0 ? null : household({ status })), hass: i % 2 ? EN : DE, data: {} });
    }
    expect([...field.node.querySelectorAll('*')]).toEqual(nodes);
  });
});

describe('homeLines', () => {
  it('is null while the status is unknown', () => {
    expect(homeLines(overviewOf(household({ status: null })), EN, { headline: 'x', text: null }, false)).toBeNull();
    expect(homeLines(overviewOf(null), EN, { headline: 'x', text: null }, false)).toBeNull();
  });
});
