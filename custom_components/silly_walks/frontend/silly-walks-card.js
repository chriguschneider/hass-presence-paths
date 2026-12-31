// Silly Walks card. Shipped inside the integration and loaded on every
// dashboard by __init__.py (frontend.add_extra_js_url), so there is nothing
// to add under Settings -> Dashboards -> Resources.
//
// Plain ES module, no build step: what is committed is what the browser
// runs. Pure helpers are exported so vitest can test them in Node, where
// HTMLElement and customElements do not exist. What the card may show and
// where its data comes from: docs/adr/0007-map-card-and-heat-map.md.

export const CARD_VERSION = '0.1.0-beta.1';
export const CARD_TAG = 'silly-walks-card';

/** Card texts. Every language has the keys of `en`. */
export const TEXTS = {
  en: { no_floor: 'Choose a floor in the card settings.' },
  de: { no_floor: 'Wähle in den Karten-Einstellungen ein Stockwerk.' },
};

/** The texts for the user's language, English when it is not translated. */
export function textsFor(hass) {
  const language = String(hass?.locale?.language ?? hass?.language ?? 'en');
  return TEXTS[language.split('-')[0]] ?? TEXTS.en;
}

/** `floor` is the config entry id of a floor; empty until one is chosen. */
export function validateConfig(config) {
  if (!config || typeof config !== 'object') {
    throw new Error(`${CARD_TAG}: the card has no config`);
  }
  if (config.floor !== undefined && typeof config.floor !== 'string') {
    throw new Error(`${CARD_TAG}: "floor" must be the id of a Silly Walks floor`);
  }
  return { ...config };
}

const Base = globalThis.HTMLElement ?? class {};

export class SillyWalksCard extends Base {
  static getStubConfig() {
    return { floor: '' };
  }

  static getConfigForm() {
    return {
      schema: [
        {
          name: 'floor',
          required: true,
          selector: { config_entry: { integration: 'silly_walks' } },
        },
        { name: 'title', selector: { text: {} } },
      ],
    };
  }

  setConfig(config) {
    this._config = validateConfig(config);
    this._render();
  }

  // Home Assistant sets `hass` on every state change anywhere, and nothing
  // here depends on a state: render once.
  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._render();
  }

  getCardSize() {
    return 6;
  }

  _render() {
    if (!this._config || !this._hass) return;
    const card = document.createElement('ha-card');
    if (this._config.title) card.setAttribute('header', this._config.title);
    const content = document.createElement('div');
    content.className = 'card-content';
    // textContent, never innerHTML: names are not trusted markup.
    content.textContent = this._config.floor ? '' : textsFor(this._hass).no_floor;
    card.appendChild(content);
    this.replaceChildren(card);
  }
}

// Guarded: the module can be loaded twice (an old Lovelace resource next to
// the bundled URL), and defining a custom element twice throws.
if (globalThis.customElements && !globalThis.customElements.get(CARD_TAG)) {
  globalThis.customElements.define(CARD_TAG, SillyWalksCard);
  globalThis.customCards = globalThis.customCards || [];
  globalThis.customCards.push({
    type: CARD_TAG,
    name: 'Silly Walks',
    description: 'A floor with its rooms, places and sensors, and who is where.',
  });
  console.info(`%c${CARD_TAG} ${CARD_VERSION}`, 'font-weight: bold');
}
