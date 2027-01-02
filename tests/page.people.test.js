// @vitest-environment jsdom
// The tab People and the page of a person (issue #288): the tab, the list, the
// page for every status, each row of "What counts now", an unknown id, and the
// way back with the focus.
import { afterEach, describe, expect, it } from 'vitest';
import { SYMBOLS } from '../custom_components/silly_walks/frontend/page/icons.js';
import { TEXTS, create, personHref, visible } from '../custom_components/silly_walks/frontend/page/people.js';
import { TEXTS as PERSON_TEXTS, create as createPerson } from '../custom_components/silly_walks/frontend/page/person.js';
import { TABS } from '../custom_components/silly_walks/frontend/page/tabs.js';
import { floor, household, message, person, room } from './page.data.js';

const hassOf = (language = 'en') => ({ language, locale: { language, time_format: '24' } });
const EN = hassOf('en');
const DE = hassOf('de');
const NOW = new Date(2027, 0, 2, 12, 0).getTime();
const at = (h, m) => new Date(2027, 0, 2, h, m).getTime() / 1000;

const ALEX = person('p1', 'Alex', 'home', { since: at(11, 35), color: '#cc3366' });
const ROBIN = person('p2', 'Robin', 'asleep', { since: at(14, 5) - 3600 * 5, sleeping: true });
const SAM = person('p3', 'Sam', 'away', { since: at(9, 0) });
const FLOORS = [floor('flat', { rooms: [room('study', true)] })];

const overviewOf = (people, extra = {}) =>
  message({ floors: FLOORS, household: people === null ? undefined : household({ people, ...extra }) });

afterEach(() => document.body.replaceChildren());

function drawn(overview, { hass = EN, path = [] } = {}) {
  const part = create();
  document.body.appendChild(part.node);
  const context = { overview, hass, prefix: '/silly_walks', path, now: NOW };
  part.update(context);
  return { part, again: (next) => part.update({ ...context, ...next }) };
}

function page(id, overview, hass = EN) {
  const part = createPerson(id);
  const wrap = document.createElement('div');
  document.body.appendChild(wrap);
  part.update({ overview, hass, prefix: '/silly_walks', now: NOW });
  wrap.append(...part.nodes);
  return { part, wrap };
}

describe('the tab', () => {
  const tab = TABS.find((candidate) => candidate.id === 'people');

  it('stands between Plan and Setup', () => {
    const ids = TABS.map((candidate) => candidate.id);
    expect(ids.indexOf('people')).toBe(ids.indexOf('plan') + 1);
    expect(ids.indexOf('setup')).toBe(ids.indexOf('people') + 1);
  });

  it('is shown with people and hidden without', () => {
    expect(tab.visible({ overview: overviewOf([ALEX]) })).toBe(true);
    expect(tab.visible({ overview: overviewOf([]) })).toBe(false);
    expect(tab.visible({ overview: overviewOf(null) })).toBe(false);
    expect(visible({ overview: null })).toBe(false);
  });

  it('is named and drawn in both languages', () => {
    expect(tab.label(EN)).toBe('People');
    expect(tab.label(DE)).toBe('Personen');
    expect(tab.icon().querySelector('path').getAttribute('d')).toBe(SYMBOLS.people);
  });

  it('has the same keys in both languages', () => {
    expect(Object.keys(TEXTS.de)).toEqual(Object.keys(TEXTS.en));
    expect(Object.keys(PERSON_TEXTS.de)).toEqual(Object.keys(PERSON_TEXTS.en));
  });
});

