// The status field at the top of Today: one sentence on how things are, in the
// colour of the state (ADR-0011, amendment). Both lines come from functions
// without a DOM. Unknown is never called empty (ADR-0004), and the people of
// rooms are neither shown nor added up (ADR-0008).
import { homeLines, homeStatus } from './household.js';
import { SYMBOLS, symbol } from './icons.js';
import { createQuip, quipOf } from './quips.js';
import { setText, textsOf, timeText } from './texts.js';

export const TEXTS = {
  en: {
    rooms_one: '{occupied} of {rooms} room occupied',
    rooms_many: '{occupied} of {rooms} rooms occupied',
    somebody: 'Somebody is there',
    nothing_known: 'Nothing is known right now',
    no_room: 'No room occupied',
    nobody: 'Nobody is there',
    unknown: ', {count} unknown',
    silent_one: 'One sensor is silent',
    needs_one: 'One thing needs you',
    needs_many: '{count} things need you',
    all_report: 'All sensors report',
    since: 'No data since {time}',
    from_then: 'What you see is from then.',
  },
  de: {
    rooms_one: '{occupied} von {rooms} Raum belegt',
    rooms_many: '{occupied} von {rooms} Räumen belegt',
    somebody: 'Jemand ist da',
    nothing_known: 'Im Moment ist nichts bekannt',
    no_room: 'Kein Raum belegt',
    nobody: 'Niemand ist da',
    unknown: ', {count} unbekannt',
    silent_one: 'Ein Sensor meldet sich nicht',
    needs_one: 'Ein Punkt braucht dich',
    needs_many: '{count} Punkte brauchen dich',
    all_report: 'Alle Sensoren melden sich',
    since: 'Keine Daten seit {time}',
    from_then: 'Was du siehst, ist von dann.',
  },
};

function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));
}

/**
 * The rooms of the loaded floors: how many, occupied and unknown, and whether
 * a floor is occupied while none of its rooms is (its door holds it,
 * ADR-0008). Only real rooms are counted; a floor without rooms is not one
 * (`bare` counts those, `bareUnknown` the ones among them that are unknown).
 */
export function roomCounts(overview) {
  const counts = { floors: 0, rooms: 0, occupied: 0, unknown: 0, floorOnly: false, bare: 0, bareUnknown: 0 };
  for (const floor of overview?.floors ?? []) {
    // Outdoors never counts (ADR-0012).
    if (!floor.loaded || floor.group === 'outdoors') continue;
    counts.floors += 1;
    const rooms = floor.rooms ?? [];
    // Only floors with a plan can be a room of their own; a group without rooms is nothing.
    if (rooms.length === 0 && floor.plan !== false) {
      counts.bare += 1;
      if (floor.occupied !== true && floor.occupied !== false) counts.bareUnknown += 1;
    }
    let occupied = 0;
    for (const room of rooms) {
      // A room without a sensor and a signal knows nothing and is no room here.
      const nothing = (room.sensors?.length ?? 0) === 0 && (room.signals?.length ?? 0) === 0;
      if (nothing && room.occupied !== true && room.occupied !== false) continue;
      counts.rooms += 1;
      if (room.occupied === true) occupied += 1;
      else if (room.occupied !== false) counts.unknown += 1;
    }
    counts.occupied += occupied;
    if (floor.occupied === true && occupied === 0) counts.floorOnly = true;
  }
  return counts;
}

/**
 * What needs somebody: each repair, each silent sensor, each floor that is
 * not loaded. `problem` when a repair is an error or critical.
 */
export function needs(overview) {
  const repairs = overview?.repairs ?? [];
  let silent = 0;
  let notLoaded = 0;
  let sensors = 0;
  // A sensor of a drawn room in an outdoor area is in two elements: the first, the floor with the plan, wins.
  const counted = new Set();
  for (const floor of overview?.floors ?? []) {
    if (!floor.loaded) notLoaded += 1;
    for (const sensor of floor.sensors ?? []) {
      if (counted.has(sensor.id)) continue;
      counted.add(sensor.id);
      sensors += 1;
      if (sensor.offline_since !== null && sensor.offline_since !== undefined) silent += 1;
    }
  }
  return {
    count: repairs.length + silent + notLoaded,
    silent,
    sensors,
    problem: repairs.some((repair) => repair.severity === 'error' || repair.severity === 'critical'),
  };
}

/** Which of the four first lines fits: `occupied`, `somebody`, `nothing`, `none`. */
export function headlineKind(overview) {
  const counts = roomCounts(overview);
  if (counts.occupied > 0) return 'occupied';
  if (counts.floorOnly) return 'somebody';
  if (counts.floors === 0 || counts.unknown + counts.bareUnknown === counts.rooms + counts.bare) return 'nothing';
  return 'none';
}

