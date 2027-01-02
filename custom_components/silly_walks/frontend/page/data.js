// The data of the page: one subscription to `silly_walks/overview` (ADR-0011)
// and what the page shows while there is none: loading, an error, no floor.
//
// Home Assistant's connection subscribes again by itself after it was lost,
// so the page asks again only after an error of its own subscription.
import { CARD_VERSION } from '../version.js';
import { symbol, logo } from './icons.js';
import { setChildren, setText, textsOf } from './texts.js';

export const OVERVIEW_COMMAND = 'silly_walks/overview';
/** A floor that is being reloaded keeps its picture this long; old data gets a line after it. */
export const RELOAD_HOLD_MS = 10000;
/** After an error of the subscription: again in 5 s. */
export const RETRY_MS = 5000;
/** Nothing is drawn while waiting for the first message this long. */
export const LOADING_MS = 1000;
/** Where an admin adds a floor. */
export const ADD_FLOOR_PATH = '/config/integrations/integration/silly_walks';

export const TEXTS = {
  en: {
    loading: 'Loading',
    error: 'The floors could not be loaded.',
    error_why: 'Home Assistant does not answer.',
    retry: 'Try again',
    no_floor_admin: 'There is no floor yet.',
    add_floor: 'Add a floor',
    no_floor: 'There is no floor you may see.',
    denied: 'You may not see this page.',
  },
  de: {
    loading: 'Wird geladen',
    error: 'Die Stockwerke konnten nicht geladen werden.',
    error_why: 'Home Assistant antwortet nicht.',
    retry: 'Nochmals',
    no_floor_admin: 'Es gibt noch kein Stockwerk.',
    add_floor: 'Stockwerk hinzufügen',
    no_floor: 'Es gibt kein Stockwerk, das du sehen darfst.',
    denied: 'Diese Seite darfst du nicht sehen.',
  },
};

/**
 * The floors to show: a floor whose `loaded` turned false keeps the picture it
 * had for RELOAD_HOLD_MS, so changing a setting does not make it blink.
 * `shown` are the floors shown last by id, `held` the start of each hold by id.
 * Returns the floors and the holds that go on.
 */
export function holdFloors(floors, shown, held, now) {
  const holding = new Map();
  const result = floors.map((floor) => {
    if (floor.loaded) return floor;
    const before = shown.get(floor.id);
    const since = held.get(floor.id) ?? (before?.loaded ? now : null);
    if (since === null || now - since >= RELOAD_HOLD_MS) return floor;
    holding.set(floor.id, since);
    return before;
  });
  return { floors: result, held: holding };
}

function callUnsub(unsub) {
  try {
    const result = unsub();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch {
    // The connection may be closed already.
  }
}

/**
 * The subscription of one page. `onChange()` is called whenever what
 * `snapshot()` returns may have changed: a message, an error, a timer.
 */
export function createOverview(onChange) {
  let hass = null;
  let sub = null;
  let retryTimer = null;
  let loadingTimer = null;
  let holdTimer = null;
  let lostTimer = null;
  let started = null;
  let message = null;
  let floors = [];
  let held = new Map();
  let failed = false;
  let lostAt = null;

  function changed() {
    onChange();
  }

  function clear(timer) {
    if (timer !== null) clearTimeout(timer);
    return null;
  }

  function lost(now) {
    if (message === null) return;
    lostAt = lostAt ?? now;
    // Also after stop(): the loss goes on, and its line may not be drawn yet.
    const left = lostAt + RELOAD_HOLD_MS - now;
    if (lostTimer !== null || left <= 0) return;
    lostTimer = setTimeout(() => {
      lostTimer = null;
      changed();
    }, left);
  }

  function apply(now) {
    const shown = new Map(floors.map((floor) => [floor.id, floor]));
    const result = holdFloors(message.floors ?? [], shown, held, now);
    floors = result.floors;
    held = result.held;
    holdTimer = clear(holdTimer);
    if (held.size > 0) {
      const next = Math.min(...[...held.values()].map((since) => since + RELOAD_HOLD_MS)) - now;
      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (message !== null) apply(Date.now());
        changed();
      }, Math.max(0, next));
    }
  }

  function onMessage(token, received) {
    if (sub !== token) return;
    message = received;
    failed = false;
    lostAt = null;
    lostTimer = clear(lostTimer);
    loadingTimer = clear(loadingTimer);
    apply(Date.now());
    changed();
  }

  function subscribe() {
    if (sub || retryTimer !== null || !hass?.connection) return;
    const token = { unsub: null };
    sub = token;
    if (message === null && !failed && loadingTimer === null) {
      started = started ?? Date.now();
      loadingTimer = setTimeout(() => {
        loadingTimer = null;
        changed();
      }, Math.max(0, started + LOADING_MS - Date.now()));
    }
    hass.connection
      .subscribeMessage((received) => onMessage(token, received), { type: OVERVIEW_COMMAND })
      .then(
        (unsub) => {
          if (sub === token) token.unsub = unsub;
          else callUnsub(unsub);
        },
        () => {
          if (sub !== token) return;
          sub = null;
          failed = true;
          loadingTimer = clear(loadingTimer);
          lost(Date.now());
          retryTimer = setTimeout(() => {
            retryTimer = null;
            subscribe();
          }, RETRY_MS);
          changed();
        },
      );
  }

  function retry() {
    retryTimer = clear(retryTimer);
    subscribe();
  }

  return {
    /** Called on every update of an element that is in the document. */
    connect(next) {
      hass = next;
      if (hass?.connected === false) lost(Date.now());
      subscribe();
    },
    /** The element left the document. */
    stop() {
      const token = sub;
      sub = null;
      if (token?.unsub) callUnsub(token.unsub);
      retryTimer = clear(retryTimer);
      loadingTimer = clear(loadingTimer);
      holdTimer = clear(holdTimer);
      lostTimer = clear(lostTimer);
      started = null;
    },
    /** Try again at once, after an error. */
    retry,
    snapshot() {
      const now = Date.now();
      return {
        overview: message === null ? null : { ...message, floors },
        waiting: message === null && !failed,
        slow: message === null && !failed && started !== null && now - started >= LOADING_MS,
        failed: message === null && failed,
        since: lostAt !== null && now - lostAt >= RELOAD_HOLD_MS ? lostAt : null,
        otherVersion: message !== null && message.version !== CARD_VERSION,
        retry,
      };
    },
  };
}

