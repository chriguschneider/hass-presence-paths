// The symbols of the page, drawn with createElementNS: the icon of the
// integration (the shapes of docs/images/icon.svg) and the one-colour symbols
// of the tabs, the menu and the states, which take the colour of their text.

const NS = 'http://www.w3.org/2000/svg';

/** The shapes of docs/images/icon.svg, in its order. */
const LOGO = [
  ['rect', { width: 256, height: 256, rx: 56, fill: '#44739E' }],
  [
    'path',
    {
      d: 'M218 40L34 82V214H166Z',
      fill: '#84D1FD',
      stroke: '#84D1FD',
      'stroke-width': 16,
      'stroke-linejoin': 'round',
      opacity: 0.3,
    },
  ],
  ['circle', { cx: 218, cy: 40, r: 15, fill: '#84D1FD' }],
  ['path', { d: 'M78.4 120.5L83.8 164.8A8.0 8.0 0 0 0 99.8 164.2L102.1 119.6A11.9 11.9 0 1 0 78.4 120.5Z', fill: '#FFFFFF' }],
  ['path', { d: 'M83.8 163.6L82.4 208.3L93.4 209.2L99.7 165.0A8.0 8.0 0 1 0 83.8 163.6Z', fill: '#FFFFFF' }],
  [
    'path',
    {
      d: 'M81.7 208.2L92.7 208.2C94.1 213.7 99.1 214.0 105.7 215.4C111.3 216.5 113.5 219.2 112.9 222.0L80.8 222.0C78.1 218.1 80.3 213.7 81.7 208.2Z',
      fill: '#FFFFFF',
    },
  ],
  ['path', { d: 'M98.9 127.1L129.4 94.5A8.0 8.0 0 0 0 118.7 82.6L83.1 109.5A11.9 11.9 0 1 0 98.9 127.1Z', fill: '#FFFFFF' }],
  ['path', { d: 'M117.5 94.3L147.0 128.0L155.7 121.2L130.1 84.5A8.0 8.0 0 1 0 117.5 94.3Z', fill: '#FFFFFF' }],
  [
    'path',
    {
      d: 'M149.4 122.0L160.2 124.3C160.4 130.0 165.2 131.3 171.4 134.0C176.6 136.3 178.2 139.4 177.1 142.0L145.7 135.3C143.8 131.0 146.9 127.1 149.4 122.0Z',
      fill: '#FF9800',
    },
  ],
  [
    'path',
    {
      d: 'M83.0 65.4C75.9 68.5 72.3 73.7 72.3 83.1C72.3 93.6 74.8 99.3 75.3 109.0C75.9 119.8 74.9 122.6 76.8 126.9L98.7 123.0C104.0 118.3 103.5 107.5 103.0 97.8C102.3 86.0 100.6 74.2 92.9 64.9Z',
      fill: '#FFFFFF',
    },
  ],
  [
    'path',
    {
      d: 'M80.7 70.6C81.0 63.7 77.5 61.1 76.6 51.0L95.0 49.7C95.2 52.1 96.1 52.9 98.8 55.8C99.4 56.8 97.8 57.5 96.7 57.6C97.6 58.9 97.5 60.3 96.7 61.2C97.2 63.9 95.3 65.2 91.7 64.9C90.7 66.6 91.9 68.7 93.7 70.8Z',
      fill: '#FFFFFF',
    },
  ],
  ['path', { d: 'M75.8 52.8L98.5 51.2', fill: 'none', stroke: '#44739E', 'stroke-width': 1.9, 'stroke-linejoin': 'round' }],
  [
    'path',
    {
      d: 'M69.8 45.9C72.3 49.0 76.9 48.7 86.6 48.0C96.3 47.4 101.0 47.0 103.5 44.1C105.3 45.1 104.3 47.9 101.1 49.2C97.9 50.3 92.3 50.7 86.8 51.1C81.3 51.5 75.8 51.8 72.4 51.0C69.3 50.1 68.3 47.4 69.8 45.9Z',
      fill: '#FFFFFF',
    },
  ],
  ['path', { d: 'M75.4 49.7C72.9 39.0 77.2 33.2 85.5 32.6C93.8 32.0 98.9 37.2 98.0 48.1Z', fill: '#FFFFFF' }],
  ['path', { d: 'M81.3 74.2L71.0 98.3A5.3 5.3 0 0 0 80.5 102.9L93.2 80.0A6.6 6.6 0 1 0 81.3 74.2Z', fill: '#FFFFFF' }],
  ['path', { d: 'M70.6 100.5L71.1 126.7A3.9 3.9 0 0 0 78.8 127.0L81.1 100.9A5.3 5.3 0 1 0 70.6 100.5Z', fill: '#FFFFFF' }],
  ['path', { d: 'M57.8 133.3L92.1 133.3L92.1 155.7L57.8 155.7Z', fill: '#FFFFFF' }],
  [
    'path',
    {
      d: 'M69.4 133.3L69.4 127.2L80.5 127.2L80.5 133.3',
      fill: 'none',
      stroke: '#FFFFFF',
      'stroke-width': 2.8,
      'stroke-linejoin': 'round',
    },
  ],
];

