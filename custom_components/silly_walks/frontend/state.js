import { format } from './texts.js';
import { inBox } from './geometry.js';

/** How long a person missing in the messages keeps its dot. */
export const HOLD_MS = 3000;

// --- People and places ----------------------------------------------------

/**
 * Merge one state message into the known people. Sensors skip a second now
 * and then; a person missing from the message keeps its dot (and its last
 * position and room) for up to `hold` ms, so dots do not blink. `room` is the
 * room the engine counts the person in, null outside every room.
 */
export function trackPeople(known, people, now, hold = HOLD_MS) {
  const next = new Map();
  for (const person of people ?? []) {
    const id = String(person.id);
    const room = person.room ?? null;
    next.set(id, { id, x: person.x, y: person.y, room, seen: now, missing: false });
  }
  for (const [id, person] of known ?? []) {
    if (!next.has(id) && now - person.seen <= hold) {
      next.set(id, { ...person, missing: true });
    }
  }
  return next;
}

/** Whether a place of the state message is occupied. */
export function isOccupied(state, placeId) {
  return state?.places?.[placeId]?.occupied === true;
}

/**
 * Whether a place of the state message is unknown: `occupied` is null while no
 * sensor that covers it is available, or just after a start (ADR-0004).
 * Without a state nothing is known yet, and nothing is drawn as unknown either.
 */
export function isUnknown(state, placeId) {
  const place = state?.places?.[placeId];
  return place !== undefined && place !== null && place.occupied === null;
}

/** Whether a room of the state message is occupied. */
export function isRoomOccupied(state, roomId) {
  return state?.rooms?.[roomId]?.occupied === true;
}

/**
 * Whether a room of the state message is unknown (ADR-0008). A floor without
 * rooms sends `rooms: {}` and has no unknown room.
 */
export function isRoomUnknown(state, roomId) {
  const room = state?.rooms?.[roomId];
  return room !== undefined && room !== null && room.occupied === null;
}

/** Whether the floor of the state message is unknown. */
export function floorUnknown(state) {
  return state?.floor !== undefined && state?.floor !== null && state.floor.occupied === null;
}

/**
 * Ids of the places that are occupied with nobody in their box: held by the
 * engine, "not seen, still there". `people` are all of the floor, not only
 * those drawn: a place may reach into the next room.
 */
export function heldPlaces(layout, state, people) {
  const dots = [...(people ?? [])];
  return (layout?.places ?? [])
    .filter((place) => isOccupied(state, place.id))
    .filter((place) => !dots.some((p) => inBox(place.box, p.x, p.y)))
    .map((place) => place.id);
}

/**
 * The SVG's label: the floor, how many people, which rooms and then which
 * places are occupied or unknown.
 */
export function ariaText(texts, layout, state, people) {
  const count = [...(people ?? [])].length;
  const occupied = (layout?.places ?? [])
    .filter((place) => isOccupied(state, place.id))
    .map((place) => place.name);
  const parts = [format(texts.aria_floor, { floor: layout?.floor?.name ?? '' })];
  if (count === 0) parts.push(texts.aria_nobody);
  else if (count === 1) parts.push(texts.aria_one);
  else parts.push(format(texts.aria_many, { count }));
  const rooms = layout?.rooms ?? [];
  // Rooms are spoken of once a state says how they are; a floor without rooms
  // does not speak of them.
  if (rooms.length && state) {
    const full = rooms.filter((room) => isRoomOccupied(state, room.id)).map((room) => room.name);
    parts.push(
      full.length
        ? format(texts.aria_rooms_occupied, { rooms: full.join(', ') })
        : texts.aria_no_room_occupied,
    );
    const open = rooms.filter((room) => isRoomUnknown(state, room.id)).map((room) => room.name);
    if (open.length) parts.push(format(texts.aria_rooms_unknown, { rooms: open.join(', ') }));
  }
  parts.push(
    occupied.length
      ? format(texts.aria_occupied, { places: occupied.join(', ') })
      : texts.aria_none_occupied,
  );
  const unknown = (layout?.places ?? [])
    .filter((place) => isUnknown(state, place.id))
    .map((place) => place.name);
  if (unknown.length) parts.push(format(texts.aria_unknown, { places: unknown.join(', ') }));
  if (floorUnknown(state)) parts.push(texts.aria_floor_unknown);
  return parts.join(' ');
}
