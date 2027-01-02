// @vitest-environment jsdom
// The page of a room (issue #196): `/today/<id>` in Today. The state stands in
// the status field, with why and since when; the sensors and places below; a
// floor without rooms has a page too; the address, the focus, both languages.
import { afterEach, describe, expect, it } from 'vitest';
import { create } from '../custom_components/silly_walks/frontend/page/today.js';
import { REASONS, drawnRoomOf, findRoom } from '../custom_components/silly_walks/frontend/page/room.js';
import { SYMBOLS } from '../custom_components/silly_walks/frontend/page/icons.js';
import { floor, message, room, sensor } from './page.data.js';

const EN = { language: 'en', locale: { language: 'en', time_format: '24' } };
const DE = { language: 'de', locale: { language: 'de', time_format: '24' } };
const TODAY = new Date();
const at = (h, m) => new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate(), h, m).getTime() / 1000;

const place = (id, roomId, extra = {}) => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  room: roomId,
  occupied: null,
  since: null,
  reason: null,
  ...extra,
});

function contextOf(floors, path, { hass = EN, prefix = '/silly_walks', data = { waiting: false } } = {}) {
  return { hass, overview: message({ floors }), data, path, prefix, narrow: false };
}

const flat = (rooms, extra = {}) =>
  floor('flat', { rooms, sensors: [sensor('s1'), sensor('s2', at(16, 40))], ...extra });

const mounted = [];
function open(context) {
  const part = create();
  document.body.appendChild(part.node);
  part.update(context);
  mounted.push(part);
  return part;
}

afterEach(() => {
  while (mounted.length) mounted.pop().stop();
  document.body.replaceChildren();
});

const $ = (part, selector) => part.node.querySelector(selector);
const $$ = (part, selector) => [...part.node.querySelectorAll(selector)];

