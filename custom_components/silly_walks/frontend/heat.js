import { format } from './texts.js';
import { EPS, inBox, sensorsOfRoom, toSvg } from './geometry.js';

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

/** Block size of the coverage view (issue #70). */
export const COVERAGE_BLOCK_M = 0.3;
/**
 * A sensor sees a block once the seconds of its cells add up to this:
 * docs/engine.md, section 6 ("Seen by").
 */
export const COVERAGE_SEEN_S = 5;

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

// --- Heat map and coverage ------------------------------------------------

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
 * A cell is on the heat map once somebody stayed at least STAY_MIN_S or
 * walked through it. The hint and the screen reader follow this, as the
 * picture below does per layer.
 */
function cellDrawn(stay, walked) {
  return stay >= STAY_MIN_S || walked > 0;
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
  return !(heat?.cells ?? []).some(([, , stay, walked]) => cellDrawn(stay, walked));
}

/**
 * The SVG's label in the heat map: where the longest stay is, by the name
 * of its place (or room), never by coordinates. Walks with no long stay get
 * their own sentence. Cells under STAY_MIN_S with no walk count as nothing.
 */
export function heatAriaText(texts, layout, heat) {
  const parts = [format(texts.aria_floor, { floor: layout?.floor?.name ?? '' })];
  const cells = heat?.cells ?? [];
  const { maxStay, longest } = heatSummary(cells);
  if (!longest || maxStay < STAY_MIN_S) {
    const walked = cells.some(([, , , steps]) => steps > 0);
    parts.push(walked ? texts.aria_walked : texts.heat_empty);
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

export function rgb(colour) {
  return `rgb(${colour.join(', ')})`;
}

/** The legend's ramp of the stay, from least to most. */
export function rampGradient(ramp) {
  return `linear-gradient(to right, ${ramp.map(rgb).join(', ')})`;
}
