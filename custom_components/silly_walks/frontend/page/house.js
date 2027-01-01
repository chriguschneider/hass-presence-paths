// Section The house of Today: the floors above each other, highest first, each
// room a window that says whether somebody is there (ADR-0011). Unknown is never
// drawn as empty (ADR-0004); the people of rooms are neither shown nor added up
// (ADR-0008). The summary of a floor comes from a function without a DOM.
import { symbol } from './icons.js';
import { setChildren, setText, textsOf } from './texts.js';

/** Where the plan of a floor is; the page's own address (ADR-0011). */
export const PLAN_PATH = '/silly_walks/plan';

export const TEXTS = {
  en: {
    title: 'The house',
    whole_floor: 'Whole floor',
    occupied: 'Occupied',
    empty: 'Empty',
    unknown: 'Unknown',
    not_loaded: 'Not available',
    no_sensor: 'No sensor',
    rooms_one: '{occupied} of {rooms} room occupied',
    rooms_many: '{occupied} of {rooms} rooms occupied',
    somebody: 'Somebody is on this floor',
    unknown_rooms: ', {count} unknown',
  },
  de: {
    title: 'Das Haus',
    whole_floor: 'Ganzes Stockwerk',
    occupied: 'Belegt',
    empty: 'Leer',
    unknown: 'Unbekannt',
    not_loaded: 'Nicht verfügbar',
    no_sensor: 'Kein Sensor',
    rooms_one: '{occupied} von {rooms} Raum belegt',
    rooms_many: '{occupied} von {rooms} Räumen belegt',
    somebody: 'Jemand ist auf diesem Stockwerk',
    unknown_rooms: ', {count} unbekannt',
  },
};

/**
 * What a window shows in each state: a shape, a word and a class for the fill.
 * Never only a colour. Later states (asleep) are added here.
 */
export const WINDOW_STATES = {
  occupied: { shape: 'person', word: 'occupied', className: 'window occupied' },
  empty: { shape: null, word: 'empty', className: 'window' },
  unknown: { shape: 'question', word: 'unknown', className: 'window unknown' },
};

function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));
}

/** `occupied`, `empty` or `unknown` for a value that is true, false or anything else. */
export function stateOf(occupied) {
  if (occupied === true) return 'occupied';
  if (occupied === false) return 'empty';
  return 'unknown';
}

function hasSensor(floor) {
  return (floor.sensors?.length ?? 0) > 0;
}

/**
 * The windows of a loaded floor: `{ id, name, state }`, its rooms in the order
 * of the message, or one for the whole floor. Without a sensor all are unknown.
 */
export function windowsOf(floor, hass) {
  const sensor = hasSensor(floor);
  const rooms = floor.rooms?.length
    ? floor.rooms.map((room) => ({ id: room.id, name: room.name, occupied: room.occupied }))
    : [{ id: null, name: textsOf(TEXTS, hass).whole_floor, occupied: floor.occupied }];
  return rooms.map((room) => ({ id: room.id, name: room.name, state: sensor ? stateOf(room.occupied) : 'unknown' }));
}

/** The line under the name of a floor, the first of the list in the issue that fits. */
export function summary(floor, hass) {
  const texts = textsOf(TEXTS, hass);
  if (!floor?.loaded) return texts.not_loaded;
  if (!hasSensor(floor)) return texts.no_sensor;
  const rooms = floor.rooms ?? [];
  const occupied = rooms.filter((room) => room.occupied === true).length;
  const unknown = rooms.filter((room) => room.occupied !== true && room.occupied !== false).length;
  const suffix = unknown > 0 ? fill(texts.unknown_rooms, { count: unknown }) : '';
  if (occupied > 0) {
    return fill(rooms.length === 1 ? texts.rooms_one : texts.rooms_many, { occupied, rooms: rooms.length }) + suffix;
  }
  if (floor.occupied === true) return texts.somebody + suffix;
  if (floor.occupied !== false) return texts.unknown;
  return texts.empty + suffix;
}

