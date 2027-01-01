import { languageOf } from './texts.js';
import { sensorsOfRoom } from './geometry.js';

/** The device model of a room (entity.py, MODEL_ROOM); the form offers only those. */
export const ROOM_MODEL = 'Room';
export const DOMAIN = 'silly_walks';

// --- One room -------------------------------------------------------------

/**
 * The room a device of the card's `room` option stands for, found in
 * `hass.devices`: `{ id }` with the room's id (its identifier pair starting
 * with `silly_walks`), or `{ problem }` with the key of the sentence to show:
 * `room_gone` when the device is not there, `room_elsewhere` when it belongs
 * to another floor.
 */
export function roomOfDevice(hass, deviceId, floor) {
  const device = hass?.devices?.[deviceId];
  const pair = (device?.identifiers ?? []).find((p) => Array.isArray(p) && p[0] === DOMAIN);
  if (!pair) return { problem: 'room_gone' };
  const entries = device.config_entries;
  if (Array.isArray(entries) && floor && !entries.includes(floor)) {
    return { problem: 'room_elsewhere' };
  }
  return { id: String(pair[1]) };
}

/**
 * The rooms of one floor the form offers, from `hass.devices`: `{ value,
 * label }` with the device id and the name the user gave it, else its name,
 * sorted by that name in the user's language. Only devices of this
 * integration with the room model count; sensors and places do not.
 */
export function roomOptions(hass, floor) {
  if (!floor) return [];
  const options = [];
  for (const [id, device] of Object.entries(hass?.devices ?? {})) {
    if (device?.model !== ROOM_MODEL) continue;
    const ours = (device.identifiers ?? []).some((p) => Array.isArray(p) && p[0] === DOMAIN);
    if (!ours || !(device.config_entries ?? []).includes(floor)) continue;
    options.push({ value: id, label: String(device.name_by_user || device.name || id) });
  }
  const language = languageOf(hass);
  return options.sort((a, b) => a.label.localeCompare(b.label, language));
}

/**
 * A layout with only one room: the room, the places in it and the sensors in
 * its `sensors`, the ones the engine lets see it. The floor has no box, so the
 * plan fits what is left, and carries the room's name, so every label begins
 * with it. Null when the layout has no such room.
 */
export function roomLayout(layout, roomId) {
  const room = (layout?.rooms ?? []).find((r) => r.id === roomId);
  if (!room) return null;
  return {
    ...layout,
    floor: { ...(layout.floor ?? {}), name: room.name, box: null },
    rooms: [room],
    places: (layout.places ?? []).filter((place) => place.room === roomId),
    sensors: sensorsOfRoom(layout, room),
  };
}
