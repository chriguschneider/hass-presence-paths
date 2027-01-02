import { toSvg } from './geometry.js';

/** The picture's own unit is its width; the points of the backend use it (ADR-0013). */
const MIN_GAP = 1e-6;

const isPair = (value) =>
  Array.isArray(value) && value.length === 2 && value.every((n) => Number.isFinite(n));

/**
 * The similarity from the two picture points to the two plan points, as the
 * six numbers of an SVG `matrix(a b c d e f)`: shift, one scale, rotation and
 * no mirroring. It works in SVG coordinates (y down): the plan points go
 * through `toSvg`, the picture points are its own pixels already counted
 * downwards. A picture drawn 1 wide and `height / width` high with this matrix
 * has its two points exactly on the plan's. Null when the points are unusable.
 */
export function pictureMatrix(points) {
  if (!Array.isArray(points) || points.length !== 2) return null;
  const [first, second] = points;
  if (!isPair(first?.picture) || !isPair(first?.plan)) return null;
  if (!isPair(second?.picture) || !isPair(second?.plan)) return null;
  // Complex numbers: z' = k z + t, with k = scale and rotation in one.
  const du = second.picture[0] - first.picture[0];
  const dv = second.picture[1] - first.picture[1];
  const from = toSvg(...first.plan);
  const to = toSvg(...second.plan);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const square = du * du + dv * dv;
  if (square < MIN_GAP * MIN_GAP) return null;
  const a = (dx * du + dy * dv) / square;
  const b = (dy * du - dx * dv) / square;
  const e = from.x - (a * first.picture[0] - b * first.picture[1]);
  const f = from.y - (b * first.picture[0] + a * first.picture[1]);
  return [a, b, -b, a, e, f];
}

/**
 * What to draw from a message of `silly_walks/picture`: the address and the
 * matrix, or null (no picture, no points yet, or nothing usable). The night
 * picture in the dark theme when there is one, else the day's. Night has the
 * day's ratio (ADR-0013), so the day's size counts for both.
 */
export function pictureToShow(message, dark) {
  const day = message?.day;
  if (!day || typeof day.url !== 'string') return null;
  const matrix = pictureMatrix(message.points);
  if (!matrix) return null;
  const night = message.night;
  const shown = dark && night && typeof night.url === 'string' ? night : day;
  const width = Number(day.width);
  const height = Number(day.height);
  if (!(width > 0 && height > 0)) return null;
  return { url: shown.url, ratio: height / width, matrix, night: shown === night };
}
