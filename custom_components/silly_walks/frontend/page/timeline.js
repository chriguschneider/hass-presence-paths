// The last 24 hours of the home, a person or a room as one bar (ADR-0010). The
// answer of `silly_walks/timeline` is read from the recorder; nothing is kept
// here. It is asked for when a view opens and when the state that view shows
// changes, never on a timer, and an answer for a view that is left is dropped.
// Nothing here reads a position. Names are never part of it.
import { setChildren, setText, textsOf, timeText } from './texts.js';

export const COMMAND_TIMELINE = 'silly_walks/timeline';
/** How long nothing is shown before the quiet shape comes. */
export const SHAPE_DELAY_MS = 1000;
/** The classes of the bar, in the order of the legend. */
export const CLASSES = ['present', 'asleep', 'away', 'unknown-area'];

export const TEXTS = {
  en: {
    title: 'Last 24 hours',
    failed: 'The history could not be loaded.',
    retry: 'Try again',
    no_recorder: 'Home Assistant records no history, so there is no timeline.',
    now: 'now',
    to: '{from} to {to} {word}',
    present_home: 'at home',
    present_room: 'occupied',
    asleep: 'asleep',
    away_home: 'away',
    away_room: 'empty',
    unknown: 'unknown',
  },
  de: {
    title: 'Letzte 24 Stunden',
    failed: 'Der Verlauf konnte nicht geladen werden.',
    retry: 'Nochmal versuchen',
    no_recorder: 'Home Assistant zeichnet keinen Verlauf auf, darum gibt es keinen Zeitstrahl.',
    now: 'jetzt',
    to: '{from} bis {to} {word}',
    present_home: 'zu Hause',
    present_room: 'belegt',
    asleep: 'schläft',
    away_home: 'weg',
    away_room: 'leer',
    unknown: 'unbekannt',
  },
};

/** The class of a state of the answer, per kind; any other state is unknown. */
const CLASS_OF = {
  home: { home: 'present', asleep: 'asleep', away: 'away', holidays: 'away' },
  person: { home: 'present', asleep: 'asleep', away: 'away', holidays: 'away' },
  room: { occupied: 'present', empty: 'away' },
};

const HOUR_S = 3600;

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/** The class of a segment of the kind's answer. */
export function classOf(kind, state) {
  return CLASS_OF[kind]?.[state] ?? 'unknown-area';
}

/** The word of a class; a room says occupied and empty, the others at home and away. */
export function wordOf(kind, cls, hass) {
  const texts = textsOf(TEXTS, hass);
  const room = kind === 'room';
  if (cls === 'present') return room ? texts.present_room : texts.present_home;
  if (cls === 'away') return room ? texts.away_room : texts.away_home;
  if (cls === 'asleep') return texts.asleep;
  return texts.unknown;
}

/** The segments of an answer that can be drawn, with their class and share in percent. */
export function segmentsOf(kind, answer) {
  const start = Number(answer?.start);
  const end = Number(answer?.end);
  const list = Array.isArray(answer?.segments) ? answer.segments : [];
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const whole = end - start;
  const result = [];
  for (const one of list) {
    const from = Math.max(Number(one?.from), start);
    const to = Math.min(Number(one?.to), end);
    if (!(to > from)) continue;
    result.push({ from, to, cls: classOf(kind, one.state), percent: ((to - from) / whole) * 100 });
  }
  return result.length === 0 ? null : result;
}

/** The text a screen reader gets for the bar: "14:00 to 16:30 at home, ...". */
export function labelOf(kind, segments, hass) {
  const texts = textsOf(TEXTS, hass);
  return segments
    .map((one) =>
      texts.to
        .replace('{from}', timeText(one.from * 1000, hass))
        .replace('{to}', timeText(one.to * 1000, hass))
        .replace('{word}', wordOf(kind, one.cls, hass)),
    )
    .join(', ');
}

/**
 * The legend: it names only the classes it is given. One for a bar, or one
 * below many bars.
 */
export function createLegend(kind) {
  const node = element('div', 'legend');
  node.hidden = true;
  const words = new Map();
  for (const cls of CLASSES) {
    const item = element('span');
    const swatch = element('i', cls);
    const text = document.createTextNode('');
    item.append(swatch, text);
    words.set(cls, { item, text });
  }
  return {
    node,
    update(classes, hass) {
      const shown = CLASSES.filter((cls) => classes.has(cls));
      for (const [cls, { item, text }] of words) {
        const word = wordOf(kind, cls, hass);
        if (text.data !== word) text.data = word;
        item.hidden = !classes.has(cls);
      }
      setChildren(node, shown.map((cls) => words.get(cls).item));
      node.hidden = shown.length === 0;
    },
  };
}

/**
 * The timeline of one view. `bare` is the bar alone (the card of a person on
 * People). `update(context, subject, key)` asks again only when `subject` or
 * `key` is not the one asked for last; `key` is the state the view shows.
 * `classes` is what the bar shows now, for a legend that serves many.
 */
