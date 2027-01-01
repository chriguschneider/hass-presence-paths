// Tab Today: a list of sections, each of which says itself whether it has
// something to show (ADR-0011). Later slices add to SECTIONS; this module
// does not know their names. Without a visible section it is the empty tab.
import { createEmpty, setChildren } from './texts.js';

export const TEXTS = { en: {}, de: {} };

/**
 * The sections, in the order they are shown:
 * `{ id, create(), visible(context) }`, where `create` returns
 * `{ node, update(context), stop() }`.
 */
export const SECTIONS = [];

export function create() {
  const node = document.createElement('div');
  node.className = 'content';
  const empty = createEmpty();
  /** The open sections by id: `{ node, update, stop }`. */
  const open = new Map();

  function update(context) {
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
    const parts = wanted.length > 0 ? wanted.map((section) => open.get(section.id)) : [empty];
    setChildren(node, parts.map((part) => part.node));
    for (const part of parts) part.update(context);
  }

  function stop() {
    for (const part of open.values()) part.stop();
    open.clear();
    empty.stop();
  }

  return { node, update, stop };
}
