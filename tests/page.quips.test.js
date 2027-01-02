// @vitest-environment jsdom
// The humour of the page (ADR-0011, amendment): three expressions beside the
// plain statement, and the switch in Setup that turns them off.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { section as needsSection } from '../custom_components/silly_walks/frontend/page/needs.js';
import { LAUGH_MS, TEXTS, quipOf } from '../custom_components/silly_walks/frontend/page/quips.js';
import { create as createRoomPage } from '../custom_components/silly_walks/frontend/page/today.js';
import { create as createStatus } from '../custom_components/silly_walks/frontend/page/status.js';
import * as setup from '../custom_components/silly_walks/frontend/page/setup.js';
import { floor, message, room, sensor } from './page.data.js';

const hassOf = (language = 'en', extra = {}) => ({
  language,
  locale: { language, time_format: '24' },
  user: { is_admin: true },
  ...extra,
});
const withPlain = (overview, plain) => ({ ...overview, plain });

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('the table', () => {
  it('has the same keys in both languages and gives nothing when plain', () => {
    expect(Object.keys(TEXTS.de)).toEqual(Object.keys(TEXTS.en));
    expect(quipOf('fine', hassOf('en'), false)).toBe('All walks approved');
    expect(quipOf('fine', hassOf('de'), false)).toBe('Alle Gänge bewilligt');
    expect(quipOf('unknown', hassOf('de'), undefined)).toBe('Gut versteckt');
    expect(quipOf('stuck', hassOf('de'), false)).toBe('Und täglich grüsst das Murmeltier');
    expect(quipOf('stuck', hassOf('en'), true)).toBe('');
    expect(quipOf('nobody_home', hassOf('en'), false)).toBe('');
  });
});

describe('everything fine', () => {
  const fine = message({ floors: [floor('a', { rooms: [room('x', false)], sensors: [sensor('s')] })] });
  const second = (field) => field.node.querySelector('p');
  const draw = (field, overview, hass, since = null) => field.update({ overview, hass, data: { since } });

  it.each([
    ['en', 'All sensors report', ' · All walks approved'],
    ['de', 'Alle Sensoren melden sich', ' · Alle Gänge bewilligt'],
  ])('in %s, behind the plain line, and not with plain on', (language, plain, quip) => {
    const field = createStatus();
    draw(field, withPlain(fine, false), hassOf(language));
    expect(second(field).querySelector('span').textContent).toBe(plain);
    expect(second(field).querySelector('.quip').textContent).toBe(quip);
    draw(field, withPlain(fine, true), hassOf(language));
    expect(second(field).querySelector('span').textContent).toBe(plain);
    expect(second(field).querySelector('.quip').textContent).toBe('');
    expect(second(field).textContent).toBe(plain);
  });

  it('is not there for a problem, for nothing known or for old data', () => {
    const field = createStatus();
    const silent = message({ floors: [floor('a', { rooms: [room('x', false)], sensors: [sensor('s', 100)] })] });
    draw(field, withPlain(silent, false), hassOf());
    expect(second(field).querySelector('.quip').textContent).toBe('');
    draw(field, withPlain(fine, false), hassOf(), Date.now());
    expect(second(field).querySelector('.quip').textContent).toBe('');
    const unknown = message({ floors: [floor('a', { rooms: [room('x', null)], sensors: [sensor('s')] })] });
    draw(field, withPlain(unknown, false), hassOf());
    expect(second(field).querySelector('.quip').textContent).toBe('');
  });
});

describe('an unknown room', () => {
  const overviewOf = (state) =>
    message({ floors: [floor('flat', { rooms: [room('study', state, { sensors: ['s1'] })], sensors: [sensor('s1')] })] });
  const open = (overview, hass) => {
    const part = createRoomPage();
    document.body.appendChild(part.node);
    part.update({ hass, overview, data: { waiting: false }, path: ['study'], prefix: '/silly_walks', narrow: false });
    return part;
  };

  it.each([
    ['en', 'Unknown', ' · How not to be seen'],
    ['de', 'Unbekannt', ' · Gut versteckt'],
  ])('says it behind the word in %s, and keeps the word with plain on', (language, word, quip) => {
    const part = open(withPlain(overviewOf(null), false), hassOf(language));
    const strong = part.node.querySelector('section.status strong');
    expect(strong.querySelector('span').textContent).toBe(word);
    expect(strong.querySelector('.quip').textContent).toBe(quip);
    const plain = open(withPlain(overviewOf(null), true), hassOf(language));
    const bold = plain.node.querySelector('section.status strong');
    expect(bold.querySelector('span').textContent).toBe(word);
    expect(bold.textContent).toBe(word);
  });

  it('is not said for an occupied room', () => {
    const part = open(withPlain(overviewOf(true), false), hassOf());
    expect(part.node.querySelector('section.status .quip').textContent).toBe('');
  });
});