describe('the status field of a room', () => {
  const cases = [
    ['occupied', room('study', true, { since: at(14, 5), reason: 'seen' }), 'status wide ok', 'Occupied since 14:05', 'Somebody is seen', 'Belegt seit 14:05', 'Jemand wird gesehen', true],
    ['empty', room('study', false, { since: at(9, 30), reason: 'timeout' }), 'status wide', 'Empty since 09:30', 'Nobody has been seen since', 'Leer seit 09:30', 'Seither wurde niemand gesehen', false],
    ['silent', room('study', null, { sensors: ['s2'] }), 'status wide notice', 'Unknown since 16:40', 'Its sensor is silent', 'Unbekannt seit 16:40', 'Der Sensor meldet sich nicht', true],
    ['unknown', room('study', null, { sensors: ['s1'] }), 'status wide', 'Unknown', 'No sensor can say it right now', 'Unbekannt', 'Im Moment kann es kein Sensor sagen', false],
    ['none', room('study', null, { sensors: [] }), 'status wide', 'No sensor', 'Nothing here recognises anybody.', 'Kein Sensor', 'Hier gibt es nichts, das jemanden erkennt.', false],
  ];

  it.each(cases)('%s, in both languages', (state, current, className, en1, en2, de1, de2, marked) => {
    const part = open(contextOf([flat([current])], ['study']));
    const status = $(part, 'section.status');
    expect(status.className).toBe(className);
    expect(status.getAttribute('role')).toBe('status');
    expect(status.querySelector('strong > span:first-child').textContent).toBe(en1);
    expect(status.querySelector('p').textContent).toBe(en2);
    expect(status.querySelector('p').hidden).toBe(false);
    expect(status.querySelector('.mark').hidden).toBe(!marked);
    expect($$(part, '.box').some((box) => box.contains(status))).toBe(false);
    part.update(contextOf([flat([current])], ['study'], { hass: DE }));
    expect(status.querySelector('strong > span:first-child').textContent).toBe(de1);
    expect(status.querySelector('p').textContent).toBe(de2);
  });

  it('says who sleeps in a room, with the moon, in both languages', () => {
    const sleeping = room('study', false, { asleep: true, since: at(9, 30), reason: 'timeout' });
    const part = open(contextOf([flat([sleeping])], ['study']));
    const status = $(part, 'section.status');
    expect(status.className).toBe('status wide ok');
    expect(status.querySelector('strong > span:first-child').textContent).toBe('Asleep');
    expect(status.querySelector('p').textContent).toBe('Somebody whose room this is is asleep.');
    expect(status.querySelector('.mark path').getAttribute('d')).toBe(SYMBOLS.night);
    part.update(contextOf([flat([sleeping])], ['study'], { hass: DE }));
    expect(status.querySelector('strong > span:first-child').textContent).toBe('Schläft');
    expect(status.querySelector('p').textContent).toBe('Jemand, dessen Zimmer das ist, schläft.');
    part.update(contextOf([flat([{ ...sleeping, asleep: false }])], ['study']));
    expect(status.querySelector('p').textContent).toBe('Nobody has been seen since');
  });

  it('marks an occupied room with the person and a silent one with the notice', () => {
    const occupied = open(contextOf([flat([room('study', true, { reason: 'seen' })])], ['study']));
    expect($(occupied, 'section.status .mark').className).toBe('mark little ok');
    expect($(occupied, 'section.status .mark path').getAttribute('d')).toBe(SYMBOLS.person);
    const silent = open(contextOf([flat([room('study', null, { sensors: ['s2'] })])], ['study']));
    expect($(silent, 'section.status .mark').className).toBe('mark little notice');
  });

  it.each([
    ['seen', 'Somebody is seen', 'Jemand wird gesehen'],
    ['place', 'One of its places is occupied', 'Einer der Orte ist belegt'],
    ['recent', 'Somebody was seen a moment ago', 'Eben wurde noch jemand gesehen'],
    ['door', 'The door has stayed closed', 'Die Tür blieb seither zu'],
    ['held', 'Not seen, but nobody left', 'Nicht gesehen, aber niemand ist gegangen'],
    ['witness', 'Not seen, but a witness is on', 'Nicht gesehen, aber ein Zeuge ist an'],
    ['path_out', 'Somebody was seen leaving', 'Jemand wurde beim Gehen gesehen'],
    ['elsewhere', 'Everybody is seen elsewhere', 'Alle werden woanders gesehen'],
    ['timeout', 'Nobody has been seen since', 'Seither wurde niemand gesehen'],
    ['nobody_home', 'Nobody is home', 'Niemand ist zu Hause'],
    ['emergency_exit', 'The emergency exit time has passed', 'Die Notausgangszeit ist abgelaufen'],
  ])('says the reason %s', (reason, en, de) => {
    const floors = [flat([room('study', false, { reason })])];
    const part = open(contextOf(floors, ['study']));
    expect($(part, 'section.status p').textContent).toBe(en);
    part.update(contextOf(floors, ['study'], { hass: DE }));
    expect($(part, 'section.status p').textContent).toBe(de);
    expect(REASONS).toContain(reason);
  });

  it('has no second line without a known reason', () => {
    for (const reason of [undefined, null, 'unknown', 'nonsense']) {
      const part = open(contextOf([flat([room('study', false, { reason })])], ['study']));
      expect($(part, 'section.status p').hidden).toBe(true);
    }
  });
});

