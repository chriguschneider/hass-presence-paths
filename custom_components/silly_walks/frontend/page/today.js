// Tab Today: a list of sections, each of which says itself whether it has
// something to show and where it stands (ADR-0011). Later slices add to
// SECTIONS; this module does not know their names. While there is no data it
// shows what data.js says instead; without a visible section the empty tab.
import { blocker, createBlocker } from './data.js';
import * as house from './house.js';
import * as needs from './needs.js';
import * as status from './status.js';
import { createEmpty, setChildren } from './texts.js';

export const TEXTS = { en: {}, de: {} };

/**
 * The sections, in the order they are shown, one below the other over the whole
 * width (each node is `.wide`): `{ id, create(), visible(context) }`, where
 * `create` returns `{ node, update(context), stop() }`. Home and people
 * (issue 187) will come between needs and the rooms.
 */
export const SECTIONS = [status.section, needs.section, house.section];

export function create() {
  const node = document.createElement('div');
  node.className = 'content';
  const empty = createEmpty();
  const waiting = createBlocker();
  /** The open sections by id: `{ node, update, stop }`. */
  const open = new Map();

  function update(context) {
    if (blocker(context) !== null) {
      for (const part of open.values()) part.stop();
      open.clear();
      setChildren(node, [waiting.node]);
      waiting.update(context);
      return;
    }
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
      return;
    }
    setChildren(
      node,
      wanted.map((section) => open.get(section.id).node),
    );
    for (const section of wanted) open.get(section.id).update(context);
  }

  function stop() {
    for (const part of open.values()) part.stop();
    open.clear();
    empty.stop();
    waiting.stop();
  }

  return { node, update, stop };
}
