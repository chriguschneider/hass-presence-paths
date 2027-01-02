// What Setup needs on top of design.js and style.js (ADR-0015). Only the
// variables of design.js: no colour and no size of its own.

export const SETUP_STYLE = `
/* Areas and Connections stand one below the other in the wide column. */
.setup-col { display: grid; gap: var(--s3); align-content: start; min-width: 0; }
.setup-col > .box { min-width: 0; }
/* Names and floors can be long: they wrap, nothing scrolls sideways. */
.setup-col .row .text { min-width: 0; overflow-wrap: anywhere; }
/* The buttons that lead to Home Assistant's own pages carry long texts. */
.content a.button:not(.round-only) { white-space: normal; text-align: start; }
/* People and House: the colours to choose from, ten round buttons of 44 px with a dot of 28 px. */
.swatches { display: flex; flex-wrap: wrap; justify-content: flex-end; max-width: 240px; }
.swatch { position: relative; display: grid; place-items: center; width: var(--tap); height: var(--tap); cursor: pointer; }
.swatch > input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.swatch .dot { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; color: var(--card-background-color); background: var(--swatch); }
.swatch .check { display: none; }
.swatch > input:checked + .dot .check { display: grid; }
.swatch .check .symbol { width: 18px; height: 18px; }
.swatch:has(> input:focus-visible) { outline: 2px solid var(--accent-text); outline-offset: -2px; border-radius: 50%; }
/* The select's arrow points down. */
.select > .symbol { transform: rotate(90deg); }
.setting .select { min-width: 0; }
.setting .select select { text-overflow: ellipsis; }
/* Step by step: a step that was not open yet is no link, and nothing sticks out at 320 px. */
.steps a:not([href]) { cursor: default; }
.ways { min-width: 0; }
.ways .choice a { white-space: normal; text-align: center; }
.row.setting > .mark { flex: none; }
.row.setting .text, .status > div { min-width: 0; overflow-wrap: anywhere; }
.status .quip { display: block; }
`;
