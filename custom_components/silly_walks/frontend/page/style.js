// What the page needs on top of the shared look (ADR-0011, amendment). The
// colours, sizes and building blocks are those of design.js, which goes into the
// shadow root first and is never edited here. This file brings no colour of its
// own: only the variables of design.js, its own and those of Home Assistant.

export const STYLE = `
:host {
  /* The card on the page takes these over without knowing about the page. */
  --ha-card-border-radius: var(--box);
  --silly-walks-held: var(--accent-text);
  /* What is visible of the window, less the header, the tabs, the floors and
     the card's own padding and legend. */
  --silly-walks-plan-max-height: max(240px, calc(100dvh - 330px));
}
.narrow { --silly-walks-plan-max-height: max(200px, calc(100dvh - 400px)); }

/* Home Assistant pads the element around the page by the insets of a phone,
   so 100dvh alone would make the whole document scroll. The bar at the bottom
   is clear of the edge of the phone without an inset of its own. */
:host(.page) .frame {
  height: calc(100vh - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px));
  height: calc(100dvh - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px));
}
.narrow .tabs { padding-bottom: 8px; }
/* design.css keeps 88 px free for a main button; the page has none. */
.narrow .content { padding-bottom: 24px; }
/* <main> is only a landmark: the open tab's .content is the item of the grid. */
.frame > main { display: contents; }
/* The open tab is the panel, it takes the focus, so its ring lies inside. */
.content:focus-visible { outline-offset: -2px; }
.content > .empty { grid-column: 1 / -1; }

/* The menu button follows menuShown: also wide, when the sidebar is always hidden. */
.brand .menu:not([hidden]) { display: grid; }
svg.logo { flex: none; display: block; width: 34px; height: 34px; }
/* design.css sizes an img; the page's icon is an svg. */
.empty .logo { width: 72px; height: 72px; }

/* Read out, not seen. */
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}
.small, .status, .count { font-variant-numeric: tabular-nums; }

/* Links that look like buttons, rows or tabs have no underline. */
a.button, a.row, .tabs a, .choice > a { color: inherit; text-decoration: none; }
a.row { cursor: pointer; }

/* ---------- Tabs: links (ADR-0011), design.css styles buttons ---------- */

.tabs a { display: flex; align-items: center; gap: 7px; min-height: var(--tap); padding: 0 14px; border-radius: 99px; white-space: nowrap; }
.tabs a[aria-selected='true'] { background: var(--accent); color: var(--on-accent); font-weight: 600; }
@container page (max-width: 760px) { .tabs a { padding: 0 10px; } }
.narrow .tabs a { flex: 1; min-width: 0; flex-direction: column; justify-content: center; gap: 2px; padding: 0; font-size: 12px; color: var(--secondary-text-color); position: relative; }
.narrow .tabs a .symbol { display: block; box-sizing: content-box; width: 22px; height: 22px; padding: 4px 15px; border-radius: 99px; }
.narrow .tabs a[aria-selected='true'] { background: none; color: var(--accent-text); }
.narrow .tabs a[aria-selected='true'] .symbol { background: var(--accent-soft); }
.narrow .tabs a:focus-visible { outline-offset: -2px; }

@media (hover: hover) {
  .menu:hover, .tabs a:not([aria-selected='true']):hover { background-image: linear-gradient(var(--soft) 0 0); }
}

/* ---------- A column of Today: its sections one below the other ---------- */

.stack { display: grid; align-content: start; gap: var(--s3); min-width: 0; }
.narrow .stack { gap: 12px; }

/* ---------- States and rows ---------- */

.status > .text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.box > .head { display: flex; align-items: center; gap: var(--s3); }
.box > .head > .text { flex: 1; min-width: 0; }
/* A box that could not be loaded. In design.css .box comes after .problem and would win. */
.box.problem { border-color: transparent; background: var(--problem-soft); }
.row > .text { overflow-wrap: anywhere; }
/* The sign stands beside the title, also when text and buttons follow below. */
.row:has(> .mark) { align-items: flex-start; }
.row > .arrow { color: var(--secondary-text-color); }
/* A row of a name and a control that goes below the name when there is no space. */
fieldset.row { flex-wrap: wrap; margin: 0; min-width: 0; border-width: 1px 0 0; border-style: solid; border-color: var(--divider-color); }
fieldset.row:first-child, h2 + fieldset.row { border-top-width: 0; }

/* ---------- To operate ---------- */

/* One of a few as links or as radio buttons in labels: the declarations of
   .choice button. The real input lies over the label, invisible, so it takes
   the taps and the focus. */
.choice > a, .choice > label { display: flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; min-width: 36px; padding: 0 14px; border-radius: 99px; white-space: nowrap; position: relative; cursor: pointer; }
.choice > a::after, .choice > label::after { content: ''; position: absolute; inset: -4px 0; } /* 44 px to tap */
.choice > a[aria-current='page'], .choice > label:has(:checked) { background: var(--accent); color: var(--on-accent); font-weight: 600; }
.choice > label > input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.choice > label:has(:focus-visible) { outline: 2px solid var(--accent-text); outline-offset: 2px; }

/* The floors above a plan: a choice of links that wraps, or a select when there are many. */
.floors { grid-column: 1 / -1; min-width: 0; }
.floors .choice { flex-wrap: wrap; }
.floors label { display: block; margin-bottom: var(--s1); }
.floors select {
  min-height: var(--tap);
  max-width: 100%;
  padding: 0 var(--s3);
  border: 1px solid var(--field-line);
  border-radius: var(--part);
  background: var(--card-background-color);
  color: inherit;
  font: inherit;
}

/* A switch: an input type="checkbox" with role="switch" inside a label that
   takes the taps on 48 px; design.css draws it on a button. */
.toggle { display: inline-flex; align-items: center; gap: 12px; min-height: 48px; cursor: pointer; }
input.switch { appearance: none; margin: 0; cursor: pointer; }
input.switch:checked { border-color: var(--accent); background: var(--accent); }
input.switch:checked::before { left: 20px; width: 18px; height: 18px; background: var(--on-accent); }

/* What came of a change in Setup: it belongs to the row above it, what follows stands apart. */
.answer .symbol { width: 16px; height: 16px; }
.answer + .stack { margin-top: var(--s3); }

/* ---------- Loading: quiet grey shapes of what is coming ---------- */

.shapes { display: grid; gap: var(--s3); }
.shapes > .status-shape { height: 70px; }
.shapes > .box-shape { height: 240px; }

/* ---------- The house of Today, until .rooms of design.css takes its place ---------- */

/* The window of a room: a part of a box. Occupied filled without a line,
   unknown hatched with its words on the card's background. */
.window {
  min-width: 0;
  padding: var(--s2);
  border: 1px solid var(--divider-color);
  border-radius: var(--part);
  background: var(--card-background-color);
}
.window.occupied { border-color: transparent; background: var(--ok-soft); }
.window.unknown > * { width: fit-content; max-width: 100%; background: var(--card-background-color); }
/* Unknown is hatched, never drawn as empty. */
.window.unknown { background-image: repeating-linear-gradient(135deg, var(--soft-strong) 0 2px, transparent 2px 8px); }

/* The floors below a roof, each a row whose whole area is the link to its
   plan; the rooms as windows, at least 96 x 84 px. They share the whole width
   of the row and wrap when there is no space. */
.roof {
  display: block;
  width: 100%;
  height: var(--s4);
  fill: none;
  stroke: var(--divider-color);
  stroke-width: 2px;
  overflow: visible;
}
.roof polyline { vector-effect: non-scaling-stroke; }
.floors, .windows { margin: 0; padding: 0; list-style: none; }
.floor {
  position: relative;
  display: grid;
  gap: var(--s2);
  padding: var(--s2) 0;
  border-top: 1px solid var(--divider-color);
}
.floor:first-child { border-top: 0; }
.floor > .text { min-width: 0; }
.floor > .text > * { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.floor-name { color: inherit; font-size: 15px; font-weight: 600; text-decoration: none; }
.floor-name::after { content: ''; position: absolute; inset: 0; border-radius: var(--part); }
.floor-name:focus-visible { outline: none; }
.floor-name:focus-visible::after { outline: 2px solid var(--accent-text); outline-offset: 2px; }
.windows { display: flex; flex-wrap: wrap; gap: var(--s1); }
.windows > .window { flex: 1 1 96px; display: grid; align-content: start; gap: var(--s1); min-height: 84px; }
.window > .shape { display: grid; place-items: center start; height: 20px; font-weight: 600; }
/* A long name takes two lines; the title has all of a longer one. */
.window > .name {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  font-size: 15px;
  font-weight: 600;
  hyphens: auto;
  overflow-wrap: anywhere;
}
.window > .word { font-size: 13px; }
`;
