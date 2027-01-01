export const CARD_TAG = 'silly-walks-card';
export const EDITOR_TAG = 'silly-walks-card-editor';

/** The subscription of websocket.py: layout, then state per step, `gone`. */
export const LIVE_COMMAND = 'silly_walks/live';

/** The subscription of pictures.py: the picture of the floor and its two points (ADR-0013). */
export const PICTURE_COMMAND = 'silly_walks/picture';

/** The answer of websocket.py's `heat_map` command (ADR-0007). */
export const HEAT_COMMAND = 'silly_walks/heat_map';

/** The views of the card; `view` in the config chooses the first one. */
export const VIEWS = ['live', 'heat_map', 'coverage'];

/**
 * `floor` is the config entry id of a floor; empty until one is chosen.
 * `room` is the device id of one of its rooms; without it the whole floor.
 * `view` is one of VIEWS; the card opens with `live` without it.
 */
export function validateConfig(config) {
  if (!config || typeof config !== 'object') {
    throw new Error(`${CARD_TAG}: the card has no config`);
  }
  if (config.floor !== undefined && typeof config.floor !== 'string') {
    throw new Error(`${CARD_TAG}: "floor" must be the id of a Silly Walks floor`);
  }
  if (config.room !== undefined && config.room !== null && typeof config.room !== 'string') {
    throw new Error(`${CARD_TAG}: "room" must be the device id of a Silly Walks room`);
  }
  if (config.view !== undefined && !VIEWS.includes(config.view)) {
    throw new Error(`${CARD_TAG}: "view" must be one of ${VIEWS.join(', ')}`);
  }
  return { ...config };
}
