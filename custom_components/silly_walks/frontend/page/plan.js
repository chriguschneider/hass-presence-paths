// Tab Plan: the card of one floor, large (ADR-0011). It is the card itself, not
// a second drawing: one `silly-walks-card` element that gets every new `hass`,
// so Live, Heat map and Coverage, the legend and the subscriptions are the
// card's. The floor is in the address, `/silly_walks/plan/<floor id>`.
import { CARD_TAG } from '../silly-walks-card.js';
import { blocker, createBlocker } from './data.js';
import { setChildren, setText, textsOf } from './texts.js';

/** With more floors than this the choice is a select, not a group of links. */
export const MAX_LINKS = 5;
/** Where the links point, when the context does not say. */
const DEFAULT_PREFIX = '/silly_walks';

export const TEXTS = {
  en: {
    floor: 'Floor',
    not_found: 'This floor does not exist, or you may not see it.',
  },
  de: {
    floor: 'Stockwerk',
    not_found: 'Dieses Stockwerk gibt es nicht, oder du darfst es nicht sehen.',
  },
};

/**
 * The floor the address names, or the first one when it names none. `null`
 * for an id that is not among the floors (it does not exist, or the user may
 * not see it: the message holds only what they may).
 */
export function floorOf(floors, path) {
  const id = path?.[0];
  if (id === undefined) return floors[0] ?? null;
  return floors.find((floor) => floor.id === id) ?? null;
}

/** The address of the plan of a floor. */
export function planHref(prefix, id) {
  return `${prefix}/plan/${encodeURIComponent(id)}`;
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/** The tab: same interface as every tab, `{ node, update, stop }`. */
export function create() {
  const node = element('div', 'content full');
  const waiting = createBlocker();
  const chooser = element('nav', 'floors');
  const group = element('div', 'group');
  const picker = element('div');
  const label = element('label');
  const select = element('select');
  select.id = 'floor-select';
  label.htmlFor = select.id;
  picker.append(label, select);
  // Choosing in the select goes through a link, so that Home Assistant routes it.
  const goto = element('a');
  goto.hidden = true;
  const missing = element('div', 'box wide');
  const sentence = element('p');
  missing.appendChild(sentence);
  const card = document.createElement(CARD_TAG);
  card.className = 'wide';
  /** The links of the group by floor id; they stay, so the focus does too. */
  const links = new Map();
  let cardFloor = null;
  let prefix = DEFAULT_PREFIX;

  select.addEventListener('change', () => {
    if (!select.value) return;
    goto.setAttribute('href', planHref(prefix, select.value));
    goto.click();
  });

  function link(floor) {
    let anchor = links.get(floor.id);
    if (!anchor) {
      anchor = element('a');
      links.set(floor.id, anchor);
    }
    return anchor;
  }

  function drawChooser(floors, open, texts) {
    const many = floors.length > MAX_LINKS;
    setText(label, texts.floor);
    chooser.setAttribute('aria-label', texts.floor);
    if (many) {
      const options = [...select.options];
      if (
        options.length !== floors.length ||
        options.some((option, i) => option.value !== floors[i].id)
      ) {
        select.replaceChildren(
          ...floors.map((floor) => {
            const option = element('option');
            option.value = floor.id;
            return option;
          }),
        );
      }
      floors.forEach((floor, i) => setText(select.options[i], floor.name ?? floor.id));
      select.value = open ? open.id : '';
      if (!open) select.selectedIndex = -1;
      setChildren(chooser, [picker, goto]);
      return;
    }
    const anchors = floors.map((floor) => {
      const anchor = link(floor);
      anchor.setAttribute('href', planHref(prefix, floor.id));
      setText(anchor, floor.name ?? floor.id);
      if (floor === open) anchor.setAttribute('aria-current', 'page');
      else anchor.removeAttribute('aria-current');
      return anchor;
    });
    for (const id of [...links.keys()]) {
      if (!floors.some((floor) => floor.id === id)) links.delete(id);
    }
    setChildren(group, anchors);
    setChildren(chooser, [group, goto]);
  }

  function update(context) {
    const texts = textsOf(TEXTS, context.hass);
    prefix = context.prefix || DEFAULT_PREFIX;
    if (blocker(context) !== null) {
      // Out of the document the card ends its subscription by itself.
      setChildren(node, [waiting.node]);
      waiting.update(context);
      return;
    }
    const floors = context.overview.floors;
    const open = floorOf(floors, context.path);
    // One floor has nothing to choose; an unknown one still shows the others.
    const choose = floors.length >= 2 || (open === null && floors.length > 0);
    if (choose) drawChooser(floors, open, texts);
    const parts = choose ? [chooser] : [];
    if (open === null) {
      setText(sentence, texts.not_found);
      parts.push(missing);
    } else {
      // Another floor keeps the element; the card looks after the rest.
      if (cardFloor !== open.id) {
        card.setConfig({ floor: open.id });
        cardFloor = open.id;
      }
      parts.push(card);
    }
    setChildren(node, parts);
    if (open !== null) card.hass = context.hass;
  }

  function stop() {
    card.remove();
    node.remove();
    waiting.stop();
  }

  return { node, update, stop };
}
