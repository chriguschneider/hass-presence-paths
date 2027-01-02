// What the page needs on top of the shared look (ADR-0011, amendment). The
// colours, sizes and building blocks are those of design.js, which goes into the
// shadow root first and is never edited here. This file brings no colour of its
// own: only the variables of design.js, its own and those of Home Assistant.

export const STYLE = `
:host {
  /* The card on the page takes these over without knowing about the page. */
  --ha-card-border-radius: var(--box);
  --silly-walks-held: var(--accent-text);
  /* What is visible of the window, less the header 76, the distances of the
     content 28, the line and padding of the card 34 and the row above the plan
     60 (floors and views on one line): 198, rounded up to 200. */
  --silly-walks-plan-max-height: max(240px, calc(100dvh - 200px));
}
.narrow { --silly-walks-plan-max-height: max(200px, calc(100dvh - 400px)); }

/* design.css keeps 88 px free for a main button; without one the page has none. */
.narrow:not(.has-action) .content { padding-bottom: 24px; }
.frame > .action[hidden] { display: none; }
/* Wide but not wide enough for the name: only the symbol shows, as on a phone. */
@container page (max-width: 700px) { .frame > .action { padding: 0 13px; } .frame > .action span { display: none; } }

/* The dialog: design.css has no backdrop. */
dialog.dialog { border: 0; color: inherit; }
dialog.dialog:not([open]) { display: none; }
dialog.dialog::backdrop { background: var(--mdc-dialog-scrim-color, rgba(0, 0, 0, 0.32)); }
.narrow dialog.dialog { margin: auto 0 0; width: 100%; max-width: 100%; }
.answer[hidden] { display: none; }
.answer .button { margin-left: auto; }
.answer .button[hidden], .answer > [hidden] { display: none; }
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

/* design.css does not draw the ring of a tab inside the bar, where it would be cut off. */
.narrow .tabs a:focus-visible { outline-offset: -2px; }

@media (hover: hover) {
  .menu:hover { background-image: linear-gradient(var(--soft) 0 0); }
}

/* ---------- A column of Today: its sections one below the other ---------- */

.stack { display: grid; align-content: start; gap: var(--s3); min-width: 0; }
.narrow .stack { gap: 12px; }

/* ---------- States and rows ---------- */

.status > .text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.box > .head { display: flex; align-items: center; gap: var(--s3); }
.box > .head > .text { flex: 1; min-width: 0; }
.row > .text { overflow-wrap: anywhere; }
/* The sign stands beside the title, also when text and buttons follow below. */
.row:has(> .mark) { align-items: flex-start; }
.row > .arrow { color: var(--secondary-text-color); }
/* A row of a name and a control that goes below the name when there is no space. */
fieldset.row { flex-wrap: wrap; margin: 0; min-width: 0; border-width: 1px 0 0; border-style: solid; border-color: var(--divider-color); }
fieldset.row:first-child, h2 + fieldset.row { border-top-width: 0; }

/* ---------- To operate ---------- */

/* One of a few as radio buttons in labels: design.css styles buttons and links,
   this gives the label the same look. The real input lies over it, invisible,
   so it takes the taps and the focus. */
.choice > label { display: flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; min-width: 36px; padding: 0 14px; border-radius: 99px; white-space: nowrap; position: relative; cursor: pointer; }
.choice > label::after { content: ''; position: absolute; inset: -4px 0; } /* 44 px to tap */
.choice > label:has(:checked) { background: var(--accent); color: var(--on-accent); font-weight: 600; }
.choice > label > input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.choice > label:has(:focus-visible) { outline: 2px solid var(--accent-text); outline-offset: 2px; }

/* A correction under a status: a question and a choice that wraps on a narrow screen. */
.correct { display: grid; justify-items: start; gap: var(--s2); margin-top: var(--s2); min-width: 0; }
.correct[hidden] { display: none; }
.choice.wraps { flex-wrap: wrap; border-radius: 22px; }

/* The floors above a plan: a choice of links that wraps, or a select when there are many. */
.floors { grid-column: 1 / -1; min-width: 0; }
.floors .choice { flex-wrap: wrap; }
/* Slotted into the card, it is no item of the grid of the page. */
silly-walks-card > .floors { grid-column: auto; }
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

/* Floors and rooms on the page: the areas of a floor stand in a grid, each with its two switches. */
.areas { display: grid; gap: var(--s3); grid-template-columns: repeat(auto-fill, minmax(min(260px, 100%), 1fr)); margin-top: var(--s3); }
fieldset.area { display: grid; align-content: start; gap: var(--s1); border: 0; padding: 0; margin: 0; min-width: 0; }
a.text-link { color: var(--accent-text); }
fieldset.area > legend { padding: 0; font-weight: 600; }
/* A signal of a room: its name, then role, minutes and remove, which wrap below it. */
.row.signal { flex-wrap: wrap; align-items: flex-start; }
.row.signal > .actions { margin-top: 0; flex-basis: 100%; align-items: center; }
/* design.css draws the stepper; here wider apart, and its value as narrow as the minutes. */
.stepper { gap: var(--s2); }
.stepper > .value { min-width: 5ch; font-variant-numeric: tabular-nums; }
/* "Add a signal": the box below the signals, a list of rows that are buttons. */
.signal-list { display: grid; gap: var(--s2); margin-top: var(--s3); }
.signal-list[hidden] { display: none; }
.signal-list .candidates { display: grid; gap: var(--s1); }
.signal-list .candidates > .row { width: 100%; text-align: left; cursor: pointer; }
.signal-list .candidates .small { overflow-wrap: anywhere; }
/* How a person's sleep is known: three rows that are radio buttons, the chosen one ticked. */
.sleep-mode > .row { text-align: left; background: none; border-left: 0; border-right: 0; border-bottom: 0; color: inherit; font: inherit; cursor: pointer; }
.sleep-mode > .row .tick { display: inline-flex; }
.sleep-mode > .row[aria-checked="false"] .tick { visibility: hidden; }
.sleep-mode .small:empty { display: none; }
/* The lists of entities of a person: the rows wrap their names, nothing scrolls sideways. */
.sleep-list { display: grid; gap: var(--s2); margin-top: var(--s3); }
.sleep-list > .text { display: grid; gap: var(--s1); }
.sleep-current { display: grid; min-width: 0; overflow-wrap: anywhere; }
.sleep-items { display: grid; gap: var(--s1); }
.sleep-items > .row { overflow-wrap: anywhere; }
/* The sleep times: a time field is as tall as what one taps. */
.setting input[type="time"] { min-height: var(--tap); font: inherit; color: inherit; }
/* The trial of the last 24 hours: certain is filled, unknown is hatched (ADR-0004). */
/* .bar i of design.js has the specificity of 0,1,1: these stay above it, whatever the order of the sheets. */
.trial-bar { height: 24px; margin-top: var(--s3); }
.trial-bar i { flex: none; }
.trial-bar i.trial-present { background: var(--present); }
.trial-bar i.trial-empty { background: var(--soft); }
.trial-bar i.trial-unknown { background: repeating-linear-gradient(135deg, var(--soft-strong) 0 2px, var(--soft) 2px 8px); }
.legend i.trial-present { background: var(--present); }
.legend i.trial-empty { background: var(--soft); }
.legend i.trial-unknown { background: repeating-linear-gradient(135deg, var(--soft-strong) 0 2px, var(--soft) 2px 8px); }
.trial-times { display: flex; justify-content: space-between; gap: var(--s1); margin-top: var(--s1); font-variant-numeric: tabular-nums; }
.trial-times > span { min-width: 0; }
/* The last 24 hours of the home, a person or a room (ADR-0010): the bar of design.css, 16 px high. */
.timeline .bar { height: 16px; }
.timeline .bar i { flex: none; }
.timeline .loading { height: 16px; }
.timeline .trial-times { font-size: 12px; }
.timeline .legend { margin-top: var(--s2); }
.timeline .timeline-failed { margin-top: var(--s2); }
.legend i.present { background: var(--present); }
.legend i.asleep { background: var(--asleep); }
.legend i.away { background: var(--soft); }
.button[aria-disabled='true'] { opacity: 0.4; cursor: default; }

/* What came of a change in Setup: it belongs to the row above it, what follows stands apart. */
.answer .symbol { width: 16px; height: 16px; }
.answer + .stack { margin-top: var(--s3); }

/* ---------- Loading: quiet grey shapes of what is coming ---------- */

.shapes { display: grid; gap: var(--s3); }
.shapes > .status-shape { height: 70px; }
.shapes > .box-shape { height: 240px; }

/* The rooms beside the plan, each a row that opens the page of the room. */
silly-walks-card > section[slot='rooms'] { margin-top: var(--s4); }
silly-walks-card > section[slot='rooms'] > a.row { display: flex; align-items: center; gap: var(--s3); min-height: var(--tap); }
silly-walks-card > section[slot='rooms'] > a.row > .text { flex: 1; min-width: 0; }

/* ---------- Today: the floors and their room cards ---------- */

/* .top, .rooms, .room, .round, .mark and .unknown-area come from design.css. */
.floor-list { display: grid; gap: var(--s4); }
.narrow .floor-list { gap: var(--s3); }
.top h2 { display: flex; align-items: center; gap: var(--s2); overflow-wrap: anywhere; }
ul.rooms { margin: 0; padding: 0; list-style: none; }
.rooms > li { display: grid; min-width: 0; } /* all cards of a row are equally high */
/* "Occupied since 14:05" is wider than a card on a phone: two even lines. */
.room .small { text-wrap: balance; }
/* The symbol chosen in Home Assistant: the one element of it the page uses. */
ha-icon.symbol { display: block; flex: none; width: 20px; height: 20px; --mdc-icon-size: 20px; }

/* ---------- Today: the house and the people ---------- */

.people { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: var(--s2); }
a.box { display: block; color: inherit; text-decoration: none; }
.people .box { padding: var(--s1) 12px; min-height: var(--tap); }
.people .round, .people .person { width: 32px; height: 32px; }
.people .text > * { display: block; overflow-wrap: anywhere; }

/* ---------- The page of the home: the rules in the order they are tried ---------- */

.rules { margin: 0; padding: 0; list-style: none; }
.rules > .row .text > * { display: block; overflow-wrap: anywhere; }
.rules > .row > .tag { flex: none; }
.rule-n { display: grid; place-items: center; flex: none; width: 32px; height: 32px; border-radius: 50%; background: var(--soft); font-weight: 600; font-variant-numeric: tabular-nums; }
.rules > .row[aria-current] .rule-n { background: var(--accent); color: var(--on-accent); }
.box > .small + .rules { margin-top: var(--s2); }
.box.wide > .row > .button { flex: none; }
.box.wide > .row > .text > .tag { margin-top: var(--s1); }

/* ---------- People: the list and the page of a person ---------- */

.people-tab > .box.third > .row .text > * { display: block; overflow-wrap: anywhere; }
.people-tab > .box.third > .row > .value { flex: none; }
.people-tab > .box.third > p.small { margin: var(--s1) 0 0; overflow-wrap: anywhere; }
.people-tab > .box.wide > .row .text > * { display: block; overflow-wrap: anywhere; }
.people-tab > .box.wide > p.small { margin: var(--s2) 0 0; }

/* ---------- Picture of the floor: the two points you know ---------- */

/* Side by side, below each other where one side would be narrower than 240 px. */
.align-sides { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: var(--s3); margin: var(--s3) 0; }
.align > .small { margin-bottom: var(--s2); }
.align-next { font-weight: 600; margin: var(--s3) 0 0; }
.align-frame { position: relative; width: 100%; min-width: 0; overflow: hidden; border: 1px solid var(--divider-color); border-radius: var(--box); cursor: crosshair; touch-action: manipulation; }
.align-image { display: block; width: 100%; height: 100%; object-fit: fill; }
.align-overlay { position: absolute; inset: 0; width: 100%; height: 100%; }
.align-walls { fill: none; stroke: var(--secondary-text-color); stroke-width: 2px; vector-effect: non-scaling-stroke; }
.align-cross { fill: none; stroke: var(--accent-text); stroke-width: 2px; vector-effect: non-scaling-stroke; }
.align-mark { fill: var(--accent); stroke: var(--card-background-color); stroke-width: 2px; vector-effect: non-scaling-stroke; }
.align-mark-text { fill: var(--on-accent); font-weight: 600; pointer-events: none; }
`;
