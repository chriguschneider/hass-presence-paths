// @vitest-environment jsdom
// The page of the home (issue #289): `/today/~home`, the status, the six rules
// with the one that holds marked, the set-up link for admins, the way back.
import { afterEach, describe, expect, it } from 'vitest';
import { TEXTS, create, ruleThatHolds } from '../custom_components/silly_walks/frontend/page/home.js';
import { create as createToday } from '../custom_components/silly_walks/frontend/page/today.js';
import { SYMBOLS } from '../custom_components/silly_walks/frontend/page/icons.js';
import { floor, household, message, person, room } from './page.data.js';

const hassOf = (language = 'en', admin = true) => ({
  language,
  locale: { language, time_format: '24' },
  user: { is_admin: admin },
});
const EN = hassOf('en');
const DE = hassOf('de');
const NOW = new Date(2027, 0, 2, 12, 0).getTime();
const at = (h, m) => new Date(2027, 0, 2, h, m).getTime() / 1000;

const ALEX = person('p1', 'Alex', 'home');
const FLOORS = [floor('flat', { rooms: [room('study', true)] })];

const overviewOf = (home, extra = {}) =>
  message({ floors: FLOORS, household: household({ people: [ALEX], status: home.status, home, ...extra }) });

afterEach(() => document.body.replaceChildren());

function page(overview, hass = EN) {
  const part = create();
  const wrap = document.createElement('div');
  document.body.appendChild(wrap);
  const context = { overview, hass, prefix: '/silly_walks', now: NOW };
  part.update(context);
  wrap.append(...part.nodes);
  return { part, wrap, again: (next) => part.update({ ...context, ...next }) };
}

const marked = (wrap) => [...wrap.querySelectorAll('ol > li')].map((li) => !li.querySelector('.tag').hidden);

