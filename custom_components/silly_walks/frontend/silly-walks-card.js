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

/** The subscription of websocket.py: layout, then state per step, `gone`. */
export const LIVE_COMMAND = 'silly_walks/live';
/** How long a person missing in the messages keeps its dot. */
export const HOLD_MS = 3000;
/** Wait after `gone` or an error before subscribing again. */
export const RETRY_MS = 5000;
/** Margin around everything in the layout when the floor has no box. */
export const MARGIN_M = 0.5;
/** Card width at which text on the plan must still be readable. */
export const MIN_WIDTH_PX = 360;
/** Text height on the plan at MIN_WIDTH_PX; it grows with the card. */
export const FONT_PX = 11;

const FADE_MS = 600;
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Card texts. Every language has the keys of `en`. */
export const TEXTS = {
  en: {
    no_floor: 'Choose a floor in the card settings.',
    gone: 'The floor is not available. Trying again in 5 s.',
    error: 'No connection to the floor. Trying again in 5 s.',
    unauthorized: 'You may not see this floor.',
    legend_person: 'Person',
    legend_held: 'Not seen, still there',
    legend_occupied: 'Occupied place',
    aria_floor: 'Plan of {floor}.',
    aria_nobody: 'Nobody seen.',
    aria_one: '1 person seen.',
    aria_many: '{count} people seen.',
    aria_occupied: 'Occupied: {places}.',
    aria_none_occupied: 'No place occupied.',
  },
  de: {
    no_floor: 'Wähle in den Karten-Einstellungen ein Stockwerk.',
    gone: 'Das Stockwerk ist nicht erreichbar. Neuer Versuch in 5 s.',
    error: 'Keine Verbindung zum Stockwerk. Neuer Versuch in 5 s.',
    unauthorized: 'Du darfst dieses Stockwerk nicht sehen.',
    legend_person: 'Person',
    legend_held: 'Nicht gesehen, noch da',
    legend_occupied: 'Besetzter Platz',
    aria_floor: 'Plan von {floor}.',
    aria_nobody: 'Niemand gesehen.',
    aria_one: '1 Person gesehen.',
    aria_many: '{count} Personen gesehen.',
    aria_occupied: 'Besetzt: {places}.',
    aria_none_occupied: 'Kein Platz besetzt.',
  },
};

/** The texts for the user's language, English when it is not translated. */
export function textsFor(hass) {
  const language = String(hass?.locale?.language ?? hass?.language ?? 'en');
  return TEXTS[language.split('-')[0]] ?? TEXTS.en;
}

/** Fill `{name}` placeholders. */
export function format(text, values) {
  return text.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all));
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

// --- Geometry -------------------------------------------------------------

/** A point of the plan (y up) in SVG coordinates (y down), both in metres. */
export function toSvg(x, y) {
  return { x, y: y === 0 ? 0 : -y };
}

/** A box of the layout (`x_from` ... `y_to`) as an SVG rectangle. */
export function boxToSvg(box) {
  const xMin = Math.min(box.x_from, box.x_to);
  const xMax = Math.max(box.x_from, box.x_to);
  const yMin = Math.min(box.y_from, box.y_to);
  const yMax = Math.max(box.y_from, box.y_to);
  const corner = toSvg(xMin, yMax);
  return { x: corner.x, y: corner.y, width: xMax - xMin, height: yMax - yMin };
}

/** Whether a plan point lies in a layout box, edges included. */
export function inBox(box, x, y) {
  return (
    x >= Math.min(box.x_from, box.x_to) &&
    x <= Math.max(box.x_from, box.x_to) &&
    y >= Math.min(box.y_from, box.y_to) &&
    y <= Math.max(box.y_from, box.y_to)
  );
}

/**
 * What the SVG shows, in SVG coordinates: the floor box, or everything in
 * the layout plus MARGIN_M when the floor has none.
 */
export function viewBoxFor(layout) {
  if (layout?.floor?.box) return boxToSvg(layout.floor.box);
  const xs = [];
  const ys = [];
  const boxes = [
    ...(layout?.rooms ?? []).flatMap((room) => room.boxes ?? []),
    ...(layout?.places ?? []).map((place) => place.box),
  ];
  for (const box of boxes) {
    xs.push(box.x_from, box.x_to);
    ys.push(box.y_from, box.y_to);
  }
  for (const sensor of layout?.sensors ?? []) {
    xs.push(sensor.x);
    ys.push(sensor.y);
  }
  if (!xs.length) {
    xs.push(0);
    ys.push(0);
  }
  const xMin = Math.min(...xs) - MARGIN_M;
  const xMax = Math.max(...xs) + MARGIN_M;
  const yMin = Math.min(...ys) - MARGIN_M;
  const yMax = Math.max(...ys) + MARGIN_M;
  const corner = toSvg(xMin, yMax);
  return { x: corner.x, y: corner.y, width: xMax - xMin, height: yMax - yMin };
}