describe('the list', () => {
  it.each([
    ['en', EN, 'People and visitors', 'At home since 11:35', 'Asleep since 09:05', 'Away since 09:00'],
    ['de', DE, 'Personen und Besuch', 'Zu Hause seit 11:35', 'Schläft seit 09:05', 'Weg seit 09:00'],
  ])('shows every person with state and since when, %s', (_name, hass, heading, home, asleep, away) => {
    const { part } = drawn(overviewOf([ALEX, ROBIN, SAM]), { hass });
    const kids = [...part.node.children];
    expect(kids[0].matches('p.small.wide')).toBe(true);
    expect(kids[0].textContent).toBe(heading);
    const boxes = part.node.querySelectorAll('section.box.third');
    expect(boxes).toHaveLength(4);
    const lines = [...boxes].slice(0, 3).map((box) => box.querySelector('a.row .small').textContent);
    expect(lines).toEqual([home, asleep, away]);
    const links = [...part.node.querySelectorAll('a.row')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/silly_walks/people/p1',
      '/silly_walks/people/p2',
      '/silly_walks/people/p3',
    ]);
    expect(links[0].querySelector('.person').textContent).toBe('A');
    expect(links[0].querySelector('.person').style.getPropertyValue('--person')).toBe('#cc3366');
  });

  it('draws the symbol of the status and the reason below the row', () => {
    const { part } = drawn(overviewOf([ALEX, ROBIN, SAM]));
    const paths = [...part.node.querySelectorAll('a.row')].map((link) => link.querySelector('svg.symbol path').getAttribute('d'));
    expect(paths).toEqual([SYMBOLS.home, SYMBOLS.night, SYMBOLS.walk]);
    const reasons = [...part.node.querySelectorAll('section.box.third > p.small')].map((p) => p.textContent);
    expect(reasons.slice(0, 3)).toEqual([
      'Home Assistant sees them at home',
      'The sleep signal is on',
      'Home Assistant says away',
    ]);
    expect(part.node.querySelector('a.row').lastElementChild.querySelector('path').getAttribute('d')).toBe(SYMBOLS.arrow);
  });

  it('writes a name as text, never as markup', () => {
    const { part } = drawn(overviewOf([person('p1', '<b>Alex</b>')]));
    expect(part.node.querySelector('a.row strong').textContent).toBe('<b>Alex</b>');
    expect(part.node.querySelector('a.row b')).toBeNull();
  });

  it.each([
    [true, EN, 'Here', 'Visitors count as "somebody is there", but do not end holidays.'],
    [false, EN, 'Nobody', 'Visitors count as "somebody is there", but do not end holidays.'],
    [true, DE, 'Da', 'Besuch zählt als «jemand ist da», beendet aber keine Ferien.'],
    [false, DE, 'Niemand', 'Besuch zählt als «jemand ist da», beendet aber keine Ferien.'],
  ])('ends with the visitors, here %s', (here, hass, word, note) => {
    const { part } = drawn(overviewOf([ALEX], { visitors: here }), { hass });
    const box = part.node.lastElementChild;
    expect(box.matches('section.box.third')).toBe(true);
    expect(box.querySelector('.round path').getAttribute('d')).toBe(SYMBOLS.visitors);
    expect(box.querySelector('.value').textContent).toBe(word);
    expect(box.querySelector('p.small').textContent).toBe(note);
  });

  it('keeps its nodes and the focus when a new message comes', () => {
    const { part, again } = drawn(overviewOf([ALEX, SAM]));
    const link = part.node.querySelector('a.row');
    const children = [...part.node.children];
    link.focus();
    again({ overview: overviewOf([{ ...ALEX, status: 'asleep', reason: 'asleep' }, SAM], { visitors: true }), hass: DE });
    expect([...part.node.children]).toEqual(children);
    expect(part.node.querySelector('a.row')).toBe(link);
    expect(document.activeElement).toBe(link);
    expect(link.querySelector('.small').textContent).toBe('Schläft seit 11:35');
  });
});

