// An invented flat for the card tests: a study and a bedroom, a desk and a
// bed, two sensors. The messages follow websocket.py (layout_message and
// state_message); no real home is behind any of it.

export const LAYOUT = {
  type: 'layout',
  floor: { name: 'Flat', box: { x_from: 0, y_from: 0, x_to: 8, y_to: 5 } },
  rooms: [
    { id: 'room_study', name: 'Study', boxes: [{ x_from: 0, y_from: 0, x_to: 4, y_to: 5 }] },
    {
      id: 'room_bedroom',
      name: 'Bedroom',
      boxes: [
        { x_from: 4, y_from: 0, x_to: 8, y_to: 3 },
        { x_from: 4, y_from: 3, x_to: 6, y_to: 5 },
      ],
    },
  ],
  places: [
    {
      id: 'place_desk',
      name: 'Desk',
      kind: 'desk',
      box: { x_from: 0.5, y_from: 3.5, x_to: 2, y_to: 4.5 },
    },
    {
      id: 'place_bed',
      name: 'Bed',
      kind: 'bed',
      box: { x_from: 5, y_from: 0.5, x_to: 7, y_to: 2.5 },
    },
  ],
  sensors: [
    { id: 'sensor_study', name: 'Study sensor', x: 0, y: 0, heading: 45 },
    { id: 'sensor_bedroom', name: 'Bedroom sensor', x: 8, y: 5, heading: 225 },
  ],
};

/** Alex sits at the desk, the bed is held with nobody seen in it. */
export const STATE = {
  type: 'state',
  people: [{ id: 1, x: 1.2, y: 4.0, sensors: ['sensor_study'] }],
  floor: { count: 3, occupied: true },
  places: {
    place_desk: { count: 1, occupied: true },
    place_bed: { count: 2, occupied: true },
  },
  offline: ['sensor_bedroom'],
};

/** A state message with the given people and nothing occupied. */
export function stateWith(people) {
  return {
    type: 'state',
    people,
    floor: { count: people.length, occupied: people.length > 0 },
    places: {
      place_desk: { count: 0, occupied: false },
      place_bed: { count: 0, occupied: false },
    },
    offline: [],
  };
}
