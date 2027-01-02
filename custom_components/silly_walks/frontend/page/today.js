// Tab Today: a list of sections, each of which says itself whether it has
// something to show and where it stands (ADR-0011). Later slices add to
// SECTIONS; this module does not know their names. While there is no data it
// shows what data.js says instead; without a visible section the empty tab.
// With something behind `today` in the address (`/today/<id>`) it shows the page
// of that room instead of the sections (room.js, ADR-0011 amendment).
import { blocker, createBlocker } from './data.js';
import * as home from './home.js';
import * as house from './house.js';
import * as household from './household.js';
import * as needs from './needs.js';
import { withAnswer } from './press.js';
import * as room from './room.js';
import * as roomSetup from './room-setup.js';
import { createOnPage } from './setup-rooms.js';
import * as status from './status.js';
import { createEmpty, setChildren } from './texts.js';

export const TEXTS = { en: {}, de: {} };

/** The id in the address of the page of the home; `~` never starts a room id. */
const HOME = '~home';

/**
 * The sections, in the order they are shown, one below the other over the whole
 * width (each node is `.wide`): `{ id, create(), visible(context) }`, where
 * `create` returns `{ node, update(context), stop() }`. The home and the people
 * come between needs and the rooms.
 */
export const SECTIONS = [status.section, needs.section, household.section, house.section];

export function create() {
  const node = document.createElement('div');
  node.className = 'content';
  const empty = createEmpty();
  const waiting = createBlocker();
  /** The open sections by id: `{ node, update, stop }`. */
  const open = new Map();
  /** The page of the room that is shown: `{ id, part }`, or null. */
  let page = null;
  /** The room of the address at the last update; `undefined` before the first one. */
  let shown;

  function closeSections() {
    for (const part of open.values()) part.stop();
    open.clear();
  }

  function closePage() {
    page?.part.stop();
    page = null;
  }

  /** The card of a room on the list of rooms, by its address. */
  function cardOf(id, prefix) {
    const href = id === HOME ? `${prefix}/today/${HOME}` : house.roomHref(prefix, id);
    return [...node.querySelectorAll('a.room, a.box')].find((link) => link.getAttribute('href') === href) ?? null;
  }

  function roomId(context) {
    const raw = context.path?.[0];
    if (raw === undefined) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  /**
   * Puts the address of the drawn room in place of the one of its area, without
   * a new entry in the history, and tells Home Assistant. Only while the
   * address bar still shows the old one: a page that was left stays left.
   */
  function replaceAddress(context, from, to) {
    const base = `${context.prefix || house.DEFAULT_PREFIX}/today/`;
    const setup = context.path?.[1] === 'setup' ? '/setup' : '';
    const here = window.location.pathname;
    if (here !== `${base}${encodeURIComponent(from)}${setup}`) return;
    window.history.replaceState(window.history.state, '', `${base}${encodeURIComponent(to)}${setup}`);
    window.dispatchEvent(new CustomEvent('location-changed', { detail: { replace: true } }));
  }

  /** The setup of a room is for admins; anybody else gets the page of the room. */
  function wantsSetup(context) {
    return context.path?.[1] === 'setup' && context.hass?.user?.is_admin === true;
  }

  function showRoom(context, id) {
    closeSections();
    const kind = id === HOME ? 'home' : wantsSetup(context) ? 'setup' : 'room';
    if (page?.id !== id || page.kind !== kind) {
      closePage();
      const made =
        kind === 'home'
          ? home.create()
          : kind === 'setup'
            ? roomSetup.create(id, { around: createOnPage() })
            : room.create(id);
      page = { id, kind, part: made };
    }
    page.part.update(context);
    setChildren(node, withAnswer(page.part.nodes, context.press));
  }

  /**
   * Where the focus goes when the address changes inside the tab: to the
   * heading of a room, or back to its card. Never on the first draw, so a page
   * that is opened directly takes no focus.
   */
  function moveFocus(context, id) {
    if (shown !== undefined && shown !== id) {
      if (id !== null) {
        const target = page.part.heading.hidden ? page.part.back : page.part.heading;
        target.focus();
      } else {
        cardOf(shown, context.prefix ?? house.DEFAULT_PREFIX)?.focus();
      }
    }
    shown = id;
  }

  function update(context) {
    if (blocker(context) !== null) {
      closeSections();
      closePage();
      shown = undefined;
      setChildren(node, [waiting.node]);
      waiting.update(context);
      return;
    }
    let id = roomId(context);
    if (id !== null) {
      const drawn = id === HOME ? null : room.drawnRoomOf(context.overview, id);
      if (drawn !== null) {
        replaceAddress(context, id, drawn);
        id = drawn;
      }
      showRoom(context, id);
      moveFocus(context, id);
      return;
    }
    closePage();
    const wanted = SECTIONS.filter((section) => section.visible(context));
    const ids = new Set(wanted.map((section) => section.id));
    for (const [id, part] of open) {
      if (ids.has(id)) continue;
      part.stop();
      open.delete(id);
    }
    for (const section of wanted) {
      if (!open.has(section.id)) open.set(section.id, section.create());
    }
    if (wanted.length === 0) {
      setChildren(node, [empty.node]);
      empty.update(context);
      shown = null;
      return;
    }
    const nodes = wanted.map((section) => open.get(section.id).node);
    // The answer to a press stands below the status field.
    const field = wanted.some((section) => section.id === 'status') ? nodes[wanted.findIndex((section) => section.id === 'status')] : null;
    setChildren(node, withAnswer(nodes, context.press, field));
    for (const section of wanted) open.get(section.id).update(context);
    moveFocus(context, null);
  }

  function stop() {
    closeSections();
    closePage();
    empty.stop();
    waiting.stop();
  }

  return { node, update, stop };
}
