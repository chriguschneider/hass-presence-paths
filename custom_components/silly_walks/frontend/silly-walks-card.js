// Silly Walks card. Shipped inside the integration and loaded on every
// dashboard by __init__.py (frontend.add_extra_js_url), so there is nothing
// to add under Settings -> Dashboards -> Resources.
//
// Plain ES module, no build step: what is committed is what the browser
// runs. Pure helpers are exported so vitest can test them in Node, where
// HTMLElement and customElements do not exist. What the card may show and
// where its data comes from: docs/adr/0007-map-card-and-heat-map.md.

export const CARD_VERSION = '0.1.0-beta.2';
export const CARD_TAG = 'silly-walks-card';
export const EDITOR_TAG = 'silly-walks-card-editor';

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
// read on light and dark themes. Three stops of the blue from least to most:
// on a light theme light to dark.
export const BLUE_RAMP = [
  [202, 221, 245],
  [42, 120, 214],
  [23, 66, 118],
];
// On a dark theme the darkest blue nearly disappears, so the order turns
// round: more is lighter. Each step has a contrast of about 2 : 1 to the one
// before and to the card (issue #114).
export const BLUE_RAMP_DARK = [
  [30, 80, 145],
  [66, 140, 226],
  [202, 221, 245],
];
export const ORANGE = [231, 102, 36];
/** Card width at which text on the plan must still be readable. */
export const MIN_WIDTH_PX = 360;
/** Text height on the plan at MIN_WIDTH_PX; it grows with the card. */
export const FONT_PX = 11;
// How a sensor is drawn (issue #70): a dot and a fan in its heading. Only a
// hint of the direction; what a sensor really sees is the coverage view.
/** Length of the fan in metres. */
export const FAN_M = 1.2;
/** Opening of the fan in degrees. */
export const FAN_DEG = 100;
/** The smallest place to tap a sensor in the coverage view, at MIN_WIDTH_PX. */
export const TAP_PX = 44;
/** Block size of the coverage view (issue #70). */
export const COVERAGE_BLOCK_M = 0.3;
/**
 * A sensor sees a block once the seconds of its cells add up to this:
 * docs/engine.md, section 6 ("Seen by").
 */
export const COVERAGE_SEEN_S = 5;
/** The device model of a room (entity.py, MODEL_ROOM); the form offers only those. */
export const ROOM_MODEL = 'Room';
const DOMAIN = 'silly_walks';

