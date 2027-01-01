import { round } from './geometry.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

export function label(text, x, y, size) {
  // The outline's width in metres, like the font: CSS gives it its colour.
  const node = svg('text', { x, y, 'font-size': size, 'stroke-width': round(size * 0.3) });
  // textContent, never innerHTML: names are not trusted markup.
  node.textContent = text;
  return node;
}

/** A tooltip with the full name: what is drawn may be cut with "…". */
export function titled(text) {
  const node = svg('title');
  node.textContent = String(text ?? '');
  return node;
}

/** Grey diagonal lines `gap` apart: the fill of what is unknown. */
export function hatchPattern(id, gap) {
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

export function setRect(node, rect) {
  node.setAttribute('x', rect.x);
  node.setAttribute('y', rect.y);
  node.setAttribute('width', rect.width);
  node.setAttribute('height', rect.height);
}
