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
/** The answer of websocket.py's `heat_map` command (ADR-0007). */
export const HEAT_COMMAND = 'silly_walks/heat_map';
/** How often an open heat map or coverage view asks again. */
export const HEAT_REFRESH_MS = 5 * 60 * 1000;
/** The views of the card; `view` in the config chooses the first one. */
export const VIEWS = ['live', 'heat_map', 'coverage'];
/** Cell size when the answer has none: docs/engine.md, section 6. */
export const CELL_M = 0.1;
// How the heat map is drawn (thresholds and the two base colours): issue #57.
// They only change the picture; nothing decides by them (ADR-0007).
/** A cell stayed in for less is left empty. */
export const STAY_MIN_S = 5;
/** Where somebody stayed and walked, staying wins from this on. */
export const STAY_WINS_S = 60;
/** Walks are fully opaque from this percentile of the walked cells on. */
export const WALK_PERCENTILE = 0.95;
// Blue and orange stay apart for every common colour blindness, and both
// read on light and dark themes. Three stops of the blue: light, base, dark.
export const BLUE_RAMP = [
  [202, 221, 245],
  [42, 120, 214],
  [23, 66, 118],
];
export const ORANGE = [231, 102, 36];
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
    views: 'Views',
    view_live: 'Live',
    view_heat_map: 'Heat map',
    view_coverage: 'Coverage',
    layer_stay: 'Stayed',
    layer_walk: 'Walked',
    walked_through: 'walked through',
    since: 'since {date}',
    coverage_1: 'Seen by 1 sensor',
    coverage_2: 'by 2',
    coverage_3: 'by 3 or more',
    coverage_sensor: 'Seen by {sensor}',
    coverage_hint: 'Tap a sensor to see only what it sees.',
    heat_off: "The heat map is off: switch it on under the floor's Reconfigure.",
    heat_empty: 'Nothing has been collected yet.',
    heat_error: 'The heat map could not be loaded.',
    duration_s: '{n} s',
    duration_min: '{n} min',
    duration_h: '{n} h',
    duration_d: '{n} d',
    aria_longest: 'Longest stay: {place}, {duration}.',
    aria_longest_outside: 'Longest stay outside every place: {duration}.',
    aria_coverage: 'Seen by: {sensors}.',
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
    views: 'Ansichten',
    view_live: 'Live',
    view_heat_map: 'Heatmap',
    view_coverage: 'Abdeckung',
    layer_stay: 'Aufenthalt',
    layer_walk: 'Durchgang',
    walked_through: 'durchgegangen',
    since: 'seit {date}',
    coverage_1: 'Von 1 Sensor gesehen',
    coverage_2: 'von 2',
    coverage_3: 'von 3 oder mehr',
    coverage_sensor: 'Von {sensor} gesehen',
    coverage_hint: 'Tippe auf einen Sensor, um nur zu sehen, was er sieht.',
    heat_off: 'Die Heatmap ist aus: Schalte sie beim Stockwerk unter Neu konfigurieren ein.',
    heat_empty: 'Es wurde noch nichts gesammelt.',
    heat_error: 'Die Heatmap konnte nicht geladen werden.',
    duration_s: '{n} s',
    duration_min: '{n} min',
    duration_h: '{n} h',
    duration_d: '{n} T',
    aria_longest: 'Längster Aufenthalt: {place}, {duration}.',
    aria_longest_outside: 'Längster Aufenthalt ausserhalb aller Plätze: {duration}.',
    aria_coverage: 'Gesehen von: {sensors}.',
  },
};

/** The texts for the user's language, English when it is not translated. */
export function textsFor(hass) {
  return TEXTS[languageOf(hass).split('-')[0]] ?? TEXTS.en;
}

/** The user's language as Home Assistant has it. */
export function languageOf(hass) {
  return String(hass?.locale?.language ?? hass?.language ?? 'en');
}

/** Fill `{name}` placeholders. */
export function format(text, values) {
  return text.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all));
}

/**
 * `floor` is the config entry id of a floor; empty until one is chosen.
 * `view` is one of VIEWS; the card opens with `live` without it.
 */