describe('a detector that is stuck', () => {
  const stuck = { floor: 'a', severity: 'warning', key: 'detector_stuck', placeholders: {}, room: null };
  const other = { floor: 'a', severity: 'warning', key: 'sensor_offline', placeholders: {} };
  const localize = (key) => (key.endsWith('.title') ? 'Detector is stuck' : '');
  const open = (plain, hass = hassOf('en', { localize })) => {
    const part = needsSection.create();
    document.body.appendChild(part.node);
    part.update({
      overview: withPlain(message({ floors: [floor('a')], repairs: [stuck, other] }), plain),
      hass,
      data: null,
    });
    return part;
  };

  it('has the expression behind the title, and the button stays plain', () => {
    const quiet = open(true);
    const lively = open(false);
    const rows = (part) => [...part.node.querySelectorAll('.row')];
    expect(rows(lively)[0].querySelector('strong .quip').textContent).toBe(' · Groundhog Day');
    expect(rows(lively)[1].querySelector('strong .quip').textContent).toBe('');
    expect(rows(quiet)[0].querySelector('strong').textContent).toBe('Detector is stuck');
    for (const [a, b] of rows(lively).map((row, i) => [row, rows(quiet)[i]])) {
      expect(a.querySelector('strong > span').textContent).toBe(b.querySelector('strong > span').textContent);
      expect(a.querySelector('a').getAttribute('aria-label')).toBe(b.querySelector('a').getAttribute('aria-label'));
      expect(a.querySelector('a').textContent).toBe(b.querySelector('a').textContent);
      expect(a.querySelector('a .quip')).toBeNull();
    }
  });

  it('speaks German', () => {
    const part = open(false, hassOf('de', { localize }));
    expect(part.node.querySelector('.row strong .quip').textContent).toBe(' · Und täglich grüsst das Murmeltier');
  });
});

