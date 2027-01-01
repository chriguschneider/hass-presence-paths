export const FADE_MS = 600;

// Colours are theme variables with fallbacks, so light and dark themes work.
// The states follow the design language of the page (ADR-0011, amendment):
// occupied is light blue, a place stronger than its room, with less opacity on
// a dark theme; what one presses keeps the theme's primary colour.
export const STYLE = `
  :host { display: block; font-size: 15px; }
  ha-card { --ha-card-header-font-size: 18px; }
  svg.plan {
    display: block; width: 100%; height: auto; overflow: visible;
    /* The page sets it, so that a plan is never higher than what is visible. */
    max-height: var(--silly-walks-plan-max-height, none);
  }
  /* Opened directly, the page may not have Home Assistant's ha-card yet, and
     an unknown element has no look. Give it the look of a card meanwhile; once
     ha-card is defined its own style applies. */
  ha-card:not(:defined) {
    display: block;
    background: var(--ha-card-background, var(--card-background-color, #fff));
    border: 1px solid var(--divider-color, #e0e0e0);
    border-radius: var(--ha-card-border-radius, 12px);
  }
  ha-card:not(:defined) .card-content { padding: 16px; }
  .plan text {
    font-family: var(--ha-font-family-body, sans-serif);
    /* An outline in the card's colour keeps names readable on coloured cells. */
    paint-order: stroke; stroke-linejoin: round;
    stroke: var(--ha-card-background, var(--card-background-color, #fff));
  }
  /* The room's outline only carries its title; the walls draw the lines. */
  .room path { fill: none; stroke: none; }
  /* Walls around the floor and between the rooms, above the cells of every
     view. Half of the outer wall lies outside the view box: the plan does not
     cut it (overflow: visible). */
  .wall {
    fill: none; stroke: var(--secondary-text-color, #727272);
    stroke-width: 3px; vector-effect: non-scaling-stroke; stroke-linecap: square;
    pointer-events: none;
  }
  .wall.outer { stroke-width: 5px; }
  /* Names lie on top of everything and take no taps: a sensor below stays choosable. */
  .names { pointer-events: none; }
  .room-name { fill: var(--primary-text-color, #212121); font-weight: 600; }
  .place-name { fill: var(--primary-text-color, #212121); font-weight: 400; }
  /* Much lighter than an occupied place: the room is the background. */
  .room-fill { fill: transparent; stroke: none; }
  .room-fill.occupied { fill: #84d1fd; fill-opacity: 0.27; }
  .room-fill.unknown { fill: url(#sw-hatch); }
  .legend .room-fill.occupied { stroke: var(--divider-color, #e0e0e0); stroke-width: 1px; }
  /* A place is two paths: the fill, and the line without what a wall draws. */
  .place .fill { fill: transparent; stroke: none; }
  .place .line {
    fill: none; stroke: var(--primary-text-color, #212121);
    stroke-width: 1px; vector-effect: non-scaling-stroke;
  }
  .place.occupied .fill { fill: #84d1fd; fill-opacity: 0.55; }
  :host(.dark) .place.occupied .fill { fill-opacity: 0.4; }
  .place.unknown .fill, .floor-unknown { fill: url(#sw-hatch); }
  .legend .place.unknown .fill { fill: url(#sw-hatch-legend); }
  .hatch line {
    stroke: var(--secondary-text-color, #727272); stroke-opacity: 0.6;
    stroke-width: 1.5px; vector-effect: non-scaling-stroke;
  }
  .floor-unknown { pointer-events: none; }
  .floor-mark { fill: var(--secondary-text-color, #727272); text-anchor: end; font-weight: bold; }
  /* A line in the card's colour keeps a sensor visible on a wall. */
  .sensor .dot {
    fill: var(--secondary-text-color, #727272);
    stroke: var(--ha-card-background, var(--card-background-color, #fff));
    stroke-width: 1.5px; vector-effect: non-scaling-stroke;
  }
  .legend .sensor .dot { stroke: none; }
  .sensor .fan { fill: url(#sw-fan); }
  .legend .sensor .fan { fill: var(--secondary-text-color, #727272); fill-opacity: 0.25; }
  .fan-stop { stop-color: var(--secondary-text-color, #727272); }
  .sensor.offline .dot {
    fill: var(--ha-card-background, var(--card-background-color, #fff));
    stroke: var(--secondary-text-color, #727272); stroke-dasharray: 2 2;
    stroke-width: 1.5px; vector-effect: non-scaling-stroke;
  }
  .sensor.offline .fan { display: none; }
  .sensor .tap { fill: transparent; pointer-events: all; }
  .held {
    fill: none; stroke: var(--silly-walks-held, var(--primary-color, #03a9f4));
    stroke-width: 2px; stroke-dasharray: 4 3; vector-effect: non-scaling-stroke;
  }
  .person {
    fill: var(--primary-color, #03a9f4);
    stroke: var(--card-background-color, #fff);
    stroke-width: 1.5px; vector-effect: non-scaling-stroke;
    transition: transform 1s linear, opacity ${FADE_MS}ms ease-out;
  }
  .person.gone { opacity: 0; }
  @media (prefers-reduced-motion: reduce) {
    .person { transition: none; }
  }
  .status { color: var(--secondary-text-color, #727272); margin-top: 8px; }
  .status:empty { display: none; }
  .status, .note, .moved { font-size: 13px; }
  .legend {
    display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 8px;
    color: var(--secondary-text-color, #727272); font-size: 13px;
  }
  .legend span { display: inline-flex; align-items: center; gap: 4px; }
  .legend svg { width: 14px; height: 14px; flex: none; }
  .legend .person { transition: none; }
  /* A layer of the heat map: the whole label takes taps on 44 px. */
  .legend label { display: inline-flex; align-items: center; gap: 4px; min-height: 44px; cursor: pointer; }
  .legend .row { flex-basis: 100%; }
  .legend .swatch { display: inline-block; width: 12px; height: 12px; border-radius: 2px; }
  .legend .ramp { display: inline-block; width: 64px; height: 10px; border-radius: 2px; }
  /* One rounded group on a quiet surface; 36 px to see, taps on 44 px. */
  /* Above the plan: the page's floors (slot), then the views. */
  .top {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 8px 16px; margin-bottom: 8px;
  }
  .views {
    display: inline-flex; flex-wrap: wrap; max-width: 100%; box-sizing: border-box;
    gap: 2px; padding: 4px; border-radius: 99px; background: rgba(0, 0, 0, 0.065);
  }
  :host(.dark) .views { background: rgba(255, 255, 255, 0.1); }
  .views button {
    position: relative; display: inline-flex; align-items: center; min-height: 36px;
    margin: 0; padding: 0 14px; border: 0; border-radius: 99px; background: none;
    font: inherit; color: var(--primary-text-color, #212121); cursor: pointer;
  }
  .views button::after { content: ''; position: absolute; inset: -4px 0; }
  .views button[aria-pressed='true'] {
    background: var(--primary-color, #03a9f4); color: var(--text-primary-color, #fff);
    font-weight: 600;
  }
  button:focus-visible, input:focus-visible, [role='button']:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4); outline-offset: 2px;
  }
  .plan image.heat { image-rendering: pixelated; }
  /* People and occupancy are live; the heat map and coverage leave them out. */
  .plan.quiet .people, .plan.quiet .held-places, .plan.quiet .count { display: none; }
  .plan.quiet .room-name .mark, .plan.quiet .room-fills { display: none; }
  .plan.quiet .place.occupied .fill, .plan.quiet .place.unknown .fill { fill: transparent; }
  .plan.quiet .floor-unknown, .plan.quiet .floor-mark { display: none; }
  .plan.coverage .sensor { cursor: pointer; }
  .plan.coverage .sensor.dimmed { opacity: 0.35; }
  .room-coverage { margin-top: 8px; color: var(--secondary-text-color, #727272); font-size: 13px; }
  .room-coverage p { margin: 0 0 4px; }
  .room-coverage ul { margin: 0; padding-left: 16px; }
  .room-coverage > ul { padding-left: 0; list-style: none; }
  .room-coverage > ul > li > span { color: var(--primary-text-color, #212121); }
  .note, .moved { margin-top: 8px; }
  .note:empty { display: none; }
  /* The page says it has room beside the plan; how much the card really has, its
     own width decides, because the sidebar may be open. Dashboards never set it. */
  :host([beside]) .card-content { container: plan / inline-size; }
  @container plan (min-width: 700px) {
    .top { margin-bottom: 16px; }
    .body { display: grid; grid-template-columns: minmax(0, 1fr) 260px; gap: 24px; align-items: start; }
    .side > .legend { margin-top: 0; }
    .side > .legend.live { flex-direction: column; gap: 8px; }
  }
`;
