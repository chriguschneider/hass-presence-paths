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
