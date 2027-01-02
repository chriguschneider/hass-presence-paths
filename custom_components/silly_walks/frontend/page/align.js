// Setup > Picture of the floor > "Two points you know" (ADR-0013): an admin taps
// two known points, each first on the picture, then on the plan, and the page
// sends them as `silly_walks/picture/align`. The plan here is an outline of the
// rooms drawn with the card's geometry; the layout comes from `silly_walks/live`,
// of which only the first message (the layout) is kept: no position is read.
import { LIVE_COMMAND } from '../config.js';
import { roomOutline, outlinePath, viewBoxFor } from '../geometry.js';
import { setChildren, setText, textsOf } from './texts.js';

export const COMMAND_ALIGN = 'silly_walks/picture/align';
/** A tap on the plan within this many screen pixels of a room corner snaps to it. */
export const SNAP_PX = 22;
/** How long after a refused layout the box waits before it asks again. */
export const RETRY_MS = 5000;

export const TEXTS = {
  en: {
    title: 'Two points you know',
    help: 'Tap two points whose place you know, for example two corners of rooms: each first on the picture, then on the plan. The picture is then moved and scaled to fit.',
    no_rooms: 'Add the rooms first.',
    picture: 'Picture',
    plan: 'Plan',
    next_picture_1: 'Tap point 1 on the picture.',
    next_plan_1: 'Tap point 1 on the plan.',
    next_picture_2: 'Tap point 2 on the picture.',
    next_plan_2: 'Tap point 2 on the plan.',
    keys: 'With the keyboard: arrow keys move the cross, Enter sets the point.',
    again: 'Start again',
    saving: 'Saving',
    fits: 'Saved: both points fit',
    too_close: 'The two points are too close together. Tap two points further apart.',
    not_saved: 'Not saved.',
    no_answer: 'Home Assistant does not answer.',
    picture_label: 'Picture, tap or use the arrow keys and Enter',
    plan_label: 'Plan of the rooms, tap or use the arrow keys and Enter',
    picture_alt: 'Day picture of the floor',
  },
  de: {
    title: 'Zwei bekannte Punkte',
    help: 'Tippe zwei Punkte an, deren Lage bekannt ist, zum Beispiel zwei Zimmerecken: jeden zuerst auf dem Bild, dann auf dem Plan. Danach wird das Bild passend geschoben und skaliert.',
    no_rooms: 'Lege zuerst die Räume an.',
    picture: 'Bild',
    plan: 'Plan',
    next_picture_1: 'Tippe Punkt 1 auf dem Bild an.',
    next_plan_1: 'Tippe Punkt 1 auf dem Plan an.',
    next_picture_2: 'Tippe Punkt 2 auf dem Bild an.',
    next_plan_2: 'Tippe Punkt 2 auf dem Plan an.',
    keys: 'Mit der Tastatur: Pfeiltasten bewegen das Kreuz, Enter setzt den Punkt.',
    again: 'Neu beginnen',
    saving: 'Speichert',
    fits: 'Gespeichert: beide Punkte passen',
    too_close: 'Die beiden Punkte liegen zu nah beieinander. Tippe zwei Punkte weiter auseinander an.',
    not_saved: 'Nicht gespeichert.',
    no_answer: 'Home Assistant antwortet nicht.',
    picture_label: 'Bild, antippen oder mit Pfeiltasten und Enter bedienen',
    plan_label: 'Plan der Räume, antippen oder mit Pfeiltasten und Enter bedienen',
    picture_alt: 'Tagbild des Stockwerks',
  },
};

const SVG = 'http://www.w3.org/2000/svg';

