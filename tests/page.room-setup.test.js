// @vitest-environment jsdom
// The setup of a room from signals (issue #212): `/today/<id>/setup`, admins
// only. Role and minutes send the whole list with `room/save`, one request at a
// time; a failure puts the old value back; an overview message changes nothing
// on the rows. Invented room, invented entities.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { create } from '../custom_components/silly_walks/frontend/page/today.js';
import { MINUTE_STEPS, stepOf } from '../custom_components/silly_walks/frontend/page/room-setup.js';
import { floor, message, room } from './page.data.js';

const signal = (id, extra = {}) => ({
  entity_id: id,
  role: 'present',
  minutes: 5,
  min_minutes: 0,
  detector: true,
  ...extra,
});

function hassOf({ language = 'en', admin = true, answers = {}, states } = {}) {
  const calls = [];
  const hass = {
    language,
    locale: { language, time_format: '24' },
    user: { is_admin: admin },
    states: states ?? {
      'binary_sensor.desk': { state: 'on', attributes: { friendly_name: 'Desk presence' } },
      'light.lamp': { state: 'off', attributes: {} },
    },
    calls,
    callWS: vi.fn((msg) => {
      calls.push(msg);
      const answer = answers[msg.type];
      if (typeof answer === 'function') return answer(msg);
      return Promise.resolve(answer ?? {});
    }),
  };
  return hass;
}

const overview = () =>
  message({ floors: [floor('flat', { rooms: [room('study', false, { area: 'study_area' }), room('nook', false, { area: null })] })] });

const contextOf = (hass, path = ['study', 'setup']) => ({
  hass,
  overview: overview(),
  data: { waiting: false },
  path,
  prefix: '/silly_walks',
  narrow: false,
});

const mounted = [];
async function open(hass, path) {
  const part = create();
  document.body.appendChild(part.node);
  part.update(contextOf(hass, path));
  mounted.push(part);
  await flush();
  return part;
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  while (mounted.length) mounted.pop().stop();
  document.body.replaceChildren();
});

const $ = (part, selector) => part.node.querySelector(selector);
const $$ = (part, selector) => [...part.node.querySelectorAll(selector)];
const saves = (hass) => hass.calls.filter((call) => call.type === 'silly_walks/room/save');

const loaded = (signals, extra = {}) => ({ 'silly_walks/room': { name: 'Study', drawn: false, signals, candidates: [], ...extra } });

describe('the steps of the minutes', () => {
  it('are the ones of the issue', () => {
    expect(MINUTE_STEPS.slice(0, 12)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15]);
    expect(MINUTE_STEPS.slice(-8)).toEqual([60, 75, 90, 105, 120, 150, 180, 210, 240].slice(-8));
    expect(MINUTE_STEPS.length).toBe(29);
  });

  it('go up and down and stop at the ends and at min_minutes', () => {
    expect(stepOf(10, 1)).toBe(15);
    expect(stepOf(15, -1)).toBe(10);
    expect(stepOf(240, 1)).toBeNull();
    expect(stepOf(0, -1)).toBeNull();
    expect(stepOf(1, -1, 1)).toBeNull();
    expect(stepOf(2, -1, 1)).toBe(1);
    expect(stepOf(12, 1)).toBe(15);
    expect(stepOf(12, -1)).toBe(10);
  });
});

describe('the address', () => {
  it('shows the setup to an admin, with the arrow back to the room', async () => {
    const hass = hassOf({ answers: loaded([signal('binary_sensor.desk')]) });
    const part = await open(hass);
    expect($(part, 'h2').textContent).toBe('Study');
    expect($(part, 'h3').textContent).toBe('How do you know somebody is here?');
    expect($(part, 'a.round-only').getAttribute('href')).toBe('/silly_walks/today/study');
    expect(hass.calls[0]).toEqual({ type: 'silly_walks/room', area_id: 'study_area' });
  });

  it('shows the page of the room to a user who is no admin, and reads nothing', async () => {
    const hass = hassOf({ admin: false, answers: loaded([]) });
    const part = await open(hass);
    expect($(part, 'section.status')).not.toBeNull();
    expect($(part, 'h3')).toBeNull();
    expect(hass.calls).toEqual([]);
  });

  it('shows the room page for a room without an area', async () => {
    const hass = hassOf({ answers: loaded([]) });
    const part = await open(hass, ['nook', 'setup']);
    expect($(part, 'h3')).toBeNull();
    expect(hass.calls).toEqual([]);
  });

  it('is reached from a button on the page of a room with an area, for admins only', async () => {
    const admin = await open(hassOf(), ['study']);
    const button = $$(admin, 'a.button').find((a) => a.textContent === 'Set up');
    expect(button.hidden).toBe(false);
    expect(button.getAttribute('href')).toBe('/silly_walks/today/study/setup');
    const german = await open(hassOf({ language: 'de' }), ['study']);
    expect($$(german, 'a.button').some((a) => a.textContent === 'Einrichten')).toBe(true);
    const user = await open(hassOf({ admin: false }), ['study']);
    expect($$(user, 'a.button').find((a) => a.textContent === 'Set up').hidden).toBe(true);
    const none = await open(hassOf(), ['nook']);
    expect($$(none, 'a.button').find((a) => a.textContent === 'Set up').hidden).toBe(true);
  });
});

