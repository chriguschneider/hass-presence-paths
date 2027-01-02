// @vitest-environment jsdom
// The section Needs you of Today (issue #161): each kind of row, the order,
// both languages, admin or not, the translations of the repairs, the count and
// the timer of the minutes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { needRows, section, TICK_MS } from '../custom_components/silly_walks/frontend/page/needs.js';
import { needs } from '../custom_components/silly_walks/frontend/page/status.js';
import { floor, message, repair, sensor } from './page.data.js';

const NOW = Date.UTC(2027, 0, 1, 12, 0, 0);
const ago = (seconds) => NOW / 1000 - seconds;

const hassOf = (language = 'en', extra = {}) => ({
  language,
  locale: { language },
  user: { is_admin: true },
  ...extra,
});

const TITLES = {
  'component.silly_walks.issues.sensor_offline.title': 'Sensor offline',
  'component.silly_walks.issues.sensor_offline.description': 'Check <b>the sensor</b>.',
};
const localize = (key) => TITLES[key] ?? '';

function open(overview, hass = hassOf(), data = null) {
  const part = section.create();
  document.body.appendChild(part.node);
  part.update({ overview, hass, data });
  return part;
}

const titles = (part) => [...part.node.querySelectorAll('.row strong')].map((n) => n.textContent);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('a sensor in two elements', () => {
  const overview = message({
    floors: [floor('a', { sensors: [sensor('s', ago(600))] }), floor('outside', { sensors: [sensor('s', ago(600))] })],
  });

  it('is one row and one thing, and the first element wins', () => {
    const rows = needRows(overview, hassOf(), { nowMs: NOW });
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe('sensor:a:s');
    expect(needs(overview)).toMatchObject({ count: 1, silent: 1, sensors: 1 });
  });
});

describe('visible', () => {
  it('is false with nothing to do and true with one thing', () => {
    expect(section.visible({ overview: message({ floors: [floor('a')] }) })).toBe(false);
    expect(section.visible({ overview: null })).toBe(false);
    expect(section.visible({ overview: message({ floors: [floor('a')], repairs: [repair('a')] }) })).toBe(true);
  });
});

