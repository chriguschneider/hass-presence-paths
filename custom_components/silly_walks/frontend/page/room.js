// The page of a room: `/silly_walks/today/<id>` (ADR-0011, amendment). Its
// state stands at the top in the status field, why and since when, then what
// counts now: the sensors that see it and its places. A floor without rooms has
// such a page too, under the id of the floor. No count of people (ADR-0008),
// never unknown shown as empty (ADR-0004). Names are written with `textContent`.
import { TEXTS as HOUSE_TEXTS, cardWord, cardsOf, createRound, floorName, hasPlan, roomHref, sinceText } from './house.js';
import { createSignalSymbol, symbol } from './icons.js';
import { planHref } from './plan.js';
import { createQuip, quipOf } from './quips.js';
import { create as createStatus } from './status.js';
import { setChildren, setText, textsOf } from './texts.js';
import { createTimeline } from './timeline.js';

export const TEXTS = {
  en: {
    back: 'Back',
    not_found: 'This room does not exist, or you may not see it.',
    not_available: 'Not available',
    counts_now: 'What counts now',
    on_plan: 'On the plan',
    set_up: 'Set up',
    reports: 'Reports',
    silent_since: 'Silent since {when}',
    place_occupied: 'Occupied',
    place_empty: 'Empty',
    place_unknown: 'Unknown',
    why_silent: 'Its sensor is silent',
    why_none: 'Nothing here recognises anybody.',
    asleep_here: 'Somebody whose room this is is asleep.',
    signal_on: 'On',
    signal_off: 'Quiet',
    signal_missing: 'Not available',
    signal_stuck: 'Stuck',
    signal: 'A signal reports somebody',
    signal_recent: 'A signal reported somebody a moment ago',
    signal_held: 'Nothing reports somebody, but something holds the room',
    quiet: 'No signal since',
    why_unknown: 'No sensor can say it right now',
    seen: 'Somebody is seen',
    place: 'One of its places is occupied',
    recent: 'Somebody was seen a moment ago',
    door: 'The door has stayed closed',
    held: 'Not seen, but nobody left',
    witness: 'Not seen, but a witness is on',
    path_out: 'Somebody was seen leaving',
    elsewhere: 'Everybody is seen elsewhere',
    timeout: 'Nobody has been seen since',
    nobody_home: 'Nobody is home',
    emergency_exit: 'The emergency exit time has passed',
  },
  de: {
    back: 'Zurück',
    not_found: 'Diesen Raum gibt es nicht, oder du darfst ihn nicht sehen.',
    not_available: 'Nicht verfügbar',
    counts_now: 'Was gerade zählt',
    on_plan: 'Auf dem Plan',
    set_up: 'Einrichten',
    reports: 'Meldet sich',
    silent_since: 'Still seit {when}',
    place_occupied: 'Belegt',
    place_empty: 'Leer',
    place_unknown: 'Unbekannt',
    why_silent: 'Der Sensor meldet sich nicht',
    why_none: 'Hier gibt es nichts, das jemanden erkennt.',
    asleep_here: 'Jemand, dessen Zimmer das ist, schläft.',
    signal_on: 'An',
    signal_off: 'Ruhig',
    signal_missing: 'Nicht verfügbar',
    signal_stuck: 'Hängt',
    signal: 'Ein Signal meldet jemanden',
    signal_recent: 'Eben hat ein Signal jemanden gemeldet',
    signal_held: 'Nichts meldet jemanden, aber etwas hält den Raum',
    quiet: 'Seither kein Signal',
    why_unknown: 'Im Moment kann es kein Sensor sagen',
    seen: 'Jemand wird gesehen',
    place: 'Einer der Orte ist belegt',
    recent: 'Eben wurde noch jemand gesehen',
    door: 'Die Tür blieb seither zu',
    held: 'Nicht gesehen, aber niemand ist gegangen',
    witness: 'Nicht gesehen, aber ein Zeuge ist an',
    path_out: 'Jemand wurde beim Gehen gesehen',
    elsewhere: 'Alle werden woanders gesehen',
    timeout: 'Seither wurde niemand gesehen',
    nobody_home: 'Niemand ist zu Hause',
    emergency_exit: 'Die Notausgangszeit ist abgelaufen',
  },
};

/** The keys of `reason` that have a sentence; `unknown` and any other one is left out. */
export const REASONS = [
  'seen',
  'place',
  'recent',
  'door',
  'held',
  'witness',
  'path_out',
  'elsewhere',
  'timeout',
  'nobody_home',
  'emergency_exit',
  'signal',
  'signal_recent',
  'signal_held',
  'quiet',
];

/** The states of a signal the page has a word for. */
const SIGNAL_WORDS = { on: 'signal_on', off: 'signal_off', missing: 'signal_missing', stuck: 'signal_stuck' };

const isSilent = (sensor) => sensor?.offline_since !== null && sensor?.offline_since !== undefined;
const known = (value) => value === true || value === false;