describe('the switch in Setup', () => {
  const overviewOf = (plain) => withPlain(message({ floors: [floor('a')] }), plain);
  const hassFor = ({ language = 'en', callWS } = {}) => ({
    ...hassOf(language),
    panels: { silly_walks: { require_admin: true, show_in_sidebar: true } },
    callWS: callWS ?? vi.fn(() => Promise.resolve({})),
  });
  const flush = async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };
  function open(hass, plain, reduced = false) {
    window.matchMedia = vi.fn(() => ({ matches: reduced }));
    const tab = setup.create();
    document.body.appendChild(tab.node);
    const context = { hass, overview: overviewOf(plain), data: null, path: [], narrow: false };
    tab.update(context);
    return { tab, context };
  }
  const humour = (tab) => tab.node.querySelectorAll('input[role="switch"]')[1];
  const sheet = (tab) => tab.node.querySelector('svg.joke');
  const line = (tab) => tab.node.querySelector('.answer');

  beforeEach(() => vi.useFakeTimers());

  it('is the last row, off from the start, with its words and a hidden sheet', () => {
    const { tab } = open(hassFor(), false);
    const row = humour(tab).closest('.row');
    expect(row.textContent).toBe('I have no sense of humourPlain words only, and no silly walks.');
    expect(humour(tab).checked).toBe(false);
    expect(sheet(tab).getAttribute('aria-hidden')).toBe('true');
    expect(sheet(tab).getAttribute('data-state')).toBe('open');
    expect(row.previousElementSibling.tagName).toBe('A');
    expect(row.nextElementSibling.classList.contains('answer')).toBe(true);
  });

  it('speaks German', () => {
    const { tab } = open(hassFor({ language: 'de' }), false);
    expect(humour(tab).closest('.row').textContent).toBe('Ich verstehe keinen HumorNur klare Worte, und keine albernen Gänge.');
  });

  it('sends exactly the save command, at once, and laughs 0.8 s before it locks', async () => {
    const hass = hassFor();
    const { tab } = open(hass, false);
    humour(tab).checked = true;
    humour(tab).dispatchEvent(new Event('change'));
    const saves = hass.callWS.mock.calls.filter(([message]) => !['silly_walks/viewers', 'silly_walks/setup/progress'].includes(message.type));
    expect(saves).toEqual([[{ type: 'silly_walks/page/save', plain: true }]]);
    expect(sheet(tab).getAttribute('data-state')).toBe('laughing');
    await flush();
    expect(line(tab).textContent).toBe('Saved. The funniest joke in the world is locked away. Nobody was hurt.');
    vi.advanceTimersByTime(LAUGH_MS - 1);
    expect(sheet(tab).getAttribute('data-state')).toBe('laughing');
    vi.advanceTimersByTime(1);
    expect(sheet(tab).getAttribute('data-state')).toBe('locked');
  });

  it('opens the sheet again and says so in both languages when switched off', async () => {
    for (const [language, text] of [
      ['en', 'Saved. Careful, a deadly joke: read one word at a time.'],
      ['de', 'Gespeichert. Vorsicht, tödlicher Witz: nur Wort für Wort lesen.'],
    ]) {
      document.body.replaceChildren();
      const { tab } = open(hassFor({ language }), true);
      expect(sheet(tab).getAttribute('data-state')).toBe('locked');
      humour(tab).checked = false;
      humour(tab).dispatchEvent(new Event('change'));
      await flush();
      expect(sheet(tab).getAttribute('data-state')).toBe('open');
      expect(line(tab).textContent).toBe(text);
    }
  });

  it('says it in German when switched on', async () => {
    const { tab } = open(hassFor({ language: 'de' }), false);
    humour(tab).checked = true;
    humour(tab).dispatchEvent(new Event('change'));
    await flush();
    expect(line(tab).textContent).toBe(
      'Gespeichert. Der tödlichste Witz der Welt ist weggesperrt. Es gab keine Verletzten.',
    );
  });

  it('does not laugh with reduced motion, nor when opened with the setting on', () => {
    const { tab, context } = open(hassFor(), false, true);
    humour(tab).checked = true;
    humour(tab).dispatchEvent(new Event('change'));
    expect(sheet(tab).getAttribute('data-state')).toBe('locked');
    const again = open(hassFor(), true);
    expect(sheet(again.tab).getAttribute('data-state')).toBe('locked');
    expect(context).toBeTruthy();
  });

  it('goes back when Home Assistant refuses, and the focus stays', async () => {
    const callWS = vi.fn(() => Promise.reject({ message: 'Unauthorized' }));
    const { tab } = open(hassFor({ callWS }), false);
    const input = humour(tab);
    input.focus();
    input.checked = true;
    input.dispatchEvent(new Event('change'));
    expect(sheet(tab).getAttribute('data-state')).toBe('laughing');
    await flush();
    expect(input.checked).toBe(false);
    expect(sheet(tab).getAttribute('data-state')).toBe('open');
    expect(line(tab).textContent).toContain('Not saved.');
    expect(line(tab).textContent).toContain('Unauthorized');
    expect(document.activeElement).toBe(input);
    expect(humour(tab)).toBe(input);
    vi.advanceTimersByTime(LAUGH_MS * 2);
    expect(sheet(tab).getAttribute('data-state')).toBe('open');
  });
});

describe('the way back', () => {
  it('is the shared row on each page behind a tab', async () => {
    const files = ['room.js', 'room-setup.js', 'setup-rooms.js'];
    const PAGE = join(dirname(fileURLToPath(import.meta.url)), '../custom_components/silly_walks/frontend/page');
    for (const name of files) {
      const source = readFileSync(join(PAGE, name), 'utf-8');
      expect(source).toContain("'wide way-back'");
      expect(source).not.toMatch(/wide back'/);
    }
    expect(readFileSync(join(PAGE, 'style.js'), 'utf-8')).not.toMatch(/^\.back\b/m);
  });
});