describe('what counts now', () => {
  it('lists the sensors that see the room, then its places', () => {
    const study = room('study', true, { sensors: ['s1', 's2'], reason: 'seen' });
    const current = flat([study, room('hall', false)], {
      rooms: [study, room('hall', false)],
    });
    current.places = [
      place('desk', 'study', { occupied: true, since: at(14, 5), reason: 'seen' }),
      place('sofa', 'study', { occupied: false, since: at(9, 0) }),
      place('bed', 'study'),
      place('mat', 'hall', { occupied: true }),
    ];
    const part = open(contextOf([current], ['study']));
    const box = $(part, 'section.box:not(.timeline)');
    expect(box.querySelector('h2').textContent).toBe('What counts now');
    const rows = [...box.querySelectorAll('.row')];
    expect(rows.map((row) => row.querySelector('strong').textContent)).toEqual([
      'Sensor s1',
      'Sensor s2',
      'Desk',
      'Sofa',
      'Bed',
    ]);
    expect(rows.map((row) => row.querySelector('.value').textContent)).toEqual([
      'Reports',
      'Silent since 16:40',
      'Occupied since 14:05',
      'Empty since 09:00',
      'Unknown',
    ]);
    expect(rows[1].querySelector('.mark.notice')).not.toBeNull();
    expect(rows[0].querySelector('.mark')).toBeNull();
    expect(rows[2].querySelector('.small').textContent).toBe('Somebody is seen');
    expect(rows[3].querySelector('.small').hidden).toBe(true);
    const button = box.querySelector('.actions a.button');
    expect(button.textContent).toBe('On the plan');
    expect(button.getAttribute('href')).toBe('/silly_walks/plan/flat');
    part.update(contextOf([current], ['study'], { hass: DE }));
    expect(box.querySelector('h2').textContent).toBe('Was gerade zählt');
    expect([...box.querySelectorAll('.value')].map((v) => v.textContent)).toEqual([
      'Meldet sich',
      'Still seit 16:40',
      'Belegt seit 14:05',
      'Leer seit 09:00',
      'Unbekannt',
    ]);
    expect(button.textContent).toBe('Auf dem Plan');
  });

  it('shows a room without places with its sensors only', () => {
    const part = open(contextOf([flat([room('study', false)])], ['study']));
    expect($$(part, '.box .row')).toHaveLength(1);
  });

  it('shows only the sentence and the button for a room no sensor sees', () => {
    const part = open(contextOf([flat([room('attic', null, { sensors: [] })])], ['attic']));
    expect($$(part, '.box .row')).toHaveLength(0);
    const sentence = $(part, '.box:not(.timeline) > p');
    expect(sentence.hidden).toBe(false);
    expect(sentence.textContent).toBe('Nothing here recognises anybody.');
    expect($(part, '.box .actions a.button')).not.toBeNull();
  });

  describe('with signals (ADR-0012)', () => {
    const signal = (name, state) => ({ name, state, since: null });
    const signals = [signal('Motion', 'on'), signal('Lamp', 'off'), signal('Door', 'missing'), signal('Old', 'stuck')];
    const withSignals = (extra = {}) =>
      flat([room('hall', true, { sensors: ['s1'], signals, reason: 'signal', ...extra })]);

    it('shows one row per signal after the sensors, in all four states and both languages', () => {
      const part = open(contextOf([withSignals()], ['hall']));
      const rows = $$(part, '.box .row');
      expect(rows.map((r) => r.querySelector('strong').textContent)).toEqual(['Sensor s1', 'Motion', 'Lamp', 'Door', 'Old']);
      expect(rows.slice(1).map((r) => r.querySelector('.value').textContent)).toEqual(['On', 'Quiet', 'Not available', 'Stuck']);
      part.update(contextOf([withSignals()], ['hall'], { hass: DE }));
      expect($$(part, '.box .row').slice(1).map((r) => r.querySelector('.value').textContent)).toEqual([
        'An',
        'Ruhig',
        'Nicht verfügbar',
        'Hängt',
      ]);
    });

    it('is not "no sensor" for a room with signals only', () => {
      const part = open(contextOf([withSignals({ sensors: [], occupied: null, reason: null })], ['hall']));
      expect($(part, 'section.status strong > span:first-child').textContent).toBe('Unknown');
      expect($(part, '.box:not(.timeline) > p').hidden).toBe(true);
    });

    it('has a sentence for every new reason, in both languages', () => {
      const expected = {
        signal: ['A signal reports somebody', 'Ein Signal meldet jemanden'],
        signal_recent: ['A signal reported somebody a moment ago', 'Eben hat ein Signal jemanden gemeldet'],
        signal_held: ['Nothing reports somebody, but something holds the room', 'Nichts meldet jemanden, aber etwas hält den Raum'],
        quiet: ['No signal since', 'Seither kein Signal'],
      };
      for (const [reason, [en, de]] of Object.entries(expected)) {
        expect(REASONS).toContain(reason);
        const part = open(contextOf([withSignals({ reason })], ['hall']));
        expect($(part, 'section.status p').textContent).toBe(en);
        part.update(contextOf([withSignals({ reason })], ['hall'], { hass: DE }));
        expect($(part, 'section.status p').textContent).toBe(de);
      }
    });

    it('has no "On the plan" for a room of a group', () => {
      const group = { ...floor('other', { rooms: [] }), plan: false, group: 'other', name: 'Other rooms' };
      group.rooms = [room('hall', true, { sensors: [], signals, reason: 'signal' })];
      const part = open(contextOf([group], ['hall']));
      expect($(part, '.box .actions').hidden).toBe(true);
      const drawn = open(contextOf([withSignals()], ['hall']));
      expect($(drawn, '.box .actions').hidden).toBe(false);
    });

    it('has no page for a group without rooms under its own id', () => {
      const group = { ...floor('other', { rooms: [] }), plan: false, group: 'other' };
      const part = open(contextOf([group], ['other']));
      expect($(part, 'section.status')).toBeNull();
    });
  });

  it('shows no count of people', () => {
    const part = open(contextOf([flat([{ ...room('study', true), people: 3 }])], ['study']));
    expect(part.node.textContent).not.toMatch(/\b3\b/);
  });
});

