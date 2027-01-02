// @vitest-environment jsdom
// The last 24 hours as one bar (issue #293): on the page of the home, of a
// person and of a room, and bare in the cards of People with one legend below.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create as createHome } from '../custom_components/silly_walks/frontend/page/home.js';
import { create as createPeople } from '../custom_components/silly_walks/frontend/page/people.js';
import { create as createPerson } from '../custom_components/silly_walks/frontend/page/person.js';
import { create as createRoom } from '../custom_components/silly_walks/frontend/page/room.js';
import {
  COMMAND_TIMELINE,
  SHAPE_DELAY_MS,
  TEXTS,
  classOf,
  segmentsOf,
} from '../custom_components/silly_walks/frontend/page/timeline.js';
import { floor, household, message, person, room } from './page.data.js';

const hassOf = (language, callWS) => ({
  language,
  locale: { language, time_format: '24' },
  user: { is_admin: true },
  callWS,
});
const NOW = new Date(2027, 0, 2, 12, 0).getTime();
const START = new Date(2027, 0, 1, 12, 0).getTime() / 1000;
const HOUR = 3600;

/** 12:00 unknown until 14:00, at home until 16:30, asleep until 22:00, away to the end. */
const ANSWER = {
  start: START,
  end: START + 24 * HOUR,
  segments: [
    { from: START, to: START + 2 * HOUR, state: 'unknown' },
    { from: START + 2 * HOUR, to: START + 4.5 * HOUR, state: 'home' },
    { from: START + 4.5 * HOUR, to: START + 10 * HOUR, state: 'asleep' },
    { from: START + 10 * HOUR, to: START + 24 * HOUR, state: 'away' },
  ],
};
const ROOM_ANSWER = {
  start: START,
  end: START + 24 * HOUR,
  segments: [
    { from: START, to: START + 12 * HOUR, state: 'occupied' },
    { from: START + 12 * HOUR, to: START + 24 * HOUR, state: 'empty' },
  ],
};

const ALEX = person('p1', 'Alex', 'home');
const ROBIN = person('p2', 'Robin', 'away');
const overviewOf = (status = 'home', people = [ALEX]) =>
  message({
    floors: [floor('flat', { rooms: [room('study', true)] })],
    household: household({ people, status, home: { status, reason: 'somebody' } }),
  });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

const settle = () => vi.advanceTimersByTimeAsync(0);

/** A view opened on a page: `open(part, context)`; `again` updates it with more. */
function open(part, context) {
  const wrap = document.createElement('div');
  document.body.appendChild(wrap);
  const base = { prefix: '/silly_walks', now: NOW, ...context };
  part.update(base);
  wrap.append(...part.nodes);
  return {
    wrap,
    again(next) {
      Object.assign(base, next);
      part.update(base);
      wrap.replaceChildren(...part.nodes);
    },
  };
}

const bars = (wrap) => [...wrap.querySelectorAll('.timeline .bar')];
const classes = (bar) => [...bar.children].map((piece) => piece.className);
const widths = (bar) => [...bar.children].map((piece) => Number.parseFloat(piece.style.width));
const SEGMENT_CLASSES = ['unknown-area', 'present', 'asleep', 'away'];

describe('the answer', () => {
  it('has the same keys in both languages', () => {
    expect(Object.keys(TEXTS.de)).toEqual(Object.keys(TEXTS.en));
  });

  it('maps states to classes and anything else to unknown', () => {
    expect(['home', 'asleep', 'away', 'holidays', 'unknown', 'odd'].map((s) => classOf('person', s))).toEqual([
      'present',
      'asleep',
      'away',
      'away',
      'unknown-area',
      'unknown-area',
    ]);
    expect(['occupied', 'empty', 'unknown'].map((s) => classOf('room', s))).toEqual(['present', 'away', 'unknown-area']);
  });

  it('gives widths that add up to 100 and refuses an answer it cannot draw', () => {
    const segments = segmentsOf('home', ANSWER);
    expect(segments.reduce((sum, one) => sum + one.percent, 0)).toBeCloseTo(100);
    expect(segmentsOf('home', { start: 1, end: 1, segments: [] })).toBeNull();
    expect(segmentsOf('home', { start: 1, end: 2, segments: [] })).toBeNull();
    expect(segmentsOf('home', null)).toBeNull();
  });
});

