// An invented flat for the card tests: a study and a bedroom, a desk and a
// bed, two sensors. The messages follow websocket.py (layout_message and
// state_message); no real home is behind any of it.
import { CARD_VERSION } from '../custom_components/silly_walks/frontend/silly-walks-card.js';

export const LAYOUT = {
  type: 'layout',
  version: CARD_VERSION,
  floor: { name: 'Flat', box: { x_from: 0, y_from: 0, x_to: 8, y_to: 5 } },
  rooms: [
    {
      id: 'room_study',
      name: 'Study',
      boxes: [{ x_from: 0, y_from: 0, x_to: 4, y_to: 5 }],
      sensors: ['sensor_study'],
    },
    {
      id: 'room_bedroom',
      name: 'Bedroom',
      boxes: [
        { x_from: 4, y_from: 0, x_to: 8, y_to: 3 },
        { x_from: 4, y_from: 3, x_to: 6, y_to: 5 },
      ],
      sensors: ['sensor_bedroom'],
    },
  ],
  places: [
    {
      id: 'place_desk',
      name: 'Desk',
      kind: 'desk',
      box: { x_from: 0.5, y_from: 3.5, x_to: 2, y_to: 4.5 },
      room: 'room_study',
    },
    {
      id: 'place_bed',
      name: 'Bed',
      kind: 'bed',
      box: { x_from: 5, y_from: 0.5, x_to: 7, y_to: 2.5 },
      room: 'room_bedroom',
    },
  ],
  sensors: [
    { id: 'sensor_study', name: 'Study sensor', x: 0, y: 0, heading: 45, rooms: ['room_study'] },
    {
      id: 'sensor_bedroom',
      name: 'Bedroom sensor',
      x: 8,
      y: 5,
      heading: 225,
      rooms: ['room_bedroom'],
    },
  ],
};

/** Alex sits at the desk, the bed is held with nobody seen in it. */
export const STATE = {
  type: 'state',
  people: [{ id: 1, x: 1.2, y: 4.0, sensors: ['sensor_study'], room: 'room_study' }],
  floor: { count: 3, occupied: true },
  places: {
    place_desk: { count: 1, occupied: true },
    place_bed: { count: 2, occupied: true },
  },
  rooms: {
    room_study: { count: 1, occupied: true },
    room_bedroom: { count: 2, occupied: true },
  },
  offline: ['sensor_bedroom'],
};

/**
 * The bedroom sensor is offline: the bed it covers, its room and the floor
 * are unknown, `occupied` and `count` null as websocket.py sends them
 * (ADR-0004, ADR-0008).
 */
export const STATE_UNKNOWN = {
  type: 'state',
  people: [],
  floor: { count: null, occupied: null },
  places: {
    place_desk: { count: 0, occupied: false },
    place_bed: { count: null, occupied: null },
  },
  rooms: {
    room_study: { count: 0, occupied: false },
    room_bedroom: { count: null, occupied: null },
  },
  offline: ['sensor_bedroom'],
};

/**
 * An answer of `silly_walks/heat_map` (websocket.py, heat_map_message):
 * three hours in bed, ten minutes at the desk, a way through the study.
 */
export const HEAT = {
  enabled: true,
  since: '2027-01-02',
  cell_m: 0.1,
  cells: [
    [10, 40, 600, 0],
    [30, 20, 0, 4],
    [31, 20, 30, 2],
    [32, 20, 3, 0],
    [60, 15, 10800, 1],
  ],
  coverage: {
    sensor_bedroom: [
      [30, 20, 5],
      [60, 15, 5],
    ],
    sensor_study: [
      [10, 40, 5],
      [30, 20, 5],
    ],
  },
};

/**
 * Every cell of 0.1 m from (ixFrom, iyFrom) to (ixTo, iyTo), both included,
 * with `seconds` each; 5 s make a cell's block seen on its own.
 */
export function cellsIn(ixFrom, iyFrom, ixTo, iyTo, seconds = 5) {
  const cells = [];
  for (let ix = ixFrom; ix <= ixTo; ix += 1) {
    for (let iy = iyFrom; iy <= iyTo; iy += 1) cells.push([ix, iy, seconds]);
  }
  return cells;
}