describe('the rows', () => {
  it('come in order: severe repairs, silent sensors, floors not running, other repairs', () => {
    const overview = message({
      floors: [floor('a', { sensors: [sensor('s', ago(600)), sensor('t')] }), floor('b', { loaded: false })],
      repairs: [repair('a', 'warning'), repair('a', 'error'), repair('a', 'critical')],
    });
    const kinds = needRows(overview, hassOf(), { nowMs: NOW, localize }).map((r) => [r.key.split(':')[0], r.state]);
    expect(kinds).toEqual([
      ['repair', 'problem'],
      ['repair', 'problem'],
      ['sensor', 'notice'],
      ['floor', 'notice'],
      ['repair', 'notice'],
    ]);
  });

  it('a silent sensor: title, where and for how long, the others go on', () => {
    const overview = message({ floors: [floor('a', { sensors: [sensor('s', ago(12 * 60)), sensor('t')] })] });
    const [row] = needRows(overview, hassOf(), { nowMs: NOW });
    expect(row.title).toBe('Sensor s is silent');
    expect(row.text).toBe('On a, for 12 min. The others go on.');
    const [de] = needRows(overview, hassOf('de'), { nowMs: NOW });
    expect(de.title).toBe('Sensor s ist still');
    expect(de.text).toBe('Auf a, seit 12 min. Die anderen zählen weiter.');
  });

  it('the only sensor, or all of them, silent: the floor is unknown', () => {
    const one = message({ floors: [floor('a', { sensors: [sensor('s', ago(30))] })] });
    expect(needRows(one, hassOf(), { nowMs: NOW })[0].text).toBe('On a, for 30 s. Until it is back, the floor is unknown.');
    const all = message({ floors: [floor('a', { sensors: [sensor('s', ago(30)), sensor('t', ago(90))] })] });
    const rows = needRows(all, hassOf('de'), { nowMs: NOW });
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.text).toMatch(/Bis er wieder da ist, ist das Stockwerk unbekannt\.$/);
  });

  it('a clock that is a little wrong never gives a negative duration', () => {
    const overview = message({ floors: [floor('a', { sensors: [sensor('s', ago(-5)), sensor('t')] })] });
    expect(needRows(overview, hassOf(), { nowMs: NOW })[0].text).toBe('On a, for 0 s. The others go on.');
  });

  it('a floor that is not running', () => {
    const overview = message({ floors: [floor('Upstairs', { loaded: false })] });
    const [row] = needRows(overview, hassOf(), { nowMs: NOW });
    expect([row.title, row.text]).toEqual(['Upstairs is not running', 'Nothing is known about it.']);
    const [de] = needRows(overview, hassOf('de'), { nowMs: NOW });
    expect([de.title, de.text]).toEqual(['Upstairs läuft nicht', 'Dort ist nichts bekannt.']);
  });

  it('a repair takes its texts from the translations of the integration', () => {
    const [row] = needRows(message({ floors: [floor('a')], repairs: [repair('a')] }), hassOf(), { localize });
    expect([row.title, row.text]).toEqual(['Sensor offline', 'Check <b>the sensor</b>.']);
  });

  it.each([
    ['no function', undefined],
    ['a function that throws', () => { throw new Error('no'); }],
    ['an unknown key', () => ''],
  ])('a repair without a text (%s) says that there is a problem', (_name, broken) => {
    const overview = message({ floors: [floor('a')], repairs: [repair('a')] });
    const [en] = needRows(overview, hassOf(), { localize: broken });
    expect([en.title, en.text]).toEqual(['Silly Walks found a problem on a.', '']);
    const [de] = needRows(overview, hassOf('de'), { localize: broken });
    expect(de.title).toBe('Silly Walks hat auf a ein Problem gefunden.');
  });

  it('a repair of a room links to the room, any other to the repairs', () => {
    const stuck = { floor: null, room: 'area 1', severity: 'warning', key: 'detector_stuck', placeholders: {} };
    const overview = message({ floors: [floor('a')], repairs: [stuck, repair('a')] });
    const rows = needRows(overview, hassOf(), { localize, prefix: '/walks' });
    expect(rows.map((r) => r.href)).toEqual(['/walks/today/area%201', '/config/repairs']);
    // Without a prefix the page's own.
    expect(needRows(overview, hassOf(), { localize })[0].href).toBe('/silly_walks/today/area%201');
    // The number on the tab counts it like every repair.
    expect(rows.length).toBe(needs(overview).count);
  });

  it('as many as the tab counts', () => {
    const examples = [
      message({ floors: [floor('a')] }),
      message({ floors: [floor('a', { sensors: [sensor('s', 1), sensor('t', 2)] })], repairs: [repair('a')] }),
      message({
        floors: [floor('a', { sensors: [sensor('s', 1)] }), floor('b', { loaded: false })],
        repairs: [repair('a', 'error'), repair('a'), repair('a')],
      }),
    ];
    for (const overview of examples) {
      expect(needRows(overview, hassOf(), { nowMs: NOW }).length).toBe(needs(overview).count);
    }
  });
});

describe('the section', () => {
  const overview = message({
    floors: [floor('a', { sensors: [sensor('s', ago(120)), sensor('t')] })],
    repairs: [repair('a', 'error'), repair('a')],
  });

  it('is a list with a heading and a word for each sign', () => {
    const part = open(overview, hassOf('en', { localize }));
    expect(part.node.querySelector('h2').textContent).toBe('Needs you');
    expect(part.node.querySelector('[role=list]')).not.toBeNull();
    const rows = [...part.node.querySelectorAll('[role=listitem]')];
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.querySelector('.sr-only').textContent)).toEqual(['Problem', 'Notice', 'Notice']);
    expect(rows[0].querySelector('.mark').className).toBe('mark little problem');
    expect(rows[0].querySelector('svg')).not.toBeNull();
    const de = open(overview, hassOf('de'));
    expect(de.node.querySelector('h2').textContent).toBe('Braucht dich');
    expect(de.node.querySelector('.sr-only').textContent).toBe('Problem');
    expect(de.node.querySelector('a').textContent).toBe('Ansehen');
  });

  it('gives an admin one main button at most, and links to the right place', () => {
    const part = open(overview);
    const buttons = [...part.node.querySelectorAll('a.button')];
    expect(buttons.map((b) => b.className)).toEqual(['button main', 'button plain', 'button plain']);
    expect(buttons.map((b) => b.getAttribute('href'))).toEqual([
      '/config/repairs',
      '/config/integrations/integration/silly_walks',
      '/config/repairs',
    ]);
    expect(buttons[0].textContent).toBe('View');
  });

  it('gives somebody who is no admin no button', () => {
    const part = open(overview, hassOf('en', { user: { is_admin: false } }));
    expect(part.node.querySelectorAll('.row').length).toBe(3);
    for (const actions of part.node.querySelectorAll('.actions')) expect(actions.hidden).toBe(true);
  });

  it('writes what comes from outside as text', () => {
    const hostile = message({
      floors: [floor('<i>a</i>', { sensors: [sensor('<b>x</b>', ago(5)), sensor('t')] })],
      repairs: [repair('a')],
    });
    const part = open(hostile, hassOf('en', { localize }));
    expect(part.node.querySelector('b')).toBeNull();
    expect(part.node.querySelector('i')).toBeNull();
    expect(part.node.textContent).toContain('<b>the sensor</b>');
  });

  it('drops a row that is gone and keeps the nodes of the others', () => {
    const part = open(overview);
    const first = part.node.querySelector('.row');
    part.update({ overview: message({ floors: overview.floors, repairs: [overview.repairs[0]] }), hass: hassOf(), data: null });
    expect(part.node.querySelectorAll('.row')).toHaveLength(2);
    expect(part.node.querySelector('.row')).toBe(first);
  });
});

