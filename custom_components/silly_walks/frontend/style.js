export const FADE_MS = 600;

// Colours are theme variables with fallbacks, so light and dark themes work.
export const STYLE = `
  :host { display: block; }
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
  .room path {
    fill: none; stroke: var(--divider-color, #e0e0e0);
    stroke-width: 2px; vector-effect: non-scaling-stroke; stroke-linecap: square;
  }
  .room text { fill: var(--secondary-text-color, #727272); }
  /* Much lighter than an occupied place: the room is the background. */
  .room-fill { fill: transparent; stroke: none; }
  .room-fill.occupied {
    fill: var(--silly-walks-occupied, var(--success-color, #43a047));
    fill-opacity: var(--silly-walks-room-opacity, 0.1);
  }
  .room-fill.unknown { fill: url(#sw-hatch); }
  .legend .room-fill.occupied { stroke: var(--divider-color, #e0e0e0); stroke-width: 1px; }
  .place rect {
    fill: transparent; stroke: var(--primary-text-color, #212121);
    stroke-width: 1px; vector-effect: non-scaling-stroke;
  }
  .place.occupied rect {
    fill: var(--silly-walks-occupied, var(--success-color, #43a047));
    fill-opacity: var(--silly-walks-place-opacity, 0.35);
  }
  .place.unknown rect, .floor-unknown { fill: url(#sw-hatch); }
  .legend .place.unknown rect { fill: url(#sw-hatch-legend); }
  .hatch line {
    stroke: var(--secondary-text-color, #727272); stroke-opacity: 0.6;
    stroke-width: 1.5px; vector-effect: non-scaling-stroke;
  }
  .floor-unknown { pointer-events: none; }
  .place text { fill: var(--primary-text-color, #212121); }
  .floor-mark { fill: var(--secondary-text-color, #727272); text-anchor: end; font-weight: bold; }
  .sensor .dot { fill: var(--secondary-text-color, #727272); }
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
    fill: none; stroke: var(--silly-walks-held, var(--success-color, #43a047));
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
  .legend {
    display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 8px;
    color: var(--secondary-text-color, #727272); font-size: 0.9em;
  }
  .legend span { display: inline-flex; align-items: center; gap: 6px; }
  .legend svg { width: 14px; height: 14px; }
  .legend .person { transition: none; }
  .legend label { display: inline-flex; align-items: center; gap: 6px; }
  .legend .row { flex-basis: 100%; }
  .legend .swatch { display: inline-block; width: 12px; height: 12px; border-radius: 2px; }
  .legend .ramp { display: inline-block; width: 64px; height: 10px; border-radius: 2px; }
  .views { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
  .views button {
    font: inherit; padding: 4px 12px; cursor: pointer; border-radius: 16px;
    border: 1px solid var(--divider-color, #e0e0e0); background: transparent;
    color: var(--primary-text-color, #212121);
  }
  .views button[aria-pressed='true'] {
    background: var(--primary-color, #03a9f4); border-color: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  .plan image.heat { image-rendering: pixelated; }
  /* People and occupancy are live; the heat map and coverage leave them out. */
  .plan.quiet .people, .plan.quiet .held-places, .plan.quiet .count { display: none; }
  .plan.quiet .room .mark, .plan.quiet .room-fills { display: none; }
  .plan.quiet .place.occupied rect, .plan.quiet .place.unknown rect { fill: transparent; }
  .plan.quiet .floor-unknown, .plan.quiet .floor-mark { display: none; }
  .plan.coverage .sensor { cursor: pointer; }
  .plan.coverage .sensor.dimmed { opacity: 0.35; }
  .room-coverage { margin-top: 8px; color: var(--secondary-text-color, #727272); font-size: 0.9em; }
  .room-coverage p { margin: 0 0 4px; }
  .room-coverage ul { margin: 0; padding-left: 20px; }
  .room-coverage > ul { padding-left: 0; list-style: none; }
  .room-coverage > ul > li > span { color: var(--primary-text-color, #212121); }
  .note, .moved { margin-top: 8px; }
  .note:empty { display: none; }
`;