const FADE_MS = 600;
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Card texts. Every language has the keys of `en`. */
export const TEXTS = {
  en: {
    no_floor: 'Choose a floor in the card settings.',
    version:
      'The card and the integration have different versions. Reload the browser. ' +
      'If that does not help, restart Home Assistant.',
    gone: 'The floor is not available. Trying again in 5 s.',
    error: 'No connection to the floor. Trying again in 5 s.',
    unauthorized: 'You may not see this floor.',
    legend_person: 'Person',
    legend_held: 'Not seen, still there',
    legend_occupied: 'Occupied place',
    legend_room_occupied: 'Occupied room',
    legend_unknown: 'Unknown: no sensor available, just started, or a new place',
    legend_sensor: 'Sensor and its direction',
    aria_floor: 'Plan of {floor}.',
    aria_nobody: 'Nobody seen.',
    aria_one: '1 person seen.',
    aria_many: '{count} people seen.',
    aria_rooms_occupied: 'Occupied rooms: {rooms}.',
    aria_no_room_occupied: 'No room occupied.',
    aria_rooms_unknown: 'Unknown rooms: {rooms}.',
    aria_occupied: 'Occupied: {places}.',
    aria_none_occupied: 'No place occupied.',
    aria_unknown: 'Unknown: {places}.',
    aria_floor_unknown: 'Whether somebody is on the floor is unknown.',
    room_gone: 'The room of this card no longer exists. Choose another one in the card settings.',
    room_elsewhere: 'The room of this card is not on this floor.',
    field_floor: 'Floor',
    field_room: 'Room',
    field_title: 'Title',
    field_view: 'First view',
    room_option_gone: 'Room no longer exists',
    form_unavailable: 'The form could not be loaded. Edit the card in the code editor.',
    views: 'Views',
    view_live: 'Live',
    view_heat_map: 'Heat map',
    view_coverage: 'Coverage',
    layer_stay: 'Stayed',
    layer_walk: 'Walked',
    walked_through: 'walked through',
    since: 'since {date}',
    moved_since:
      'A sensor was moved since {date}. Part of this picture is from its old position. ' +
      "The floor's button Delete heat map starts it again.",
    moved:
      'A sensor was moved. Part of this picture is from its old position. ' +
      "The floor's button Delete heat map starts it again.",
    coverage_1: 'Seen by 1 sensor',
    coverage_2: 'by 2',
    coverage_3: 'by 3 or more',
    coverage_sensor: 'Seen by {sensor}',
    coverage_hint: 'Tap a sensor to see only what it sees.',
    coverage_rooms:
      'The part of the drawn area where somebody has been seen so far. ' +
      'Nobody walks on furniture, so it stays below 100 %.',
    coverage_room: '{room}: {percent} % so far seen',
    coverage_room_sensor: '{sensor} {percent} %',
    coverage_no_sensor: '{room}: No sensor sees this room.',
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
    version:
      'Karte und Integration haben verschiedene Versionen. Lade den Browser neu. ' +
      'Hilft das nicht, starte Home Assistant neu.',
    gone: 'Das Stockwerk ist nicht erreichbar. Neuer Versuch in 5 s.',
    error: 'Keine Verbindung zum Stockwerk. Neuer Versuch in 5 s.',
    unauthorized: 'Du darfst dieses Stockwerk nicht sehen.',
    legend_person: 'Person',
    legend_held: 'Nicht gesehen, noch da',
    legend_occupied: 'Belegter Ort',
    legend_room_occupied: 'Belegter Raum',
    legend_unknown: 'Unbekannt: kein Sensor verfügbar, gerade gestartet oder ein neuer Ort',
    legend_sensor: 'Sensor und seine Richtung',
    aria_floor: 'Plan von {floor}.',
    aria_nobody: 'Niemand gesehen.',
    aria_one: '1 Person gesehen.',
    aria_many: '{count} Personen gesehen.',
    aria_rooms_occupied: 'Belegte Räume: {rooms}.',
    aria_no_room_occupied: 'Kein Raum belegt.',
    aria_rooms_unknown: 'Unbekannte Räume: {rooms}.',
    aria_occupied: 'Belegt: {places}.',
    aria_none_occupied: 'Kein Ort belegt.',
    aria_unknown: 'Unbekannt: {places}.',
    aria_floor_unknown: 'Ob jemand auf dem Stockwerk ist, ist unbekannt.',
    room_gone:
      'Den Raum dieser Karte gibt es nicht mehr. Wähle in den Karten-Einstellungen einen anderen.',
    room_elsewhere: 'Der Raum dieser Karte liegt nicht auf diesem Stockwerk.',
    field_floor: 'Stockwerk',
    field_room: 'Raum',
    field_title: 'Titel',
    field_view: 'Erste Ansicht',
    room_option_gone: 'Raum gibt es nicht mehr',
    form_unavailable: 'Das Formular konnte nicht geladen werden. Bearbeite die Karte im Code-Editor.',
    views: 'Ansichten',
    view_live: 'Live',
    view_heat_map: 'Heatmap',
    view_coverage: 'Abdeckung',
    layer_stay: 'Aufenthalt',
    layer_walk: 'Durchgang',
    walked_through: 'durchgegangen',
    since: 'seit {date}',
    // The button's name as in translations/de.json.
    moved_since:
      'Seit {date} wurde ein Sensor verschoben. Ein Teil dieses Bildes stammt von seiner ' +
      'alten Position. Der Knopf «Heatmap löschen» des Geschosses beginnt neu.',
    moved:
      'Ein Sensor wurde verschoben. Ein Teil dieses Bildes stammt von seiner alten ' +
      'Position. Der Knopf «Heatmap löschen» des Geschosses beginnt neu.',
    coverage_1: 'Von 1 Sensor gesehen',
    coverage_2: 'von 2',
    coverage_3: 'von 3 oder mehr',
    coverage_sensor: 'Von {sensor} gesehen',
    coverage_hint: 'Tippe auf einen Sensor, um nur zu sehen, was er sieht.',
    coverage_rooms:
      'Der Teil der gezeichneten Fläche, auf dem bisher jemand gesehen wurde. ' +
      'Auf Möbeln geht niemand, darum bleibt er unter 100 %.',
    coverage_room: '{room}: {percent} % bisher gesehen',
    coverage_room_sensor: '{sensor} {percent} %',
    coverage_no_sensor: '{room}: Kein Sensor sieht diesen Raum.',
    heat_off: 'Die Heatmap ist aus: Schalte sie beim Stockwerk unter Neu konfigurieren ein.',
    heat_empty: 'Es wurde noch nichts gesammelt.',
    heat_error: 'Die Heatmap konnte nicht geladen werden.',
    duration_s: '{n} s',
    duration_min: '{n} min',
    duration_h: '{n} h',
    duration_d: '{n} T',
    aria_longest: 'Längster Aufenthalt: {place}, {duration}.',
    aria_longest_outside: 'Längster Aufenthalt ausserhalb aller Orte: {duration}.',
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
 * Radius of the dashed circle of a held place, in SVG units: it must stay
 * visible in a small box, so never below one font size.
 */
export function heldRadius(rect, size) {
  return Math.max(Math.min(rect.width, rect.height) * 0.3, size);
}

// --- Names on the plan ----------------------------------------------------
// Where the names of rooms and places go (issue #112). All in font sizes.
/** From a box's left or right edge to its name inside. */
const NAME_PAD = 0.4;
/** From a box's top to the baseline of its name inside, and of the floor's "?". */
const NAME_TOP = 1.2;
/** Above and below the baseline, a text with its outline. */
const NAME_ASCENT = 0.95;
const NAME_DESCENT = 0.25;
/** Half the outline's width (label(): 0.3) on either side of a text. */
const NAME_STROKE = 0.15;
/** Between a box and a name above or below it. */
const NAME_GAP = 0.15;
/** A cut name keeps at least this many letters. */
const NAME_MIN = 3;

/**
 * A text's width without a canvas, on the safe side: a little wider per
 * letter than common sans-serif fonts draw it, so a name estimated to fit does.
 */
export function estimateWidth(text, size) {
  let em = 0;
  for (const ch of Array.from(String(text ?? ''))) {
    if (ch.codePointAt(0) >= 0x2e80) em += 1;
    else if (/[\s.,:;'|!iljtfrI]/.test(ch)) em += 0.4;
    else if (/[mwMW@…]/.test(ch)) em += 1;
    else if (ch !== ch.toLowerCase()) em += 0.75;
    else em += 0.62;
  }
  return em * size;
}

/**
 * A name, then shorter and shorter with "…", down to NAME_MIN letters. One
 * letter less is no cut: "…" is as wide, "Hal…" says less than "Hall".
 */
export function nameCuts(name) {
  const chars = Array.from(String(name ?? ''));
  const cuts = [chars.join('')];
  for (let n = chars.length - 2; n >= NAME_MIN; n -= 1) {
    const head = chars.slice(0, n).join('').trimEnd();
    if (Array.from(head).length >= NAME_MIN) cuts.push(`${head}…`);
  }
  return cuts;
}

/** The box a text of `width` with its outline covers, starting at x on `baseline`. */
function textBox(x, baseline, width, size) {
  return {
    x: x - NAME_STROKE * size,
    y: baseline - NAME_ASCENT * size,
    width: width + 2 * NAME_STROKE * size,
    height: (NAME_ASCENT + NAME_DESCENT) * size,
  };
}

function overlaps(a, b) {
  return (
    a.x < b.x + b.width - EPS &&
    b.x < a.x + a.width - EPS &&
    a.y < b.y + b.height - EPS &&
    b.y < a.y + a.height - EPS
  );
}

function contains(outer, inner) {
  return (
    inner.x >= outer.x - EPS &&
    inner.y >= outer.y - EPS &&
    inner.x + inner.width <= outer.x + outer.width + EPS &&
    inner.y + inner.height <= outer.y + outer.height + EPS
  );
}

function touchesCircle(rect, circle) {
  const dx = Math.max(rect.x - circle.x, 0, circle.x - (rect.x + rect.width));
  const dy = Math.max(rect.y - circle.y, 0, circle.y - (rect.y + rect.height));
  return Math.hypot(dx, dy) < circle.r;
}

/**
 * Where every name on the plan goes, in SVG coordinates: `{ rooms, places }`,
 * Maps from id to `{ text, x, y, box, where }`. `text` is what is drawn (the
 * name, or cut with "…"), `x`/`y` the start of its baseline, `box` what it
 * covers together with a count or "?" after it, `where` one of `inside`,
 * `above`, `below`, `corner` or `fallback`. `measure(text)` is a text's width
 * at font size `size`. Computed once per layout: a state never moves a name,
 * because the room for a count or "?" is kept from the start.
 *
 * 1. A place's full name at the top left inside its box, clear of the held
 *    circle and the dot in its middle.
 * 2. A room's name in the first free corner of its boxes, top left first.
 * 3. The other place names inside, above or below their box; the spot that
 *    shows most of the name wins, cut with "…" when it must be.
 * 4. Nothing free: a room's name at its top left, a place's above its box,
 *    cut to the box.
 * Free means clear of other places' boxes, of names already placed and of
 * sensors, and within the plan (a room's name: within the room).
 */
export function labelLayout(layout, view, size, measure = (text) => estimateWidth(text, size)) {
  const s = size;
  // A count or "?" follows the name in the same text: room for it from the start.
  const reserve = NAME_PAD * s + Math.max(measure('?'), measure('9'));
  const placeRects = new Map((layout?.places ?? []).map((p) => [p.id, boxToSvg(p.box)]));
  const dots = (layout?.sensors ?? []).map((sensor) => ({
    ...toSvg(sensor.x, sensor.y),
    r: s * 0.45,
  }));
  // The "?" of an unknown floor in its top right corner.
  const whole = layout?.floor?.box ? boxToSvg(layout.floor.box) : view;
  const markWidth = measure('?');
  const taken = [
    textBox(whole.x + whole.width - NAME_PAD * s - markWidth, whole.y + NAME_TOP * s, markWidth, s),
  ];
  const rooms = new Map();
  const places = new Map();

  const make = (text, x, baseline, where) => {
    const width = measure(text) + reserve;
    return { text, x: round(x), y: round(baseline), where, box: textBox(x, baseline, width, s) };
  };
  const free = (spot, own, within = null) =>
    contains(view, spot.box) &&
    (!within || within.some((box) => contains(box, spot.box))) &&
    ![...placeRects].some(([id, rect]) => id !== own && overlaps(rect, spot.box)) &&
    !taken.some((box) => overlaps(box, spot.box)) &&
    !dots.some((dot) => touchesCircle(spot.box, dot));
  const choose = (texts, spots, ok) => {
    for (const text of texts) {
      for (const spot of spots) {
        const found = spot(text);
        if (found && ok(found)) return found;
      }
    }
    return null;
  };
  // The longest cut that fits `width` with the room for a count, else the shortest.
  const fitting = (name, width) => {
    const cuts = nameCuts(name);
    return cuts.find((text) => measure(text) + reserve <= width + EPS) ?? cuts.at(-1);
  };

  const inside = (rect) => (text) => {
    const spot = make(text, rect.x + NAME_PAD * s, rect.y + NAME_TOP * s, 'inside');
    const middle = {
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
      // The circle's stroke, a little more than 2px at MIN_WIDTH_PX.
      r: heldRadius(rect, s) + 0.1 * s,
    };
    return contains(rect, spot.box) && !touchesCircle(spot.box, middle) ? spot : null;
  };
  const outside = (rect, where, align = 0) => (text) => {
    const width = measure(text) + reserve;
    const baseline =
      where === 'above'
        ? rect.y - (NAME_GAP + NAME_DESCENT) * s
        : rect.y + rect.height + (NAME_GAP + NAME_ASCENT) * s;
    // Starts with its box (0), in the middle of it (0.5) or ends with it (1);
    // at the plan's edge it moves in.
    const right = view.x + view.width - NAME_STROKE * s - width;
    const from = rect.x + (rect.width - width) * align;
    const x = Math.max(view.x + NAME_STROKE * s, Math.min(from, right));
    return make(text, x, baseline, where);
  };
  const corner = (box, right, bottom) => (text) => {
    const width = measure(text) + reserve;
    const x = right ? box.x + box.width - NAME_PAD * s - width : box.x + NAME_PAD * s;
    const baseline = bottom
      ? box.y + box.height - (NAME_TOP - NAME_ASCENT + NAME_DESCENT) * s
      : box.y + NAME_TOP * s;
    return make(text, x, baseline, 'corner');
  };
  const put = (map, id, spot) => {
    map.set(id, spot);
    taken.push(spot.box);
  };

  const rest = [];
  for (const place of layout?.places ?? []) {
    const rect = placeRects.get(place.id);
    const spot = choose([String(place.name ?? '')], [inside(rect)], (f) => free(f, place.id));
    if (spot) put(places, place.id, spot);
    else rest.push(place);
  }

  for (const room of layout?.rooms ?? []) {
    const boxes = (room.boxes ?? []).map(boxToSvg);
    if (!boxes.length) continue;
    const spots = boxes.flatMap((box) => [
      corner(box, false, false),
      corner(box, true, false),
      corner(box, false, true),
      corner(box, true, true),
    ]);
    let spot = choose(nameCuts(room.name), spots, (f) => free(f, null, boxes));
    if (!spot) {
      const first = boxes[0];
      spot = corner(first, false, false)(fitting(room.name, first.width - 2 * NAME_PAD * s));
      spot.where = 'fallback';
    }
    put(rooms, room.id, spot);
  }

  for (const place of rest) {
    const rect = placeRects.get(place.id);
    const spots = [
      inside(rect),
      ...['above', 'below'].flatMap((where) => [0, 0.5, 1].map((align) => outside(rect, where, align))),
    ];
    let spot = choose(nameCuts(place.name), spots, (f) => free(f, place.id));
    if (!spot) {
      // Cut to the box; above it, or below when only there no name lies.
      const text = fitting(place.name, rect.width);
      const above = outside(rect, 'above')(text);
      const below = outside(rect, 'below')(text);
      const clear = (f) => contains(view, f.box) && !taken.some((box) => overlaps(box, f.box));
      spot = clear(above) || !clear(below) ? above : below;
      spot.where = 'fallback';
    }
    put(places, place.id, spot);
  }
  return { rooms, places };
}

/**
 * The outline of a room made of boxes, as segments `[x1, y1, x2, y2]` on the
 * plan: every box edge without the parts where another box of the room lies
 * on its outer side, so two boxes that touch show no line between them.
 */
export function roomOutline(boxes) {
  const norm = (boxes ?? []).map((b) => ({
    x0: Math.min(b.x_from, b.x_to),
    x1: Math.max(b.x_from, b.x_to),
    y0: Math.min(b.y_from, b.y_to),
    y1: Math.max(b.y_from, b.y_to),
  }));
  const segments = [];
  norm.forEach((box, index) => {
    const others = norm.filter((_, i) => i !== index);
    // [fixed coordinate, from, to, horizontal, outward direction]
    const edges = [
      [box.y1, box.x0, box.x1, true, 1],
      [box.y0, box.x0, box.x1, true, -1],
      [box.x0, box.y0, box.y1, false, -1],
      [box.x1, box.y0, box.y1, false, 1],
    ];
    for (const [at, from, to, horizontal, out] of edges) {
      // Other boxes that hold the strip just outside this edge.
      const cuts = others
        .filter((o) => {
          const [lo, hi] = horizontal ? [o.y0, o.y1] : [o.x0, o.x1];
          return out > 0 ? lo <= at + EPS && hi > at + EPS : lo < at - EPS && hi >= at - EPS;
        })
        .map((o) => (horizontal ? [o.x0, o.x1] : [o.y0, o.y1]))
        .sort((a, b) => a[0] - b[0]);
      let start = from;
      const keep = [];
      for (const [lo, hi] of cuts) {
        if (lo > start + EPS) keep.push([start, Math.min(lo, to)]);
        start = Math.max(start, hi);
        if (start >= to - EPS) break;
      }
      if (start < to - EPS) keep.push([start, to]);
      for (const [a, b] of keep) {
        if (b - a <= EPS) continue;
        segments.push(horizontal ? [a, at, b, at] : [at, a, at, b]);
      }
    }
  });
  return segments;
}

/**
 * The boxes of a room as one SVG path of rectangles, all drawn the same way
 * round: filled as one shape, the boxes show no seam and no darker overlap.
 */
export function boxesPath(boxes) {
  return (boxes ?? [])
    .map((box) => {
      const r = boxToSvg(box);
      return `M${r.x} ${r.y}h${r.width}v${r.height}h${-r.width}Z`;
    })
    .join('');
}

/** The segments of roomOutline as an SVG path in SVG coordinates. */
export function outlinePath(segments) {
  return segments
    .map(([x1, y1, x2, y2]) => {
      const a = toSvg(x1, y1);
      const b = toSvg(x2, y2);
      return `M${a.x} ${a.y}L${b.x} ${b.y}`;
    })
    .join('');
}

/**
 * A sensor's fan, pointing along +x from the sensor: FAN_M long and FAN_DEG
 * wide. sensorTransform turns it into the heading.
 */
export function fanPath(length = FAN_M, degrees = FAN_DEG) {
  const half = ((degrees / 2) * Math.PI) / 180;
  const x = round(length * Math.cos(half));
  const y = round(length * Math.sin(half));
  return `M0 0L${x} ${-y}A${length} ${length} 0 0 1 ${x} ${y}Z`;
}

function round(value) {
  return Math.round(value * 1e4) / 1e4;
}

/**
 * The SVG transform of a sensor's fan, drawn pointing along +x. `heading`
 * is counter-clockwise on the plan (docs/engine.md, section 1), so it turns
 * the other way in SVG, where y points down.
 */
export function sensorTransform(sensor) {
  const p = toSvg(sensor.x, sensor.y);
  const heading = Number(sensor.heading) || 0;
  return `translate(${p.x} ${p.y}) rotate(${heading === 0 ? 0 : -heading})`;
}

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
  schema.push(
    { name: 'title', selector: { text: {} } },
    {
      name: 'view',
      selector: {
        select: {
          mode: 'dropdown',
          options: VIEWS.map((view) => ({ value: view, label: texts[`view_${view}`] })),
        },
      },
    },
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

/** The sensors of the layout that are in a room's `sensors`, in the layout's order. */
function sensorsOfRoom(layout, room) {
  const ids = new Set(room?.sensors ?? []);
  return (layout?.sensors ?? []).filter((sensor) => ids.has(sensor.id));
}

/** How many cells of `cellM` a coverage block of `blockM` is wide. */
const blockFactor = (cellM, blockM = COVERAGE_BLOCK_M) =>
  Math.max(1, Math.round(blockM / cellM));

/**
 * A heat map answer with only the cells whose middle lies in the room: the
 * legend's longest stay is then the room's. The coverage keeps every block
 * that reaches into the room whole: its seconds beyond the wall decide with
 * the others whether it was seen, so the room has the floor card's numbers.
 */
export function roomHeat(heat, room) {
  if (!heat?.enabled) return heat;
  const c = heat.cell_m ?? CELL_M;
  const inRoom = ([ix, iy]) =>
    (room?.boxes ?? []).some((box) => inBox(box, (ix + 0.5) * c, (iy + 0.5) * c));
  const factor = blockFactor(c);
  const blockOf = ([ix, iy]) => `${Math.floor(ix / factor)},${Math.floor(iy / factor)}`;
  const blocks = new Set(roomCells(room, c).map(blockOf));
  const coverage = {};
  for (const [id, cells] of Object.entries(heat.coverage ?? {})) {
    coverage[id] = cells.filter((cell) => blocks.has(blockOf(cell)));
  }
  return { ...heat, cells: (heat.cells ?? []).filter(inRoom), coverage };
}

// --- People and places ----------------------------------------------------

/**
 * Merge one state message into the known people. Sensors skip a second now
 * and then; a person missing from the message keeps its dot (and its last
 * position and room) for up to `hold` ms, so dots do not blink. `room` is the
 * room the engine counts the person in, null outside every room.
 */
export function trackPeople(known, people, now, hold = HOLD_MS) {
  const next = new Map();
  for (const person of people ?? []) {
    const id = String(person.id);
    const room = person.room ?? null;
    next.set(id, { id, x: person.x, y: person.y, room, seen: now, missing: false });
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
 * Whether a place of the state message is unknown: `occupied` is null while no
 * sensor that covers it is available, or just after a start (ADR-0004).
 * Without a state nothing is known yet, and nothing is drawn as unknown either.
 */
export function isUnknown(state, placeId) {
  const place = state?.places?.[placeId];
  return place !== undefined && place !== null && place.occupied === null;
}

/** Whether a room of the state message is occupied. */
export function isRoomOccupied(state, roomId) {
  return state?.rooms?.[roomId]?.occupied === true;
}

/**
 * Whether a room of the state message is unknown (ADR-0008). A floor without
 * rooms sends `rooms: {}` and has no unknown room.
 */
export function isRoomUnknown(state, roomId) {
  const room = state?.rooms?.[roomId];
  return room !== undefined && room !== null && room.occupied === null;
}

/** Whether the floor of the state message is unknown. */
export function floorUnknown(state) {
  return state?.floor !== undefined && state?.floor !== null && state.floor.occupied === null;
}

/**
 * Ids of the places that are occupied with nobody in their box: held by the
 * engine, "not seen, still there". `people` are all of the floor, not only
 * those drawn: a place may reach into the next room.
 */
export function heldPlaces(layout, state, people) {
  const dots = [...(people ?? [])];
  return (layout?.places ?? [])
    .filter((place) => isOccupied(state, place.id))
    .filter((place) => !dots.some((p) => inBox(place.box, p.x, p.y)))
    .map((place) => place.id);
}

/**
 * The SVG's label: the floor, how many people, which rooms and then which
 * places are occupied or unknown.
 */
export function ariaText(texts, layout, state, people) {
  const count = [...(people ?? [])].length;
  const occupied = (layout?.places ?? [])
    .filter((place) => isOccupied(state, place.id))
    .map((place) => place.name);
  const parts = [format(texts.aria_floor, { floor: layout?.floor?.name ?? '' })];
  if (count === 0) parts.push(texts.aria_nobody);
  else if (count === 1) parts.push(texts.aria_one);
  else parts.push(format(texts.aria_many, { count }));
  const rooms = layout?.rooms ?? [];
  // Rooms are spoken of once a state says how they are; a floor without rooms
  // does not speak of them.
  if (rooms.length && state) {
    const full = rooms.filter((room) => isRoomOccupied(state, room.id)).map((room) => room.name);
    parts.push(
      full.length
        ? format(texts.aria_rooms_occupied, { rooms: full.join(', ') })
        : texts.aria_no_room_occupied,
    );
    const open = rooms.filter((room) => isRoomUnknown(state, room.id)).map((room) => room.name);
    if (open.length) parts.push(format(texts.aria_rooms_unknown, { rooms: open.join(', ') }));
  }
  parts.push(
    occupied.length
      ? format(texts.aria_occupied, { places: occupied.join(', ') })
      : texts.aria_none_occupied,
  );
  const unknown = (layout?.places ?? [])
    .filter((place) => isUnknown(state, place.id))
    .map((place) => place.name);
  if (unknown.length) parts.push(format(texts.aria_unknown, { places: unknown.join(', ') }));
  if (floorUnknown(state)) parts.push(texts.aria_floor_unknown);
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

/** Whether Home Assistant shows a dark theme; false when it does not say. */
export function isDarkTheme(hass) {
  return hass?.themes?.darkMode === true;
}

/** The three blues from least to most for the theme. */
export function blueRamp(dark) {
  return dark ? BLUE_RAMP_DARK : BLUE_RAMP;
}

/** The blue at `t` from 0 (least) to 1 (most) on `ramp`. */
export function blueAt(t, ramp = BLUE_RAMP) {
  const clamped = Math.min(1, Math.max(0, t));
  const [from, to, u] =
    clamped <= 0.5
      ? [ramp[0], ramp[1], clamped * 2]
      : [ramp[1], ramp[2], (clamped - 0.5) * 2];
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
export function heatMapPixels(cells, bounds, layers = { stay: true, walk: true }, ramp = BLUE_RAMP) {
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
      put(data, offset, blueAt(t, ramp), 255);
    } else if (walks) {
      put(data, offset, ORANGE, Math.round(255 * Math.min(1, walked / walkFull)));
    }
  }
  return { width: bounds.width, height: bounds.height, data };
}

/**
 * What the sensors see as RGBA pixels, in the three steps of `ramp`: one
 * sensor, two, three or more. With `sensor`, only its cells, in the middle one.
 */
export function coveragePixels(coverage, bounds, sensor = null, ramp = BLUE_RAMP) {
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
    put(data, offset, sensor !== null ? ramp[1] : ramp[Math.min(count, 3) - 1], 255);
  }
  return { width: bounds.width, height: bounds.height, data };
}

/**
 * The coverage in blocks of `blockM` (a whole number of cells): a sensor sees
 * a block once the seconds of its cells `[ix, iy, seconds]` add up to
 * COVERAGE_SEEN_S. Returns the block size it used and the blocks per sensor,
 * each once.
 */
export function coverageBlocks(coverage, cellM = CELL_M, blockM = COVERAGE_BLOCK_M) {
  const factor = blockFactor(cellM, blockM);
  const blocks = {};
  for (const [id, cells] of Object.entries(coverage ?? {})) {
    const sums = new Map();
    for (const [ix, iy, seconds] of cells ?? []) {
      const bx = Math.floor(ix / factor);
      const by = Math.floor(iy / factor);
      const key = `${bx},${by}`;
      const block = sums.get(key) ?? { at: [bx, by], n: 0 };
      block.n += seconds;
      sums.set(key, block);
    }
    blocks[id] = [...sums.values()].filter((b) => b.n >= COVERAGE_SEEN_S).map((b) => b.at);
  }
  return { cellM: factor * cellM, coverage: blocks };
}

/** The cells `[ix, iy]` of `cellM` whose middle lies in one of the room's boxes, each once. */
export function roomCells(room, cellM = CELL_M) {
  const cells = new Map();
  for (const box of room?.boxes ?? []) {
    const ixFrom = Math.floor(Math.min(box.x_from, box.x_to) / cellM);
    const ixTo = Math.ceil(Math.max(box.x_from, box.x_to) / cellM);
    const iyFrom = Math.floor(Math.min(box.y_from, box.y_to) / cellM);
    const iyTo = Math.ceil(Math.max(box.y_from, box.y_to) / cellM);
    for (let ix = ixFrom; ix <= ixTo; ix += 1) {
      for (let iy = iyFrom; iy <= iyTo; iy += 1) {
        if (inBox(box, (ix + 0.5) * cellM, (iy + 0.5) * cellM)) cells.set(`${ix},${iy}`, [ix, iy]);
      }
    }
  }
  return [...cells.values()];
}

/**
 * How much of a room the sensors `sensorIds` have seen, as shares from 0 to
 * 1: `all` for all of them together, `sensors` per id. A cell of the room
 * counts as seen when it lies in a block coverageBlocks gives for the sensor,
 * so the number and the coverage picture agree.
 */
export function roomCoverage(coverage, cellM, room, sensorIds) {
  const c = cellM ?? CELL_M;
  const wanted = Object.fromEntries(sensorIds.map((id) => [id, coverage?.[id] ?? []]));
  const blocks = coverageBlocks(wanted, c);
  const factor = Math.round(blocks.cellM / c);
  const seen = sensorIds.map(
    (id) => new Set(blocks.coverage[id].map(([bx, by]) => `${bx},${by}`)),
  );
  const counts = sensorIds.map(() => 0);
  let any = 0;
  const cells = roomCells(room, c);
  for (const [ix, iy] of cells) {
    const key = `${Math.floor(ix / factor)},${Math.floor(iy / factor)}`;
    let hit = false;
    seen.forEach((set, i) => {
      if (set.has(key)) {
        counts[i] += 1;
        hit = true;
      }
    });
    if (hit) any += 1;
  }
  const share = (n) => (cells.length ? n / cells.length : 0);
  return {
    all: share(any),
    sensors: Object.fromEntries(sensorIds.map((id, i) => [id, share(counts[i])])),
  };
}

/**
 * A share as whole per cent, rounded down: 100 only when everything was
 * seen, and at least 1 when anything was.
 */
export function coveragePercent(share) {
  if (!(share > 0)) return 0;
  // 0.29 * 100 is 28.999999999999996 in floating point.
  return Math.max(1, Math.floor(share * 100 + EPS));
}

/**
 * The coverage of each room, in the order of `rooms`: `{ room, all, sensors }`
 * with `sensors` as `[{ sensor, share }]` in the order of the layout. A room
 * lists the sensors in its `sensors`, the ones the engine lets see it, also
 * one that saw nothing yet. What another sensor saw in the room is left out:
 * the engine does not count it there.
 */
export function coverageByRoom(layout, rooms, coverage, cellM = CELL_M) {
  return (rooms ?? []).map((room) => {
    const sensors = sensorsOfRoom(layout, room);
    const result = roomCoverage(coverage, cellM, room, sensors.map((s) => s.id));
    const listed = sensors.map((s) => ({ sensor: s, share: result.sensors[s.id] }));
    return { room, all: result.all, sensors: listed };
  });
}

/** A duration in the largest unit that fits: "45 s", "12 min", "3 h", "2 d". */
export function durationText(texts, seconds) {
  // Rounded in the unit; a value that rounds up to the next unit takes it.
  if (seconds < 59.5) return format(texts.duration_s, { n: Math.round(seconds) });
  if (seconds < 59.5 * 60) return format(texts.duration_min, { n: Math.round(seconds / 60) });
  if (seconds < 23.5 * 3600) return format(texts.duration_h, { n: Math.round(seconds / 3600) });
  return format(texts.duration_d, { n: Math.round(seconds / 86400) });
}

/** "2 January 2027" for the local date `since` (YYYY-MM-DD), '' without one. */
function dateText(since, language) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(since ?? ''));
  if (!match) return '';
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const options = { day: 'numeric', month: 'long', year: 'numeric' };
  try {
    return new Intl.DateTimeFormat(language, options).format(date);
  } catch {
    return new Intl.DateTimeFormat('en', options).format(date);
  }
}

/** "since 2 January 2027" for the local date `since` (YYYY-MM-DD). */
export function sinceText(texts, since, language = 'en') {
  const text = dateText(since, language);
  return text ? format(texts.since, { date: text }) : '';
}

/**
 * That a sensor was moved since the map started (ADR-0007, amendment of
 * 2027-01-01), '' when none was. Only an exact `true` counts.
 */
export function movedText(texts, heat, language = 'en') {
  if (heat?.moved !== true) return '';
  const text = dateText(heat.since, language);
  return text ? format(texts.moved_since, { date: text }) : texts.moved;
}

/** Whether there is nothing to draw in a view of a heat map answer. */
export function heatIsEmpty(heat, view) {
  if (view === 'coverage') {
    // The blocks the picture draws: single seconds are nothing collected yet.
    const blocks = coverageBlocks(heat?.coverage, heat?.cell_m ?? CELL_M);
    return !Object.values(blocks.coverage).some((cells) => cells.length);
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
  .plan text {
    font-family: var(--ha-font-family-body, sans-serif);
    /* An outline in the card's colour keeps names readable on coloured cells. */
    paint-order: stroke; stroke-linejoin: round;
    stroke: var(--ha-card-background, var(--card-background-color, #fff));
  }
  .room path {
    fill: none; stroke: var(--divider-color, #e0e0e0);
    stroke-width: 2px; vector-effect: non-scaling-stroke; stroke-linecap: square;
  }
  .room text { fill: var(--secondary-text-color, #727272); }
  /* Much lighter than an occupied place: the room is the background. */
  .room-fill { fill: transparent; stroke: none; }
  .room-fill.occupied { fill: var(--success-color, #43a047); fill-opacity: 0.1; }
  .room-fill.unknown { fill: url(#sw-hatch); }
  .legend .room-fill.occupied { stroke: var(--divider-color, #e0e0e0); stroke-width: 1px; }
  .place rect {
    fill: transparent; stroke: var(--primary-text-color, #212121);
    stroke-width: 1px; vector-effect: non-scaling-stroke;
  }
  .place.occupied rect { fill: var(--success-color, #43a047); fill-opacity: 0.35; }
  .place.unknown rect, .floor-unknown { fill: url(#sw-hatch); }
  .legend .place.unknown rect { fill: url(#sw-hatch-legend); }
  .hatch line {
    stroke: var(--secondary-text-color, #727272); stroke-opacity: 0.6;
    stroke-width: 1.5px; vector-effect: non-scaling-stroke;
  }
  .floor-unknown { pointer-events: none; }
  .place text { fill: var(--primary-text-color, #212121); }
  .floor-mark { fill: var(--secondary-text-color, #727272); text-anchor: end; font-weight: bold; }
  .sensor .dot { fill: var(--secondary-text-color, #727272); }
  .sensor .fan { fill: url(#sw-fan); }
  .legend .sensor .fan { fill: var(--secondary-text-color, #727272); fill-opacity: 0.25; }
  .fan-stop { stop-color: var(--secondary-text-color, #727272); }
  .sensor.offline .dot {
    fill: var(--ha-card-background, var(--card-background-color, #fff));
    stroke: var(--secondary-text-color, #727272); stroke-dasharray: 2 2;
    stroke-width: 1.5px; vector-effect: non-scaling-stroke;
  }
  .sensor.offline .fan { display: none; }
  .sensor .tap { fill: transparent; pointer-events: all; }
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
  .legend .ramp { display: inline-block; width: 64px; height: 10px; border-radius: 2px; }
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
  .plan.quiet .room .mark, .plan.quiet .room-fills { display: none; }
  .plan.quiet .place.occupied rect, .plan.quiet .place.unknown rect { fill: transparent; }
  .plan.quiet .floor-unknown, .plan.quiet .floor-mark { display: none; }
  .plan.coverage .sensor { cursor: pointer; }
  .plan.coverage .sensor.dimmed { opacity: 0.35; }
  .room-coverage { margin-top: 8px; color: var(--secondary-text-color, #727272); font-size: 0.9em; }
  .room-coverage p { margin: 0 0 4px; }
  .room-coverage ul { margin: 0; padding-left: 20px; }
  .room-coverage > ul { padding-left: 0; list-style: none; }
  .room-coverage > ul > li > span { color: var(--primary-text-color, #212121); }
  .note, .moved { margin-top: 8px; }
  .note:empty { display: none; }
`;

function rgb(colour) {
  return `rgb(${colour.join(', ')})`;
}

/** The legend's ramp of the stay, from least to most. */
export function rampGradient(ramp) {
  return `linear-gradient(to right, ${ramp.map(rgb).join(', ')})`;
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

function label(text, x, y, size) {
  // The outline's width in metres, like the font: CSS gives it its colour.
  const node = svg('text', { x, y, 'font-size': size, 'stroke-width': round(size * 0.3) });
  // textContent, never innerHTML: names are not trusted markup.
  node.textContent = text;
  return node;
}

/** A tooltip with the full name: what is drawn may be cut with "…". */
function titled(text) {
  const node = svg('title');
  node.textContent = String(text ?? '');
  return node;
}

/** Grey diagonal lines `gap` apart: the fill of what is unknown. */
function hatchPattern(id, gap) {
  const pattern = svg('pattern', {
    id,
    class: 'hatch',
    patternUnits: 'userSpaceOnUse',
    width: round(gap),
    height: round(gap),
    patternTransform: 'rotate(45)',
  });
  pattern.appendChild(svg('line', { x1: 0, y1: 0, x2: 0, y2: round(gap) }));
  return pattern;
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

  /**
   * Our own form around Home Assistant's `<ha-form>`: unlike `getConfigForm`
   * it gets `hass`, so the room field can follow the chosen floor.
   */
  static getConfigElement() {
    return document.createElement(EDITOR_TAG);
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
    // The layout drawn: the floor's, or one room's (roomLayout).
    this._shown = null;
    this._roomKey = '';
    // Swapped in tests; Date.now follows vitest's fake timers anyway.
    this._now = () => Date.now();
  }

  setConfig(config) {
    const next = validateConfig(config);
    const changed = this._config?.floor !== next.floor;
    // The editor calls setConfig on every key; only a new `view` moves the
    // user away from the view they chose with the buttons.
    const viewChanged = !this._config || this._config.view !== next.view;
    // A chosen sensor may not be in the other room.
    if ((this._config?.room || null) !== (next.room || null)) this._sensor = null;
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
  // here depends on a state: render once, and again only when the user's
  // language, the card's room device or light and dark theme change; the
  // subscription does the rest.
  set hass(hass) {
    const first = !this._hass;
    const language = languageOf(hass);
    const relabel =
      !first &&
      (language !== languageOf(this._hass) ||
        this._roomKeyOf(hass) !== this._roomKey ||
        isDarkTheme(hass) !== isDarkTheme(this._hass));
    this._hass = hass;
    if (first) {
      this._render();
      this._start();
      this._syncHeat();
    } else if (relabel) {
      this._render();
    }
  }

  /** What the card's room option resolves to, or null without the option. */
  _room(hass = this._hass) {
    if (!this._config?.room) return null;
    return roomOfDevice(hass, this._config.room, this._config.floor);
  }

  _roomKeyOf(hass) {
    const room = this._room(hass);
    return room ? `${room.id ?? ''}|${room.problem ?? ''}` : '';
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
    this._clearState();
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
      // Another version pauses the heat map; the right one brings it back.
      this._syncHeat();
    } else if (message?.type === 'state') {
      if (this._otherVersion()) return;
      this._applyState(message);
    } else if (message?.type === 'gone') {
      this._fail('gone');
    }
  }

  // --- Heat map -----------------------------------------------------------
  // Asked for when the heat map or coverage view opens and every
  // HEAT_REFRESH_MS while one of them stays open. The live subscription goes
  // on beside it: it brings the layout.

  /**
   * Whether the layout comes from an integration of another version, for
   * example on a page that stayed open during an update (ADR-0007, amendment
   * of 2027-01-01). The card then draws none of its messages.
   */
  _otherVersion() {
    return this._layout !== null && this._layout.version !== CARD_VERSION;
  }

  _heatWanted() {
    return (
      this._connected &&
      this._view !== 'live' &&
      !this._otherVersion() &&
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
    const focus = root.activeElement?.dataset?.focus;
    // ha-card and the view buttons are built once and stay: a button pressed
    // with the keyboard keeps its focus. Only what is below them is rebuilt.
    if (!this._card) {
      const style = document.createElement('style');
      style.textContent = STYLE;
      this._card = document.createElement('ha-card');
      this._content = document.createElement('div');
      this._content.className = 'card-content';
      this._body = document.createElement('div');
      this._body.className = 'body';
      this._bar = this._buildViews();
      this._content.appendChild(this._body);
      this._card.appendChild(this._content);
      root.replaceChildren(style, this._card);
    }
    const card = this._card;
    if (this._config.title) card.setAttribute('header', this._config.title);
    else card.removeAttribute('header');
    const body = this._body;
    body.replaceChildren();
    this._svg = null;
    this._dots = new Map();

    this._roomKey = this._roomKeyOf(this._hass);
    const room = this._room();
    this._shown = this._layout;
    let problem = !this._config.floor ? 'no_floor' : this._otherVersion() ? 'version' : room?.problem;
    if (!problem && room && this._layout) {
      this._shown = roomLayout(this._layout, room.id);
      if (!this._shown) problem = 'room_elsewhere';
    }
    if (problem) {
      this._bar.remove();
      body.textContent = texts[problem];
      this._statusNode = null;
      this._shown = null;
      return;
    }
    if (this._bar.parentNode !== this._content) this._content.prepend(this._bar);
    this._updateViews(texts);
    const heat = this._view === 'live' ? null : this._heatToShow();
    const shown = this._shown;
    if (shown) {
      body.appendChild(this._buildPlan(shown, heat));
      if (this._view === 'live') body.appendChild(this._buildLegend(texts));
      else if (heat) body.appendChild(this._buildHeatLegend(texts, heat));
      // Not in Coverage: the moved sensor's coverage starts again by itself.
      const moved =
        this._view === 'heat_map' && heat ? movedText(texts, heat, languageOf(this._hass)) : '';
      if (moved) {
        const node = document.createElement('div');
        node.className = 'moved';
        node.textContent = moved;
        body.appendChild(node);
      }
      if (this._view === 'coverage' && heat && shown.rooms?.length) {
        body.appendChild(this._buildRoomCoverage(texts, shown, heat));
      }
      this._heatAria =
        this._view === 'heat_map'
          ? heatAriaText(texts, shown, this._roomHeat())
          : coverageAriaText(texts, shown, this._sensor);
    }
    const note = document.createElement('div');
    note.className = 'note';
    note.textContent = this._view === 'live' ? '' : this._heatNote(texts);
    body.appendChild(note);
    this._statusNode = document.createElement('div');
    this._statusNode.className = 'status';
    body.appendChild(this._statusNode);
    this._setStatus(this._status);
    if (shown) this._draw();
    // A rebuilt control (a check box, a sensor) gets the focus back, once
    // ha-card has rendered what is new in it.
    if (focus && root.activeElement?.dataset?.focus !== focus) {
      const refocus = () => root.querySelector(`[data-focus="${focus}"]`)?.focus();
      refocus();
      Promise.resolve(card.updateComplete).then(refocus, () => {});
    }
  }

  /** The heat map answer when there is something to draw in this view. */
  _heatToShow() {
    const heat = this._roomHeat();
    if (!heat?.enabled || heatIsEmpty(heat, this._view)) return null;
    return heat;
  }

  /** The heat map answer, cut to the room when the card shows one. */
  _roomHeat() {
    return this._shown && this._config?.room
      ? roomHeat(this._heat, this._shown.rooms[0])
      : this._heat;
  }

  /** The sentence under the plan in the heat map and coverage views. */
  _heatNote(texts) {
    if (this._heatStatus) return texts[this._heatStatus];
    const heat = this._roomHeat();
    if (!heat) return '';
    if (!heat.enabled) return texts.heat_off;
    return heatIsEmpty(heat, this._view) ? texts.heat_empty : '';
  }

  _buildViews() {
    const bar = document.createElement('div');
    bar.className = 'views';
    bar.setAttribute('role', 'group');
    for (const view of VIEWS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.view = view;
      button.dataset.focus = `view-${view}`;
      button.addEventListener('click', () => this._setView(view));
      bar.appendChild(button);
    }
    return bar;
  }

  /** The view buttons' texts and which one is pressed. */
  _updateViews(texts) {
    this._bar.setAttribute('aria-label', texts.views);
    for (const button of this._bar.children) {
      const view = button.dataset.view;
      button.textContent = texts[`view_${view}`];
      button.setAttribute('aria-pressed', String(view === this._view));
    }
  }

  /** The cells as an SVG image, one pixel per cell; null without a canvas. */
  _buildHeatImage(view, heat) {
    const cellM = heat.cell_m ?? CELL_M;
    let bounds;
    let pixels;
    const ramp = blueRamp(isDarkTheme(this._hass));
    if (this._view === 'heat_map') {
      bounds = cellBounds(view, cellM);
      pixels = heatMapPixels(heat.cells, bounds, this._layers, ramp);
    } else {
      const blocks = coverageBlocks(heat.coverage, cellM);
      bounds = cellBounds(view, blocks.cellM);
      pixels = coveragePixels(blocks.coverage, bounds, this._sensor, ramp);
    }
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
    const blues = blueRamp(isDarkTheme(this._hass));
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
      ramp.style.background = rampGradient(blues);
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
    const chosen = (this._shown?.sensors ?? []).find((s) => s.id === this._sensor);
    if (chosen) {
      item(blues[1], format(texts.coverage_sensor, { sensor: chosen.name }));
    } else {
      item(blues[0], texts.coverage_1);
      item(blues[1], texts.coverage_2);
      item(blues[2], texts.coverage_3);
    }
    const hint = words(texts.coverage_hint);
    hint.className = 'row';
    legend.appendChild(hint);
    return legend;
  }

  /**
   * Below the coverage plan: how much of each room shown was seen so far, and
   * by which of the sensors in the room's `sensors`.
   */
  _buildRoomCoverage(texts, shown, heat) {
    const box = document.createElement('div');
    box.className = 'room-coverage';
    const intro = document.createElement('p');
    intro.textContent = texts.coverage_rooms;
    const list = document.createElement('ul');
    const rows = coverageByRoom(this._layout, shown.rooms, heat.coverage, heat.cell_m ?? CELL_M);
    for (const { room, all, sensors } of rows) {
      const item = document.createElement('li');
      item.dataset.room = room.id;
      const head = document.createElement('span');
      head.textContent = sensors.length
        ? format(texts.coverage_room, { room: room.name, percent: coveragePercent(all) })
        : format(texts.coverage_no_sensor, { room: room.name });
      item.appendChild(head);
      if (sensors.length) {
        const inner = document.createElement('ul');
        for (const { sensor, share } of sensors) {
          const line = document.createElement('li');
          line.dataset.sensor = sensor.id;
          line.textContent = format(texts.coverage_room_sensor, {
            sensor: sensor.name,
            percent: coveragePercent(share),
          });
          inner.appendChild(line);
        }
        item.appendChild(inner);
      }
      list.appendChild(item);
    }
    box.append(intro, list);
    return box;
  }

  /** The DOM of a layout, built once; a state only moves and recolours. */
  _buildPlan(layout, heat = null) {
    const view = viewBoxFor(layout);
    const size = fontSizeFor(view);
    const names = labelLayout(layout, view, size, this._measurer(size));
    const classes = ['plan'];
    if (this._view !== 'live') classes.push('quiet');
    if (this._view === 'coverage') classes.push('coverage');
    const plan = svg('svg', {
      class: classes.join(' '),
      role: 'img',
      viewBox: `${view.x} ${view.y} ${view.width} ${view.height}`,
      preserveAspectRatio: 'xMidYMid meet',
    });

    const defs = svg('defs');
    defs.appendChild(hatchPattern('sw-hatch', size * 0.5));
    const fan = svg('radialGradient', {
      id: 'sw-fan',
      gradientUnits: 'userSpaceOnUse',
      cx: 0,
      cy: 0,
      r: FAN_M,
    });
    fan.append(
      svg('stop', { class: 'fan-stop', offset: 0, 'stop-opacity': 0.3 }),
      svg('stop', { class: 'fan-stop', offset: 1, 'stop-opacity': 0 }),
    );
    defs.appendChild(fan);

    // Every fill lies below every outline: a neighbour's fill does not cover
    // the line between two rooms.
    this._rooms = new Map();
    const rooms = svg('g', { class: 'rooms' });
    const fills = svg('g', { class: 'room-fills' });
    rooms.appendChild(fills);
    for (const room of layout.rooms ?? []) {
      const fill = svg('path', { class: 'room-fill', d: boxesPath(room.boxes) });
      fills.appendChild(fill);
      const group = svg('g', { class: 'room' });
      group.append(titled(room.name), svg('path', { d: outlinePath(roomOutline(room.boxes)) }));
      const spot = names.rooms.get(room.id);
      let mark = null;
      if (spot) {
        const text = label('', spot.x, spot.y, size);
        const name = svg('tspan', { class: 'name' });
        name.textContent = spot.text;
        mark = svg('tspan', { class: 'mark', dx: size * 0.4 });
        text.append(name, mark);
        group.appendChild(text);
      }
      rooms.appendChild(group);
      this._rooms.set(room.id, { fill, mark });
    }

    // Unknown floor: hatched under everything else, and a "?" in its corner.
    const whole = layout.floor?.box ? boxToSvg(layout.floor.box) : view;
    this._floorUnknown = svg('rect', { class: 'floor-unknown', visibility: 'hidden' });
    setRect(this._floorUnknown, whole);
    this._floorMark = label('?', whole.x + whole.width - size * 0.4, whole.y + size * 1.2, size);
    this._floorMark.setAttribute('class', 'floor-mark');
    this._floorMark.setAttribute('visibility', 'hidden');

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
      // Name and count where labelLayout put them: clear of the held circle
      // and the dot in the middle, of other places and names.
      const spot = names.places.get(place.id);
      const text = label('', spot.x, spot.y, size);
      const name = svg('tspan', { class: 'name' });
      name.textContent = spot.text;
      const count = svg('tspan', { class: 'count', dx: size * 0.4 });
      text.append(name, count);
      group.append(titled(place.name), node, text);
      places.appendChild(group);
      const radius = heldRadius(rect, size);
      const circle = svg('circle', { class: 'held', cx, cy, r: radius, visibility: 'hidden' });
      held.appendChild(circle);
      this._places.set(place.id, { group, count, circle });
    }

    this._sensors = new Map();
    const sensors = svg('g', { class: 'sensors' });
    const tap = ((TAP_PX / 2) * view.width) / MIN_WIDTH_PX;
    for (const sensor of layout.sensors ?? []) {
      const group = svg('g', { class: 'sensor', transform: sensorTransform(sensor) });
      group.append(
        svg('path', { class: 'fan', d: fanPath() }),
        svg('circle', { class: 'dot', cx: 0, cy: 0, r: round(size * 0.35) }),
      );
      if (this._view === 'coverage') {
        group.appendChild(svg('circle', { class: 'tap', cx: 0, cy: 0, r: round(tap) }));
      }
      const title = svg('title');
      title.textContent = sensor.name;
      group.appendChild(title);
      if (this._view === 'coverage') this._makeChoosable(group, sensor);
      sensors.appendChild(group);
      this._sensors.set(sensor.id, group);
    }

    this._peopleLayer = svg('g', { class: 'people' });
    this._dotRadius = size * 0.8;
    // Back to front: the cells, an unknown floor, rooms, places, sensors,
    // people, then the held circles.
    // The defs draw nothing; they go last.
    const image = heat ? this._buildHeatImage(view, heat) : null;
    if (image) plan.appendChild(image);
    plan.append(
      this._floorUnknown,
      rooms,
      places,
      sensors,
      this._peopleLayer,
      held,
      this._floorMark,
      defs,
    );
    this._svg = plan;
    return plan;
  }

  /**
   * Text widths at font size `size` from a canvas in the card's font; none
   * without a canvas, and labelLayout estimates them.
   */
  _measurer(size) {
    let context = null;
    try {
      this._textCanvas ??= document.createElement('canvas');
      context = this._textCanvas.getContext('2d');
    } catch {
      // No canvas: the estimate.
    }
    if (typeof context?.measureText !== 'function') return undefined;
    const style = globalThis.getComputedStyle?.(this);
    const family = style?.getPropertyValue('--ha-font-family-body')?.trim() || 'sans-serif';
    // Measured large and scaled: small canvas fonts are rounded to whole pixels.
    context.font = `100px ${family}`;
    return (text) => (context.measureText(text).width / 100) * size;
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
    if (this._shown?.rooms?.length) {
      const room = svg('path', { class: 'room-fill occupied', d: 'M1 1h12v12h-12Z' });
      item(room, texts.legend_room_occupied);
    }
    const unknown = svg('g', { class: 'place unknown' });
    const defs = svg('defs');
    defs.appendChild(hatchPattern('sw-hatch-legend', 4));
    const mark = svg('text', { x: 7, y: 10.5, 'font-size': 10, 'text-anchor': 'middle' });
    mark.textContent = '?';
    unknown.append(defs, svg('rect', { x: 1, y: 1, width: 12, height: 12 }), mark);
    item(unknown, texts.legend_unknown);
    const sensor = svg('g', { class: 'sensor', transform: 'translate(2 7)' });
    sensor.append(
      svg('path', { class: 'fan', d: fanPath(8) }),
      svg('circle', { class: 'dot', cx: 0, cy: 0, r: 2 }),
    );
    item(sensor, texts.legend_sensor);
    return legend;
  }

  _applyState(state) {
    this._state = state;
    this._people = trackPeople(this._people, state.people, this._now());
    this._draw();
  }

  _draw() {
    if (!this._svg) return;
    const layout = this._shown;
    const state = this._state;
    const room = this._config?.room ? layout.rooms[0] : null;
    const everybody = [...this._people.values()];
    // One room: the people the engine counts in it, whether they stand in its
    // boxes or up to its margin beside them.
    const people = room ? everybody.filter((person) => person.room === room.id) : everybody;
    const drawn = new Set(people.map((person) => person.id));

    for (const [id, nodes] of this._rooms) {
      const unknown = isRoomUnknown(state, id);
      nodes.fill.classList.toggle('occupied', isRoomOccupied(state, id));
      nodes.fill.classList.toggle('unknown', unknown);
      if (nodes.mark) nodes.mark.textContent = unknown ? '?' : '';
    }
    for (const place of layout.places ?? []) {
      const nodes = this._places.get(place.id);
      const occupied = isOccupied(state, place.id);
      const unknown = isUnknown(state, place.id);
      nodes.group.classList.toggle('occupied', occupied);
      nodes.group.classList.toggle('unknown', unknown);
      const count = state?.places?.[place.id]?.count;
      nodes.count.textContent = unknown ? '?' : occupied && count > 1 ? String(count) : '';
    }
    // One room: the whole plan is hatched when the room is unknown, whatever
    // the rest of the floor is.
    const floorIsUnknown = room ? isRoomUnknown(state, room.id) : floorUnknown(state);
    this._floorUnknown.setAttribute('visibility', floorIsUnknown ? 'visible' : 'hidden');
    this._floorMark.setAttribute('visibility', floorIsUnknown ? 'visible' : 'hidden');
    const held = new Set(heldPlaces(layout, state, everybody));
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
      if (drawn.has(id)) continue;
      this._dots.delete(id);
      dot.classList.add('gone');
      setTimeout(() => dot.remove(), FADE_MS);
    }

    // A room card does not speak of the floor: its unknown room says it all.
    const spoken = room && state ? { ...state, floor: null } : state;
    this._svg.setAttribute(
      'aria-label',
      this._view === 'live'
        ? ariaText(textsFor(this._hass), layout, spoken, people)
        : this._heatAria,
    );
  }

  // The state goes with the people: an old state without them would draw
  // every occupied place as held (a dashed circle) until the next message.
  _clearState() {
    this._state = null;
    this._people = new Map();
    if (this._svg) this._draw();
  }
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