describe('the translations of the repairs', () => {
  const overview = message({ floors: [floor('a')], repairs: [repair('a')] });

  it('are loaded once per language; the rows are redrawn when they arrive', async () => {
    let resolve;
    const loadBackendTranslation = vi.fn(() => new Promise((r) => { resolve = r; }));
    const hass = hassOf('en', { loadBackendTranslation });
    const part = open(overview, hass);
    part.update({ overview, hass, data: null });
    expect(loadBackendTranslation).toHaveBeenCalledTimes(1);
    expect(loadBackendTranslation).toHaveBeenCalledWith('issues', 'silly_walks');
    expect(titles(part)).toEqual(['Silly Walks found a problem on a.']);
    resolve(localize);
    await vi.advanceTimersByTimeAsync(0);
    expect(titles(part)).toEqual(['Sensor offline']);
    expect(part.node.querySelector('.small').textContent).toBe('Check <b>the sensor</b>.');
    part.update({ overview, hass: hassOf('de', { loadBackendTranslation, localize }), data: null });
    expect(loadBackendTranslation).toHaveBeenCalledTimes(2);
  });

  it('that fail leave the text of the fallback', async () => {
    const hass = hassOf('en', { loadBackendTranslation: () => Promise.reject(new Error('no')) });
    const part = open(overview, hass);
    await vi.advanceTimersByTimeAsync(0);
    expect(titles(part)).toEqual(['Silly Walks found a problem on a.']);
  });

  it('that lack the key leave the text of the fallback', async () => {
    const hass = hassOf('en', { loadBackendTranslation: () => Promise.resolve(() => '') });
    const part = open(overview, hass);
    await vi.advanceTimersByTimeAsync(0);
    expect(titles(part)).toEqual(['Silly Walks found a problem on a.']);
  });

  it('do not redraw a section that was stopped', async () => {
    let resolve;
    const hass = hassOf('en', { loadBackendTranslation: () => new Promise((r) => { resolve = r; }) });
    const part = open(overview, hass);
    part.stop();
    resolve(localize);
    await vi.advanceTimersByTimeAsync(0);
    expect(titles(part)).toEqual(['Silly Walks found a problem on a.']);
  });
});

describe('the minutes', () => {
  const silent = message({ floors: [floor('a', { sensors: [sensor('s', ago(60)), sensor('t')] })] });

  it('are brought up to date after a minute', () => {
    const part = open(silent);
    expect(part.node.querySelector('.small').textContent).toContain('for 1 min');
    vi.advanceTimersByTime(TICK_MS);
    expect(part.node.querySelector('.small').textContent).toContain('for 2 min');
  });

  it('change the text node, not the row', () => {
    const part = open(silent);
    const row = part.node.querySelector('.row');
    const small = row.querySelector('.small');
    vi.advanceTimersByTime(TICK_MS);
    expect(part.node.querySelector('.row')).toBe(row);
    expect(row.querySelector('.small')).toBe(small);
  });

  it('need no timer without a silent sensor, and none after stop()', () => {
    const quiet = open(message({ floors: [floor('a')], repairs: [repair('a')] }));
    expect(vi.getTimerCount()).toBe(0);
    quiet.stop();
    const part = open(silent);
    expect(vi.getTimerCount()).toBe(1);
    part.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stop when the sensor is back', () => {
    const part = open(silent);
    part.update({ overview: message({ floors: [floor('a')], repairs: [repair('a')] }), hass: hassOf(), data: null });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stop while the data is old, and the rows stay', () => {
    const part = open(silent);
    const since = NOW + 30000;
    part.update({ overview: silent, hass: hassOf(), data: { since } });
    expect(vi.getTimerCount()).toBe(0);
    expect(part.node.querySelectorAll('.row')).toHaveLength(1);
    expect(part.node.querySelector('.small').textContent).toContain('for 2 min');
    vi.advanceTimersByTime(10 * TICK_MS);
    expect(part.node.querySelector('.small').textContent).toContain('for 2 min');
  });
});
