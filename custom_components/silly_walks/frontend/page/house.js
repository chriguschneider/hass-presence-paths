// Section of Today: the floors, one below the other, each with one card per room
// like the area card of Home Assistant: symbol, name, state and since when
// (ADR-0011, amendment). Unknown is never drawn as empty (ADR-0004); the people
// of rooms are neither shown nor added up (ADR-0008). Texts and states come from
// functions without a DOM.
import { SYMBOLS, chosenSymbol, floorFallback, symbol } from './icons.js';
import { setChildren, setText, languageCode, textsOf, timeText } from './texts.js';

/** Where the page lives, when the frame does not say. */
export const DEFAULT_PREFIX = '/silly_walks';

export const TEXTS = {
  en: {
    whole_floor: 'Whole floor',
    group_other: 'Other rooms',
    group_outdoors: 'Outdoors',
    occupied: 'Occupied',
    asleep: 'Asleep',
    somebody_here: 'Somebody is here',
    empty: 'Empty',
    unknown: 'Unknown',
    no_sensor: 'No sensor',
    since: '{word} since {when}',
    yesterday: 'yesterday',
    line_not_loaded: 'not available',
    line_no_sensor: 'no sensor',
    line_occupied: '{count} occupied',
    line_somebody: 'somebody is here',
    line_empty: 'empty',
    line_unknown: 'unknown',
    line_nobody: 'nobody seen',
  },
  de: {
    whole_floor: 'Ganzes Stockwerk',
    group_other: 'Weitere Räume',
    group_outdoors: 'Draussen',
    occupied: 'Belegt',
    asleep: 'Schläft',
    somebody_here: 'Jemand ist da',
    empty: 'Leer',
    unknown: 'Unbekannt',
    no_sensor: 'Kein Sensor',
    since: '{word} seit {when}',
    yesterday: 'gestern',
    line_not_loaded: 'nicht verfügbar',
    line_no_sensor: 'kein Sensor',
    line_occupied: '{count} belegt',
    line_somebody: 'jemand ist da',
    line_empty: 'leer',
    line_unknown: 'unbekannt',
    line_nobody: 'niemand gesehen',
  },
};

/**
 * What a card shows in each state: its class, the mark on the symbol, the word
 * and whether the word says since when. Never only a colour. Asleep (issue 188) is
 * one more line here.
 */
export const CARD_STATES = {
  occupied: { className: 'room in', mark: { kind: 'ok', sign: 'person' }, word: 'occupied', since: true },
  // Somebody whose room this is sleeps: the look of an occupied room, the moon in place of the person.
  asleep: { className: 'room in', mark: { kind: 'ok', sign: 'night' }, word: 'asleep', since: false },
  empty: { className: 'room', mark: null, word: 'empty', since: true },
  silent: { className: 'room unknown-area', mark: { kind: 'notice', sign: 'notice' }, word: 'unknown', since: true },
  none: { className: 'room unknown-area', mark: null, word: 'no_sensor', since: false },
  unknown: { className: 'room unknown-area', mark: null, word: 'unknown', since: false },
};

function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));
}

const known = (value) => value === true || value === false;
const isSilent = (sensor) => sensor?.offline_since !== null && sensor?.offline_since !== undefined;

/** A floor that is a plan (a floor entry); the groups of areas have none (ADR-0012). */
export const hasPlan = (floor) => floor?.plan !== false;

/**
 * The name of an element of the message: the page's own words for the groups
 * of areas (`other`, `outdoors`), else the name of the floor.
 */
export function floorName(floor, hass) {
  const texts = textsOf(TEXTS, hass);
  if (floor.group === 'other') return texts.group_other;
  if (floor.group === 'outdoors') return texts.group_outdoors;
  return floor.name;
}

/**
 * The state of a card: `asleep` when somebody whose room it is sleeps, `occupied` for true, `empty` for false, else never
 * empty (ADR-0004): `silent` when one of its sensors (objects with
 * `offline_since`) is silent, `none` when neither a sensor nor a signal sees
 * it, otherwise `unknown`.
 */