describe('a floor without rooms', () => {
  const bare = () => {
    const current = floor('flat', { occupied: true, since: at(14, 5), sensors: [sensor('s1'), sensor('s2')] });
    current.reason = 'seen';
    current.places = [place('desk', 'flat', { occupied: false, since: at(8, 0) })];
    return current;
  };

  it('has a page under the id of the floor, with all its sensors and places', () => {
    const part = open(contextOf([bare()], ['flat']));
    expect($(part, 'h2').textContent).toBe('flat');
    expect($(part, 'section.status').className).toBe('status wide ok');
    expect($(part, 'section.status strong').textContent).toBe('Somebody is here since 14:05');
    expect($$(part, '.box .row')).toHaveLength(3);
  });

  it('is in no floor that has rooms under its own id', () => {
    const part = open(contextOf([flat([room('study', false)])], ['flat']));
    expect($(part, '.box p').textContent).toBe('This room does not exist, or you may not see it.');
  });
});

describe('a room that is not there', () => {
  it('shows the arrow and the sentence, in both languages, for a missing id', () => {
    const floors = [flat([room('study', false)])];
    const part = open(contextOf(floors, ['nope']));
    expect($(part, 'a.button.round-only').getAttribute('href')).toBe('/silly_walks/today');
    expect($(part, 'a.button.round-only').getAttribute('aria-label')).toBe('Back');
    expect($(part, 'section.status')).toBeNull();
    expect(part.node.textContent).toBe('This room does not exist, or you may not see it.');
    part.update(contextOf(floors, ['nope'], { hass: DE }));
    expect($(part, 'a.button.round-only').getAttribute('aria-label')).toBe('Zurück');
    expect(part.node.textContent).toBe('Diesen Raum gibt es nicht, oder du darfst ihn nicht sehen.');
  });

  it('gives the sentence, not an error, when the room goes while it is shown', () => {
    const part = open(contextOf([flat([room('study', true)])], ['study']));
    expect($(part, 'section.status')).not.toBeNull();
    part.update(contextOf([flat([room('hall', true)])], ['study']));
    expect($(part, 'section.status')).toBeNull();
    expect(part.node.textContent).toContain('does not exist');
  });

  it('shows the name and "Not available" for a floor that is not loaded', () => {
    const part = open(contextOf([floor('flat', { loaded: false })], ['flat']));
    expect($(part, 'h2').textContent).toBe('flat');
    expect($(part, 'section.status')).toBeNull();
    expect(part.node.textContent).toBe('flatNot available');
    part.update(contextOf([floor('flat', { loaded: false })], ['flat'], { hass: DE }));
    expect(part.node.textContent).toBe('flatNicht verfügbar');
    expect(findRoom(message({ floors: [floor('flat', { loaded: false })] }), 'flat').card).toBeUndefined();
  });

  it('still shows the loading sentence first', () => {
    const context = { ...contextOf([flat([room('study', true)])], ['study']), data: { failed: true } };
    const part = open(context);
    expect($(part, 'section.status')).toBeNull();
    expect($(part, 'h2')).toBeNull();
  });
});

