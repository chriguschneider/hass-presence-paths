// The texts of the frame, the choice of a language and the empty tab, which
// every tab and section may show.
import { languageOf } from '../silly-walks-card.js';
import { logo } from './icons.js';

export const TEXTS = {
  en: {
    title: 'Silly Walks',
    tabs: 'Tabs',
    menu: 'Menu',
    empty: 'Nothing here yet.',
  },
  de: {
    title: 'Silly Walks',
    tabs: 'Register',
    menu: 'Menü',
    empty: 'Hier gibt es noch nichts.',
  },
};

/** The short language of the user, e.g. `de` for `de-CH`. */
export function languageCode(hass) {
  return languageOf(hass).split('-')[0];
}

/** From a module's `TEXTS`, the ones in the user's language, else English. */
export function textsOf(texts, hass) {
  return texts[languageCode(hass)] ?? texts.en;
}

/**
 * A time of day in the user's format of Home Assistant. Here and not in
 * status.js, so that house.js and status.js need not import each other.
 */
export function timeText(ms, hass) {
  const locale = hass?.locale ?? {};
  const options = { hour: '2-digit', minute: '2-digit' };
  if (locale.time_format === '12') options.hour12 = true;
  if (locale.time_format === '24') options.hour12 = false;
  const language = locale.time_format === 'system' ? undefined : locale.language || hass?.language || undefined;
  try {
    return new Date(ms).toLocaleTimeString(language, options);
  } catch {
    return new Date(ms).toLocaleTimeString(undefined, options);
  }
}

/** Writes a text only when it differs, so an update changes nothing else. */
export function setText(node, text) {
  if (node.textContent === text) return;
  // One text node stays the same node: only its characters change.
  const only = node.childNodes.length === 1 ? node.firstChild : null;
  if (only?.nodeType === 3 && text !== '') only.data = text;
  else node.textContent = text;
}

/** Set on the line of a press (press.js), which `setChildren` leaves where it is. */
export const PRESS_ATTRIBUTE = 'data-press';

/**
 * Makes `nodes` the children of `parent`, in this order. Only what is new, gone
 * or out of place is touched, so the focus stays where it is.
 */
export function setChildren(parent, nodes) {
  // The line of a press is put first by the frame, not by the tab: taking it out
  // and back would drop the focus on *Undo* and make a screen reader read it again.
  const kept = parent.firstChild?.hasAttribute?.(PRESS_ATTRIBUTE) && !nodes.includes(parent.firstChild) ? parent.firstChild : null;
  for (const child of [...parent.childNodes]) {
    if (child !== kept && !nodes.includes(child)) child.remove();
  }
  let place = kept ? kept.nextSibling : parent.firstChild;
  for (const node of nodes) {
    if (node === place) place = place.nextSibling;
    else parent.insertBefore(node, place);
  }
}

/** The empty tab: the icon, one sentence. Same interface as a tab. */
export function createEmpty() {
  const node = document.createElement('div');
  node.className = 'empty';
  const sentence = document.createElement('p');
  node.append(logo(), sentence);
  return {
    node,
    update(context) {
      setText(sentence, textsOf(TEXTS, context.hass).empty);
    },
    stop() {},
  };
}