/**
 * What decides the nodes: floors, rooms and names. States and the language
 * change only texts and classes.
 */
function shapeKey(floors) {
  return JSON.stringify(
    floors.map((floor) => [
      floor.id,
      floor.name,
      Boolean(floor.loaded),
      floor.loaded ? (floor.rooms ?? []).map((room) => [room.id, room.name]) : null,
    ]),
  );
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

const NS = 'http://www.w3.org/2000/svg';

/** A simple roof above the floors, only to look at. */
function roof() {
  const drawing = document.createElementNS(NS, 'svg');
  drawing.setAttribute('class', 'roof');
  drawing.setAttribute('viewBox', '0 0 100 10');
  drawing.setAttribute('preserveAspectRatio', 'none');
  drawing.setAttribute('aria-hidden', 'true');
  drawing.setAttribute('focusable', 'false');
  const line = document.createElementNS(NS, 'polyline');
  line.setAttribute('points', '1,10 50,1 99,10');
  drawing.appendChild(line);
  return drawing;
}

function createWindow() {
  const node = element('li', 'window');
  const person = symbol('person');
  const question = element('span', 'question');
  question.textContent = '?';
  const shape = element('span', 'shape');
  shape.setAttribute('aria-hidden', 'true');
  shape.append(person, question);
  const name = element('span', 'name');
  const word = element('span', 'word');
  node.append(shape, name, word);
  let state = null;
  return {
    node,
    update(room, texts) {
      setText(name, room.name);
      if (node.title !== room.name) node.title = room.name;
      setText(word, texts[WINDOW_STATES[room.state].word]);
      if (room.state === state) return;
      state = room.state;
      const look = WINDOW_STATES[state];
      node.className = look.className;
      // An SVG element has no `hidden` property, only the attribute.
      if (look.shape === 'person') person.removeAttribute('hidden');
      else person.setAttribute('hidden', '');
      question.hidden = look.shape !== 'question';
      shape.hidden = look.shape === null;
    },
  };
}

function createFloor(floor) {
  const node = element('li', 'floor');
  const head = element('div', 'text');
  const link = element('a', 'floor-name');
  link.setAttribute('href', `${PLAN_PATH}/${encodeURIComponent(floor.id)}`);
  const line = element('span', 'small');
  head.append(link, line);
  const list = element('ul', 'windows');
  node.append(head, list);
  const windows = floor.loaded ? windowsOf(floor, null).map(() => createWindow()) : [];
  setChildren(
    list,
    windows.map((window) => window.node),
  );
  list.hidden = windows.length === 0;
  return {
    node,
    update(current, hass) {
      const texts = textsOf(TEXTS, hass);
      setText(link, current.name);
      if (link.title !== current.name) link.title = current.name;
      setText(line, summary(current, hass));
      if (!current.loaded) return;
      windowsOf(current, hass).forEach((room, index) => windows[index].update(room, texts));
    },
  };
}

/** The box. Nodes are made again only when floors, rooms or names change. */
export function create() {
  const node = element('section', 'box house');
  const heading = element('h2');
  const floorsList = element('ul', 'floors');
  node.append(heading, roof(), floorsList);
  let key = null;
  let rows = [];

  function update(context) {
    const floors = context.overview?.floors ?? [];
    setText(heading, textsOf(TEXTS, context.hass).title);
    const next = shapeKey(floors);
    if (next !== key) {
      key = next;
      rows = floors.map((floor) => createFloor(floor));
      setChildren(
        floorsList,
        rows.map((row) => row.node),
      );
    }
    floors.forEach((floor, index) => rows[index].update(floor, context.hass));
  }

  return { node, update, stop() {} };
}

/** The section of Today: the right column, whenever there is a floor. */
export const section = {
  id: 'house',
  place: 'right',
  create,
  visible: (context) => (context.overview?.floors?.length ?? 0) > 0,
};
