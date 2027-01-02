// The few expressions of the page, and the sheet of the switch that turns them
// off (ADR-0011, amendment on humour; rules: repo-standard, design, "Humour").
// An expression stands beside the plain statement, never instead of it, and
// never in a button, an error or a name. One table, so that the same state
// always has the same one. No expression for silent, none or old data.
import { textsOf } from './texts.js';

export const TEXTS = {
  en: {
    fine: 'All walks approved',
    unknown: 'How not to be seen',
    stuck: 'Groundhog Day',
    away: 'Ministry closed',
    holidays: "Where's Kevin?",
    asleep: 'Good night, John-Boy',
  },
  de: {
    fine: 'Alle Gänge bewilligt',
    unknown: 'Gut versteckt',
    stuck: 'Und täglich grüsst das Murmeltier',
    away: 'Ministerium geschlossen',
    holidays: 'Ist Kevin dabei?',
    asleep: 'Gute Nacht, John-Boy',
  },
};

/** The repair of a detector that stays on. */
export const STUCK_KEY = 'detector_stuck';

/** The expression of a state (`fine`, `unknown`, `stuck`), or '' when `plain` or there is none. */
export function quipOf(kind, hass, plain) {
  if (plain === true) return '';
  return textsOf(TEXTS, hass)[kind] ?? '';
}

/**
 * The span `.quip` of a place: it carries " · " and the expression, and is
 * empty (no text at all) when there is none. It stays in the document, so a
 * live region changes a node, not the tree.
 */
export function createQuip() {
  const node = document.createElement('span');
  node.className = 'quip';
  // One text node for good, so that a change only writes its characters.
  const written = document.createTextNode('');
  node.appendChild(written);
  return {
    node,
    set(text) {
      const next = text === '' ? '' : ` · ${text}`;
      if (written.data !== next) written.data = next;
    },
  };
}

/** How long the joke laughs when it is locked away. */
export const LAUGH_MS = 800;

const SVG = 'http://www.w3.org/2000/svg';

/** `joke.svg` of repo-standard, unchanged, as an element; `design.css` draws and moves it. */
export function createJoke() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'joke');
  svg.setAttribute('data-state', 'open');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const [className, d] of [
    [null, 'M4 2.5h11l5 5v14H4zM15 2.5v5h5'],
    ['grin', 'M8.5 11.2l1.3-1.4 1.3 1.4M13 11.2l1.3-1.4 1.3 1.4M8 14.2h8c-.4 2.8-2 4.3-4 4.3s-3.6-1.5-4-4.3z'],
    ['censored', 'M6.5 10.4h11M6.5 14.4h11'],
    ['straight', 'M9 18.7h6'],
  ]) {
    const path = document.createElementNS(SVG, 'path');
    if (className) path.setAttribute('class', className);
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}