/** Text height in metres: FONT_PX when the plan is MIN_WIDTH_PX wide. */
export function fontSizeFor(viewBox) {
  return (viewBox.width * FONT_PX) / MIN_WIDTH_PX;
}

/**
 * The SVG transform of a sensor's wedge, drawn pointing along +x. `heading`
 * is counter-clockwise on the plan (docs/engine.md, section 1), so it turns
 * the other way in SVG, where y points down.
 */
export function sensorTransform(sensor) {
  const p = toSvg(sensor.x, sensor.y);
  const heading = Number(sensor.heading) || 0;
  return `translate(${p.x} ${p.y}) rotate(${heading === 0 ? 0 : -heading})`;
}

// --- People and places ----------------------------------------------------

/**
 * Merge one state message into the known people. Sensors skip a second now
 * and then; a person missing from the message keeps its dot (and its last
 * position) for up to `hold` ms, so dots do not blink.
 */
export function trackPeople(known, people, now, hold = HOLD_MS) {
  const next = new Map();
  for (const person of people ?? []) {
    const id = String(person.id);
    next.set(id, { id, x: person.x, y: person.y, seen: now, missing: false });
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
 * Ids of the places that are occupied with nobody drawn in their box: held
 * by the engine, "not seen, still there".
 */
export function heldPlaces(layout, state, people) {
  const dots = [...(people ?? [])];
  return (layout?.places ?? [])
    .filter((place) => isOccupied(state, place.id))
    .filter((place) => !dots.some((p) => inBox(place.box, p.x, p.y)))
    .map((place) => place.id);
}

/** The SVG's label: the floor, how many people, which places are occupied. */
export function ariaText(texts, layout, state, people) {
  const count = [...(people ?? [])].length;
  const occupied = (layout?.places ?? [])
    .filter((place) => isOccupied(state, place.id))
    .map((place) => place.name);
  const parts = [format(texts.aria_floor, { floor: layout?.floor?.name ?? '' })];
  if (count === 0) parts.push(texts.aria_nobody);
  else if (count === 1) parts.push(texts.aria_one);
  else parts.push(format(texts.aria_many, { count }));
  parts.push(
    occupied.length
      ? format(texts.aria_occupied, { places: occupied.join(', ') })
      : texts.aria_none_occupied,
  );
  return parts.join(' ');
}

// --- The element ----------------------------------------------------------

// Colours are theme variables with fallbacks, so light and dark themes work.
const STYLE = `
  :host { display: block; }
  svg.plan { display: block; width: 100%; height: auto; overflow: visible; }
  .plan text { font-family: var(--ha-font-family-body, sans-serif); }
  .room rect {
    fill: none; stroke: var(--divider-color, #e0e0e0);
    stroke-width: 2px; vector-effect: non-scaling-stroke;
  }
  .room text { fill: var(--secondary-text-color, #727272); }
  .place rect {
    fill: transparent; stroke: var(--primary-text-color, #212121);
    stroke-width: 1px; vector-effect: non-scaling-stroke;
  }
  .place.occupied rect { fill: var(--success-color, #43a047); fill-opacity: 0.35; }
  .place text { fill: var(--primary-text-color, #212121); text-anchor: middle; }
  .sensor path { fill: var(--primary-color, #03a9f4); }
  .sensor.offline path { fill: var(--secondary-text-color, #727272); opacity: 0.5; }
  .held {
    fill: none; stroke: var(--success-color, #43a047);
    stroke-width: 2px; stroke-dasharray: 4 3; vector-effect: non-scaling-stroke;
  }
  .person {
    fill: var(--primary-color, #03a9f4);
    stroke: var(--card-background-color, #fff);
    stroke-width: 1.5px; vector-effect: non-scaling-stroke;
    transition: transform 1s linear, opacity ${FADE_MS}ms ease-out;
  }
  .person.gone { opacity: 0; }
  @media (prefers-reduced-motion: reduce) {
    .person { transition: none; }
  }
  .status { color: var(--secondary-text-color, #727272); margin-top: 8px; }
  .status:empty { display: none; }
  .legend {
    display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 8px;
    color: var(--secondary-text-color, #727272); font-size: 0.9em;
  }
  .legend span { display: inline-flex; align-items: center; gap: 6px; }
  .legend svg { width: 14px; height: 14px; }
  .legend .person { transition: none; }
`;

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

function label(text, x, y, size) {
  const node = svg('text', { x, y, 'font-size': size });
  // textContent, never innerHTML: names are not trusted markup.
  node.textContent = text;
  return node;
}

function setRect(node, rect) {
  node.setAttribute('x', rect.x);
  node.setAttribute('y', rect.y);
  node.setAttribute('width', rect.width);
  node.setAttribute('height', rect.height);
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

  constructor() {
    super();
    this._connected = false;
    this._sub = null;
    this._retry = null;
    this._layout = null;
    this._state = null;
    this._people = new Map();
    this._dots = new Map();
    this._status = '';
    // Swapped in tests; Date.now follows vitest's fake timers anyway.
    this._now = () => Date.now();
  }

  setConfig(config) {
    const next = validateConfig(config);
    const changed = this._config?.floor !== next.floor;
    this._config = next;
    if (changed) {
      this._stop();
      this._layout = null;
      this._state = null;
      this._people = new Map();
      this._status = '';
    }
    this._render();
    this._start();
  }

  // Home Assistant sets `hass` on every state change anywhere, and nothing
  // here depends on a state: render once, the subscription does the rest.
  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) {
      this._render();
      this._start();
    }
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    this._connected = true;
    this._start();
  }

  disconnectedCallback() {
    this._connected = false;
    this._stop();
  }

  getCardSize() {
    return 6;
  }

  // --- Subscription -------------------------------------------------------

  _start() {
    if (!this._connected || this._sub || this._retry) return;
    if (!this._config?.floor || !this._hass?.connection) return;
    if (this._status === 'unauthorized') return;
    const token = { unsub: null };
    this._sub = token;
    this._hass.connection
      .subscribeMessage((message) => this._sub === token && this._onMessage(message), {
        type: LIVE_COMMAND,
        entry_id: this._config.floor,
      })
      .then(
        (unsub) => {
          if (this._sub === token) token.unsub = unsub;
          else callUnsub(unsub);
        },
        (err) => {
          if (this._sub !== token) return;
          this._sub = null;
          this._fail(err?.code === 'unauthorized' ? 'unauthorized' : 'error');
        },
      );
  }

  _stop() {
    const token = this._sub;
    this._sub = null;
    if (token?.unsub) callUnsub(token.unsub);
    clearTimeout(this._retry);
    this._retry = null;
  }

  _fail(status) {
    this._stop();
    this._setStatus(status);
    this._clearPeople();
    if (status === 'unauthorized') return;
    this._retry = setTimeout(() => {
      this._retry = null;
      this._start();
    }, RETRY_MS);
  }

  _onMessage(message) {
    if (message?.type === 'layout') {
      this._layout = message;
      this._state = null;
      this._people = new Map();
      this._setStatus('');
      this._render();
    } else if (message?.type === 'state') {
      this._applyState(message);
    } else if (message?.type === 'gone') {
      this._fail('gone');
    }
  }

  // --- Drawing ------------------------------------------------------------

  _setStatus(status) {
    this._status = status;
    if (this._statusNode) {
      this._statusNode.textContent = status ? textsFor(this._hass)[status] : '';
    }
  }

  _render() {
    if (!this._config || !this._hass) return;
    const texts = textsFor(this._hass);
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    const card = document.createElement('ha-card');
    if (this._config.title) card.setAttribute('header', this._config.title);
    const content = document.createElement('div');
    content.className = 'card-content';
    card.appendChild(content);
    root.replaceChildren(style, card);
    this._svg = null;
    this._dots = new Map();

    if (!this._config.floor) {
      content.textContent = texts.no_floor;
      this._statusNode = null;
      return;
    }
    if (this._layout) {
      content.appendChild(this._buildPlan(this._layout));
      content.appendChild(this._buildLegend(texts));
    }
    this._statusNode = document.createElement('div');
    this._statusNode.className = 'status';
    content.appendChild(this._statusNode);
    this._setStatus(this._status);
    if (this._layout) this._draw();
  }

  /** The DOM of a layout, built once; a state only moves and recolours. */
  _buildPlan(layout) {
    const view = viewBoxFor(layout);
    const size = fontSizeFor(view);
    const plan = svg('svg', {
      class: 'plan',
      role: 'img',
      viewBox: `${view.x} ${view.y} ${view.width} ${view.height}`,
      preserveAspectRatio: 'xMidYMid meet',
    });

    const rooms = svg('g', { class: 'rooms' });
    for (const room of layout.rooms ?? []) {
      const group = svg('g', { class: 'room' });
      (room.boxes ?? []).forEach((box, index) => {
        const rect = boxToSvg(box);
        const node = svg('rect');
        setRect(node, rect);
        group.appendChild(node);
        if (index === 0) {
          group.appendChild(
            label(room.name, rect.x + size * 0.4, rect.y + size * 1.2, size),
          );
        }
      });
      rooms.appendChild(group);
    }

    this._places = new Map();
    const places = svg('g', { class: 'places' });
    const held = svg('g', { class: 'held-places' });
    for (const place of layout.places ?? []) {
      const rect = boxToSvg(place.box);
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      const group = svg('g', { class: 'place' });
      const node = svg('rect');
      setRect(node, rect);
      const count = label('', cx, cy + size * 1.2, size);
      count.setAttribute('class', 'count');
      group.append(node, label(place.name, cx, cy, size), count);
      places.appendChild(group);
      const radius = Math.max(Math.min(rect.width, rect.height) * 0.3, size);
      const circle = svg('circle', { class: 'held', cx, cy, r: radius, visibility: 'hidden' });
      held.appendChild(circle);
      this._places.set(place.id, { group, count, circle });
    }

    this._sensors = new Map();
    const sensors = svg('g', { class: 'sensors' });
    const reach = size * 1.6;
    for (const sensor of layout.sensors ?? []) {
      const group = svg('g', { class: 'sensor', transform: sensorTransform(sensor) });
      group.appendChild(
        svg('path', { d: `M0 0 L${reach} ${-reach * 0.55} L${reach} ${reach * 0.55} Z` }),
      );
      const title = svg('title');
      title.textContent = sensor.name;
      group.appendChild(title);
      sensors.appendChild(group);
      this._sensors.set(sensor.id, group);
    }

    this._peopleLayer = svg('g', { class: 'people' });
    this._dotRadius = size * 0.8;
    // Back to front: rooms, places, sensors, people, then the held circles.
    plan.append(rooms, places, sensors, this._peopleLayer, held);
    this._svg = plan;
    return plan;
  }

  _buildLegend(texts) {
    const legend = document.createElement('div');
    legend.className = 'legend';
    const item = (mark, text) => {
      const span = document.createElement('span');
      const icon = svg('svg', { viewBox: '0 0 14 14', 'aria-hidden': 'true' });
      icon.appendChild(mark);
      const words = document.createElement('span');
      words.textContent = text;
      span.append(icon, words);
      legend.appendChild(span);
    };
    item(svg('circle', { class: 'person', cx: 7, cy: 7, r: 5 }), texts.legend_person);
    item(svg('circle', { class: 'held', cx: 7, cy: 7, r: 5 }), texts.legend_held);
    const fill = svg('g', { class: 'place occupied' });
    fill.appendChild(svg('rect', { x: 1, y: 1, width: 12, height: 12 }));
    item(fill, texts.legend_occupied);
    return legend;
  }

  _applyState(state) {
    this._state = state;
    this._people = trackPeople(this._people, state.people, this._now());
    this._draw();
  }

  _draw() {
    if (!this._svg) return;
    const layout = this._layout;
    const state = this._state;
    const people = [...this._people.values()];

    for (const place of layout.places ?? []) {
      const nodes = this._places.get(place.id);
      const occupied = isOccupied(state, place.id);
      nodes.group.classList.toggle('occupied', occupied);
      const count = state?.places?.[place.id]?.count;
      nodes.count.textContent = occupied && count > 1 ? String(count) : '';
    }
    const held = new Set(heldPlaces(layout, state, people));
    for (const [id, nodes] of this._places) {
      nodes.circle.setAttribute('visibility', held.has(id) ? 'visible' : 'hidden');
    }

    const offline = new Set(state?.offline ?? []);
    for (const [id, group] of this._sensors) {
      group.classList.toggle('offline', offline.has(id));
    }

    for (const person of people) {
      let dot = this._dots.get(person.id);
      if (!dot) {
        dot = svg('circle', { class: 'person', cx: 0, cy: 0, r: this._dotRadius });
        this._dots.set(person.id, dot);
        this._peopleLayer.appendChild(dot);
      }
      const p = toSvg(person.x, person.y);
      // A CSS transform, not cx/cy: only it glides in every browser.
      dot.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }
    for (const [id, dot] of this._dots) {
      if (this._people.has(id)) continue;
      this._dots.delete(id);
      dot.classList.add('gone');
      setTimeout(() => dot.remove(), FADE_MS);
    }

    this._svg.setAttribute('aria-label', ariaText(textsFor(this._hass), layout, state, people));
  }

  _clearPeople() {
    this._people = new Map();
    if (this._svg) this._draw();
  }
}

function callUnsub(unsub) {
  try {
    // After `gone` the server has dropped the subscription already and
    // answers the unsubscribe with an error; nothing is left to do then.
    const result = unsub();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch {
    // Same: the connection may be closed already.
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