export function cardState(occupied, sensors, signals = [], asleep = false) {
  if (asleep === true) return 'asleep';
  if (occupied === true) return 'occupied';
  if (occupied === false) return 'empty';
  if (sensors.length === 0 && signals.length === 0) return 'none';
  return sensors.some(isSilent) ? 'silent' : 'unknown';
}

/** Since when a card is as it is: the time, "yesterday", or the day. '' without `since`. */
export function sinceText(seconds, hass, now = Date.now()) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '';
  const then = new Date(seconds * 1000);
  const today = new Date(now);
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(then, today)) return timeText(seconds * 1000, hass);
  const before = new Date(today);
  before.setDate(today.getDate() - 1);
  if (sameDay(then, before)) return textsOf(TEXTS, hass).yesterday;
  const language = languageCode(hass);
  try {
    return then.toLocaleDateString(language === 'en' ? 'en-GB' : language, { day: 'numeric', month: 'short' });
  } catch {
    return then.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }
}

function cardSince(state, occupied, since, sensors) {
  if (state === 'silent') {
    return Math.min(...sensors.filter(isSilent).map((sensor) => sensor.offline_since));
  }
  return known(occupied) ? since : null;
}

/** The cards of a loaded floor: its rooms in the order of the message, or one for the whole floor. */
export function cardsOf(floor) {
  const all = floor.sensors ?? [];
  const seeing = (ids) => ids.map((id) => all.find((sensor) => sensor.id === id) ?? { id });
  if (!floor.rooms?.length) {
    if (!hasPlan(floor)) return [];
    const sensors = all;
    const state = cardState(floor.occupied, sensors);
    return [
      {
        id: floor.id,
        whole: true,
        name: null,
        icon: floor.icon,
        level: floor.level,
        state,
        since: cardSince(state, floor.occupied, floor.since, sensors),
      },
    ];
  }
  return floor.rooms.map((room) => {
    const sensors = seeing(room.sensors ?? []);
    const state = cardState(room.occupied, sensors, room.signals ?? [], room.asleep === true);
    return {
      id: room.id,
      whole: false,
      name: room.name,
      icon: room.icon,
      level: null,
      signals: room.signals ?? [],
      state,
      since: cardSince(state, room.occupied, room.since, sensors),
    };
  });
}

/** The words on a card: "Occupied since 14:05", or only the word. */
export function cardWord(card, hass, now = Date.now()) {
  const texts = textsOf(TEXTS, hass);
  const look = CARD_STATES[card.state];
  const word = card.whole && card.state === 'occupied' ? texts.somebody_here : texts[look.word];
  const when = look.since ? sinceText(card.since, hass, now) : '';
  return when === '' ? word : fill(texts.since, { word, when });
}

/** The line beside the name of a floor, the first that fits. '' for a floor without rooms. */
export function floorLine(floor, hass) {
  const texts = textsOf(TEXTS, hass);
  if (!floor?.loaded) return texts.line_not_loaded;
  const rooms = floor.rooms ?? [];
  const sees =
    rooms.length === 0
      ? (floor.sensors?.length ?? 0) > 0
      : rooms.some((room) => (room.sensors?.length ?? 0) > 0 || (room.signals?.length ?? 0) > 0);
  if (!sees) return texts.line_no_sensor;
  if (rooms.length === 0) return '';
  const occupied = rooms.filter((room) => room.occupied === true).length;
  if (occupied > 0) return fill(texts.line_occupied, { count: occupied });
  if (floor.occupied === true) return texts.line_somebody;
  if (rooms.every((room) => room.occupied === false)) return texts.line_empty;
  if (rooms.every((room) => !known(room.occupied))) return texts.line_unknown;
  return texts.line_nobody;
}

/** The address of a card: a room's id, or the floor's for a whole floor. */
export function roomHref(prefix, id) {
  return `${prefix || DEFAULT_PREFIX}/today/${encodeURIComponent(id)}`;
}