/**
 * The flat with two more sensors for the coverage per room, in this order:
 * the study's, a hall sensor that names no room, the bedroom's, and one at
 * the door between both rooms that names both. Every room is named by a
 * sensor, so the engine lets the hall sensor see none of them.
 */
export const LAYOUT_COVERAGE = {
  ...LAYOUT,
  rooms: [
    { ...LAYOUT.rooms[0], sensors: ['sensor_door', 'sensor_study'] },
    { ...LAYOUT.rooms[1], sensors: ['sensor_bedroom', 'sensor_door'] },
  ],
  sensors: [
    LAYOUT.sensors[0],
    { id: 'sensor_hall', name: 'Hall sensor', x: 2, y: 5, heading: 270, rooms: [] },
    LAYOUT.sensors[1],
    {
      id: 'sensor_door',
      name: 'Door sensor',
      x: 4,
      y: 2.5,
      heading: 0,
      rooms: ['room_study', 'room_bedroom'],
    },
  ],
};

/**
 * Coverage for LAYOUT_COVERAGE, in blocks of 3 cells. Study (40 x 50 cells):
 * its sensor saw the lower 24 rows (960 cells, 48 %), the door sensor one
 * block of which one column of 3 cells lies in the study (1 %); together 963
 * cells, 48 %. The hall sensor's strip of 9 x 3 cells and the bedroom
 * sensor's cell (30, 20) lie in the study, which they do not see.
 * Bedroom (1600 cells): its sensor saw the lower box (1200, 75 %), the door
 * sensor 6 cells of the upper box (1 %); together 1206 cells, 75 %.
 */
export const HEAT_COVERAGE = {
  ...HEAT,
  coverage: {
    sensor_study: cellsIn(0, 0, 39, 23),
    sensor_hall: cellsIn(0, 45, 8, 47),
    sensor_bedroom: [[30, 20, 5], ...cellsIn(40, 0, 79, 29)],
    sensor_door: [[40, 30, 5]],
  },
};

/** The answer while the heat map is switched off. */
export const HEAT_OFF = { enabled: false };

/** The answer of a heat map that has collected nothing yet. */
export const HEAT_EMPTY = { enabled: true, since: '2027-01-02', cell_m: 0.1, cells: [], coverage: {} };

/**
 * A state message with the given people, no place occupied. A person without
 * `room` is in the room whose box they stand in, null outside every room; a
 * test gives `room` itself for somebody the engine counts beside a room.
 */
export function stateWith(people) {
  const inside = (p) =>
    LAYOUT.rooms.find((room) =>
      room.boxes.some((b) => p.x >= b.x_from && p.x <= b.x_to && p.y >= b.y_from && p.y <= b.y_to),
    )?.id ?? null;
  const placed = people.map((p) => ('room' in p ? p : { ...p, room: inside(p) }));
  const rooms = {};
  for (const room of LAYOUT.rooms) {
    const count = placed.filter((p) => p.room === room.id).length;
    rooms[room.id] = { count, occupied: count > 0 };
  }
  return {
    type: 'state',
    people: placed,
    floor: { count: people.length, occupied: people.length > 0 },
    places: {
      place_desk: { count: 0, occupied: false },
      place_bed: { count: 0, occupied: false },
    },
    rooms,
    offline: [],
  };
}

/**
 * The flat with places set larger than their room, as they are on purpose:
 * the desk sticks out over two walls of the study, the bed over the wall to
 * the study and across both boxes of the L-shaped bedroom, the shelf has no
 * room at all (issue #226).
 */
export const LAYOUT_OVERHANG = {
  ...LAYOUT,
  places: [
    { ...LAYOUT.places[0], box: { x_from: -0.5, y_from: 3.5, x_to: 2, y_to: 5.5 } },
    { ...LAYOUT.places[1], box: { x_from: 3, y_from: 0.5, x_to: 7, y_to: 4 } },
    {
      id: 'place_shelf',
      name: 'Shelf',
      kind: 'other',
      box: { x_from: 6.5, y_from: 3.5, x_to: 7.5, y_to: 4.5 },
    },
  ],
};
