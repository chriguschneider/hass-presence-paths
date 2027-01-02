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
/* Step by step: a step that was not open yet is no link, and nothing sticks out at 320 px. */
.steps a:not([href]) { cursor: default; }
.ways { min-width: 0; }
.ways .choice a { white-space: normal; text-align: center; }
.row.setting > .mark { flex: none; }
.row.setting .text, .status > div { min-width: 0; overflow-wrap: anywhere; }
.status .quip { display: block; }
`;