describe('a row', () => {
  it('has name, state as Home Assistant formats it, role and minutes, in both languages', async () => {
    const hass = hassOf({ answers: loaded([signal('binary_sensor.desk'), signal('light.lamp', { role: 'holds', detector: false })]) });
    hass.formatEntityState = (state) => `fmt ${state.state}`;
    const part = await open(hass);
    const rows = $$(part, '.row.signal');
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('strong').textContent).toBe('Desk presence');
    expect(rows[0].querySelector('.small').textContent).toBe('Now: fmt on');
    expect(rows[1].querySelector('strong').textContent).toBe('light.lamp');
    expect([...rows[0].querySelectorAll('label')].map((l) => l.textContent)).toEqual(['Somebody is there', 'Only holds']);
    expect(rows[0].querySelector('input[value="present"]').checked).toBe(true);
    expect(rows[1].querySelector('input[value="holds"]').checked).toBe(true);
    expect(rows[0].querySelector('.value').textContent).toBe('5 min');
    expect(rows[0].querySelector('.actions > button.button').textContent).toBe('Remove');

    const german = await open(hassOf({ language: 'de', answers: loaded([signal('binary_sensor.desk')]) }));
    const row = $(german, '.row.signal');
    expect(row.querySelector('.small').textContent).toBe('Jetzt: on');
    expect([...row.querySelectorAll('label')].map((l) => l.textContent)).toEqual(['Jemand da', 'Hält nur']);
    expect(row.querySelector('.actions > button.button').textContent).toBe('Entfernen');
    expect($(german, 'h3').textContent).toBe('Woran erkennt man, dass jemand da ist?');
  });

  it('says so when the entity has no state', async () => {
    const part = await open(hassOf({ states: {}, answers: loaded([signal('switch.gone')]) }));
    expect($(part, '.row.signal .small').textContent).toBe('Now: Not available');
  });
});

describe('the sentences', () => {
  const text = (part) => $$(part, 'p:not(.answer)').filter((p) => !p.hidden).map((p) => p.textContent);

  it('explains the roles, in both languages', async () => {
    const en = await open(hassOf({ answers: loaded([signal('binary_sensor.desk')]) }));
    expect(text(en)).toContain(
      'Somebody is there makes the room occupied. Only holds extends it, but never starts it (a light can be forgotten). The minutes say how long it goes on counting.',
    );
    const de = await open(hassOf({ language: 'de', answers: loaded([signal('binary_sensor.desk')]) }));
    expect(text(de)).toContain(
      'Jemand da macht den Raum belegt. Hält nur verlängert, macht ihn aber nie von selbst belegt (ein Licht kann vergessen gehen). Die Minuten sagen, wie lange es nachwirkt.',
    );
  });

  it('says that without a detector it is Unknown, never Empty', async () => {
    const lamp = signal('light.lamp', { role: 'holds', detector: false });
    const en = await open(hassOf({ answers: loaded([lamp]) }));
    expect(text(en)).toContain('No detector here sees whether somebody is still there. So without a signal it says Unknown, never Empty.');
    const de = await open(hassOf({ language: 'de', answers: loaded([lamp]) }));
    expect(text(de)).toContain('Hier sieht kein Melder, ob noch jemand da ist. Darum heisst es ohne Signal «Unbekannt» und nie «Leer».');
    const detector = await open(hassOf({ answers: loaded([lamp, signal('binary_sensor.desk')]) }));
    expect(text(detector).some((t) => t.startsWith('No detector'))).toBe(false);
  });

  it('has no choice of role for a drawn room, and says who decides', async () => {
    const answers = loaded([signal('binary_sensor.desk')], { drawn: true });
    const en = await open(hassOf({ answers }));
    expect($(en, '.choice').hidden).toBe(true);
    expect(text(en)).toContain('The presence sensor decides here, these signals only hold.');
    const de = await open(hassOf({ language: 'de', answers }));
    expect(text(de)).toContain('Hier entscheidet der Präsenzsensor, diese Signale halten nur.');
  });

  it('says that nothing is set, in both languages', async () => {
    const en = await open(hassOf({ answers: loaded([]) }));
    expect(text(en)).toEqual(['Nothing is set for this room. It shows as No sensor.']);
    const de = await open(hassOf({ language: 'de', answers: loaded([]) }));
    expect(text(de)).toEqual(['Für diesen Raum ist nichts eingetragen. Er erscheint als «Kein Sensor».']);
  });
});

