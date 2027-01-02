/** Margin around everything in the layout when the floor has no box. */
export const MARGIN_M = 0.5;

/** Plan width the card draws for until it has measured its own. */
export const MIN_WIDTH_PX = 360;
/**
 * Text height on the plan in pixels, the same on every screen: 12 px is the
 * size of what is written on a map (ADR-0011, amendment).
 */
export const FONT_PX = 12;

// How a sensor is drawn (issue #70): a dot and a fan in its heading. Only a
// hint of the direction; what a sensor really sees is the coverage view.
/** Length of the fan in metres. */
export const FAN_M = 1.2;
/** Opening of the fan in degrees. */
export const FAN_DEG = 100;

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

/** How far the view may reach beyond the floor's box to show a picture, per side. */
export const PICTURE_REACH_M = 0.75;

/** The SVG bounding box of a picture drawn 1 wide and `ratio` high under `matrix`. */
function pictureBounds(picture) {
  const m = picture?.matrix;
  if (!Array.isArray(m) || m.length !== 6 || !m.every(Number.isFinite)) return null;
  if (!(picture.ratio > 0)) return null;
  const [a, b, c, d, e, f] = m;
  const xs = [];
  const ys = [];
  for (const [u, v] of [[0, 0], [1, 0], [0, picture.ratio], [1, picture.ratio]]) {
    xs.push(a * u + c * v + e);
    ys.push(b * u + d * v + f);
  }
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

/**
 * What the SVG shows, in SVG coordinates: the floor box, or everything in
 * the layout plus MARGIN_M when the floor has none. With a floor box and an
 * aligned picture (`{ ratio, matrix }` as pictureToShow gives it) the view
 * reaches as far as the picture beyond the box, by PICTURE_REACH_M per side at
 * most: a floor plan shows the walls around the box, and the box itself stays.
 */
export function viewBoxFor(layout, picture = null) {
  if (layout?.floor?.box) {
    const rect = boxToSvg(layout.floor.box);
    const bounds = pictureBounds(picture);
    if (!bounds) return rect;
    const reach = (from, to, low, high) => [
      Math.min(from, Math.max(low, from - PICTURE_REACH_M)),
      Math.max(to, Math.min(high, to + PICTURE_REACH_M)),
    ];
    const [x0, x1] = reach(rect.x, rect.x + rect.width, bounds.x0, bounds.x1);
    const [y0, y1] = reach(rect.y, rect.y + rect.height, bounds.y0, bounds.y1);
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
  const xs = [];
  const ys = [];
  // A place is what is drawn of it: a hidden overhang adds no margin.
  const boxes = [
    ...(layout?.rooms ?? []).flatMap((room) => room.boxes ?? []),
    ...(layout?.places ?? []).flatMap((place) => placePieces(place, layout.rooms) ?? [place.box]),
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

/**
 * Text height in metres that is FONT_PX on the screen; `scale` is pixels per
 * metre there. Without a measured scale the plan is taken as MIN_WIDTH_PX wide.
 */
export function fontSizeFor(viewBox, scale = MIN_WIDTH_PX / viewBox.width) {
  return FONT_PX / scale;
}

/**
 * Radius of the dashed circle of a held place, in SVG units: it must stay
 * visible in a small box, so never below one font size.
 */
export function heldRadius(rect, size) {
  return Math.max(Math.min(rect.width, rect.height) * 0.3, size);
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

export function round(value) {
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

/** The sensors of the layout that are in a room's `sensors`, in the layout's order. */
export function sensorsOfRoom(layout, room) {
  const ids = new Set(room?.sensors ?? []);
  return (layout?.sensors ?? []).filter((sensor) => ids.has(sensor.id));
}

// Cells are floor(x / cell_m); a box edge at 8 m must not become cell 80.
export const EPS = 1e-6;

// --- Places drawn inside their room (issue #226) ----------------------------
// Display only: a place is set larger than its room on purpose, but drawn it
// never sticks out over a wall. The engine keeps using the whole box.

function normBox(b) {
  return {
    x0: Math.min(b.x_from, b.x_to),
    x1: Math.max(b.x_from, b.x_to),
    y0: Math.min(b.y_from, b.y_to),
    y1: Math.max(b.y_from, b.y_to),
  };
}

/**
 * The intersections of a place's box with each box of its room, as layout
 * boxes; null when the place has no room (or none that is known) or lies
 * wholly outside it, and it is drawn as its box.
 */
export function placePieces(place, rooms) {
  if (!place?.room || !place.box) return null;
  const room = (rooms ?? []).find((r) => r.id === place.room);
  if (!room?.boxes?.length) return null;
  const a = normBox(place.box);
  const pieces = [];
  for (const b of room.boxes.map(normBox)) {
    const x0 = Math.max(a.x0, b.x0);
    const x1 = Math.min(a.x1, b.x1);
    const y0 = Math.max(a.y0, b.y0);
    const y1 = Math.min(a.y1, b.y1);
    if (x1 - x0 > EPS && y1 - y0 > EPS) pieces.push({ x_from: x0, x_to: x1, y_from: y0, y_to: y1 });
  }
  return pieces.length ? pieces : null;
}

/** The parts of axis-aligned `segments` that no segment of `cuts` lies on. */
function minusSegments(segments, cuts) {
  const result = [];
  for (const [x1, y1, x2, y2] of segments) {
    const horizontal = Math.abs(y1 - y2) <= EPS;
    const at = horizontal ? y1 : x1;
    const from = horizontal ? x1 : y1;
    const to = horizontal ? x2 : y2;
    const holes = cuts
      .filter(([a, b, c, d]) =>
        horizontal
          ? Math.abs(b - d) <= EPS && Math.abs(b - at) <= EPS
          : Math.abs(a - c) <= EPS && Math.abs(a - at) <= EPS,
      )
      .map(([a, b, c, d]) => (horizontal ? [a, c] : [b, d]))
      .sort((p, q) => p[0] - q[0]);
    let start = from;
    for (const [lo, hi] of holes) {
      if (hi <= start + EPS) continue;
      if (lo > start + EPS) {
        const end = Math.min(lo, to);
        result.push(horizontal ? [start, at, end, at] : [at, start, at, end]);
      }
      start = Math.max(start, hi);
      if (start >= to - EPS) break;
    }
    if (start < to - EPS) result.push(horizontal ? [start, at, to, at] : [at, start, at, to]);
  }
  return result;
}

/**
 * How a place is drawn: `{ pieces, rects, main, bbox, fill, line }`. `pieces`
 * are layout boxes (the place's box when it has no room), `rects` and `main`
 * (the largest) and `bbox` SVG rectangles, `fill` the boxes as one path and
 * `line` its outline as one path: without the segments that lie on a wall of
 * the room, which draws them, and without a seam inside an L-shaped room.
 */
export function placeShape(place, rooms) {
  const clipped = placePieces(place, rooms);
  const pieces = clipped ?? [place.box];
  const rects = pieces.map(boxToSvg);
  const main = rects.reduce((best, r) =>
    r.width * r.height > best.width * best.height + EPS ? r : best,
  );
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const bbox = {
    x: x0,
    y: y0,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x0,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y0,
  };
  let outline = roomOutline(pieces);
  if (clipped) {
    const room = rooms.find((r) => r.id === place.room);
    outline = minusSegments(outline, roomOutline(room.boxes));
  }
  return { pieces, rects, main, bbox, fill: boxesPath(pieces), line: outlinePath(outline) };
}

// --- People drawn inside their room ---------------------------------------

function distanceToSegment(x, y, [x1, y1, x2, y2]) {
  const dx = Math.max(Math.min(x1, x2) - x, 0, x - Math.max(x1, x2));
  const dy = Math.max(Math.min(y1, y2) - y, 0, y - Math.max(y1, y2));
  return Math.hypot(dx, dy);
}

/**
 * The plan position (y up) a person is drawn at, for `radius` metres of dot.
 * The room to draw in is `person.room`; without one the room of a place whose
 * box holds the point, if the point lies in no room. A dot outside that room,
 * or closer to a wall than its radius, moves to the nearest point where it is
 * wholly inside; the seam between two boxes of a room is no wall. In a box
 * narrower than the dot it sits in the middle. Display only: the reported
 * position stays what state, held circles and the spoken text go by.
 */
export function dotPosition(person, layout, radius) {
  const here = { x: person.x, y: person.y };
  const rooms = layout?.rooms ?? [];
  const inRooms = (x, y) => rooms.some((r) => (r.boxes ?? []).some((b) => inBox(b, x, y)));
  let room = person.room ? rooms.find((r) => r.id === person.room) : null;
  if (!person.room && !inRooms(person.x, person.y)) {
    const place = (layout?.places ?? []).find((p) => p.room && inBox(p.box, person.x, person.y));
    room = place ? rooms.find((r) => r.id === place.room) : null;
  }
  if (!room?.boxes?.length) return here;
  const boxes = room.boxes.map(normBox);
  const walls = roomOutline(room.boxes);
  const valid = (x, y) =>
    boxes.some((b) => x >= b.x0 - EPS && x <= b.x1 + EPS && y >= b.y0 - EPS && y <= b.y1 + EPS) &&
    walls.every((w) => distanceToSegment(x, y, w) >= radius - EPS);
  if (valid(here.x, here.y)) return here;

  // Clamp into a range kept clear at both ends; in the middle when too narrow.
  const clamp = (v, lo, hi, padLo, padHi) => {
    const a = lo + padLo;
    const b = hi - padHi;
    return a > b ? (lo + hi) / 2 : Math.min(Math.max(v, a), b);
  };
  // A side of a box has a wall when some of it lies on the room's outline.
  const wall = (side, b) => {
    const [at, lo, hi, horizontal] = {
      top: [b.y1, b.x0, b.x1, true],
      bottom: [b.y0, b.x0, b.x1, true],
      left: [b.x0, b.y0, b.y1, false],
      right: [b.x1, b.y0, b.y1, false],
    }[side];
    return walls.some(([x1, y1, x2, y2]) =>
      horizontal
        ? Math.abs(y1 - at) <= EPS && Math.abs(y2 - at) <= EPS && Math.min(x2, hi) - Math.max(x1, lo) > EPS
        : Math.abs(x1 - at) <= EPS && Math.abs(x2 - at) <= EPS && Math.min(y2, hi) - Math.max(y1, lo) > EPS,
    );
  };
  const candidates = [];
  for (const b of boxes) {
    const pad = (side) => (wall(side, b) ? radius : 0);
    // Kept clear only of the sides with a wall: across a seam nothing moves.
    candidates.push({
      x: clamp(here.x, b.x0, b.x1, pad('left'), pad('right')),
      y: clamp(here.y, b.y0, b.y1, pad('bottom'), pad('top')),
    });
    candidates.push({
      x: clamp(here.x, b.x0, b.x1, radius, radius),
      y: clamp(here.y, b.y0, b.y1, radius, radius),
    });
  }
  const good = candidates.filter((c) => valid(c.x, c.y));
  const pool = good.length ? good : candidates;
  const distance = (c) => Math.hypot(c.x - here.x, c.y - here.y);
  return pool.reduce((best, c) => (distance(c) < distance(best) - EPS ? c : best));
}