describe('the address', () => {
  const floors = [flat([room('study', true), room('hall', false)])];

  it('goes from the list to a room, to another room and back', () => {
    const part = open(contextOf(floors, []));
    expect($(part, '.floor-list')).not.toBeNull();
    part.update(contextOf(floors, ['study']));
    expect($(part, '.floor-list')).toBeNull();
    expect($(part, 'h2').textContent).toBe('Study');
    part.update(contextOf(floors, ['hall']));
    expect($(part, 'h2').textContent).toBe('Hall');
    part.update(contextOf(floors, []));
    expect($(part, '.floor-list')).not.toBeNull();
    expect($(part, 'section.status')).not.toBeNull();
  });

  it('decodes the id of the address', () => {
    const part = open(contextOf([flat([room('a b', true)])], ['a%20b']));
    expect($(part, 'h2').textContent).toBe('A b');
  });

  it('changes texts, and adds and removes no node, with a new message', () => {
    const part = open(contextOf(floors, ['study']));
    const before = $$(part, '*');
    part.update(contextOf([flat([room('study', false, { since: at(15, 0), reason: 'timeout' }), room('hall', false)])], ['study']));
    expect($$(part, '*')).toEqual(before);
    expect($(part, 'section.status strong').textContent).toBe('Empty since 15:00');
  });

  it('writes names as text, never as markup', () => {
    const current = flat([room('study', true, { name: '<img src=x onerror=alert(1)>' })]);
    current.places = [place('desk', 'study', { name: '<b>Desk</b>' })];
    current.sensors[0].name = '<i>S</i>';
    const part = open(contextOf([current], ['study']));
    expect($(part, 'h2').textContent).toBe('<img src=x onerror=alert(1)>');
    expect(part.node.querySelector('img, b, i')).toBeNull();
  });
});

describe('the focus', () => {
  const floors = [flat([room('study', true), room('hall', false)])];

  it('takes none when the page is opened directly, in a room or on the list', () => {
    const direct = open(contextOf(floors, ['study']));
    expect(document.activeElement).toBe(document.body);
    direct.update(contextOf(floors, ['study']));
    expect(document.activeElement).toBe(document.body);
    direct.stop();
    document.body.replaceChildren();
    mounted.length = 0;
    open(contextOf(floors, []));
    expect(document.activeElement).toBe(document.body);
  });

  it('goes to the heading when a room opens, and back to its card', () => {
    const part = open(contextOf(floors, []));
    part.update(contextOf(floors, ['study']));
    const heading = $(part, '.way-back h2');
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(heading);
    part.update(contextOf(floors, ['study']));
    part.update(contextOf(floors, ['hall']));
    expect(document.activeElement).toBe($(part, '.way-back h2'));
    part.update(contextOf(floors, []));
    const card = $(part, 'a.room[href="/silly_walks/today/hall"]');
    expect(document.activeElement).toBe(card);
  });

  it('goes to the arrow when the room does not exist', () => {
    const part = open(contextOf(floors, []));
    part.update(contextOf(floors, ['nope']));
    expect(document.activeElement).toBe($(part, 'a.round-only'));
  });
});

describe('the address of an area whose room is drawn', () => {
  const areaRoom = room('study_area', false, { name: 'Study', area: 'study_area', sensors: [] });
  const drawnRoom = room('01drawn', false, { name: 'Study', area: 'study_area' });
  const before = [flat([areaRoom])];
  const after = [flat([drawnRoom])];

  const go = (path) => window.history.pushState({}, '', path);
  const back = () =>
    new Promise((resolve) => {
      window.addEventListener('popstate', resolve, { once: true });
      window.history.back();
    });

  function listen() {
    const seen = [];
    const handler = (event) => seen.push(event.detail);
    window.addEventListener('location-changed', handler);
    return { seen, stop: () => window.removeEventListener('location-changed', handler) };
  }

  it('opens that room, the address bar follows without a new entry, and Back leads to Today', async () => {
    go('/silly_walks/today');
    go('/silly_walks/today/study_area');
    const part = open(contextOf(before, ['study_area']));
    const length = window.history.length;
    const changes = listen();
    part.update(contextOf(after, ['study_area']));
    changes.stop();
    expect(window.location.pathname).toBe('/silly_walks/today/01drawn');
    expect(window.history.length).toBe(length);
    expect(changes.seen).toEqual([{ replace: true }]);
    expect($(part, '.way-back h2').textContent).toBe('Study');
    expect($(part, 'section.status')).not.toBeNull();
    await back();
    expect(window.location.pathname).toBe('/silly_walks/today');
  });

  it('works for a bookmark, and for the address of the setup', () => {
    go('/silly_walks/today/study_area/setup');
    const hass = { ...EN, user: { is_admin: false } };
    const part = open(contextOf(after, ['study_area', 'setup'], { hass }));
    expect(window.location.pathname).toBe('/silly_walks/today/01drawn/setup');
    expect($(part, '.way-back h2').textContent).toBe('Study');
  });

  it('leaves the address of another page alone', () => {
    go('/config/areas');
    open(contextOf(after, ['study_area']));
    expect(window.location.pathname).toBe('/config/areas');
  });

  it('stays as before without a match', () => {
    go('/silly_walks/today/attic');
    const part = open(contextOf(after, ['attic']));
    expect(window.location.pathname).toBe('/silly_walks/today/attic');
    expect(part.node.textContent).toContain('This room does not exist');
    expect(drawnRoomOf(message({ floors: after }), '01drawn')).toBeNull();
    expect(drawnRoomOf(message({ floors: before }), 'study_area')).toBeNull();
  });
});