describe('saving', () => {
  const click = (node) => node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const buttons = (row) => [...row.querySelectorAll('.stepper > button')];

  it('sends the whole list when the role changes', async () => {
    const hass = hassOf({
      answers: loaded([signal('binary_sensor.desk'), signal('light.lamp', { role: 'holds', minutes: 10, detector: false })]),
    });
    const part = await open(hass);
    const input = $$(part, '.row.signal')[0].querySelector('input[value="holds"]');
    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(saves(hass)).toEqual([
      {
        type: 'silly_walks/room/save',
        area_id: 'study_area',
        signals: [
          { entity_id: 'binary_sensor.desk', role: 'holds', minutes: 5 },
          { entity_id: 'light.lamp', role: 'holds', minutes: 10 },
        ],
      },
    ]);
    expect($(part, '.answer').textContent).toBe('Saved');
  });

  it('steps the minutes and stops at min_minutes', async () => {
    const hass = hassOf({ answers: loaded([signal('binary_sensor.desk', { minutes: 2, min_minutes: 1 })]) });
    const part = await open(hass);
    const row = $(part, '.row.signal');
    const [less, more] = buttons(row);
    click(more);
    await flush();
    expect(saves(hass)[0].signals[0].minutes).toBe(3);
    click(less);
    click(less);
    await flush();
    await flush();
    expect(row.querySelector('.value').textContent).toBe('1 min');
    expect(less.getAttribute('aria-disabled')).toBe('true');
    const before = saves(hass).length;
    click(less);
    await flush();
    expect(saves(hass).length).toBe(before);
  });

  it('sends one request at a time and ends with the last value', async () => {
    const pending = [];
    const hass = hassOf({
      answers: {
        ...loaded([signal('binary_sensor.desk', { minutes: 5 })]),
        'silly_walks/room/save': () => new Promise((resolve) => pending.push(resolve)),
      },
    });
    const part = await open(hass);
    const [, more] = buttons($(part, '.row.signal'));
    click(more);
    click(more);
    click(more);
    await flush();
    expect(saves(hass).length).toBe(1);
    expect($(part, '.answer').textContent).toBe('Saving');
    pending.shift()({});
    await flush();
    expect(saves(hass).length).toBe(2);
    expect(saves(hass)[1].signals[0].minutes).toBe(8);
    pending.shift()({});
    await flush();
    expect(saves(hass).length).toBe(2);
    expect($(part, '.answer').textContent).toBe('Saved');
    expect($(part, '.row.signal .value').textContent).toBe('8 min');
  });

  it('puts the old value back on a failure and says why', async () => {
    const hass = hassOf({
      answers: {
        ...loaded([signal('binary_sensor.desk', { minutes: 5 })]),
        'silly_walks/room/save': () => Promise.reject({ message: 'Invalid signals' }),
      },
    });
    const part = await open(hass);
    const [, more] = buttons($(part, '.row.signal'));
    click(more);
    await flush();
    expect($(part, '.row.signal .value').textContent).toBe('5 min');
    expect($(part, '.answer').textContent).toBe('Not saved. Invalid signals');
    expect($(part, '.answer').className).toBe('answer problem');
  });

  it('removes a signal and sends the rest, an empty list as well', async () => {
    const hass = hassOf({ answers: loaded([signal('binary_sensor.desk'), signal('light.lamp', { detector: false })]) });
    const part = await open(hass);
    click($$(part, '.row.signal')[0].querySelector('.actions > button.button'));
    await flush();
    expect(saves(hass)[0].signals).toEqual([{ entity_id: 'light.lamp', role: 'present', minutes: 5 }]);
    expect($$(part, '.row.signal').length).toBe(1);
    click($(part, '.row.signal .actions > button.button'));
    await flush();
    expect(saves(hass)[1].signals).toEqual([]);
    expect($$(part, '.row.signal').length).toBe(0);
    expect($(part, 'p:not(.answer)').textContent).toBe('Nothing is set for this room. It shows as No sensor.');
  });
});

describe('an overview message while open', () => {
  it('keeps the rows and does not read the list again', async () => {
    const hass = hassOf({ answers: loaded([signal('binary_sensor.desk')]) });
    const part = await open(hass);
    const row = $(part, '.row.signal');
    const input = row.querySelector('input[value="holds"]');
    input.focus();
    part.update(contextOf(hass));
    await flush();
    expect($(part, '.row.signal')).toBe(row);
    expect(document.activeElement).toBe(input);
    expect(hass.calls.filter((call) => call.type === 'silly_walks/room').length).toBe(1);
  });
});