describe('the page of a person', () => {
  it.each([
    ['home', ALEX, 'Alex', 'At home', 'Since 11:35, Home Assistant sees them at home', 'Seit 11:35, Home Assistant sieht sie zu Hause', 'Zu Hause'],
    ['asleep', ROBIN, 'Robin', 'Asleep', 'Since 09:05, The sleep signal is on', 'Seit 09:05, Das Schlaf-Zeichen ist an', 'Schläft'],
    ['away', SAM, 'Sam', 'Away', 'Since 09:00, Home Assistant says away', 'Seit 09:00, Laut Home Assistant weg', 'Weg'],
  ])('for a person who is %s, in both languages', (_status, one, name, word, en, de, wordDe) => {
    const overview = overviewOf([one]);
    const english = page(one.id, overview, EN);
    expect(english.part.heading.textContent).toBe(name);
    expect(english.wrap.querySelector('.way-back a').getAttribute('href')).toBe('/silly_walks/people');
    expect(english.wrap.querySelector('.box strong').textContent).toBe(word);
    expect(english.wrap.querySelector('.box .small').textContent).toBe(en);
    document.body.replaceChildren();
    const german = page(one.id, overview, DE);
    expect(german.wrap.querySelector('.box strong').textContent).toBe(wordDe);
    expect(german.wrap.querySelector('.box .small').textContent).toBe(de);
  });

  it('says "Unknown" for a person without a status', () => {
    const { wrap } = page('p1', overviewOf([person('p1', 'Alex', null, { reason: 'no_data' })]));
    expect(wrap.querySelector('.box strong').textContent).toBe('Unknown');
  });

  it.each([
    [true, 'Home Assistant says: at home', 'Home Assistant meldet: zu Hause'],
    [false, 'Home Assistant says: away', 'Home Assistant meldet: weg'],
    [null, 'Home Assistant says: no data', 'Home Assistant meldet: keine Daten'],
  ])('has a row for the home signal %s', (value, en, de) => {
    const overview = overviewOf([{ ...ALEX, at_home: value }]);
    expect(rowsOf(page('p1', overview, EN).wrap)).toContain(en);
    document.body.replaceChildren();
    expect(rowsOf(page('p1', overview, DE).wrap)).toContain(de);
  });

  it.each([
    [true, 'Sleep switch or schedule: on', 'Schlaf-Schalter oder Plan: an'],
    [false, 'Sleep switch or schedule: off', 'Schlaf-Schalter oder Plan: aus'],
    [null, 'Sleep switch or schedule: no data', 'Schlaf-Schalter oder Plan: keine Daten'],
  ])('has a row for the sleep switch %s', (value, en, de) => {
    const overview = overviewOf([{ ...ALEX, sleep_mode: 'entity', sleeping: value }]);
    expect(rowsOf(page('p1', overview, EN).wrap)).toContain(en);
    document.body.replaceChildren();
    expect(rowsOf(page('p1', overview, DE).wrap)).toContain(de);
  });

  it('says that sleep is not recognised, and shows no sleep row', () => {
    const overview = overviewOf([{ ...ALEX, has_sleep: false, sleep_mode: 'none' }]);
    const rows = rowsOf(page('p1', overview).wrap);
    expect(rows).toContain('Sleep is not recognised for this person.');
    expect(rows.some((text) => text.startsWith('Sleep switch'))).toBe(false);
    document.body.replaceChildren();
    expect(rowsOf(page('p1', overview, DE).wrap)).toContain('Schlaf wird für diese Person nicht erkannt.');
  });

  it.each([
    [true, 0, 'Bed: occupied', 'Bett: belegt', 'Against it: nothing', 'Dagegen: nichts'],
    [false, 2, 'Bed: empty', 'Bett: leer', 'Against it: 2 on', 'Dagegen: 2 an'],
    [null, 1, 'Bed: no data', 'Bett: keine Daten', 'Against it: 1 on', 'Dagegen: 1 an'],
  ])('has the rows of signs: bed %s, %s against', (bed, against, bedEn, bedDe, againstEn, againstDe) => {
    const sleep = { reason: 'signs', since: null, bed, signs_on: 1, signs: 3, against_on: against };
    const overview = overviewOf([{ ...ROBIN, sleep_mode: 'signs', sleep }]);
    const en = rowsOf(page('p2', overview, EN).wrap);
    expect(en).toEqual(expect.arrayContaining([bedEn, 'Signs: 1 of 3 on', againstEn]));
    expect(en.some((text) => text.startsWith('Sleep switch'))).toBe(false);
    document.body.replaceChildren();
    expect(rowsOf(page('p2', overview, DE).wrap)).toEqual(expect.arrayContaining([bedDe, 'Zeichen: 1 von 3 an', againstDe]));
  });

  it('changes the rows with the mode and keeps the page nodes', () => {
    const signs = { ...ROBIN, sleep_mode: 'signs', sleep: { reason: 'signs', bed: true, signs_on: 1, signs: 2, against_on: 0 } };
    const { part, wrap } = page('p2', overviewOf([signs]));
    const nodes = [...wrap.querySelectorAll('.box')];
    const box = part.nodes.find((node) => node.querySelector?.('.row'));
    part.update({ overview: overviewOf([{ ...signs, sleep_mode: 'entity', sleep: null }]), hass: DE, prefix: '/silly_walks', now: NOW });
    expect(part.nodes.filter((node) => node.classList?.contains('box'))).toEqual(nodes);
    expect(box).toBeDefined();
  });

  it('has the row "by hand" only for that reason', () => {
    const byHand = overviewOf([{ ...ALEX, reason: 'by_hand' }]);
    expect(rowsOf(page('p1', byHand, EN).wrap)).toContain('Set by hand, until something really changes');
    document.body.replaceChildren();
    expect(rowsOf(page('p1', byHand, DE).wrap)).toContain('Von Hand gesetzt, bis wirklich etwas wechselt');
    document.body.replaceChildren();
    expect(rowsOf(page('p1', overviewOf([ALEX])).wrap)).not.toContain('Set by hand, until something really changes');
  });

  it('says why a person is asleep only while they are', () => {
    const asleep = page('p2', overviewOf([ROBIN]), EN).wrap.querySelector('.box:not(.timeline) > p.small');
    expect(asleep.hidden).toBe(false);
    expect(asleep.textContent).toBe('Asleep: at home and the sleep signal is on.');
    document.body.replaceChildren();
    expect(page('p2', overviewOf([ROBIN]), DE).wrap.querySelector('.box:not(.timeline) > p.small').textContent).toBe(
      'Schläft: zu Hause und das Schlaf-Zeichen ist an.',
    );
    document.body.replaceChildren();
    expect(page('p1', overviewOf([ALEX])).wrap.querySelector('.box:not(.timeline) > p.small').hidden).toBe(true);
  });

  it('says so for an id nobody has, with the way back', () => {
    const one = page('nobody', overviewOf([ALEX]), EN);
    expect(one.wrap.textContent).toContain('This person is not set up.');
    expect(one.part.heading.hidden).toBe(true);
    expect(one.wrap.querySelector('.way-back a').getAttribute('href')).toBe('/silly_walks/people');
    document.body.replaceChildren();
    expect(page('nobody', overviewOf([ALEX]), DE).wrap.textContent).toContain('Diese Person ist nicht eingerichtet.');
  });

  it('writes the name as text', () => {
    const { wrap } = page('p1', overviewOf([person('p1', '<i>Alex</i>')]));
    expect(wrap.querySelector('h2').textContent).toBe('<i>Alex</i>');
    expect(wrap.querySelector('i')).toBeNull();
  });
});

