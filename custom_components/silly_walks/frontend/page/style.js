// The look of the page, shared with the sibling integrations: the names and
// values are those of repo-standard, docs/home-assistant-design/design.css
// (ADR-0011, amendment). Every colour and size of the page stands here once;
// the other modules use these variables and classes and bring none of their own.

export const STYLE = `
:host {
  /* What can be operated. A theme may set the blue for all sibling pages. */
  --accent: var(--ha-family-accent, #44739e);
  --accent-text: var(--ha-family-accent-text, #44739e);
  --on-accent: #fff;
  --accent-soft: rgba(68, 115, 158, 0.15);

  /* States: light surface, strong mark. There is no green for "good". */
  --ok: #44739e;
  --ok-soft: rgba(132, 209, 253, 0.27);
  --notice: #ff9800;
  --notice-soft: rgba(255, 152, 0, 0.2);
  --on-notice: #212121;
  --problem: #db4437;
  --problem-soft: rgba(219, 68, 55, 0.17);

  /* Quiet surface, made from the text colour; hatching for unknown; the line
     of a field and of a switch that is off. */
  --soft: rgba(0, 0, 0, 0.065);
  --hatch: rgba(0, 0, 0, 0.13);
  --line: rgba(0, 0, 0, 0.5);

  /* Sizes. */
  --s1: 4px;
  --s2: 8px;
  --s3: 16px;
  --s4: 24px;
  --box: 16px;
  --part: 8px;
  --tap: 44px;
  --page-width: 1240px;

  /* The card on the page takes these over without knowing about the page. */
  --primary-color: var(--accent);
  --ha-card-border-radius: var(--box);
  --silly-walks-held: var(--accent-text);
  /* What is visible of the window, less the header, the tabs, the floors and
     the card's own padding and legend. */
  --silly-walks-plan-max-height: max(240px, calc(100dvh - 330px));

  display: block;
  box-sizing: border-box;
  /* Home Assistant pads the container by the safe areas, so the bar at the
     bottom is clear of the edge of the phone without an inset of its own. */
  height: calc(100vh - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px));
  height: calc(100dvh - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px));
  background: var(--primary-background-color);
  color: var(--primary-text-color);
  font: 400 15px/1.4 var(--ha-font-family-body, Roboto, system-ui, sans-serif);
}

:host(.dark) {
  --accent-text: var(--ha-family-accent-text, #84d1fd);
  --accent-soft: rgba(132, 209, 253, 0.17);
  --soft: rgba(255, 255, 255, 0.1);
  --hatch: rgba(255, 255, 255, 0.2);
  --line: rgba(255, 255, 255, 0.5);
}
:host(.narrow) { --silly-walks-plan-max-height: max(200px, calc(100dvh - 400px)); }

*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
h1, h2, h3, p { margin: 0; }
h1, h2, h3 { font-size: 18px; font-weight: 600; line-height: 1.3; }
strong { font-weight: 600; }
.small { font-size: 13px; font-weight: 400; color: var(--secondary-text-color); }
.value, .small, .status, time, .count { font-variant-numeric: tabular-nums; }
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
svg.symbol { flex: none; display: block; width: 20px; height: 20px; fill: currentColor; }
svg.logo { flex: none; display: block; width: 34px; height: 34px; }

button, .button {
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: inherit;
  text-decoration: none;
  cursor: pointer;
}
:focus-visible { outline: 2px solid var(--accent-text); outline-offset: 2px; }
[disabled], [aria-disabled='true'] { opacity: 0.45; cursor: default; }

/* ---------- Frame: only the middle scrolls, nothing is position: fixed ---------- */

/* Head and content stand in the middle, at most --page-width wide. The middle
   still spans the window, so its scrollbar stays at the window's edge. The
   percentage is resolved only as a grid column. A plan takes the whole width,
   and the head goes along. */
.frame {
  --edge: max(0px, (100% - var(--page-width)) / 2);
  display: grid;
  height: 100%;
  grid-template:
    '. brand tabs .' auto
    'middle middle middle middle' minmax(0, 1fr)
    / var(--edge) auto minmax(0, 1fr) var(--edge);
}
.frame:has(.content.full) { --page-width: 100%; }
.brand {
  grid-area: brand;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 12px 16px;
  white-space: nowrap;
}
.menu {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  border-radius: 50%;
}
.menu .symbol { width: 24px; height: 24px; }
.middle { grid-area: middle; min-width: 0; overflow: hidden auto; }
/* The panel fills the middle, so its focus ring lies inside. */
.panel { min-height: 100%; }
.panel:focus-visible { outline-offset: -2px; }

/* What a tab puts into the panel: boxes on twelve columns, half the width each
   unless they say otherwise. A plan may take the whole width of the window. */
.content {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  align-content: start;
  align-items: start;
  gap: var(--s3);
  width: 100%;
  max-width: var(--page-width);
  margin: 0 auto;
  padding: 4px 16px 24px;
}
.content > * { grid-column: span 6; }
.content > .wide, .content > .empty { grid-column: 1 / -1; }
.content > .third { grid-column: span 4; }
.content > .two-thirds { grid-column: span 8; }
/* A column of Today: its sections one below the other. */
.stack { display: grid; align-content: start; gap: var(--s3); min-width: 0; }

/* Tabs, wide: one rounded group beside the name, the open one filled. */
.tabs {
  grid-area: tabs;
  place-self: center start;
  display: flex;
  gap: 2px;
  margin: 12px 0;
  padding: 4px;
  border-radius: 99px;
  background: var(--soft);
}
.tab {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: var(--tap);
  padding: 0 14px;
  border-radius: 99px;
  color: inherit;
  text-decoration: none;
  white-space: nowrap;
}
.tab[aria-selected='true'] { background: var(--accent); color: var(--on-accent); font-weight: 600; }
/* The number on a tab. */
.count {
  display: inline-grid;
  place-items: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 99px;
  background: var(--notice);
  color: var(--on-notice);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
}

/* Tabs, narrow: the bar at the bottom, the symbol above the word. */
:host(.narrow) .frame {
  grid-template: 'brand' auto 'middle' minmax(0, 1fr) 'tabs' auto / minmax(0, 1fr);
}
:host(.narrow) .brand { padding: 8px 12px; }
:host(.narrow) .content { grid-template-columns: minmax(0, 1fr); gap: 12px; padding: 4px 12px 24px; }
:host(.narrow) .content > * { grid-column: 1 / -1; }
:host(.narrow) .stack { gap: 12px; }
:host(.narrow) .tabs {
  justify-self: stretch;
  gap: 0;
  margin: 0;
  padding: 6px 2px 8px;
  border-top: 1px solid var(--divider-color);
  border-radius: 0;
  background: var(--card-background-color);
}
:host(.narrow) .tab {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  padding: 0;
  border-radius: var(--part);
  color: var(--secondary-text-color);
  font-size: 12px;
}
:host(.narrow) .tab .symbol {
  box-sizing: content-box;
  width: 22px;
  height: 22px;
  padding: 4px 15px;
  border-radius: 99px;
}
/* The number lies at the upper right of the symbol and takes no space. */
:host(.narrow) .tab .count { position: absolute; top: 0; left: calc(50% + 6px); }
:host(.narrow) .tab[aria-selected='true'] { background: none; color: var(--accent-text); }
:host(.narrow) .tab[aria-selected='true'] .symbol { background: var(--accent-soft); }
:host(.narrow) .tab:focus-visible { outline-offset: -2px; }

/* ---------- States: always with a mark and words, never only a colour ---------- */

.status {
  display: flex;
  align-items: center;
  gap: var(--s3);
  padding: var(--s3);
  border-radius: var(--box);
  background: var(--soft); /* state unknown, also for old data */
}
.status strong { display: block; font-size: 18px; line-height: 1.3; }
.status > .text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.ok { background: var(--ok-soft); }
.notice { background: var(--notice-soft); }
.problem { background: var(--problem-soft); }
.mark {
  flex: none;
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 50%;
}
.mark.little { width: 20px; height: 20px; }
.mark.little .symbol { width: 14px; height: 14px; }
.mark.ok { background: var(--ok); color: var(--on-accent); }
.mark.notice { background: var(--notice); color: var(--on-notice); }
.mark.problem { background: var(--problem); color: var(--on-accent); }
.mark.unknown { border: 2px dashed var(--secondary-text-color); font-weight: 600; }
.mark .symbol { width: 24px; height: 24px; }
.box > .head { display: flex; align-items: center; gap: var(--s3); }
.box > .head > .text { flex: 1; min-width: 0; }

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

/* The house of Today: the floors below a roof, each a row whose whole area is
   the link to its plan; the rooms as windows, at least 96 x 84 px. They share the
   whole width of the row and wrap when there is no space. */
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

/* Unknown is hatched, never drawn as empty. */
.hatched, .window.unknown {
  background-image: repeating-linear-gradient(135deg, var(--hatch) 0 2px, transparent 2px 8px);
}

/* ---------- Box and rows: a line, no shadow ---------- */

.box {
  min-width: 0;
  padding: var(--s3);
  border: 1px solid var(--divider-color);
  border-radius: var(--box);
  background: var(--card-background-color);
}
/* A box that could not be loaded: what does not work, why, and Try again. */
.box.problem { border-color: transparent; background: var(--problem-soft); }
.box > h2 { margin-bottom: var(--s2); }
.row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: var(--tap);
  padding: 8px 0;
  border-top: 1px solid var(--divider-color);
}
.row:first-child, h2 + .row { border-top: 0; }
.row > .text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
/* The sign stands beside the title, also when text and buttons follow below. */
.row:has(> .mark) { align-items: flex-start; }
.row .small { display: block; }
.row > .value { font-weight: 600; text-align: right; }
.actions { display: flex; flex-wrap: wrap; gap: var(--s2); margin-top: 12px; }

/* A row that is a link: round symbol, two lines, an arrow; all of it pressed. */
a.row, button.row { color: inherit; text-decoration: none; text-align: inherit; cursor: pointer; }
.row > .round {
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--soft);
}
.row > .arrow { color: var(--secondary-text-color); }

/* The line after pressing: a check mark and small text. It belongs to the row
   above it, whose padding is the distance; what follows stands apart. */
.done {
  display: flex;
  align-items: center;
  gap: var(--s1);
  font-size: 13px;
  color: var(--secondary-text-color);
}
.done .symbol { width: 16px; height: 16px; }
.done + .stack { margin-top: var(--s3); }

/* ---------- To operate: round and at least 44 px to tap ---------- */

.button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: var(--tap);
  padding: 0 18px;
  border-radius: 99px;
  background: var(--soft);
}
.button.main { background: var(--accent); color: var(--on-accent); font-weight: 600; }
.button.plain { padding: 0 12px; background: none; color: var(--accent-text); font-weight: 600; }
/* One of a few: a rounded group, the chosen one filled. 36 px to see, the
   taps are taken on 44 px. */
.group {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 4px;
  border-radius: 99px;
  background: var(--soft);
}
.group > button, .group > a {
  position: relative;
  display: inline-flex;
  align-items: center;
  color: inherit;
  text-decoration: none;
  min-height: 36px;
  padding: 0 14px;
  border-radius: 99px;
}
.group > button::after, .group > a::after { content: ''; position: absolute; inset: -4px 0; }
.group > [aria-checked='true'], .group > [aria-pressed='true'], .group > [aria-current='page'] {
  background: var(--accent);
  color: var(--on-accent);
  font-weight: 600;
}

/* The same group made of radio buttons in labels: the real input lies over the
   label, invisible, so it takes the taps and the focus. */
.group > label {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 0 14px;
  border-radius: 99px;
  cursor: pointer;
}
.group > label::after { content: ''; position: absolute; inset: -4px 0; }
.group > label > input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.group > label:has(:checked) { background: var(--accent); color: var(--on-accent); font-weight: 600; }
.group > label:has(:focus-visible) { outline: 2px solid var(--accent-text); outline-offset: 2px; }
/* A row of a name and a control that goes below the name when there is no space. */
fieldset.row { flex-wrap: wrap; margin: 0; min-width: 0; border-width: 1px 0 0; border-style: solid; border-color: var(--divider-color); }
fieldset.row:first-child, h2 + fieldset.row { border-top-width: 0; }

/* The floors above a plan: a group of links, or a select when there are many. */
.floors { grid-column: 1 / -1; min-width: 0; }
.floors label { display: block; margin-bottom: var(--s1); }
.floors select {
  min-height: var(--tap);
  max-width: 100%;
  padding: 0 var(--s3);
  border: 1px solid var(--line);
  border-radius: var(--part);
  background: var(--card-background-color);
  color: inherit;
  font: inherit;
}
.floors .group > a { min-height: var(--tap); }

/* A switch: an input type="checkbox" with role="switch" inside a label that
   takes the taps on 48 px. Off only a line and a small dot, on filled. */
.toggle { display: inline-flex; align-items: center; gap: 12px; min-height: 48px; cursor: pointer; }
.switch {
  appearance: none;
  flex: none;
  width: 44px;
  height: 26px;
  margin: 0;
  border: 1px solid var(--line);
  border-radius: 99px;
  background: radial-gradient(circle at 12px 50%, var(--line) 0 5px, transparent 5.5px);
  cursor: pointer;
}
.switch:checked {
  border-color: var(--accent);
  background: radial-gradient(circle at calc(100% - 12px) 50%, var(--on-accent) 0 9px, transparent 9.5px) var(--accent);
}

@media (hover: hover) {
  .menu:hover, .tab:not([aria-selected='true']):hover, .button:not([disabled], [aria-disabled='true']):hover {
    background-image: linear-gradient(var(--soft) 0 0);
  }
}

/* ---------- Empty: the icon, one sentence, at most one button ---------- */

.empty {
  display: grid;
  justify-items: center;
  gap: var(--s2);
  padding: 48px 24px;
  text-align: center;
}
.empty .logo { width: 72px; height: 72px; }

/* ---------- Loading: quiet grey shapes of what is coming ---------- */

.loading { display: grid; gap: var(--s3); }
.loading > .shape { border-radius: var(--part); background: var(--soft); }
.loading > .status-shape { height: 70px; }
.loading > .box-shape { height: 240px; }
@media (prefers-reduced-motion: no-preference) {
  .loading > .shape { animation: breathe 1.6s ease-in-out infinite alternate; }
}
@keyframes breathe {
  from { opacity: 1; }
  to { opacity: 0.5; }
}

@media (prefers-reduced-motion: reduce) {
  * { animation: none !important; transition: none !important; }
}
`;