export function createTimeline({ kind, bare = false, onChange = () => {} }) {
  const node = element(bare ? 'div' : 'section', bare ? 'timeline' : 'box wide timeline');
  node.hidden = true;
  const title = element('h2');
  const shape = element('div', 'loading');
  shape.hidden = true;
  const bar = element('div', 'bar');
  bar.setAttribute('role', 'img');
  const times = element('div', 'trial-times');
  const stamps = [0, 1, 2, 3, 4].map(() => element('span'));
  times.append(...stamps);
  const legend = bare ? null : createLegend(kind);
  const error = element('p', 'small timeline-failed');
  error.setAttribute('role', 'status');
  const retry = element('button', 'button');
  retry.type = 'button';
  node.append(title, shape, bar, times, ...(bare ? [] : [legend.node]), error, retry);
  if (bare) {
    title.hidden = true;
    times.hidden = true;
  }

  let context = {};
  let asked = null;
  let count = 0;
  let stopped = false;
  let timer = null;
  /** `loading`, `done`, `error`, `no_recorder`, `not_found` or `idle`. */
  let phase = 'idle';
  let slow = false;
  /** The newest answer that could be drawn: `{ segments, start }`. */
  let drawn = null;
  const result = {
    node,
    classes: new Set(),
    update,
    /** The view is left but stays: the next update asks again, an answer on its way is dropped. */
    leave() {
      count += 1;
      clearTimeout(timer);
      timer = null;
      asked = null;
      if (phase === 'loading') phase = drawn === null ? 'idle' : 'done';
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      timer = null;
    },
  };

  async function ask(subject) {
    clearTimeout(timer);
    count += 1;
    const mine = count;
    phase = 'loading';
    slow = false;
    if (drawn === null) {
      timer = setTimeout(() => {
        timer = null;
        if (stopped || mine !== count) return;
        slow = true;
        render();
      }, SHAPE_DELAY_MS);
    }
    const message = { type: COMMAND_TIMELINE, kind };
    if (subject !== undefined && subject !== null) message.subject = subject;
    let answer = null;
    let code = null;
    try {
      answer = await context.hass.callWS(message);
    } catch (problem) {
      code = problem?.code ?? 'error';
    }
    if (stopped || mine !== count) return;
    clearTimeout(timer);
    timer = null;
    if (code === null) {
      const segments = segmentsOf(kind, answer);
      if (segments === null) code = 'error';
      else {
        drawn = { segments, start: Number(answer.start) };
        phase = 'done';
      }
    }
    if (code !== null) {
      drawn = null;
      phase = code === 'no_recorder' || code === 'not_found' ? code : 'error';
    }
    render();
  }

  retry.addEventListener('click', () => {
    if (asked !== null && phase === 'error') ask(asked.subject);
  });

  function render() {
    const { hass } = context;
    const texts = textsOf(TEXTS, hass);
    const showBar = drawn !== null && (phase === 'done' || phase === 'loading');
    const failed = phase === 'error' || phase === 'no_recorder';
    const visible = phase !== 'idle' && phase !== 'not_found' && (showBar || failed || slow);
    if (node.hidden === visible) node.hidden = !visible;
    setText(title, texts.title);
    shape.hidden = !(slow && !showBar && !failed);
    bar.hidden = !showBar;
    times.hidden = bare || !showBar;
    error.hidden = !failed;
    retry.hidden = phase !== 'error';
    setText(error, phase === 'no_recorder' ? texts.no_recorder : texts.failed);
    setText(retry, texts.retry);
    let classes = new Set();
    if (showBar) {
      const pieces = [...bar.children];
      drawn.segments.forEach((one, i) => {
        const piece = pieces[i] ?? bar.appendChild(element('i'));
        if (piece.className !== one.cls) piece.className = one.cls;
        const width = `${one.percent}%`;
        if (piece.style.width !== width) piece.style.width = width;
      });
      pieces.slice(drawn.segments.length).forEach((piece) => piece.remove());
      bar.setAttribute('aria-label', labelOf(kind, drawn.segments, hass));
      [0, 6, 12, 18].forEach((hour, i) => setText(stamps[i], timeText((drawn.start + hour * HOUR_S) * 1000, hass)));
      setText(stamps[4], texts.now);
      classes = new Set(drawn.segments.map((one) => one.cls));
    }
    legend?.update(classes, hass);
    const before = [...result.classes].join();
    result.classes = classes;
    if (before !== [...classes].join()) onChange(result);
  }

  function update(next, subject, key) {
    context = next;
    const wanted = JSON.stringify([subject ?? null, key ?? null]);
    if (asked === null || asked.wanted !== wanted) {
      if (asked !== null && asked.subject !== subject) drawn = null;
      asked = { wanted, subject };
      ask(subject);
    }
    render();
  }

  return result;
}