/**
 * What the address names: `{ floor, card, sensors, places }` for a room of a
 * loaded floor or a loaded floor without rooms, `{ floor }` for a floor that is
 * not loaded, null for an id that is in no floor.
 */
export function findRoom(overview, id) {
  for (const floor of overview?.floors ?? []) {
    if (floor.id === id && !floor.loaded) return { floor };
    if (!floor.loaded) continue;
    const all = floor.sensors ?? [];
    const rooms = floor.rooms ?? [];
    if (rooms.length === 0) {
      if (floor.id !== id || !hasPlan(floor)) continue;
      return {
        floor,
        card: cardsOf(floor)[0],
        reason: floor.reason,
        sensors: all,
        signals: [],
        places: floor.places ?? [],
      };
    }
    const room = rooms.find((candidate) => candidate.id === id);
    if (!room) continue;
    const card = cardsOf(floor).find((candidate) => candidate.id === id);
    const ids = new Set(room.sensors ?? []);
    const places = (floor.places ?? []).filter((place) => place.room === id);
    return {
      floor,
      card,
      reason: room.reason,
      area: room.area ?? null,
      sensors: all.filter((s) => ids.has(s.id)),
      signals: room.signals ?? [],
      places,
    };
  }
  return null;
}

/**
 * The id of the drawn room of the area `id`, when no room or floor has this id
 * any more: a room from signals has the id of its area until it is drawn. Else
 * null.
 */
export function drawnRoomOf(overview, id) {
  if (findRoom(overview, id) !== null) return null;
  for (const floor of overview?.floors ?? []) {
    if (!floor.loaded) continue;
    const room = (floor.rooms ?? []).find((candidate) => candidate.area === id);
    if (room) return room.id;
  }
  return null;
}

/** The second line of the status field, or null: why the room is as it is. */
export function whyText(found, hass) {
  const texts = textsOf(TEXTS, hass);
  const { card } = found;
  if (card.state === 'asleep') return texts.asleep_here;
  if (card.state === 'silent') return texts.why_silent;
  if (card.state === 'none') return texts.why_none;
  if (card.state === 'unknown') return texts.why_unknown;
  return REASONS.includes(found.reason) ? texts[found.reason] : null;
}

/** The address of the list of rooms. */
function todayHref(prefix) {
  return `${prefix}/today`;
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));
}

function createSensorRow() {
  const node = element('div', 'row');
  const lead = element('span');
  lead.setAttribute('aria-hidden', 'true');
  const radar = symbol('radar');
  const mark = element('span', 'mark little notice');
  mark.appendChild(symbol('notice'));
  const text = element('div', 'text');
  const name = element('strong');
  text.appendChild(name);
  const value = element('span', 'value');
  node.append(lead, text, value);
  let silent = null;
  return {
    node,
    update(sensor, hass) {
      const texts = textsOf(TEXTS, hass);
      if (silent !== isSilent(sensor)) {
        silent = isSilent(sensor);
        lead.replaceChildren(silent ? mark : radar);
      }
      setText(name, sensor.name ?? sensor.id);
      setText(
        value,
        silent ? fill(texts.silent_since, { when: sinceText(sensor.offline_since, hass) }) : texts.reports,
      );
    },
  };
}

function createSignalRow() {
  const node = element('div', 'row');
  const lead = element('span');
  lead.setAttribute('aria-hidden', 'true');
  const kind = createSignalSymbol();
  lead.appendChild(kind.node);
  const text = element('div', 'text');
  const name = element('strong');
  text.appendChild(name);
  const value = element('span', 'value');
  node.append(lead, text, value);
  return {
    node,
    update(signal, hass) {
      const texts = textsOf(TEXTS, hass);
      kind.set(signal);
      setText(name, signal.name ?? '');
      setText(value, texts[SIGNAL_WORDS[signal.state] ?? 'signal_missing']);
    },
  };
}

function createPlaceRow() {
  const node = element('div', 'row');
  const lead = element('span');
  lead.setAttribute('aria-hidden', 'true');
  lead.appendChild(symbol('place'));
  const text = element('div', 'text');
  const name = element('strong');
  const small = element('span', 'small');
  text.append(name, small);
  const value = element('span', 'value');
  node.append(lead, text, value);
  return {
    node,
    update(place, hass) {
      const texts = textsOf(TEXTS, hass);
      setText(name, place.name ?? place.id);
      const why = REASONS.includes(place.reason) ? texts[place.reason] : '';
      setText(small, why);
      small.hidden = why === '';
      let word = texts.place_unknown;
      if (place.occupied === true) word = texts.place_occupied;
      else if (place.occupied === false) word = texts.place_empty;
      const when = known(place.occupied) ? sinceText(place.since, hass) : '';
      setText(value, when === '' ? word : fill(textsOf(HOUSE_TEXTS, hass).since, { word, when }));
    },
  };
}

/**
 * The page of the room `id`. `nodes` are what belongs under the tab after
 * `update`; `heading` takes the focus when the page opens. Same interface as a
 * section otherwise.
 */
