// Invented messages of `silly_walks/overview` for the page tests, in the
// format of overview.py (overview_message): an invented flat and an invented
// house, nobody real behind any of it. And a fake connection of Home
// Assistant that the tests drive by hand.
import { CARD_VERSION } from '../custom_components/silly_walks/frontend/version.js';

/** A room as overview.py sends it; `occupied` is true, false or null (unknown). */
export function room(id, occupied) {
  return { id, name: id[0].toUpperCase() + id.slice(1), occupied };
}

export function sensor(id, offlineSince = null) {
  return { id, name: `Sensor ${id}`, offline_since: offlineSince };
}

export function floor(id, { rooms = [], occupied = false, sensors = [sensor(`${id}_1`)], loaded = true } = {}) {
  if (!loaded) return { id, name: id, loaded: false, occupied: null, rooms: [], sensors: [] };
  return { id, name: id, loaded: true, occupied, rooms, sensors };
}

export function repair(floorId, severity = 'warning') {
  return { floor: floorId, severity, key: 'sensor_offline', placeholders: { sensor: 'Sensor' } };
}

export function message({ floors = [], repairs = [], version = CARD_VERSION } = {}) {
  return { version, floors, repairs };
}

/** A flat with two rooms, nobody there, one sensor that reports. */
export const FLAT = message({
  floors: [floor('flat', { rooms: [room('study', false), room('bedroom', false)] })],
});

/**
 * A connection with `subscribeMessage`. `answer` is what a new subscription
 * gets: 'wait' (nothing yet), 'fail' (the promise is rejected), or a message
 * sent at once. `send()` and `fail()` act on the open subscriptions.
 */
export function fakeConnection(answer = 'wait') {
  const connection = {
    answer,
    subscribed: 0,
    unsubscribed: 0,
    listeners: new Set(),
    get open() {
      return connection.listeners.size;
    },
    subscribeMessage(callback, payload) {
      connection.subscribed += 1;
      connection.payload = payload;
      if (connection.answer === 'fail') return Promise.reject({ code: 'unknown_error' });
      const entry = { callback };
      connection.listeners.add(entry);
      if (typeof connection.answer === 'object') callback(connection.answer);
      return Promise.resolve(() => {
        connection.unsubscribed += 1;
        connection.listeners.delete(entry);
      });
    },
    send(data) {
      for (const entry of [...connection.listeners]) entry.callback(data);
    },
  };
  return connection;
}