// The note is a status field like the room's own; only its first line tells them apart.
const noteOf = (part) =>
  $$(part, 'section.status').find((n) => /No data since|Keine Daten seit/.test(n.querySelector('strong').textContent));

describe('old data on the room page', () => {
  const lostAt = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate(), 14, 3).getTime();

  function studyFloor() {
    const study = room('study', true, { since: at(14, 5), reason: 'seen', sensors: ['s1'] });
    const current = flat([study]);
    current.places = [place('desk', 'study', { occupied: true, since: at(14, 5), reason: 'seen' })];
    return current;
  }

  it('shows the old-data note in both languages and keeps the last values', () => {
    const floors = [studyFloor()];
    const part = open(contextOf(floors, ['study'], { data: { waiting: false, since: lostAt } }));
    const note = noteOf(part);
    expect(note).not.toBeNull();
    expect(note.className).toBe('status wide');
    expect(note.getAttribute('role')).toBe('status');
    expect(note.querySelector('.mark').className).toBe('mark unknown');
    expect(note.querySelector('.mark span').textContent).toBe('?');
    expect(note.querySelector('strong').textContent).toBe('No data since 14:03');
    expect(note.querySelector('p').textContent).toBe('What you see is from then.');

    // Last room values stay visible.
    expect($(part, 'section.status strong > span:first-child').textContent).toBe('Occupied since 14:05');
    expect($(part, 'section.status.ok p').textContent).toBe('Somebody is seen');
    expect($$(part, 'section.box .row').map((r) => r.querySelector('.value').textContent)).toEqual([
      'Reports',
      'Occupied since 14:05',
    ]);

    // Switching language updates the note in place without recreating nodes.
    part.update(contextOf(floors, ['study'], { hass: DE, data: { waiting: false, since: lostAt } }));
    expect(noteOf(part)).toBe(note);
    expect(note.querySelector('strong').textContent).toBe('Keine Daten seit 14:03');
    expect(note.querySelector('p').textContent).toBe('Was du siehst, ist von dann.');
    expect($(part, 'section.status strong > span:first-child').textContent).toBe('Belegt seit 14:05');
  });

  it('has no note without data.since and removes it when fresh data arrives', () => {
    const floors = [studyFloor()];
    const part = open(contextOf(floors, ['study'], { data: { waiting: false, since: null } }));
    expect(noteOf(part)).toBeUndefined();
    expect(part.node.textContent).not.toContain('No data since');

    // Missing data object is treated as fresh too.
    part.update(contextOf(floors, ['study'], { data: null }));
    expect(noteOf(part)).toBeUndefined();

    // Connection lost -> note appears; connection back -> note disappears.
    part.update(contextOf(floors, ['study'], { data: { waiting: false, since: lostAt } }));
    expect(noteOf(part).querySelector('strong').textContent).toBe('No data since 14:03');
    part.update(contextOf(floors, ['study'], { data: { waiting: false, since: null } }));
    expect(noteOf(part)).toBeUndefined();
    expect($(part, 'section.status strong > span:first-child').textContent).toBe('Occupied since 14:05');
  });

  it('shows the note also when the floor is not loaded or the room is missing', () => {
    const part = open(contextOf([floor('flat', { loaded: false })], ['flat'], { data: { waiting: false, since: lostAt } }));
    expect(noteOf(part).querySelector('strong').textContent).toBe('No data since 14:03');
    expect($(part, '.box p').textContent).toBe('Not available');

    part.update(contextOf([floor('flat', { loaded: false })], ['flat'], { data: { waiting: false, since: null } }));
    expect(noteOf(part)).toBeUndefined();
    expect($(part, '.box p').textContent).toBe('Not available');
  });
});