/** The first line of the status field. */
export function headline(overview, hass) {
  const texts = textsOf(TEXTS, hass);
  const counts = roomCounts(overview);
  const kind = headlineKind(overview);
  if (kind === 'nothing') return texts.nothing_known;
  const unknown = counts.unknown > 0 ? fill(texts.unknown, { count: counts.unknown }) : '';
  if (kind === 'somebody') return texts.somebody + unknown;
  if (kind === 'none') return counts.rooms === 0 ? texts.nobody : texts.no_room + unknown;
  const rooms = counts.rooms === 1 ? texts.rooms_one : texts.rooms_many;
  return fill(rooms, counts) + unknown;
}

/**
 * The state of the field and its second line: `{ state, text }`, where state
 * is `problem`, `note`, `unknown` or `fine` and text may be null.
 */
export function detail(overview, hass) {
  const texts = textsOf(TEXTS, hass);
  const need = needs(overview);
  if (need.count > 0) {
    let text;
    if (need.count === 1 && need.silent === 1) text = texts.silent_one;
    else if (need.count === 1) text = texts.needs_one;
    else text = fill(texts.needs_many, { count: need.count });
    return { state: need.problem ? 'problem' : 'note', text };
  }
  const text = need.sensors > 0 ? texts.all_report : null;
  return { state: headlineKind(overview) === 'nothing' ? 'unknown' : 'fine', text };
}

export { timeText };

/** Both lines and the state, with old data (`since`) taking over. */
export function statusOf(overview, hass, since = null) {
  if (since !== null && since !== undefined) {
    const texts = textsOf(TEXTS, hass);
    return {
      state: 'unknown',
      headline: fill(texts.since, { time: timeText(since, hass) }),
      text: texts.from_then,
    };
  }
  const today = { headline: headline(overview, hass), ...detail(overview, hass) };
  // With a known status of the home its word comes first; state and sign stay.
  const lines = homeLines(overview, hass, today, needs(overview).count > 0);
  if (lines === null) return today;
  return { state: today.state, ...lines };
}

/** The expression beside the second line: `away`, `holidays` and `asleep` of the home, else `fine` when all is well. */
export function quipKind(overview, status, since = null) {
  if (since !== null && since !== undefined) return null;
  const home = homeStatus(overview);
  if (home === 'away' || home === 'holidays' || home === 'asleep') return home;
  return status.state === 'fine' && status.text !== null ? 'fine' : null;
}

/** The sign of each state; unknown is a `?` in a dashed ring. */
const SIGNS = { fine: 'ok', note: 'notice', problem: 'problem' };

/** The field. It changes texts and classes, never its nodes. */
export function create() {
  const node = document.createElement('section');
  node.setAttribute('role', 'status');
  const mark = document.createElement('span');
  const drawn = symbol('ok');
  const path = drawn.firstElementChild;
  const question = document.createElement('span');
  question.setAttribute('aria-hidden', 'true');
  question.textContent = '?';
  mark.append(drawn, question);
  const lines = document.createElement('div');
  lines.className = 'text';
  const first = document.createElement('strong');
  const second = document.createElement('p');
  // The plain line keeps its own node: `setText` never removes the expression.
  const secondText = document.createElement('span');
  const quip = createQuip();
  second.append(secondText, quip.node);
  lines.append(first, second);
  node.append(mark, lines);
  let state = null;

  function update(context) {
    const status = statusOf(context.overview, context.hass, context.data?.since);
    if (status.state !== state) {
      // Only on a change: the field is a live region and a written class is a mutation.
      state = status.state;
      const colour = state === 'fine' ? 'ok' : state === 'note' ? 'notice' : state === 'problem' ? 'problem' : '';
      node.className = `status wide ${colour}`.trim();
      mark.className = `mark ${colour || 'unknown'}`;
      const sign = SIGNS[state];
      // An SVG element has no `hidden` property, only the attribute.
      if (sign) drawn.removeAttribute('hidden');
      else drawn.setAttribute('hidden', '');
      question.hidden = Boolean(sign);
      if (sign) path.setAttribute('d', SYMBOLS[sign]);
    }
    setText(first, status.headline);
    // Without a second line the old text stays hidden, so no node goes.
    if (status.text !== null) setText(secondText, status.text);
    // Only "fine" with its second line, or away and holidays; never for old data.
    const kind = quipKind(context.overview, status, context.data?.since);
    quip.set(kind ? quipOf(kind, context.hass, context.overview?.plain) : '');
    if (second.hidden !== (status.text === null)) second.hidden = status.text === null;
  }

  return { node, update, stop() {} };
}

/** The section of Today: the whole width, whenever there is data. */
export const section = {
  id: 'status',
  create,
  visible: (context) => Boolean(context.overview),
};