function svgNode(tag, attributes = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/**
 * The revision of a picture from its address (`?v=`). The signature in the same
 * address differs with every message, so only this tells another picture.
 */
export function revisionOf(url) {
  if (typeof url !== 'string') return null;
  try {
    return new URL(url, 'http://localhost').searchParams.get('v');
  } catch {
    return null;
  }
}

/** The corners of all boxes of all rooms, on the plan (y up). */
export function cornersOf(layout) {
  const corners = [];
  for (const room of layout?.rooms ?? []) {
    for (const box of room.boxes ?? []) {
      for (const x of [box.x_from, box.x_to]) for (const y of [box.y_from, box.y_to]) corners.push({ x, y });
    }
  }
  return corners;
}

/**
 * A point tapped on the plan, snapped to the nearest room corner within
 * `radius` screen pixels; `scale` is pixels per metre. Otherwise it stays.
 */
export function snapToCorner(layout, x, y, scale, radius = SNAP_PX) {
  let best = null;
  let bestDistance = radius / scale;
  for (const corner of cornersOf(layout)) {
    const distance = Math.hypot(corner.x - x, corner.y - y);
    if (distance <= bestDistance) {
      best = corner;
      bestDistance = distance;
    }
  }
  return best ? { x: best.x, y: best.y } : { x, y };
}

/**
 * What `silly_walks/picture/align` takes, from the four taps in the order they
 * were made: picture 1, plan 1, picture 2, plan 2. Picture values are divided by
 * the picture's width (so v runs up to height / width), plan values are metres,
 * y up.
 */
export function pointsFrom(taps) {
  return [0, 2].map((at) => ({
    picture: [taps[at].u, taps[at].v],
    plan: [taps[at + 1].x, taps[at + 1].y],
  }));
}

const KEY_MOVES = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/**
 * The box. `{ node, update({ hass, floorId, day, points }), stop }`: `day` is
 * `{ url, width, height }` of the picture, `points` the saved ones or null.
 */
export function createAlign() {
  const node = element('section', 'box wide align');
  const heading = element('h3');
  const help = element('p', 'small');
  const lost = element('p', 'small');
  const next = element('p', 'align-next');
  next.setAttribute('role', 'status');
  const keys = element('p', 'small');
  const sides = element('div', 'align-sides');

  function side(kind) {
    const block = element('div', 'stack');
    const title = element('h4');
    const frame = element('div', `align-frame align-${kind}`);
    frame.tabIndex = 0;
    frame.setAttribute('role', 'group');
    const overlay = svgNode('svg', { class: 'align-overlay', focusable: 'false', 'aria-hidden': 'true' });
    block.append(title, frame);
    return { block, title, frame, overlay };
  }
  const pic = side('picture');
  const plan = side('plan');
  const image = element('img');
  image.className = 'align-image';
  pic.frame.append(image, pic.overlay);
  plan.frame.append(plan.overlay);
  sides.append(pic.block, plan.block);

  const again = element('button', 'button');
  again.type = 'button';
  const answer = element('p', 'answer');
  answer.setAttribute('role', 'status');
  const actions = element('div', 'actions');
  actions.append(again);

  let context = null;
  let floorId = null;
  let layout = null;
  let sub = null;
  let refused = false;
  let retryAfter = 0;
  let taps = [];
  let status = null;
  let busy = false;
  let stopped = false;
  let viewBox = null;
  /** The revision `v` of the day picture's address, null without one. */
  let revision = null;
  const cross = { picture: null, plan: null };

  const result = { node, update, stop };

  function unsubscribe() {
    const token = sub;
    sub = null;
    if (token?.unsub) {
      try {
        token.unsub();
      } catch {
        // A closed connection has nothing to stop.
      }
    }
  }

  function subscribe() {
    const hass = context?.hass;
    if (!hass?.connection || sub?.id === floorId) return;
    // After a refusal the next update tries again, but not at every update of `hass`.
    if (Date.now() < retryAfter) return;
    unsubscribe();
    layout = null;
    const token = { id: floorId, unsub: null, done: false };
    sub = token;
    const finish = () => {
      // The layout is all this needs: stop before the first position arrives.
      token.done = true;
      if (token.unsub) {
        const unsub = token.unsub;
        token.unsub = null;
        try {
          unsub();
        } catch {
          // Already closed.
        }
      }
    };
    Promise.resolve(
      hass.connection.subscribeMessage(
        (received) => {
          if (sub !== token || token.done || received?.type !== 'layout') return;
          layout = received;
          refused = false;
          finish();
          render();
        },
        { type: LIVE_COMMAND, entry_id: floorId },
      ),
    ).then(
      (unsub) => {
        if (sub === token && !token.done) token.unsub = unsub;
        else unsub();
      },
      () => {
        // No layout, no plan: the box says so, and a later update asks again.
        if (sub !== token) return;
        sub = null;
        refused = true;
        retryAfter = Date.now() + RETRY_MS;
        render();
      },
    );
  }

  /** The taps or, with none, the saved points, as `{ picture: [{u, v}], plan: [{x, y}] }` marks. */
  function marks() {
    if (taps.length) {
      return {
        picture: taps.filter((tap) => tap.u !== undefined).map((tap) => ({ u: tap.u, v: tap.v })),
        plan: taps.filter((tap) => tap.x !== undefined).map((tap) => ({ x: tap.x, y: tap.y })),
      };
    }
    const points = context?.points;
    if (!Array.isArray(points) || points.length !== 2) return { picture: [], plan: [] };
    return {
      picture: points.map((point) => ({ u: point.picture[0], v: point.picture[1] })),
      plan: points.map((point) => ({ x: point.plan[0], y: point.plan[1] })),
    };
  }

  function expected() {
    if (taps.length >= 4) return null;
    return taps.length % 2 === 0 ? 'picture' : 'plan';
  }

  function drawMark(group, at, index, size) {
    group.append(
      svgNode('circle', { class: 'align-mark', cx: at.x, cy: at.y, r: size }),
      Object.assign(svgNode('text', { class: 'align-mark-text', x: at.x, y: at.y, 'font-size': size * 1.4, 'text-anchor': 'middle', 'dominant-baseline': 'central' }), {
        textContent: String(index + 1),
      }),
    );
  }

  function drawCross(group, at, size) {
    group.append(
      svgNode('path', { class: 'align-cross', d: `M${at.x - size * 2} ${at.y}H${at.x + size * 2}M${at.x} ${at.y - size * 2}V${at.y + size * 2}` }),
    );
  }

  function ratio() {
    const day = context?.day;
    return day && day.width > 0 ? day.height / day.width : 0.75;
  }

  function renderSides(texts) {
    const shown = marks();
    const want = expected();
    // Picture: units of the picture's width, so the box is 1 wide and `ratio` high.
    const high = ratio();
    pic.overlay.setAttribute('viewBox', `0 0 1 ${high}`);
    const picSize = 0.025;
    const picGroup = svgNode('g');
    shown.picture.forEach((mark, index) => drawMark(picGroup, { x: mark.u, y: mark.v }, index, picSize));
    if (want === 'picture') drawCross(picGroup, cross.picture ?? { x: 0.5, y: high / 2 }, picSize);
    pic.overlay.replaceChildren(picGroup);

    const box = viewBox;
    plan.overlay.setAttribute('viewBox', `${box.x} ${box.y} ${box.width} ${box.height}`);
    const planSize = box.width * 0.025;
    const planGroup = svgNode('g');
    const walls = [];
    for (const room of layout.rooms ?? []) walls.push(...roomOutline(room.boxes));
    planGroup.append(svgNode('path', { class: 'align-walls', d: outlinePath(walls) }));
    shown.plan.forEach((mark, index) => drawMark(planGroup, { x: mark.x, y: mark.y === 0 ? 0 : -mark.y }, index, planSize));
    if (want === 'plan') {
      const at = cross.plan ?? { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      drawCross(planGroup, at, planSize);
    }
    plan.overlay.replaceChildren(planGroup);
    plan.frame.style.aspectRatio = `${box.width} / ${box.height}`;
    pic.frame.style.aspectRatio = `1 / ${high}`;

    setText(pic.title, texts.picture);
    setText(plan.title, texts.plan);
    pic.frame.setAttribute('aria-label', texts.picture_label);
    plan.frame.setAttribute('aria-label', texts.plan_label);
    const src = context.day?.url ?? null;
    if (src && image.getAttribute('src') !== src) image.setAttribute('src', src);
    image.setAttribute('alt', texts.picture_alt);
  }

  function message(texts) {
    if (!status) return '';
    if (status.kind === 'saving') return texts.saving;
    if (status.kind === 'fits') return texts.fits;
    if (status.kind === 'close') return texts.too_close;
    return [texts.not_saved, status.reason || texts.no_answer].join(' ');
  }

  function render() {
    if (!context || stopped) return;
    const texts = textsOf(TEXTS, context.hass);
    setText(heading, texts.title);
    setText(help, texts.help);
    setText(keys, texts.keys);
    setText(again, texts.again);
    const children = [heading, help];
    if (!layout) {
      // Before the layout arrives nothing is drawn, and nothing claims there are no rooms.
      if (refused) {
        setText(lost, texts.no_answer);
        children.push(lost);
      }
      setChildren(node, children);
      return;
    }
    const withRooms = (layout.rooms ?? []).some((room) => (room.boxes ?? []).length > 0);
    if (!withRooms) {
      setText(lost, texts.no_rooms);
      setChildren(node, [...children, lost]);
      return;
    }
    viewBox = viewBoxFor(layout);
    renderSides(texts);
    const want = expected();
    const nextKey = want ? `next_${want}_${taps.length < 2 ? 1 : 2}` : null;
    setText(next, nextKey ? texts[nextKey] : '');
    const line = message(texts);
    setText(answer, line);
    answer.className = status && status.kind !== 'fits' && status.kind !== 'saving' ? 'answer problem' : 'answer';
    again.setAttribute('aria-disabled', busy ? 'true' : 'false');
    const list = [...children, next, sides, keys];
    if (line) list.push(answer);
    if (taps.length) list.push(actions);
    setChildren(node, list);
  }

  async function send() {
    const points = pointsFrom(taps);
    const started = floorId;
    const picture = revision;
    busy = true;
    status = { kind: 'saving' };
    render();
    let result;
    try {
      await context.hass.callWS({ type: COMMAND_ALIGN, entry_id: started, points });
      result = { kind: 'fits' };
    } catch (error) {
      const text = typeof error === 'string' ? error : String(error?.message ?? '').trim();
      result = /too close/i.test(text) ? { kind: 'close' } : { kind: 'error', reason: text };
    }
    // Another floor or another picture meanwhile: the answer is no news there.
    if (floorId === started && revision === picture) {
      busy = false;
      // Saved or refused: the taps are done with, and a refusal can be repeated.
      taps = [];
      status = result;
    }
    if (!stopped) render();
  }

  /** A tap on one side, in that side's own units. Only the side asked for counts. */
  function tap(kind, value) {
    if (busy || !layout || expected() !== kind) return;
    if (taps.length === 0) status = null;
    taps.push(value);
    cross[kind] = null;
    if (taps.length === 4) send();
    else render();
  }

  function pictureTap(u, v) {
    const high = ratio();
    tap('picture', { u: Math.min(Math.max(u, 0), 1), v: Math.min(Math.max(v, 0), high) });
  }

  function planTap(sx, sy) {
    // SVG y points down, the plan's up.
    const scale = planScale();
    const snapped = snapToCorner(layout, sx, sy === 0 ? 0 : -sy, scale);
    tap('plan', snapped);
  }

  function planScale() {
    const width = plan.frame.getBoundingClientRect().width;
    return width > 0 && viewBox ? width / viewBox.width : 1;
  }

  pic.frame.addEventListener('click', (event) => {
    const rect = pic.frame.getBoundingClientRect();
    if (rect.width <= 0) return;
    pictureTap((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.width);
  });
  plan.frame.addEventListener('click', (event) => {
    const rect = plan.frame.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || !viewBox) return;
    planTap(viewBox.x + ((event.clientX - rect.left) / rect.width) * viewBox.width, viewBox.y + ((event.clientY - rect.top) / rect.height) * viewBox.height);
  });

  function onKey(kind, event) {
    if (!layout) return;
    const high = ratio();
    if (event.key === 'Enter') {
      event.preventDefault();
      if (kind === 'picture') {
        const at = cross.picture ?? { x: 0.5, y: high / 2 };
        pictureTap(at.x, at.y);
      } else if (viewBox) {
        const at = cross.plan ?? { x: viewBox.x + viewBox.width / 2, y: viewBox.y + viewBox.height / 2 };
        planTap(at.x, at.y);
      }
      return;
    }
    const move = KEY_MOVES[event.key];
    if (!move) return;
    event.preventDefault();
    const factor = event.shiftKey ? 5 : 1;
    if (kind === 'picture') {
      const at = cross.picture ?? { x: 0.5, y: high / 2 };
      const step = 0.01 * factor;
      cross.picture = { x: Math.min(Math.max(at.x + move[0] * step, 0), 1), y: Math.min(Math.max(at.y + move[1] * step, 0), high) };
    } else if (viewBox) {
      const at = cross.plan ?? { x: viewBox.x + viewBox.width / 2, y: viewBox.y + viewBox.height / 2 };
      const step = (viewBox.width / 50) * factor;
      cross.plan = {
        x: Math.min(Math.max(at.x + move[0] * step, viewBox.x), viewBox.x + viewBox.width),
        y: Math.min(Math.max(at.y + move[1] * step, viewBox.y), viewBox.y + viewBox.height),
      };
    }
    render();
  }
  pic.frame.addEventListener('keydown', (event) => onKey('picture', event));
  plan.frame.addEventListener('keydown', (event) => onKey('plan', event));

  again.addEventListener('click', () => {
    if (busy) return;
    taps = [];
    status = null;
    cross.picture = null;
    cross.plan = null;
    render();
    pic.frame.focus();
  });

  function reset() {
    // An answer still on its way is dropped when it comes (see `send`).
    busy = false;
    taps = [];
    status = null;
    cross.picture = null;
    cross.plan = null;
  }

  function update(next) {
    context = next;
    const now = revisionOf(next.day?.url);
    if (next.floorId !== floorId) {
      floorId = next.floorId;
      refused = false;
      retryAfter = 0;
      reset();
      unsubscribe();
    } else if (now !== revision) {
      // Another day picture: the taps and the answer belong to the old one.
      reset();
    }
    revision = now;
    if (floorId) subscribe();
    render();
  }

  function stop() {
    stopped = true;
    unsubscribe();
  }

  return result;
}
