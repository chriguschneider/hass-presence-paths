// @vitest-environment jsdom
// The setup of a room from signals (issue #212): `/today/<id>/setup`, admins
// only. Role and minutes send the whole list with `room/save`, one request at a
// time; a failure puts the old value back; an overview message changes nothing
// on the rows. Invented room, invented entities.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { create } from '../custom_components/silly_walks/frontend/page/today.js';
import { MINUTE_STEPS, stepOf } from '../custom_components/silly_walks/frontend/page/room-setup.js';
import { STYLE } from '../custom_components/silly_walks/frontend/page/style.js';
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
    expect($(part, '.two-thirds h3').textContent).toBe('How do you know somebody is here?');
    expect($(part, 'a.round-only').getAttribute('href')).toBe('/silly_walks/today/study');
    expect(hass.calls).toContainEqual({ type: 'silly_walks/room', area_id: 'study_area' });
  });

  it('shows the page of the room to a user who is no admin, and reads nothing', async () => {
    const hass = hassOf({ admin: false, answers: loaded([]) });
    const part = await open(hass);
    expect($(part, 'section.status')).not.toBeNull();
    expect($(part, '.two-thirds h3')).toBeNull();
    // The page of the room shows its timeline (issue #293); setup reads nothing.
    expect(hass.calls.filter((call) => call.type !== 'silly_walks/timeline')).toEqual([]);
  });

  it('shows the room page for a room without an area', async () => {
    const hass = hassOf({ answers: loaded([]) });
    const part = await open(hass, ['nook', 'setup']);
    expect($(part, '.two-thirds h3')).toBeNull();
    // The page of the room shows its timeline (issue #293); setup reads nothing.
    expect(hass.calls.filter((call) => call.type !== 'silly_walks/timeline')).toEqual([]);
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
    expect($(german, '.two-thirds h3').textContent).toBe('Woran erkennt man, dass jemand da ist?');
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
    expect($(part, '.two-thirds .answer').textContent).toBe('Saved');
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
    expect($(part, '.two-thirds .answer').textContent).toBe('Saving');
    pending.shift()({});
    await flush();
    expect(saves(hass).length).toBe(2);
    expect(saves(hass)[1].signals[0].minutes).toBe(8);
    pending.shift()({});
    await flush();
    expect(saves(hass).length).toBe(2);
    expect($(part, '.two-thirds .answer').textContent).toBe('Saved');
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
    expect($(part, '.two-thirds .answer').textContent).toBe('Not saved. Invalid signals');
    expect($(part, '.two-thirds .answer').className).toBe('answer problem');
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

describe('the trial of the last 24 hours', () => {
  const START = 1_700_000_000;
  const H = 3600;
  const answer = (segments) => ({ start: START, end: START + 24 * H, segments });
  const SEGMENTS = [
    { from: START, to: START + 6 * H, state: 'unknown' },
    { from: START + 6 * H, to: START + 18 * H, state: 'occupied' },
    { from: START + 18 * H, to: START + 24 * H, state: 'empty' },
  ];
  const previews = (hass) => hass.calls.filter((call) => call.type === 'silly_walks/room/preview');
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const click = (node) => node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const withTrial = (extra = {}, signals = [signal('binary_sensor.desk')]) => ({
    ...loaded(signals, extra.loaded),
    'silly_walks/room/preview': extra.preview ?? answer(SEGMENTS),
  });

  it('puts signals and trial straight into the .content of the page, two thirds and one third', async () => {
    const part = await open(hassOf({ answers: withTrial() }));
    const kids = [...part.node.children].map((one) => one.className);
    // "On the page" above, the link to Home Assistant at the very end.
    expect(kids).toEqual(['wide way-back', 'box wide', 'answer wide', 'box two-thirds', 'box third', 'button plain']);
    expect(part.node.querySelector('.stage')).toBeNull();
    expect(part.node.querySelector('.content')).toBeNull();
  });

  it('asks when the page opens and draws the segments by duration, in both languages', async () => {
    const hass = hassOf({ answers: withTrial() });
    const part = await open(hass);
    expect(previews(hass)).toEqual([
      {
        type: 'silly_walks/room/preview',
        area_id: 'study_area',
        signals: [{ entity_id: 'binary_sensor.desk', role: 'present', minutes: 5 }],
      },
    ]);
    const bar = $(part, '.trial-bar');
    expect($$(part, '.trial-bar > i').map((i) => [i.className, i.style.width])).toEqual([
      ['trial-unknown', '25%'],
      ['trial-present', '50%'],
      ['trial-empty', '25%'],
    ]);
    expect(bar.getAttribute('role')).toBe('img');
    expect(bar.getAttribute('aria-label')).toBe('Last 24 hours: somebody there 12 h, empty 6 h, unknown 6 h');
    expect($$(part, '.trial-times > span').length).toBe(5);
    expect($$(part, '.trial-times > span')[4].textContent).toBe('now');
    expect($$(part, '.legend span').map((s) => s.textContent)).toEqual(['somebody there', 'empty', 'unknown']);
    expect(part.node.textContent).toContain('Calculated with these settings from the history of Home Assistant.');
    expect(part.node.textContent).toContain('The last 24 hours like this');

    const de = await open(hassOf({ language: 'de', answers: withTrial() }));
    expect($(de, '.trial-bar').getAttribute('aria-label')).toBe('Letzte 24 Stunden: jemand da 12 Std., leer 6 Std., unbekannt 6 Std.');
    expect($$(de, '.trial-times > span')[4].textContent).toBe('jetzt');
    expect($$(de, '.legend span').map((s) => s.textContent)).toEqual(['jemand da', 'leer', 'unbekannt']);
    expect(de.node.textContent).toContain('So wären die letzten 24 Stunden');
    expect(de.node.textContent).toContain('Mit diesen Einstellungen gerechnet, aus dem Verlauf von Home Assistant.');
  });

  it('gives the three states different looks, unknown hatched and not drawn as empty', () => {
    expect(STYLE).toMatch(/\.trial-bar i\.trial-unknown \{[^}]*repeating-linear-gradient/);
    expect(STYLE).toMatch(/\.trial-bar i\.trial-present \{[^}]*var\(--present\)/);
    expect(STYLE).toMatch(/\.trial-bar i\.trial-empty \{[^}]*var\(--soft\)/);
  });

  it('asks again 500 ms after the last change, once', async () => {
    const hass = hassOf({ answers: withTrial() });
    const part = await open(hass);
    const more = $(part, '.stepper > button:last-child');
    click(more);
    await flush();
    click(more);
    await flush();
    expect(previews(hass).length).toBe(1);
    await wait(650);
    expect(previews(hass).length).toBe(2);
    expect(previews(hass)[1].signals[0].minutes).toBe(7);
  });

  it('keeps the old strip while waiting and ignores an answer that is no longer the newest', async () => {
    const resolvers = [];
    const hass = hassOf({
      answers: {
        ...withTrial(),
        'silly_walks/room/preview': () => new Promise((resolve) => resolvers.push(resolve)),
      },
    });
    const part = await open(hass);
    expect($(part, '.trial-bar')).toBeNull();
    resolvers[0](answer(SEGMENTS));
    await flush();
    expect($$(part, '.trial-bar > i').length).toBe(3);
    click($(part, '.stepper > button:last-child'));
    await wait(650);
    expect(resolvers.length).toBe(2);
    expect($$(part, '.trial-bar > i').length).toBe(3);
    click($(part, '.stepper > button:last-child'));
    await wait(650);
    expect(resolvers.length).toBe(3);
    resolvers[2](answer([{ from: START, to: START + 24 * H, state: 'empty' }]));
    await flush();
    resolvers[1](answer([{ from: START, to: START + 24 * H, state: 'occupied' }]));
    await flush();
    expect($$(part, '.trial-bar > i').map((i) => i.className)).toEqual(['trial-empty']);
  });

  it('says so without the recorder, and offers a retry for other errors', async () => {
    const recorder = hassOf({
      answers: {
        ...withTrial(),
        'silly_walks/room/preview': () => Promise.reject({ code: 'no_recorder', message: 'The recorder is not loaded' }),
      },
    });
    const part = await open(recorder);
    expect(part.node.textContent).toContain('Without the recorder there is no trial.');
    expect($(part, '.trial-bar').hidden).toBe(true);
    expect($$(part, 'button').find((b) => b.textContent === 'Try again').hidden).toBe(true);

    let fail = true;
    const hass = hassOf({
      language: 'de',
      answers: {
        ...withTrial(),
        'silly_walks/room/preview': () => (fail ? Promise.reject({ code: 'unknown_error' }) : Promise.resolve(answer(SEGMENTS))),
      },
    });
    const other = await open(hass);
    expect(other.node.textContent).toContain('Die Probe hat nicht geklappt.');
    expect(other.node.textContent).not.toContain('Ohne Recorder');
    const again = $$(other, 'button').find((b) => b.textContent === 'Nochmal versuchen');
    expect(again.hidden).toBe(false);
    fail = false;
    click(again);
    await flush();
    expect($$(other, '.trial-bar > i').length).toBe(3);
  });

  it('shows no box for a drawn room or a room without signals, and asks nothing', async () => {
    const drawn = hassOf({ answers: withTrial({ loaded: { drawn: true } }) });
    const one = await open(drawn);
    expect(previews(drawn)).toEqual([]);
    expect($(one, '.trial-bar')).toBeNull();

    const bare = hassOf({ answers: withTrial({}, []) });
    const two = await open(bare);
    expect(previews(bare)).toEqual([]);
    expect($(two, '.trial-bar')).toBeNull();
  });
});