/** The texts of the rows of "What counts now". */
function rowsOf(wrap) {
  return [...wrap.querySelectorAll('.box .row strong')].map((node) => node.textContent);
}

describe('the way there and back', () => {
  it('opens the page with the focus on the heading, and goes back to the row', () => {
    const overview = overviewOf([ALEX, SAM]);
    const { part, again } = drawn(overview);
    const link = part.node.querySelectorAll('a.row')[1];
    again({ path: ['p3'] });
    expect(part.node.querySelector('h2').textContent).toBe('Sam');
    expect(document.activeElement).toBe(part.node.querySelector('h2'));
    again({ path: [] });
    expect(part.node.querySelectorAll('a.row')[1]).toBe(link);
    expect(document.activeElement).toBe(link);
  });

  it('takes no focus when the page is opened directly', () => {
    drawn(overviewOf([ALEX]), { path: ['p1'] });
    expect(document.activeElement).toBe(document.body);
  });

  it('puts the focus on the way back when the id is nobody\'s', () => {
    const { part, again } = drawn(overviewOf([ALEX]));
    again({ path: ['nobody'] });
    expect(document.activeElement).toBe(part.node.querySelector('.way-back a'));
  });

  it('keeps the nodes of the page while a new message comes', () => {
    const { part, again } = drawn(overviewOf([ALEX]), { path: ['p1'] });
    const heading = part.node.querySelector('h2');
    heading.focus();
    again({ overview: overviewOf([{ ...ALEX, status: 'away', reason: 'away', at_home: false }]), hass: DE });
    expect(part.node.querySelector('h2')).toBe(heading);
    expect(document.activeElement).toBe(heading);
    expect(part.node.querySelector('.box strong').textContent).toBe('Weg');
  });

  it('decodes the id of the address', () => {
    expect(personHref('/silly_walks', 'a b')).toBe('/silly_walks/people/a%20b');
    const { part } = drawn(overviewOf([person('a b', 'Alex')]), { path: ['a%20b'] });
    expect(part.node.querySelector('h2').textContent).toBe('Alex');
  });
});