export function create(id) {
  const back = element('div', 'wide way-back');
  const arrow = element('a', 'button round-only');
  arrow.appendChild(symbol('back'));
  const heading = element('h2');
  heading.tabIndex = -1;
  back.append(arrow, heading);

  // Old data stays visible and says since when (ADR-0011): the status field of Today.
  const stale = createStatus();

  const status = element('section', 'status wide');
  status.setAttribute('role', 'status');
  const lead = { round: null };
  const lines = element('div', 'text');
  const first = element('strong');
  // The plain word keeps its own node: `setText` never removes the expression.
  const firstText = element('span');
  const quip = createQuip();
  first.append(firstText, quip.node);
  const second = element('p');
  lines.append(first, second);

  const box = element('section', 'box wide');
  const boxHeading = element('h2');
  const list = element('div');
  const none = element('p');
  const actions = element('div', 'actions');
  const onPlan = element('a', 'button');
  const setUp = element('a', 'button');
  actions.append(onPlan, setUp);
  box.append(boxHeading, list, none, actions);

  const sentence = element('div', 'box wide');
  const sentenceText = element('p');
  sentence.appendChild(sentenceText);

  const timeline = createTimeline({ kind: 'room' });
  const result = {
    nodes: [back, sentence],
    heading,
    back: arrow,
    update,
    stop() {
      timeline.stop();
    },
  };
  /** The rows by key, for as long as the same ones are there. */
  let rows = new Map();
  let rowKey = null;
  let shape = null;
  let statusClass = null;

  function update(context) {
    const { hass, overview } = context;
    const prefix = context.prefix;
    const texts = textsOf(TEXTS, hass);
    const found = findRoom(overview, id);
    const old = (context.data?.since ?? null) !== null;
    if (old) stale.update(context);
    arrow.setAttribute('href', todayHref(prefix));
    arrow.setAttribute('aria-label', texts.back);
    if (found === null || !found.card) {
      const missing = found === null;
      setText(heading, missing ? '' : found.floor.name);
      heading.hidden = missing;
      setText(sentenceText, missing ? texts.not_found : texts.not_available);
      result.nodes = old ? [back, stale.node, sentence] : [back, sentence];
      return;
    }
    const { card } = found;
    const name = card.whole ? floorName(found.floor, hass) : card.name;
    setText(heading, name);
    heading.hidden = false;
    result.nodes = old ? [back, stale.node, status, timeline.node, box] : [back, status, timeline.node, box];
    timeline.update(context, id, card.state);

    // The round symbol depends on the symbol chosen: made again only when it changes.
    const key = JSON.stringify([card.whole, card.icon ?? null, card.level ?? null]);
    if (key !== shape) {
      shape = key;
      lead.round = createRound(card);
      status.replaceChildren(lead.round.node, lines);
    }
    lead.round.set(card.state);
    const className = card.state === 'occupied' || card.state === 'asleep' ? 'status wide ok' : card.state === 'silent' ? 'status wide notice' : 'status wide';
    if (className !== statusClass) {
      statusClass = className;
      status.className = className;
    }
    setText(firstText, cardWord(card, hass, context.now));
    quip.set(card.state === 'unknown' ? quipOf('unknown', hass, overview?.plain) : '');
    const why = whyText(found, hass);
    if (why !== null) setText(second, why);
    if (second.hidden !== (why === null)) second.hidden = why === null;

    setText(boxHeading, texts.counts_now);
    const wanted = [
      ...found.sensors.map((sensor) => ['sensor', sensor.id, sensor]),
      ...(found.signals ?? []).map((signal, i) => ['signal', String(i), signal]),
      ...found.places.map((place) => ['place', place.id, place]),
    ];
    const next = JSON.stringify(wanted.map(([kind, rowId]) => [kind, rowId]));
    if (next !== rowKey) {
      rowKey = next;
      const make = { sensor: createSensorRow, signal: createSignalRow, place: createPlaceRow };
      rows = new Map(wanted.map(([kind, rowId]) => [`${kind}:${rowId}`, make[kind]()]));
      setChildren(list, [...rows.values()].map((row) => row.node));
    }
    for (const [kind, rowId, item] of wanted) rows.get(`${kind}:${rowId}`).update(item, hass);
    list.hidden = wanted.length === 0;
    none.hidden = wanted.length !== 0;
    setText(none, texts.why_none);
    setText(onPlan, texts.on_plan);
    setText(setUp, texts.set_up);
    // Only a floor with a plan has one to go to.
    const planned = hasPlan(found.floor);
    if (onPlan.hidden === planned) onPlan.hidden = !planned;
    onPlan.setAttribute('href', planHref(prefix, found.floor.id));
    // Only an admin sets up a room that has an area (ADR-0012).
    const settable = hass?.user?.is_admin === true && typeof found.area === 'string' && found.area !== '';
    if (setUp.hidden === settable) setUp.hidden = !settable;
    setUp.setAttribute('href', `${roomHref(prefix, id)}/setup`);
    actions.hidden = onPlan.hidden && setUp.hidden;
  }

  return result;
}