describe('the rules', () => {
  it('has the same keys in both languages', () => {
    expect(Object.keys(TEXTS.de)).toEqual(Object.keys(TEXTS.en));
  });

  it.each([
    ['holidays', { status: 'holidays', reason: 'holidays' }, 0],
    ['left', { status: 'away', reason: 'left' }, 1],
    ['away by hand', { status: 'away', reason: 'by_hand' }, 1],
    ['asleep', { status: 'asleep', reason: 'all_asleep' }, 2],
    ['home', { status: 'home', reason: 'somebody' }, 3],
    ['nobody', { status: 'away', reason: 'nobody' }, 4],
    ['unknown', { status: null, reason: 'no_data' }, 5],
  ])('marks only the rule that holds for %s', (_name, home, index) => {
    expect(ruleThatHolds(home)).toBe(index);
    const { wrap } = page(overviewOf(home));
    expect(marked(wrap)).toEqual([0, 1, 2, 3, 4, 5].map((n) => n === index));
    expect(wrap.querySelectorAll('ol > li[aria-current]')).toHaveLength(1);
  });

  it('lists six numbered rows with the words in English', () => {
    const { wrap } = page(overviewOf({ status: 'away', reason: 'nobody', away_minutes: 45 }));
    const rows = [...wrap.querySelectorAll('ol > li')];
    expect(rows).toHaveLength(6);
    expect(rows.map((li) => li.querySelector('.rule-n').textContent)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(rows.map((li) => li.querySelector('strong').textContent)).toEqual([
      'Holidays',
      'Away',
      'Asleep',
      'At home',
      'Away',
      'Unknown',
    ]);
    expect(rows.map((li) => li.querySelector('.small').textContent)).toEqual([
      'Set by hand, until somebody of the household comes home',
      '"We are leaving" was pressed',
      'Everybody who is at home sleeps',
      'Somebody is there, also a visitor',
      'Nobody has been there for 45 minutes',
      'No data to use',
    ]);
    expect(rows[4].querySelector('.tag').textContent).toBe('applies now');
    expect(wrap.querySelector('.box:not(.timeline) > h2').textContent).toBe('Why this status?');
    expect(wrap.querySelector('.box:not(.timeline) > p.small').textContent).toBe('From top to bottom, the first rule that fits applies.');
  });

  it.each([
    [EN, 1, 'Nobody has been there for 1 minute'],
    [EN, 5, 'Nobody has been there for 5 minutes'],
    [DE, 1, 'Seit 1 Minute ist niemand da'],
    [DE, 5, 'Seit 5 Minuten ist niemand da'],
  ])('uses the singular for one minute (%#)', (hass, minutes, text) => {
    const { wrap } = page(overviewOf({ status: 'away', reason: 'nobody', away_minutes: minutes }), hass);
    const rows = [...wrap.querySelectorAll('ol > li')];
    expect(rows[4].querySelector('.small').textContent).toBe(text);
  });

  it('says it in German', () => {
    const { wrap } = page(overviewOf({ status: 'away', reason: 'nobody', away_minutes: 45 }), DE);
    const rows = [...wrap.querySelectorAll('ol > li')];
    expect(rows.map((li) => li.querySelector('.small').textContent)).toEqual([
      'Von Hand, bis jemand vom Haushalt heimkommt',
      '«Wir gehen» gedrückt',
      'Alle, die zu Hause sind, schlafen',
      'Jemand ist da, auch Besuch',
      'Seit 45 Minuten ist niemand da',
      'Keine brauchbaren Daten',
    ]);
    expect(rows[4].querySelector('.tag').textContent).toBe('gilt jetzt');
    expect(wrap.querySelector('.box:not(.timeline) > h2').textContent).toBe('Warum dieser Status?');
    expect(wrap.querySelector('.box:not(.timeline) > p.small').textContent).toBe('Von oben nach unten, die erste passende Regel gilt.');
  });
});

describe('the status', () => {
  it.each([
    [EN, 'At home', 'Since 11:35, Alex is here', 'Perhaps empty'],
    [DE, 'Zu Hause', 'Seit 11:35, Alex ist da', 'Vielleicht leer'],
  ])('shows status, since and why, and the note, in %#', (hass, word, line, note) => {
    const { wrap, part } = page(
      overviewOf({ status: 'home', reason: 'somebody', person: 'p1', since: at(11, 35), perhaps_empty: true }),
      hass,
    );
    const box = wrap.querySelectorAll('.box')[0];
    expect(box.querySelector('strong').textContent).toBe(word);
    expect(box.querySelector('.small').textContent).toBe(line);
    const tag = box.querySelector('.tag');
    expect(tag.textContent).toBe(note);
    expect(tag.hidden).toBe(false);
    expect(box.querySelector('.round path').getAttribute('d')).toBe(SYMBOLS.home);
    expect(part.heading.textContent).toBe(hass === EN ? 'House' : 'Haus');
  });

  it('hides the note when it is not set and draws the symbol of the status', () => {
    const { wrap } = page(overviewOf({ status: 'asleep', reason: 'all_asleep', person: 'p1' }));
    const box = wrap.querySelectorAll('.box')[0];
    expect(box.querySelector('.tag').hidden).toBe(true);
    expect(box.querySelector('.round path').getAttribute('d')).toBe(SYMBOLS.night);
  });

  it('says "Unknown" without a status', () => {
    const { wrap } = page(overviewOf({ status: null, reason: 'no_data' }));
    const box = wrap.querySelectorAll('.box')[0];
    expect(box.querySelector('strong').textContent).toBe('Unknown');
    expect(box.classList.contains('unknown')).toBe(true);
  });

  it('shows the link to Setup to admins only', () => {
    const home = { status: 'home', reason: 'somebody', person: 'p1' };
    const admin = page(overviewOf(home), hassOf('en', true));
    const link = admin.wrap.querySelector('.box a.button');
    expect(link.hidden).toBe(false);
    expect(link.getAttribute('href')).toBe('/silly_walks/setup');
    expect(link.textContent).toBe('Set up');
    document.body.replaceChildren();
    const guest = page(overviewOf(home), hassOf('en', false));
    expect(guest.wrap.querySelector('.box a.button').hidden).toBe(true);
    document.body.replaceChildren();
    expect(page(overviewOf(home), hassOf('de', true)).wrap.querySelector('.box a.button').textContent).toBe('Einrichten');
  });

  it('points the way back to Today', () => {
    const { wrap } = page(overviewOf({ status: 'home', reason: 'somebody' }));
    expect(wrap.querySelector('.way-back a').getAttribute('href')).toBe('/silly_walks/today');
  });

  it('says so without a household', () => {
    const none = message({ floors: FLOORS });
    const { wrap } = page(none);
    expect(wrap.textContent).toContain('No people are set up.');
    expect(wrap.querySelector('ol')).toBeNull();
    document.body.replaceChildren();
    expect(page(none, DE).wrap.textContent).toContain('Es sind keine Personen eingerichtet.');
  });

  it('keeps its nodes and the focus when a new message comes', () => {
    const { part, wrap, again } = page(overviewOf({ status: 'home', reason: 'somebody', person: 'p1' }));
    const items = [...wrap.querySelectorAll('ol > li')];
    part.heading.focus();
    again({ overview: overviewOf({ status: 'away', reason: 'nobody' }), hass: DE });
    expect([...wrap.querySelectorAll('ol > li')]).toEqual(items);
    expect(document.activeElement).toBe(part.heading);
    expect(marked(wrap)[4]).toBe(true);
    expect(wrap.querySelector('strong').textContent).toBe('Weg');
  });
});

describe('the address /today/~home', () => {
  const overview = overviewOf({ status: 'home', reason: 'somebody', person: 'p1' });
  const draw = (path) => {
    const part = createToday();
    document.body.appendChild(part.node);
    const context = { overview, hass: EN, prefix: '/silly_walks', path, now: NOW };
    part.update(context);
    return { part, again: (next) => part.update({ ...context, ...next }) };
  };

  it('opens the page, focuses the heading, and goes back to the tile', () => {
    const { part, again } = draw([]);
    expect(part.node.querySelector('a.box[href="/silly_walks/today/~home"]')).not.toBeNull();
    again({ path: ['~home'] });
    expect(part.node.querySelector('h2').textContent).toBe('House');
    expect(part.node.querySelector('ol')).not.toBeNull();
    expect(document.activeElement).toBe(part.node.querySelector('h2'));
    again({ path: [] });
    // The sections are drawn again, so the tile is a new node with the same address.
    const back = part.node.querySelector('a.box[href="/silly_walks/today/~home"]');
    expect(back).not.toBeNull();
    expect(document.activeElement).toBe(back);
  });

  it('takes no focus when opened directly', () => {
    const { part } = draw(['~home']);
    expect(part.node.querySelector('ol')).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});