function svgNode(tag, attributes = {}) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function drawing(viewBox, shapes, attributes = {}) {
  const root = svgNode('svg', { viewBox, 'aria-hidden': 'true', focusable: 'false', ...attributes });
  for (const [tag, shape] of shapes) root.appendChild(svgNode(tag, shape));
  return root;
}

/** The coloured icon of the integration; its size comes from the class. */
export function logo() {
  return drawing('0 0 256 256', LOGO, { class: 'logo' });
}

/**
 * The one-colour symbols: paths of Material Design Icons (pictogrammers.com,
 * Apache 2.0), the same ones the sibling integrations use.
 */
export const SYMBOLS = {
  today: 'M7,10H12V15H7M19,19H5V8H19M19,3H18V1H16V3H8V1H6V3H5C3.89,3 3,3.9 3,5V19A2,2 0 0,0 5,21H19A2,2 0 0,0 21,19V5A2,2 0 0,0 19,3Z',
  plan: 'M10,5V10H9V5H5V13H9V12H10V17H9V14H5V19H12V17H13V19H19V17H21V21H3V3H21V15H19V10H13V15H12V9H19V5H10Z',
  setup: 'M12,15.5A3.5,3.5 0 0,1 8.5,12A3.5,3.5 0 0,1 12,8.5A3.5,3.5 0 0,1 15.5,12A3.5,3.5 0 0,1 12,15.5M19.43,12.97C19.47,12.65 19.5,12.33 19.5,12C19.5,11.67 19.47,11.34 19.43,11L21.54,9.37C21.73,9.22 21.78,8.95 21.66,8.73L19.66,5.27C19.54,5.05 19.27,4.96 19.05,5.05L16.56,6.05C16.04,5.66 15.5,5.32 14.87,5.07L14.5,2.42C14.46,2.18 14.25,2 14,2H10C9.75,2 9.54,2.18 9.5,2.42L9.13,5.07C8.5,5.32 7.96,5.66 7.44,6.05L4.95,5.05C4.73,4.96 4.46,5.05 4.34,5.27L2.34,8.73C2.21,8.95 2.27,9.22 2.46,9.37L4.57,11C4.53,11.34 4.5,11.67 4.5,12C4.5,12.33 4.53,12.65 4.57,12.97L2.46,14.63C2.27,14.78 2.21,15.05 2.34,15.27L4.34,18.73C4.46,18.95 4.73,19.03 4.95,18.95L7.44,17.94C7.96,18.34 8.5,18.68 9.13,18.93L9.5,21.58C9.54,21.82 9.75,22 10,22H14C14.25,22 14.46,21.82 14.5,21.58L14.87,18.93C15.5,18.67 16.04,18.34 16.56,17.94L19.05,18.95C19.27,19.03 19.54,18.95 19.66,18.73L21.66,15.27C21.78,15.05 21.73,14.78 21.54,14.63L19.43,12.97Z',
  menu: 'M3,6H21V8H3V6M3,11H21V13H3V11M3,16H21V18H3V16Z',
  ok: 'M21,7L9,19L3.5,13.5L4.91,12.09L9,16.17L19.59,5.59L21,7Z',
  notice: 'M10 3H14V14H10V3M10 21V17H14V21H10Z',
  check: 'M21,7L9,19L3.5,13.5L4.91,12.09L9,16.17L19.59,5.59L21,7Z',
  arrow: 'M8.59,16.58L13.17,12L8.59,7.41L10,6L16,12L10,18L8.59,16.58Z',
  person:
    'M12,4A4,4 0 0,1 16,8A4,4 0 0,1 12,12A4,4 0 0,1 8,8A4,4 0 0,1 12,4M12,14C16.42,14 20,15.79 20,18V20H4V18C4,15.79 7.58,14 12,14Z',
  problem: 'M19,6.41L17.59,5L12,10.59L6.41,5L5,6.41L10.59,12L5,17.59L6.41,19L12,13.41L17.59,19L19,17.59L13.41,12L19,6.41Z',
  back: 'M20,11V13H8L13.5,18.5L12.08,19.92L4.16,12L12.08,4.08L13.5,5.5L8,11H20Z',
  radar:
    'M19.07,4.93L17.66,6.34C19.1,7.79 20,9.79 20,12A8,8 0 0,1 12,20A8,8 0 0,1 4,12C4,7.92 7.05,4.56 11,4.07V6.09C8.16,6.57 6,9.03 6,12A6,6 0 0,0 12,18A6,6 0 0,0 18,12C18,10.34 17.33,8.84 16.24,7.76L14.83,9.17C15.55,9.9 16,10.9 16,12A4,4 0 0,1 12,16A4,4 0 0,1 8,12C8,10.14 9.28,8.59 11,8.14V10.28C10.4,10.63 10,11.26 10,12A2,2 0 0,0 12,14A2,2 0 0,0 14,12C14,11.26 13.6,10.62 13,10.28V2H12A10,10 0 0,0 2,12A10,10 0 0,0 12,22A10,10 0 0,0 22,12C22,9.24 20.88,6.74 19.07,4.93Z',
  place:
    'M12,6.5A2.5,2.5 0 0,1 14.5,9A2.5,2.5 0 0,1 12,11.5A2.5,2.5 0 0,1 9.5,9A2.5,2.5 0 0,1 12,6.5M12,2A7,7 0 0,1 19,9C19,14.25 12,22 12,22C12,22 5,14.25 5,9A7,7 0 0,1 12,2M12,4A5,5 0 0,0 7,9C7,10 7,12 12,18.71C17,12 17,10 17,9A5,5 0 0,0 12,4Z',
};
// The fallbacks of rooms and floors, the same ones Home Assistant draws.
SYMBOLS.area =
  'M20 2H4C2.9 2 2 2.9 2 4V20C2 21.11 2.9 22 4 22H20C21.11 22 22 21.11 22 20V4C22 2.9 21.11 2 20 2M4 6L6 4H10.9L4 10.9V6M4 13.7L13.7 4H18.6L4 18.6V13.7M20 18L18 20H13.1L20 13.1V18M20 10.3L10.3 20H5.4L20 5.4V10.3Z';
