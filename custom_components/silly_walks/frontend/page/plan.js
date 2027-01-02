// Tab Plan: the card of one floor, large (ADR-0011). It is the card itself, not
// a second drawing: one `silly-walks-card` element that gets every new `hass`,
// so Live, Heat map and Coverage, the legend and the subscriptions are the
// card's. The floor is in the address, `/silly_walks/plan/<floor id>`.
import { CARD_TAG } from '../silly-walks-card.js';
import { blocker, createBlocker } from './data.js';
import { TEXTS as HOUSE_TEXTS, cardsOf, hasPlan, roomHref } from './house.js';
import { symbol } from './icons.js';
import { setChildren, setText, textsOf } from './texts.js';

/** With more floors than this the choice is a select, not a group of links. */
export const MAX_LINKS = 5;
/** Where the links point, when the context does not say. */
const DEFAULT_PREFIX = '/silly_walks';

export const TEXTS = {
  en: {
    floor: 'Floor',
    rooms: 'Rooms',
    not_found: 'This floor does not exist, or you may not see it.',
  },
  de: {
    floor: 'Stockwerk',
    rooms: 'Räume',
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

/**
 * The word of a room in the list: only what is known. Everything but a known
 * asleep, occupied or empty is unknown, never empty (ADR-0004); no number of people
 * (ADR-0008). Returns a key of the texts of `house.js`.
 */
export function roomWord(state) {
  if (state === 'asleep') return 'asleep';
  if (state === 'occupied') return 'occupied';
  if (state === 'empty') return 'empty';
  return 'unknown';
}

/** The tab: same interface as every tab, `{ node, update, stop }`. */
export function create() {
  const node = element('div', 'content');
  const waiting = createBlocker();
  const chooser = element('nav', 'floors');
  const group = element('div', 'choice');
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
  chooser.slot = 'floors';
  // The rooms of the floor, beside the plan in Live (the card's slot "rooms").
  const roomsBox = element('section');
  roomsBox.slot = 'rooms';
  const roomsHeading = element('h2');
  roomsBox.appendChild(roomsHeading);
  /** The rows by room id; they stay, so the focus does. */
  const rows = new Map();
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

  function createRow(id) {
    const link = element('a', 'row');
    const name = element('span', 'text');
    const word = element('span', 'small');
    const arrow = element('span', 'arrow');
    arrow.appendChild(symbol('arrow'));
    link.append(name, word, arrow);
    return { id, link, name, word };
  }

  /** The list of rooms, or nothing for a floor without rooms or one not loaded. */
  function drawRooms(open, context, texts) {
    const cards = open?.loaded && open.rooms?.length ? cardsOf(open).filter((c) => !c.whole) : [];
    if (cards.length === 0) {
      rows.clear();
      return false;
    }
    const words = textsOf(HOUSE_TEXTS, context.hass);
    setText(roomsHeading, texts.rooms);
    const shown = cards.map((item) => {
      let row = rows.get(item.id);
      if (!row) {
        row = createRow(item.id);
        rows.set(item.id, row);
      }
      setText(row.name, item.name);
      setText(row.word, words[roomWord(item.state)]);
      const href = roomHref(prefix, item.id);
      if (row.link.getAttribute('href') !== href) row.link.setAttribute('href', href);
      return row;
    });
    for (const id of [...rows.keys()]) {
      if (!cards.some((item) => item.id === id)) rows.delete(id);
    }
    setChildren(roomsBox, [roomsHeading, ...shown.map((row) => row.link)]);
    return true;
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
    // Groups of areas have no plan to draw.
    const floors = context.overview.floors.filter(hasPlan);
    const open = floorOf(floors, context.path);
    // One floor has nothing to choose; an unknown one still shows the others.
    const choose = floors.length >= 2 || (open === null && floors.length > 0);
    if (choose) drawChooser(floors, open, texts);
    const parts = [];
    if (open === null) {
      if (choose) parts.push(chooser);
      setText(sentence, texts.not_found);
      parts.push(missing);
      card.replaceChildren();
    } else {
      const inside = choose ? [chooser] : [];
      if (drawRooms(open, context, texts)) inside.push(roomsBox);
      setChildren(card, inside);
      // Another floor keeps the element; the card looks after the rest.
      if (cardFloor !== open.id) {
        card.setConfig({ floor: open.id });
        cardFloor = open.id;
      }
      parts.push(card);
    }
    setChildren(node, parts);
    if (open !== null) {
      // The card decides by its own width whether there is room beside the plan.
      card.toggleAttribute('beside', !context.narrow);
      card.hass = context.hass;
    }
  }

  function stop() {
    card.remove();
    node.remove();
    waiting.stop();
  }

  return { node, update, stop };
}
