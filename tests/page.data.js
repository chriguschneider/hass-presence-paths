// Invented messages of `silly_walks/overview` for the page tests, in the
// format of overview.py (overview_message): an invented flat and an invented
// house, nobody real behind any of it. And a fake connection of Home
// Assistant that the tests drive by hand.
import { CARD_VERSION } from '../custom_components/silly_walks/frontend/version.js';

/**
 * A room as overview.py sends it; `occupied` is true, false or null (unknown).
 * `sensors` is left out unless given: `floor()` lets the first sensor of the
 * floor see the room.
 */
export function room(id, occupied, extra = {}) {
  return { id, name: id[0].toUpperCase() + id.slice(1), icon: null, occupied, since: null, ...extra };
}

export function sensor(id, offlineSince = null) {
  return { id, name: `Sensor ${id}`, offline_since: offlineSince };
}

export function floor(
  id,
  { rooms = [], occupied = false, sensors = [sensor(`${id}_1`)], loaded = true, icon = null, level = null, since = null } = {},
) {
  if (!loaded) return { id, name: id, icon, level, loaded: false, occupied: null, since: null, rooms: [], sensors: [] };
  const seen = sensors.slice(0, 1).map((one) => one.id);
  return {
    id,
    name: id,
    icon,
    level,
    plan: true,
    loaded: true,
    occupied,
    since,
    rooms: rooms.map((one) => ({ sensors: seen, ...one })),
    sensors,
  };
}

export function repair(floorId, severity = 'warning') {
  return { floor: floorId, severity, key: 'sensor_offline', placeholders: { sensor: 'Sensor' } };
}

/** A person as overview.py sends them; `status` is home, asleep, away or null. */
export function person(id, name, status = 'home', extra = {}) {
  return {
    id,
    name,
    color: '#3366cc',
    status,
    since: null,
    reason: status === 'asleep' ? 'asleep' : status === 'away' ? 'away' : 'home',
    can_stay_behind: false,
    at_home: status === null ? null : status !== 'away',
    has_sleep: true,
    sleeping: status === 'asleep',
    ...extra,
  };
}

/**
 * The `household` of an overview: the home by its status and the people (invented:
 * Alex, Robin, Sam). `home` overrides single fields of the home.
 */
export function household({ status = 'home', people = [], visitors = false, home = {} } = {}) {
  return {
    home: {
      status,
      since: null,
      reason: 'nobody',
      person: null,
      perhaps_empty: false,
      away_minutes: 30,
      ...home,
    },
    people,
    visitors,
    can_press: true,
  };
}

export function message({ floors = [], repairs = [], version = CARD_VERSION, household: withHousehold } = {}) {
  const sent = { version, floors, repairs };
  if (withHousehold !== undefined) sent.household = withHousehold;
  return sent;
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