describe.each([
  ['home', 'en', () => createHome(), (callWS) => ({ hass: hassOf('en', callWS), overview: overviewOf() }), ANSWER],
  ['home', 'de', () => createHome(), (callWS) => ({ hass: hassOf('de', callWS), overview: overviewOf() }), ANSWER],
  ['person', 'en', () => createPerson('p1'), (callWS) => ({ hass: hassOf('en', callWS), overview: overviewOf() }), ANSWER],
  ['person', 'de', () => createPerson('p1'), (callWS) => ({ hass: hassOf('de', callWS), overview: overviewOf() }), ANSWER],
  ['room', 'en', () => createRoom('study'), (callWS) => ({ hass: hassOf('en', callWS), overview: overviewOf() }), ROOM_ANSWER],
  ['room', 'de', () => createRoom('study'), (callWS) => ({ hass: hassOf('de', callWS), overview: overviewOf() }), ROOM_ANSWER],
])('the box on the page of the %s in %s', (kind, language, make, contextOf, answer) => {
  const words = {
    en: { title: 'Last 24 hours', now: 'now', home: ['at home', 'asleep', 'away', 'unknown'], room: ['occupied', 'empty'] },
    de: { title: 'Letzte 24 Stunden', now: 'jetzt', home: ['zu Hause', 'schläft', 'weg', 'unbekannt'], room: ['belegt', 'leer'] },
  }[language];

  async function shown() {
    const callWS = vi.fn(async () => answer);
    const part = make();
    const view = open(part, contextOf(callWS));
    await settle();
    return { part, view, callWS };
  }

  it('asks once for its kind, and puts the box where the issue says', async () => {
    const { part, view, callWS } = await shown();
    expect(callWS).toHaveBeenCalledTimes(1);
    const [message] = callWS.mock.calls[0];
    expect(message.type).toBe(COMMAND_TIMELINE);
    expect(message.kind).toBe(kind);
    expect(message.subject).toBe(kind === 'home' ? undefined : kind === 'person' ? 'p1' : 'study');
    const box = view.wrap.querySelector('.box.wide.timeline');
    expect(box.hidden).toBe(false);
    expect(box.querySelector('h2').textContent).toBe(words.title);
    // Right after the first box: the status, then the timeline.
    const nodes = part.nodes;
    expect(nodes.indexOf(box)).toBe(nodes.findIndex((node) => node.matches('.box.wide.timeline')));
    expect(nodes[nodes.indexOf(box) - 1].matches('.status, .box')).toBe(true);
    expect(nodes.indexOf(box)).toBe(2);
  });

  it('draws one segment per stretch with its class and width, and reads them aloud', async () => {
    const { view } = await shown();
    const [bar] = bars(view.wrap);
    const drawn = kind === 'room' ? ['present', 'away'] : SEGMENT_CLASSES;
    expect(classes(bar)).toEqual(drawn);
    const total = answer.end - answer.start;
    widths(bar).forEach((width, i) =>
      expect(width).toBeCloseTo(((answer.segments[i].to - answer.segments[i].from) / total) * 100, 3),
    );
    expect(bar.getAttribute('role')).toBe('img');
    const label = bar.getAttribute('aria-label');
    if (kind === 'room') {
      const { to } = { to: language === 'en' ? 'to' : 'bis' };
      expect(label).toBe(`12:00 ${to} 00:00 ${words.room[0]}, 00:00 ${to} 12:00 ${words.room[1]}`);
    } else {
      const to = language === 'en' ? 'to' : 'bis';
      const [home, asleep, away, unknown] = words.home;
      expect(label).toBe(
        `12:00 ${to} 14:00 ${unknown}, 14:00 ${to} 16:30 ${home}, 16:30 ${to} 22:00 ${asleep}, 22:00 ${to} 12:00 ${away}`,
      );
    }
  });

  it('shows five times, the start, six hours apart, and now', async () => {
    const { view } = await shown();
    const spans = [...view.wrap.querySelectorAll('.timeline .trial-times > span')].map((span) => span.textContent);
    expect(spans).toEqual(['12:00', '18:00', '00:00', '06:00', words.now]);
  });

  it('names only what the bar shows in the legend', async () => {
    const { view } = await shown();
    const legend = [...view.wrap.querySelectorAll('.timeline .legend > span')];
    const expected = kind === 'room' ? words.room : words.home;
    expect(legend.map((item) => item.textContent)).toEqual(expected);
    expect(legend.map((item) => item.querySelector('i').className)).toEqual(
      kind === 'room' ? ['present', 'away'] : ['present', 'asleep', 'away', 'unknown-area'],
    );
  });

  it('shows nothing for the first second, then a quiet shape, then the bar', async () => {
    let answerNow;
    const callWS = vi.fn(() => new Promise((resolve) => (answerNow = resolve)));
    const view = open(make(), contextOf(callWS));
    const box = view.wrap.querySelector('.timeline');
    expect(box.hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(SHAPE_DELAY_MS - 1);
    expect(box.hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(box.hidden).toBe(false);
    expect(box.querySelector('.loading').hidden).toBe(false);
    expect(box.querySelector('.bar').hidden).toBe(true);
    answerNow(answer);
    await settle();
    expect(box.querySelector('.loading').hidden).toBe(true);
    expect(box.querySelector('.bar').hidden).toBe(false);
  });

  it('says the history could not be loaded, and asks again on Try again', async () => {
    const callWS = vi.fn().mockRejectedValueOnce({ code: 'unknown_error' }).mockResolvedValue(answer);
    const view = open(make(), contextOf(callWS));
    await settle();
    const box = view.wrap.querySelector('.timeline');
    expect(box.querySelector('.timeline-failed').textContent).toBe(
      language === 'en' ? 'The history could not be loaded.' : 'Der Verlauf konnte nicht geladen werden.',
    );
    const retry = box.querySelector('button');
    expect(retry.hidden).toBe(false);
    expect(retry.textContent).toBe(language === 'en' ? 'Try again' : 'Nochmal versuchen');
    retry.click();
    await settle();
    expect(callWS).toHaveBeenCalledTimes(2);
    expect(box.querySelector('.timeline-failed').hidden).toBe(true);
    expect(bars(view.wrap)[0].hidden).toBe(false);
  });

  it('says that Home Assistant records no history, without a retry', async () => {
    const callWS = vi.fn().mockRejectedValue({ code: 'no_recorder' });
    const view = open(make(), contextOf(callWS));
    await settle();
    const box = view.wrap.querySelector('.timeline');
    expect(box.querySelector('.timeline-failed').textContent).toBe(
      language === 'en'
        ? 'Home Assistant records no history, so there is no timeline.'
        : 'Home Assistant zeichnet keinen Verlauf auf, darum gibt es keinen Zeitstrahl.',
    );
    expect(box.querySelector('button').hidden).toBe(true);
  });

  it('has no box at all for not_found', async () => {
    const callWS = vi.fn().mockRejectedValue({ code: 'not_found' });
    const view = open(make(), contextOf(callWS));
    await settle();
    expect(view.wrap.querySelector('.timeline').hidden).toBe(true);
  });

  it('asks again when the state shown changes, never on a timer or another update', async () => {
    const callWS = vi.fn(async () => answer);
    const view = open(make(), contextOf(callWS));
    await settle();
    view.again({ now: NOW + 1000 });
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(callWS).toHaveBeenCalledTimes(1);
    const changed =
      kind === 'room'
        ? message({ floors: [floor('flat', { rooms: [room('study', false)] })], household: household({ people: [ALEX] }) })
        : overviewOf('away', [{ ...ALEX, status: 'away' }]);
    view.again({ overview: changed });
    await settle();
    expect(callWS).toHaveBeenCalledTimes(2);
    // The old bar stays while the new one is coming; no shape replaces it.
    expect(bars(view.wrap)[0].hidden).toBe(false);
  });

  it('ignores an answer that comes after the view was left', async () => {
    let answerNow;
    const callWS = vi.fn(() => new Promise((resolve) => (answerNow = resolve)));
    const part = make();
    const view = open(part, contextOf(callWS));
    part.stop();
    answerNow(answer);
    await settle();
    expect(view.wrap.querySelector('.timeline').hidden).toBe(true);
    expect(bars(view.wrap)[0].children).toHaveLength(0);
  });

  it('writes the same nodes again and keeps the focus when a language changes', async () => {
    const callWS = vi.fn(async () => answer);
    const view = open(make(), contextOf(callWS));
    await settle();
    const before = [...bars(view.wrap)[0].children];
    const other = language === 'en' ? 'de' : 'en';
    view.again({ hass: hassOf(other, callWS) });
    expect([...bars(view.wrap)[0].children]).toEqual(before);
    expect(view.wrap.querySelector('.timeline h2').textContent).toBe(TEXTS[other].title);
    expect(callWS).toHaveBeenCalledTimes(1);
  });
});

describe('the cards of People', () => {
  const people = [ALEX, ROBIN];
  const context = (callWS, language = 'en', status = 'home') => ({
    hass: hassOf(language, callWS),
    overview: overviewOf('home', [{ ...ALEX, status }, ROBIN]),
    path: [],
  });

  it('show the bare bar in each card and one legend below all', async () => {
    const callWS = vi.fn(async (message) => (message.subject === 'p1' ? ANSWER : ROOM_ANSWER_FOR_PERSON));
    const part = createPeople();
    const view = open(part.node ? { update: (c) => part.update(c), nodes: [part.node] } : part, context(callWS));
    await settle();
    expect(callWS).toHaveBeenCalledTimes(people.length);
    expect(callWS.mock.calls.map(([message]) => [message.kind, message.subject])).toEqual([
      ['person', 'p1'],
      ['person', 'p2'],
    ]);
    const cards = [...view.wrap.querySelectorAll('section.box.third')];
    const [first, second] = cards.slice(0, 2).map((card) => card.querySelector('.timeline'));
    expect(first.querySelector('h2').hidden).toBe(true);
    expect(first.querySelector('.trial-times').hidden).toBe(true);
    expect(classes(first.querySelector('.bar'))).toEqual(SEGMENT_CLASSES);
    expect(classes(second.querySelector('.bar'))).toEqual(['away']);
    const legends = view.wrap.querySelectorAll('.content > .legend');
    expect(legends).toHaveLength(1);
    expect([...legends[0].children].map((item) => item.textContent)).toEqual(['at home', 'asleep', 'away', 'unknown']);
    // One legend only: the cards have none of their own.
    expect(view.wrap.querySelectorAll('.legend')).toHaveLength(1);
    expect(legends[0].previousElementSibling).toBe(cards[1]);
  });

  it('say the legend in German and ask once more when a state changes', async () => {
    const callWS = vi.fn(async () => ANSWER);
    const part = createPeople();
    const view = open({ update: (c) => part.update(c), nodes: [part.node] }, context(callWS, 'de'));
    await settle();
    expect([...view.wrap.querySelectorAll('.legend > span')].map((item) => item.textContent)).toEqual([
      'zu Hause',
      'schläft',
      'weg',
      'unbekannt',
    ]);
    view.again(context(callWS, 'de', 'asleep'));
    await settle();
    expect(callWS).toHaveBeenCalledTimes(3);
  });

  it('ask again on opening, after the list was left', async () => {
    const callWS = vi.fn(async () => ANSWER);
    const part = createPeople();
    const view = open({ update: (c) => part.update(c), nodes: [part.node] }, context(callWS));
    await settle();
    view.again({ ...context(callWS), path: ['p1'] });
    await settle();
    view.again({ ...context(callWS), path: [] });
    await settle();
    // Two on the list, one for the page of Alex, two again on the list.
    expect(callWS).toHaveBeenCalledTimes(5);
  });
});

const ROOM_ANSWER_FOR_PERSON = {
  start: START,
  end: START + 24 * HOUR,
  segments: [{ from: START, to: START + 24 * HOUR, state: 'away' }],
};
