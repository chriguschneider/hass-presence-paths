import { textsFor } from './texts.js';
import { DOMAIN, roomOptions } from './rooms.js';
import { VIEWS } from './config.js';

/**
 * The form's fields for `config`. The room field is left out without a floor
 * or when the floor has no rooms. A chosen room that no longer exists gets an
 * option of its own that says so, so the form does not drop it silently.
 */
export function editorSchema(hass, config) {
  const texts = textsFor(hass);
  const schema = [
    { name: 'floor', required: true, selector: { config_entry: { integration: DOMAIN } } },
  ];
  const options = roomOptions(hass, config?.floor);
  const room = config?.room;
  if (config?.floor && room && hass?.devices && !options.some((o) => o.value === room)) {
    options.push({ value: room, label: texts.room_option_gone });
  }
  if (config?.floor && options.length) {
    schema.push({ name: 'room', selector: { select: { mode: 'dropdown', options } } });
  }
  // What it shows (floor, room) comes first, then how it looks (view, title).
  schema.push(
    {
      name: 'view',
      selector: {
        select: {
          mode: 'dropdown',
          options: VIEWS.map((view) => ({ value: view, label: texts[`view_${view}`] })),
        },
      },
    },
    { name: 'title', selector: { text: {} } },
  );
  return schema;
}

/** The fields of the form; every other key of the config is left as it is. */
const FORM_KEYS = ['floor', 'room', 'title', 'view'];

/**
 * The config after the form sent `value`: the form's keys from `value`, every
 * other key from `config`. An emptied field is removed. When the floor
 * changes, a room that is not on the new floor goes; without `hass.devices`
 * nothing can be told and the room stays.
 */
export function editedConfig(config, value, hass) {
  const next = { ...config };
  for (const key of FORM_KEYS) {
    const v = value?.[key];
    if (v === undefined || v === null || (v === '' && key !== 'floor')) delete next[key];
    else next[key] = v;
  }
  if (next.room && next.floor !== config?.floor && hass?.devices) {
    if (!roomOptions(hass, next.floor).some((o) => o.value === next.room)) delete next.room;
  }
  return next;
}

/**
 * Make Home Assistant load `<ha-form>`: it comes with the editors of its own
 * cards, so create an entities card and ask its class for its editor. True
 * when `ha-form` is defined afterwards.
 */
export async function loadHaForm(win = globalThis) {
  const registry = win.customElements;
  if (registry?.get('ha-form')) return true;
  try {
    const helpers = await win.loadCardHelpers();
    const card = await helpers.createCardElement({ type: 'entities', entities: [] });
    await card?.constructor?.getConfigElement?.();
  } catch {
    return false;
  }
  return Boolean(registry?.get('ha-form'));
}
