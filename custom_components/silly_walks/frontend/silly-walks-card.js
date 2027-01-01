// Silly Walks card. Shipped inside the integration and loaded on every
// dashboard by __init__.py (frontend.add_extra_js_url), so there is nothing
// to add under Settings -> Dashboards -> Resources.
//
// Plain ES module, no build step: what is committed is what the browser
// runs. Pure helpers are exported so vitest can test them in Node, where
// HTMLElement and customElements do not exist. What the card may show and
// where its data comes from: docs/adr/0007-map-card-and-heat-map.md.
//
// The card is split into modules next to this file, which registers its
// elements (issue #155). Lower modules never import higher ones:
//   version.js   CARD_VERSION
//   texts.js     the texts in every language, format()
//   geometry.js  points, boxes, outlines, the fan, the view box, font size
//   names.js     where the names of rooms and places go (labelLayout)
//   rooms.js     one room: its device, the form's rooms, roomLayout
//   state.js     people, what is occupied, unknown or held, the SVG's label
//   heat.js      heat map and coverage: cells, colours, sums, their texts
//   svg.js       building SVG nodes
//   config.js    tags, commands, views, validateConfig
//   style.js     the card's CSS
//   editor.js    the card's form: its fields, the edited config, ha-form
//   card.js      the card's element, its subscription and drawing
// The form's element stays here: loaded a second time (an old Lovelace
// resource next to the bundled URL), this file brings a class of its own,
// and the guard in register() keeps the first one.

import { CARD_VERSION } from './version.js';
import { textsFor } from './texts.js';
import { CARD_TAG, EDITOR_TAG } from './config.js';
import { editedConfig, editorSchema, loadHaForm } from './editor.js';
import { Base, SillyWalksCard } from './card.js';

// Every name the single file exported before, so imports keep working.
export { CARD_VERSION } from './version.js';
export { format, languageOf, TEXTS, textsFor } from './texts.js';
export {
  boxesPath, boxToSvg, dotPosition, FAN_DEG, FAN_M, fanPath, FONT_PX, fontSizeFor, heldRadius,
  inBox, MARGIN_M, placePieces, placeShape,
  MIN_WIDTH_PX, outlinePath, roomOutline, sensorTransform, toSvg, viewBoxFor,
} from './geometry.js';
export { estimateWidth, labelLayout, nameCuts } from './names.js';
export { ROOM_MODEL, roomLayout, roomOfDevice, roomOptions } from './rooms.js';
export {
  ariaText, floorUnknown, heldPlaces, HOLD_MS, isOccupied, isRoomOccupied, isRoomUnknown, isUnknown,
  trackPeople,
} from './state.js';
export {
  BLUE_RAMP, BLUE_RAMP_DARK, blueAt, blueRamp, boundsRect, CELL_M, cellBounds, COVERAGE_BLOCK_M,
  COVERAGE_SEEN_S, coverageAriaText, coverageBlocks, coverageByRoom, coveragePercent,
  coveragePixels, durationText, heatAriaText, heatIsEmpty, heatMapPixels, heatSummary, isDarkTheme,
  movedText, ORANGE, percentile, rampGradient, roomCells, roomCoverage, roomHeat, sinceText,
  STAY_MIN_S, STAY_WINS_S, WALK_PERCENTILE,
} from './heat.js';
export {
  CARD_TAG, EDITOR_TAG, HEAT_COMMAND, LIVE_COMMAND, validateConfig, VIEWS,
} from './config.js';
export { editedConfig, editorSchema, loadHaForm } from './editor.js';
export { HEAT_REFRESH_MS, RETRY_MS, SillyWalksCard, TAP_PX } from './card.js';

/** The card's form: `<ha-form>` with the fields of `editorSchema`. */
export class SillyWalksCardEditor extends Base {
  constructor() {
    super();
    this._config = {};
    this._hass = null;
    this._form = null;
    this._schemaKey = '';
    this._loading = false;
    this._failed = false;
  }

  setConfig(config) {
    this._config = { ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    this._render();
  }

  _root() {
    if (!this.shadowRoot) this.attachShadow({ mode: 'open' });
    return this.shadowRoot;
  }

  _load() {
    if (this._loading) return;
    this._loading = true;
    // Defined later (by another editor, say) is as good as loaded.
    customElements.whenDefined('ha-form').then(() => {
      this._failed = false;
      this._render();
    });
    loadHaForm().then((loaded) => {
      if (loaded || customElements.get('ha-form')) return;
      this._failed = true;
      this._render();
    });
  }

  _render() {
    const root = this._root();
    if (!customElements.get('ha-form')) {
      this._load();
      const text = this._failed ? textsFor(this._hass).form_unavailable : '';
      let note = root.querySelector('p.unavailable');
      if (!note) {
        root.replaceChildren();
        note = document.createElement('p');
        note.className = 'unavailable';
        root.appendChild(note);
      }
      note.textContent = text;
      return;
    }
    if (!this._form) {
      this._form = document.createElement('ha-form');
      this._form.addEventListener('value-changed', (event) => this._changed(event));
      root.replaceChildren(this._form);
    }
    const texts = textsFor(this._hass);
    const schema = editorSchema(this._hass, this._config);
    // `hass` is set on every state change; a new schema would redraw the form.
    const key = JSON.stringify(schema);
    if (key !== this._schemaKey) {
      this._schemaKey = key;
      this._form.schema = schema;
    }
    this._form.hass = this._hass;
    this._form.data = this._config;
    this._form.computeLabel = (field) => texts[`field_${field.name}`];
  }

  _changed(event) {
    event.stopPropagation();
    const config = editedConfig(this._config, event.detail?.value, this._hass);
    this._config = config;
    this._render();
    this.dispatchEvent(
      new CustomEvent('config-changed', { detail: { config }, bubbles: true, composed: true }),
    );
  }
}

/**
 * Defines the elements that are missing. Guarded: the module can be loaded
 * twice (an old Lovelace resource next to the bundled URL), and defining a
 * custom element twice throws.
 */
function register() {
  const registry = globalThis.customElements;
  if (!registry) return false;
  const first = !registry.get(CARD_TAG);
  if (first) registry.define(CARD_TAG, SillyWalksCard);
  if (!registry.get(EDITOR_TAG)) registry.define(EDITOR_TAG, SillyWalksCardEditor);
  return first;
}

if (register()) {
  globalThis.customCards = globalThis.customCards || [];
  globalThis.customCards.push({
    type: CARD_TAG,
    name: 'Silly Walks',
    description: 'A floor with its rooms, places and sensors, and who is where.',
  });
  console.info(`%c${CARD_TAG} ${CARD_VERSION}`, 'font-weight: bold');
}
// Home Assistant 2026.10 replaces window.customElements while its app loads,
// and the new registry does not know what was defined before. The old one
// still tells when the app is there.
globalThis.customElements?.whenDefined('home-assistant').then(register);
