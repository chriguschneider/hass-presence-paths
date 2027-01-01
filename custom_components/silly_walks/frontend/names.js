import { boxToSvg, EPS, heldRadius, placePieces, placeShape, round, toSvg } from './geometry.js';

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
 * From a room's side to its name: clear of the wall drawn on it. Its baseline
 * also moves NAME_WALL further from the room's top or bottom.
 */
const ROOM_PAD = 0.6;
const NAME_WALL = 0.2;
/** How much wider bold letters (a room's name, weight 600) are drawn. */
const BOLD = 1.06;
/** Clear around a sensor's dot (radius 0.5 font sizes with its line). */
const SENSOR_CLEAR = 0.6;

/**
 * A text's width without a canvas, on the safe side: a little wider per
 * letter than common sans-serif fonts draw it, so a name estimated to fit does.
 */
export function estimateWidth(text, size, bold = false) {
  let em = 0;
  for (const ch of Array.from(String(text ?? ''))) {
    if (ch.codePointAt(0) >= 0x2e80) em += 1;
    else if (/[\s.,:;'|!iljtfrI]/.test(ch)) em += 0.4;
    else if (/[mwMW@…]/.test(ch)) em += 1;
    else if (ch !== ch.toLowerCase()) em += 0.75;
    else em += 0.62;
  }
  return em * size * (bold ? BOLD : 1);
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
 * `above`, `below`, `corner` or `fallback`. `measure(text, bold)` is a text's
 * width at font size `size`; a room's name is bold. Computed once per layout:
 * a state never moves a name, because the room for a count or "?" is kept
 * from the start.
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
export function labelLayout(
  layout,
  view,
  size,
  measure = (text, bold) => estimateWidth(text, size, bold),
) {
  const s = size;
  // A count or "?" follows the name in the same text: room for it from the start.
  const reserve = (bold) => NAME_PAD * s + Math.max(measure('?', bold), measure('9', bold));
  const width = (text, bold) => measure(text, bold) + reserve(bold);
  // What is drawn of a place: its box clipped to its room (issue #226).
  const shapes = new Map(
    (layout?.places ?? []).map((p) => [p.id, placeShape(p, layout.rooms)]),
  );
  // The boxes of a place's room: a name beside its shape stays in the room.
  const roomBoxes = (place) => {
    const room = place.room && placePieces(place, layout.rooms) ? layout.rooms.find((r) => r.id === place.room) : null;
    return room ? room.boxes.map(boxToSvg) : null;
  };
  const dots = (layout?.sensors ?? []).map((sensor) => ({
    ...toSvg(sensor.x, sensor.y),
    r: s * SENSOR_CLEAR,
  }));
  // The "?" of an unknown floor in its top right corner.
  const whole = layout?.floor?.box ? boxToSvg(layout.floor.box) : view;
  const markWidth = measure('?', true);
  const taken = [
    textBox(whole.x + whole.width - NAME_PAD * s - markWidth, whole.y + NAME_TOP * s, markWidth, s),
  ];
  const rooms = new Map();
  const places = new Map();

  const make = (text, x, baseline, where, bold = false) => ({
    text,
    x: round(x),
    y: round(baseline),
    where,
    box: textBox(x, baseline, width(text, bold), s),
  });
  const free = (spot, own, within = null) =>
    contains(view, spot.box) &&
    (!within || within.some((box) => contains(box, spot.box))) &&
    ![...shapes].some(
      ([id, shape]) => id !== own && shape.rects.some((rect) => overlaps(rect, spot.box)),
    ) &&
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
  const fitting = (name, room, bold = false) => {
    const cuts = nameCuts(name);
    return cuts.find((text) => width(text, bold) <= room + EPS) ?? cuts.at(-1);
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
    const wide = width(text);
    const baseline =
      where === 'above'
        ? rect.y - (NAME_GAP + NAME_DESCENT) * s
        : rect.y + rect.height + (NAME_GAP + NAME_ASCENT) * s;
    // Starts with its box (0), in the middle of it (0.5) or ends with it (1);
    // at the plan's edge it moves in.
    const right = view.x + view.width - NAME_STROKE * s - wide;
    const from = rect.x + (rect.width - wide) * align;
    const x = Math.max(view.x + NAME_STROKE * s, Math.min(from, right));
    return make(text, x, baseline, where);
  };
  // A room's name, bold and clear of the walls on the room's sides.
  const corner = (box, right, bottom) => (text) => {
    const wide = width(text, true);
    const x = right ? box.x + box.width - ROOM_PAD * s - wide : box.x + ROOM_PAD * s;
    const baseline = bottom
      ? box.y + box.height - (NAME_TOP - NAME_ASCENT + NAME_DESCENT + NAME_WALL) * s
      : box.y + (NAME_TOP + NAME_WALL) * s;
    return make(text, x, baseline, 'corner', true);
  };
  const put = (map, id, spot) => {
    map.set(id, spot);
    taken.push(spot.box);
  };

  const rest = [];
  for (const place of layout?.places ?? []) {
    const spot = choose([String(place.name ?? '')], [inside(shapes.get(place.id).main)], (f) =>
      free(f, place.id),
    );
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
      spot = corner(first, false, false)(fitting(room.name, first.width - 2 * ROOM_PAD * s, true));
      spot.where = 'fallback';
    }
    put(rooms, room.id, spot);
  }

  for (const place of rest) {
    const { main, bbox: rect } = shapes.get(place.id);
    const within = roomBoxes(place);
    const spots = [
      inside(main),
      ...['above', 'below'].flatMap((where) => [0, 0.5, 1].map((align) => outside(rect, where, align))),
    ];
    // Beside the shape, but inside the room; only then the fallback.
    let spot = choose(nameCuts(place.name), spots, (f) => free(f, place.id, f.where === 'inside' ? null : within));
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