/**
 * What the tabs show instead of their content, or null when there is data:
 * `waiting` (nothing yet), `loading`, `error`, `denied` (switched off, ADR-0015),
 * `empty` (no floor).
 */
export function blocker(context) {
  const data = context.data;
  if (!data) return null;
  if (data.failed) return 'error';
  if (data.waiting) return data.slow ? 'loading' : 'waiting';
  if (context.overview?.denied === true) return 'denied';
  if ((context.overview?.floors?.length ?? 0) === 0) return 'empty';
  return null;
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/** The part a tab shows instead of its content; same interface as a section. */
export function createBlocker() {
  const node = element('div', 'wide');
  let kind = null;
  let admin = null;
  let retry = () => {};

  const loading = element('div', 'shapes');
  const loadingText = element('span', 'sr-only');
  loading.append(element('div', 'loading status-shape'), element('div', 'loading box-shape'), loadingText);

  const error = element('div', 'box problem');
  const errorHead = element('div', 'head');
  const errorMark = element('span', 'mark problem');
  errorMark.appendChild(symbol('problem'));
  const errorText = element('div', 'text');
  const errorLine = element('strong');
  const errorWhy = element('p', 'small');
  errorText.append(errorLine, errorWhy);
  errorHead.append(errorMark, errorText);
  const actions = element('div', 'actions');
  const retryButton = element('button', 'button');
  retryButton.type = 'button';
  retryButton.addEventListener('click', () => retry());
  actions.appendChild(retryButton);
  error.append(errorHead, actions);

  const empty = element('div', 'empty');
  const emptyText = element('p');
  const addFloor = element('a', 'button main');
  addFloor.setAttribute('href', ADD_FLOOR_PATH);
  empty.append(logo(), emptyText, addFloor);
  const denied = element('div', 'empty');
  const deniedText = element('p');
  denied.append(logo(), deniedText);

  function update(context) {
    const texts = textsOf(TEXTS, context.hass);
    retry = context.data?.retry ?? (() => {});
    const next = blocker(context);
    const isAdmin = context.hass?.user?.is_admin === true;
    if (next !== kind) {
      kind = next;
      const parts = { loading: [loading], error: [error], empty: [empty], denied: [denied] };
      setChildren(node, parts[kind] ?? []);
    }
    if (kind === 'loading') setText(loadingText, texts.loading);
    if (kind === 'error') {
      setText(errorLine, texts.error);
      setText(errorWhy, texts.error_why);
      setText(retryButton, texts.retry);
    }
    if (kind === 'denied') setText(deniedText, texts.denied);
    if (kind === 'empty') {
      setText(emptyText, isAdmin ? texts.no_floor_admin : texts.no_floor);
      setText(addFloor, texts.add_floor);
      if (admin !== isAdmin) {
        admin = isAdmin;
        addFloor.hidden = !isAdmin;
      }
    }
  }

  return { node, update, stop() {} };
}