export function validateConfig(config) {
  if (!config || typeof config !== 'object') {
    throw new Error(`${CARD_TAG}: the card has no config`);
  }
  if (config.floor !== undefined && typeof config.floor !== 'string') {
    throw new Error(`${CARD_TAG}: "floor" must be the id of a Silly Walks floor`);
  }
  if (config.view !== undefined && !VIEWS.includes(config.view)) {
    throw new Error(`${CARD_TAG}: "view" must be one of ${VIEWS.join(', ')}`);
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

// --- Heat map and coverage ------------------------------------------------

// Cells are floor(x / cell_m); a box edge at 8 m must not become cell 80.
const EPS = 1e-6;

/**
 * The grid of cells under a viewBox, one pixel each. `ix` is the leftmost
 * cell, `iy` the topmost one (the highest y on the plan); pixel rows go down.
 */
export function cellBounds(viewBox, cellM = CELL_M) {
  const xMin = viewBox.x;
  const xMax = viewBox.x + viewBox.width;
  const yMin = -(viewBox.y + viewBox.height);
  const yMax = -viewBox.y;
  const ixMin = Math.floor(xMin / cellM + EPS);
  const ixMax = Math.max(ixMin, Math.ceil(xMax / cellM - EPS) - 1);
  const iyMin = Math.floor(yMin / cellM + EPS);
  const iyMax = Math.max(iyMin, Math.ceil(yMax / cellM - EPS) - 1);
  return {
    ix: ixMin,
    iy: iyMax,
    width: ixMax - ixMin + 1,
    height: iyMax - iyMin + 1,
    cellM,
  };
}

/** Where the image of `bounds` lies, in SVG coordinates. */
export function boundsRect(bounds) {
  const c = bounds.cellM;
  const corner = toSvg(bounds.ix * c, (bounds.iy + 1) * c);
  return { x: corner.x, y: corner.y, width: bounds.width * c, height: bounds.height * c };
}

/** The byte offset of a cell's pixel, or -1 outside the bounds. */
function pixelOffset(bounds, ix, iy) {
  const col = ix - bounds.ix;
  const row = bounds.iy - iy;
  if (col < 0 || row < 0 || col >= bounds.width || row >= bounds.height) return -1;
  return (row * bounds.width + col) * 4;
}

function put(data, offset, rgb, alpha) {
  data[offset] = rgb[0];
  data[offset + 1] = rgb[1];
  data[offset + 2] = rgb[2];
  data[offset + 3] = alpha;
}

/** The blue at `t` from 0 (light) to 1 (dark). */
export function blueAt(t) {
  const clamped = Math.min(1, Math.max(0, t));
  const [from, to, u] =
    clamped <= 0.5
      ? [BLUE_RAMP[0], BLUE_RAMP[1], clamped * 2]
      : [BLUE_RAMP[1], BLUE_RAMP[2], (clamped - 0.5) * 2];
  return from.map((value, i) => Math.round(value + (to[i] - value) * u));
}

/** Nearest-rank percentile of `values`, 0 when there are none. */
export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

/**
 * The longest stay, the cell it is in and the walk count that is fully
 * opaque. `cells` are `[ix, iy, stay_s, walks]` as websocket.py sends them.
 */
export function heatSummary(cells) {
  let maxStay = 0;
  let longest = null;
  const walks = [];
  for (const [ix, iy, stay, walked] of cells ?? []) {
    if (stay > maxStay) {
      maxStay = stay;
      longest = [ix, iy];
    }
    if (walked > 0) walks.push(walked);
  }
  return { maxStay, longest, walkFull: percentile(walks, WALK_PERCENTILE) };
}

/**
 * The heat map as RGBA pixels: staying in blue on a log scale from
 * STAY_MIN_S to the longest stay, walking in orange with its opacity by the
 * number of walks. Where both are, staying wins from STAY_WINS_S on.
 */
export function heatMapPixels(cells, bounds, layers = { stay: true, walk: true }) {
  const data = new Uint8ClampedArray(bounds.width * bounds.height * 4);
  const { maxStay, walkFull } = heatSummary(cells);
  const span = Math.log(maxStay / STAY_MIN_S);
  for (const [ix, iy, stay, walked] of cells ?? []) {
    const offset = pixelOffset(bounds, ix, iy);
    if (offset < 0) continue;
    const stays = layers.stay && stay >= STAY_MIN_S;
    const walks = layers.walk && walked > 0;
    if (stays && (!walks || stay >= STAY_WINS_S)) {
      const t = span > 0 ? Math.log(stay / STAY_MIN_S) / span : 1;
      put(data, offset, blueAt(t), 255);
    } else if (walks) {
      put(data, offset, ORANGE, Math.round(255 * Math.min(1, walked / walkFull)));
    }
  }
  return { width: bounds.width, height: bounds.height, data };
}

/**
 * What the sensors see as RGBA pixels: light where one sees, medium where
 * two do, dark from three on. With `sensor`, only its cells, in medium.
 */
export function coveragePixels(coverage, bounds, sensor = null) {
  const data = new Uint8ClampedArray(bounds.width * bounds.height * 4);
  const counts = new Map();
  for (const [id, cells] of Object.entries(coverage ?? {})) {
    if (sensor !== null && id !== sensor) continue;
    for (const [ix, iy] of cells) {
      const offset = pixelOffset(bounds, ix, iy);
      if (offset >= 0) counts.set(offset, (counts.get(offset) ?? 0) + 1);
    }
  }
  for (const [offset, count] of counts) {
    put(data, offset, sensor !== null ? BLUE_RAMP[1] : BLUE_RAMP[Math.min(count, 3) - 1], 255);
  }
  return { width: bounds.width, height: bounds.height, data };
}

/** A duration in the largest unit that fits: "45 s", "12 min", "3 h", "2 d". */
export function durationText(texts, seconds) {
  // Rounded in the unit; a value that rounds up to the next unit takes it.
  if (seconds < 59.5) return format(texts.duration_s, { n: Math.round(seconds) });
  if (seconds < 59.5 * 60) return format(texts.duration_min, { n: Math.round(seconds / 60) });
  if (seconds < 23.5 * 3600) return format(texts.duration_h, { n: Math.round(seconds / 3600) });
  return format(texts.duration_d, { n: Math.round(seconds / 86400) });
}

/** "since 2 January 2027" for the local date `since` (YYYY-MM-DD). */
export function sinceText(texts, since, language = 'en') {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(since ?? ''));
  if (!match) return '';
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const options = { day: 'numeric', month: 'long', year: 'numeric' };
  let text;
  try {
    text = new Intl.DateTimeFormat(language, options).format(date);
  } catch {
    text = new Intl.DateTimeFormat('en', options).format(date);
  }
  return format(texts.since, { date: text });
}

/** Whether there is nothing to draw in a view of a heat map answer. */
export function heatIsEmpty(heat, view) {
  if (view === 'coverage') {
    return !Object.values(heat?.coverage ?? {}).some((cells) => cells.length);
  }
  return !(heat?.cells ?? []).length;
}

/**
 * The SVG's label in the heat map: where the longest stay is, by the name
 * of its place (or room), never by coordinates.
 */
export function heatAriaText(texts, layout, heat) {
  const parts = [format(texts.aria_floor, { floor: layout?.floor?.name ?? '' })];
  const { maxStay, longest } = heatSummary(heat?.cells);
  if (!longest || maxStay < STAY_MIN_S) {
    parts.push(texts.heat_empty);
    return parts.join(' ');
  }
  const c = heat.cell_m ?? CELL_M;
  const x = (longest[0] + 0.5) * c;
  const y = (longest[1] + 0.5) * c;
  const place =
    (layout?.places ?? []).find((p) => inBox(p.box, x, y)) ??
    (layout?.rooms ?? []).find((room) => (room.boxes ?? []).some((box) => inBox(box, x, y)));
  const duration = durationText(texts, maxStay);
  parts.push(
    place
      ? format(texts.aria_longest, { place: place.name, duration })
      : format(texts.aria_longest_outside, { duration }),
  );
  return parts.join(' ');
}

/** The SVG's label in the coverage view: which sensors it shows. */
export function coverageAriaText(texts, layout, sensor = null) {
  const names = (layout?.sensors ?? [])
    .filter((s) => sensor === null || s.id === sensor)
    .map((s) => s.name);
  return [
    format(texts.aria_floor, { floor: layout?.floor?.name ?? '' }),
    format(texts.aria_coverage, { sensors: names.join(', ') }),
  ].join(' ');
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
  .legend label { display: inline-flex; align-items: center; gap: 6px; }
  .legend .row { flex-basis: 100%; }
  .legend .swatch { display: inline-block; width: 12px; height: 12px; border-radius: 2px; }
  .legend .ramp {
    display: inline-block; width: 64px; height: 10px; border-radius: 2px;
    background: linear-gradient(to right, ${rgb(BLUE_RAMP[0])}, ${rgb(BLUE_RAMP[1])}, ${rgb(BLUE_RAMP[2])});
  }
  .views { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
  .views button {
    font: inherit; padding: 4px 12px; cursor: pointer; border-radius: 16px;
    border: 1px solid var(--divider-color, #e0e0e0); background: transparent;
    color: var(--primary-text-color, #212121);
  }
  .views button[aria-pressed='true'] {
    background: var(--primary-color, #03a9f4); border-color: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  .plan image.heat { image-rendering: pixelated; }
  /* People and occupancy are live; the heat map and coverage leave them out. */
  .plan.quiet .people, .plan.quiet .held-places, .plan.quiet .count { display: none; }
  .plan.quiet .place.occupied rect { fill: transparent; }
  .plan.coverage .sensor { cursor: pointer; }
  .plan.coverage .sensor.dimmed path { opacity: 0.35; }
  .note { margin-top: 8px; }
  .note:empty { display: none; }
`;

function rgb(colour) {
  return `rgb(${colour.join(', ')})`;
}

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
        {
          name: 'view',
          selector: {
            select: {
              mode: 'dropdown',
              options: VIEWS.map((view) => ({ value: view, label: TEXTS.en[`view_${view}`] })),
            },
          },
        },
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
    this._view = 'live';
    this._heat = null;
    this._heatStatus = '';
    this._heatTimer = null;
    this._heatToken = 0;
    this._heatAria = '';
    this._layers = { stay: true, walk: true };
    this._sensor = null;
    // Swapped in tests; Date.now follows vitest's fake timers anyway.
    this._now = () => Date.now();
  }

  setConfig(config) {
    const next = validateConfig(config);
    const changed = this._config?.floor !== next.floor;
    // The editor calls setConfig on every key; only a new `view` moves the
    // user away from the view they chose with the buttons.
    const viewChanged = !this._config || this._config.view !== next.view;
    this._config = next;
    if (changed) {
      this._stop();
      this._stopHeat();
      this._layout = null;
      this._state = null;
      this._people = new Map();
      this._status = '';
      this._heat = null;
      this._heatStatus = '';
      this._sensor = null;
    }
    if (viewChanged) this._view = next.view ?? 'live';
    this._render();
    this._start();
    this._syncHeat();
  }

  // Home Assistant sets `hass` on every state change anywhere, and nothing
  // here depends on a state: render once, the subscription does the rest.
  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) {
      this._render();
      this._start();
      this._syncHeat();
    }
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    this._connected = true;
    this._start();
    this._syncHeat();
  }

  disconnectedCallback() {
    this._connected = false;
    this._stop();
    this._stopHeat();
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

  // --- Heat map -----------------------------------------------------------
  // Asked for when the heat map or coverage view opens and every
  // HEAT_REFRESH_MS while one of them stays open. The live subscription goes
  // on beside it: it brings the layout.

  _heatWanted() {
    return (
      this._connected &&
      this._view !== 'live' &&
      Boolean(this._config?.floor) &&
      typeof this._hass?.callWS === 'function'
    );
  }

  _syncHeat() {
    if (!this._heatWanted()) {
      this._stopHeat();
      return;
    }
    if (this._heatTimer) return;
    this._fetchHeat();
    this._scheduleHeat();
  }

  _scheduleHeat() {
    this._heatTimer = setTimeout(() => {
      this._heatTimer = null;
      this._syncHeat();
    }, HEAT_REFRESH_MS);
  }

  _stopHeat() {
    clearTimeout(this._heatTimer);
    this._heatTimer = null;
    // An answer still on its way is dropped.
    this._heatToken += 1;
  }

  _fetchHeat() {
    this._heatToken += 1;
    const token = this._heatToken;
    let request;
    try {
      request = Promise.resolve(
        this._hass.callWS({ type: HEAT_COMMAND, entry_id: this._config.floor }),
      );
    } catch (err) {
      request = Promise.reject(err);
    }
    request.then(
      (heat) => {
        if (token !== this._heatToken) return;
        this._heat = heat ?? null;
        this._heatStatus = '';
        this._render();
      },
      (err) => {
        if (token !== this._heatToken) return;
        this._heatStatus = err?.code === 'unauthorized' ? 'unauthorized' : 'heat_error';
        this._render();
      },
    );
  }

  _setView(view) {
    if (view === this._view) return;
    this._view = view;
    if (view === 'live') this._stopHeat();
    this._render();
    this._syncHeat();
  }

  _chooseSensor(id) {
    this._sensor = this._sensor === id ? null : id;
    this._render();
  }

  _toggleLayer(layer, on) {
    this._layers = { ...this._layers, [layer]: on };
    this._render();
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
    // Everything is built anew; the control in focus gets it back below.
    const focus = root.activeElement?.dataset?.focus;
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
    content.appendChild(this._buildViews(texts));
    const heat = this._view === 'live' ? null : this._heatToShow();
    if (this._layout) {
      content.appendChild(this._buildPlan(this._layout, heat));
      if (this._view === 'live') content.appendChild(this._buildLegend(texts));
      else if (heat) content.appendChild(this._buildHeatLegend(texts, heat));
      this._heatAria =
        this._view === 'heat_map'
          ? heatAriaText(texts, this._layout, this._heat)
          : coverageAriaText(texts, this._layout, this._sensor);
    }
    const note = document.createElement('div');
    note.className = 'note';
    note.textContent = this._view === 'live' ? '' : this._heatNote(texts);
    content.appendChild(note);
    this._statusNode = document.createElement('div');
    this._statusNode.className = 'status';
    content.appendChild(this._statusNode);
    this._setStatus(this._status);
    if (this._layout) this._draw();
    if (focus) root.querySelector(`[data-focus="${focus}"]`)?.focus();
  }

  /** The heat map answer when there is something to draw in this view. */
  _heatToShow() {
    const heat = this._heat;
    if (!heat?.enabled || heatIsEmpty(heat, this._view)) return null;
    return heat;
  }

  /** The sentence under the plan in the heat map and coverage views. */
  _heatNote(texts) {
    if (this._heatStatus) return texts[this._heatStatus];
    if (!this._heat) return '';
    if (!this._heat.enabled) return texts.heat_off;
    return heatIsEmpty(this._heat, this._view) ? texts.heat_empty : '';
  }

  _buildViews(texts) {
    const bar = document.createElement('div');
    bar.className = 'views';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', texts.views);
    for (const view of VIEWS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.view = view;
      button.dataset.focus = `view-${view}`;
      button.textContent = texts[`view_${view}`];
      button.setAttribute('aria-pressed', String(view === this._view));
      button.addEventListener('click', () => this._setView(view));
      bar.appendChild(button);
    }
    return bar;
  }

  /** The cells as an SVG image, one pixel per cell; null without a canvas. */
  _buildHeatImage(view, heat) {
    const bounds = cellBounds(view, heat.cell_m ?? CELL_M);
    const pixels =
      this._view === 'heat_map'
        ? heatMapPixels(heat.cells, bounds, this._layers)
        : coveragePixels(heat.coverage, bounds, this._sensor);
    const href = this._toDataUrl(pixels);
    if (!href) return null;
    const rect = boundsRect(bounds);
    const image = svg('image', {
      class: 'heat',
      href,
      preserveAspectRatio: 'none',
      style: 'image-rendering: pixelated',
      'aria-hidden': 'true',
    });
    setRect(image, rect);
    return image;
  }

  _toDataUrl(pixels) {
    this._canvas ??= document.createElement('canvas');
    const canvas = this._canvas;
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    let context = null;
    try {
      context = canvas.getContext('2d');
    } catch {
      // No canvas (a test DOM, an old browser): the outlines stay.
    }
    if (!context) return null;
    const image = context.createImageData(pixels.width, pixels.height);
    image.data.set(pixels.data);
    context.putImageData(image, 0, 0);
    return canvas.toDataURL();
  }

  _buildHeatLegend(texts, heat) {
    const legend = document.createElement('div');
    legend.className = 'legend';
    const swatch = (colour) => {
      const node = document.createElement('span');
      node.className = 'swatch';
      node.style.background = rgb(colour);
      return node;
    };
    const words = (text) => {
      const node = document.createElement('span');
      node.textContent = text;
      return node;
    };

    if (this._view === 'heat_map') {
      const layer = (key, text, ...rest) => {
        const label = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = this._layers[key];
        box.dataset.layer = key;
        box.dataset.focus = `layer-${key}`;
        box.addEventListener('change', () => this._toggleLayer(key, box.checked));
        label.append(box, words(text));
        const item = document.createElement('span');
        item.append(label, ...rest);
        legend.appendChild(item);
      };
      const ramp = document.createElement('span');
      ramp.className = 'ramp';
      const { maxStay } = heatSummary(heat.cells);
      layer(
        'stay',
        texts.layer_stay,
        words(durationText(texts, STAY_MIN_S)),
        ramp,
        words(durationText(texts, Math.max(maxStay, STAY_MIN_S))),
      );
      layer('walk', texts.layer_walk, swatch(ORANGE), words(texts.walked_through));
      const since = sinceText(texts, heat.since, languageOf(this._hass));
      if (since) {
        const row = words(since);
        row.className = 'row';
        legend.appendChild(row);
      }
      return legend;
    }

    const item = (colour, text) => {
      const span = document.createElement('span');
      span.append(swatch(colour), words(text));
      legend.appendChild(span);
    };
    const chosen = (this._layout?.sensors ?? []).find((s) => s.id === this._sensor);
    if (chosen) {
      item(BLUE_RAMP[1], format(texts.coverage_sensor, { sensor: chosen.name }));
    } else {
      item(BLUE_RAMP[0], texts.coverage_1);
      item(BLUE_RAMP[1], texts.coverage_2);
      item(BLUE_RAMP[2], texts.coverage_3);
    }
    const hint = words(texts.coverage_hint);
    hint.className = 'row';
    legend.appendChild(hint);
    return legend;
  }

  /** The DOM of a layout, built once; a state only moves and recolours. */
  _buildPlan(layout, heat = null) {
    const view = viewBoxFor(layout);
    const size = fontSizeFor(view);
    const classes = ['plan'];
    if (this._view !== 'live') classes.push('quiet');
    if (this._view === 'coverage') classes.push('coverage');
    const plan = svg('svg', {
      class: classes.join(' '),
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
      if (this._view === 'coverage') this._makeChoosable(group, sensor);
      sensors.appendChild(group);
      this._sensors.set(sensor.id, group);
    }

    this._peopleLayer = svg('g', { class: 'people' });
    this._dotRadius = size * 0.8;
    // Back to front: the cells, rooms, places, sensors, people, then the
    // held circles.
    const image = heat ? this._buildHeatImage(view, heat) : null;
    if (image) plan.appendChild(image);
    plan.append(rooms, places, sensors, this._peopleLayer, held);
    this._svg = plan;
    return plan;
  }

  /** In the coverage view a sensor is a toggle: only its cells, or all. */
  _makeChoosable(group, sensor) {
    const pressed = this._sensor === sensor.id;
    group.setAttribute('role', 'button');
    group.setAttribute('tabindex', '0');
    group.setAttribute('aria-pressed', String(pressed));
    group.setAttribute('aria-label', sensor.name);
    group.dataset.focus = `sensor-${sensor.id}`;
    group.classList.toggle('chosen', pressed);
    group.classList.toggle('dimmed', this._sensor !== null && !pressed);
    group.addEventListener('click', () => this._chooseSensor(sensor.id));
    group.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      this._chooseSensor(sensor.id);
    });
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

    this._svg.setAttribute(
      'aria-label',
      this._view === 'live'
        ? ariaText(textsFor(this._hass), layout, state, people)
        : this._heatAria,
    );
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