SYMBOLS.home = 'M10,20V14H14V20H19V12H22L12,3L2,12H5V20H10Z';
SYMBOLS.floor0 =
  'M11,10H13V16H11V10M22,12H19V20H5V12H2L12,3L22,12M15,10A2,2 0 0,0 13,8H11A2,2 0 0,0 9,10V16A2,2 0 0,0 11,18H13A2,2 0 0,0 15,16V10Z';
SYMBOLS.floor1 = 'M12,3L2,12H5V20H19V12H22L12,3M10,8H14V18H12V10H10V8Z';
SYMBOLS.floor2 =
  'M12,3L2,12H5V20H19V12H22L12,3M9,8H13A2,2 0 0,1 15,10V12A2,2 0 0,1 13,14H11V16H15V18H9V14A2,2 0 0,1 11,12H13V10H9V8Z';
SYMBOLS.floor3 =
  'M12,3L22,12H19V20H5V12H2L12,3M15,11.5V10C15,8.89 14.1,8 13,8H9V10H13V12H11V14H13V16H9V18H13A2,2 0 0,0 15,16V14.5A1.5,1.5 0 0,0 13.5,13A1.5,1.5 0 0,0 15,11.5Z';
SYMBOLS['floor-1'] = 'M12,3L2,12H5V20H19V12H22L12,3M11,15H7V13H11V15M15,18H13V10H11V8H15V18Z';
/** The floor plan is the symbol of the tab Plan. */
SYMBOLS.floor = SYMBOLS.plan;

/** A symbol of SYMBOLS in the colour of its text. */
export function symbol(name) {
  return drawing('0 0 24 24', [['path', { d: SYMBOLS[name] }]], { class: 'symbol' });
}

/**
 * The symbol chosen in Home Assistant (`mdi:sofa`), or `symbol(fallback)`.
 * `ha-icon` is the one element of Home Assistant the page uses: only it can
 * draw any name (ADR-0011, amendment).
 */
export function chosenSymbol(name, fallback) {
  if (typeof name === 'string' && name.includes(':') && globalThis.customElements?.get('ha-icon')) {
    const node = document.createElement('ha-icon');
    node.className = 'symbol';
    node.setAttribute('aria-hidden', 'true');
    node.icon = name;
    return node;
  }
  return symbol(fallback);
}

/** The fallback symbol of a floor by its level. */
export function floorFallback(level) {
  return [0, 1, 2, 3, -1].includes(level) ? `floor${level}` : 'home';
}