/**
 * What decides the nodes: floors, rooms, names and symbols. States and the
 * language change only texts, classes and the mark.
 */
function shapeKey(floors) {
  return JSON.stringify(
    floors.map((floor) => [
      floor.id,
      floor.name,
      floor.icon ?? null,
      floor.level ?? null,
      floor.group ?? null,
      Boolean(floor.loaded),
      floor.loaded ? (floor.rooms ?? []).map((room) => [room.id, room.name, room.icon ?? null]) : null,
    ]),
  );
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/**
 * The round symbol of a room with the mark of its state, as on the card and on
 * the page of the room. `set(state)` changes the mark only when the state does.
 */
export function createRound(card) {
  const round = element('span', 'round');
  round.setAttribute('aria-hidden', 'true');
  const mark = element('span', 'mark little ok');
  const sign = symbol('person');
  const path = sign.firstElementChild;
  mark.appendChild(sign);
  mark.hidden = true;
  round.append(chosenSymbol(card.icon, card.whole ? floorFallback(card.level) : 'area'), mark);
  let state = null;
  return {
    node: round,
    set(next) {
      if (state === next) return;
      state = next;
      const look = CARD_STATES[state];
      mark.hidden = look.mark === null;
      if (look.mark) {
        mark.className = `mark little ${look.mark.kind}`;
        path.setAttribute('d', SYMBOLS[look.mark.sign]);
      }
    },
  };
}

function createCard(card) {
  const item = element('li');
  const link = element('a', 'room');
  const round = createRound(card);
  const name = element('strong');
  const small = element('span', 'small');
  link.append(round.node, name, small);
  item.appendChild(link);
  let state = null;
  return {
    node: item,
    update(current, { hass, prefix, now }) {
      const texts = textsOf(TEXTS, hass);
      setText(name, current.whole ? texts.whole_floor : current.name);
      setText(small, cardWord(current, hass, now));
      const href = roomHref(prefix, current.id);
      if (link.getAttribute('href') !== href) link.setAttribute('href', href);
      if (state === current.state) return;
      state = current.state;
      link.className = CARD_STATES[state].className;
      round.set(state);
    },
  };
}

function createFloor(floor, index) {
  const node = element('section');
  const top = element('div', 'top');
  const heading = element('h2');
  heading.id = `floor-title-${index}`;
  node.setAttribute('aria-labelledby', heading.id);
  const name = element('span');
  heading.append(chosenSymbol(floor.icon, floorFallback(floor.level)), name);
  const line = element('span', 'small');
  top.append(heading, line);
  const list = element('ul', 'rooms');
  node.append(top, list);
  const cards = floor.loaded ? cardsOf(floor).map((card) => createCard(card)) : [];
  setChildren(
    list,
    cards.map((card) => card.node),
  );
  list.hidden = cards.length === 0;
  return {
    node,
    update(current, context) {
      setText(name, floorName(current, context.hass));
      setText(line, floorLine(current, context.hass));
      if (!current.loaded) return;
      cardsOf(current).forEach((card, i) => cards[i].update(card, context));
    },
  };
}

/** The section. Nodes are made again only when floors, rooms, names or symbols change. */
export function create() {
  const node = element('div', 'wide floor-list');
  let key = null;
  let rows = [];

  function update(context) {
    const floors = context.overview?.floors ?? [];
    const next = shapeKey(floors);
    if (next !== key) {
      key = next;
      rows = floors.map((floor, index) => createFloor(floor, index));
      setChildren(
        node,
        rows.map((row) => row.node),
      );
    }
    const shown = { hass: context.hass, prefix: context.prefix, now: Date.now() };
    floors.forEach((floor, index) => rows[index].update(floor, shown));
  }

  return { node, update, stop() {} };
}

/** The section of Today: the whole width, whenever there is a floor. */
export const section = {
  id: 'house',
  create,
  visible: (context) => (context.overview?.floors?.length ?? 0) > 0,
};
