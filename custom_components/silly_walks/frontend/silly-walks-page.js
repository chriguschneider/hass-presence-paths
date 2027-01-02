// Silly Walks page in the sidebar (ADR-0011): the frame with the header and
// the tabs. Plain ES module, no build step, no element of Home Assistant.
//
// Home Assistant sets `hass` on every state change anywhere, and `narrow`,
// `route` and `panel`. The frame draws only when the language, dark or light,
// the rights, the width or the address change; otherwise `hass` only goes on
// to the open tab. After 5 minutes in the background Home Assistant removes
// the element and makes a new one, so what must survive is in the address.
// The data comes from page/data.js: subscribed while the element is in the
// document, and every message goes to the open tab like a new `hass`.
import { languageOf, textsFor } from './silly-walks-card.js';
import { createOverview } from './page/data.js';
import { logo, symbol } from './page/icons.js';
import { DESIGN } from './page/design.js';
import { STYLE } from './page/style.js';
import { SETUP_STYLE } from './page/setup-style.js';
import { createLeave } from './page/leave.js';
import { createPress } from './page/press.js';
import { TABS, countLabel } from './page/tabs.js';
import { TEXTS, setChildren, setText, textsOf } from './page/texts.js';

export const PAGE_TAG = 'silly-walks-page';
/** The address of the panel (ADR-0011), when the route does not say it. */
export const PAGE_PATH = '/silly_walks';

/** `route.path` as a list: `/plan/abc` is `['plan', 'abc']`. */
export function routeParts(route) {
  return String(route?.path ?? '')
    .split('/')
    .filter((part) => part !== '');
}

/**
 * The open tab and the rest of the address for it. An empty or unknown
 * address, or a tab this user may not see, is the first tab (Today).
 */
export function openTab(tabs, route) {
  const [id, ...path] = routeParts(route);
  const tab = tabs.find((candidate) => candidate.id === id);
  return tab ? { tab, path } : { tab: tabs[0], path: [] };
}

/**
 * The place in a list of `count` tabs a key leads to from `index`, or null for
 * any other key. At both ends the arrows go on at the other one.
 */
export function tabForKey(key, index, count) {
  if (key === 'ArrowRight') return (index + 1) % count;
  if (key === 'ArrowLeft') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/** Whether the page shows its own button for Home Assistant's sidebar. */
export function menuShown(hass, narrow) {
  if (hass?.kioskMode) return false;
  if (hass?.auth?.external?.config?.hasSidebar) return false;
  return Boolean(narrow) || hass?.dockedSidebar === 'always_hidden';
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/** Sets an attribute only when it changes, so that a new `hass` changes no node. */
function setAttribute(node, name, value) {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

/**
 * Makes the node of the open tab the panel of the tabs. A tab may have nothing
 * in it that takes the focus, and it scrolls, so the panel takes the focus.
 */
function makePanel(node, id) {
  setAttribute(node, 'id', 'panel');
  setAttribute(node, 'role', 'tabpanel');
  setAttribute(node, 'tabindex', '0');
  setAttribute(node, 'aria-labelledby', `tab-${id}`);
}

const Base = globalThis.HTMLElement ?? class {};

export class SillyWalksPage extends Base {
  constructor() {
    super();
    this._hass = null;
    this._narrow = false;
    this._route = null;
    this._panel = null;
    this._data = createOverview(() => this._update());
    this._connected = false;
    this._dom = null;
    this._frame = null;
    /** The links of the tabs by id. They stay, so the focus does too. */
    this._links = new Map();
    /** The number drawn on each tab by id. */
    this._counts = new Map();
    this._tab = null;
    this._tabId = null;
    /** Shown instead of every tab when the integration has another version. */
    this._version = null;
    /** The line that says what came of a press, and the button of the header. */
    this._press = createPress(
      () => this._hass,
      () => {
        if (!this._placing) this._update();
      },
    );
    /** True while the page itself takes the line away: no second update. */
    this._placing = false;
    this._leave = createLeave(this._press);
  }

  get hass() {
    return this._hass;
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  get narrow() {
    return this._narrow;
  }

  set narrow(narrow) {
    this._narrow = Boolean(narrow);
    this._update();
  }

  get route() {
    return this._route;
  }

  set route(route) {
    this._route = route;
    this._update();
  }

  get panel() {
    return this._panel;
  }

  set panel(panel) {
    this._panel = panel;
  }

  connectedCallback() {
    this._connected = true;
    this._update();
  }

  disconnectedCallback() {
    this._connected = false;
    this._data.stop();
    this._closeTab();
  }

  _closeTab() {
    this._tab?.stop();
    this._tab?.node.remove();
    this._tab = null;
    this._tabId = null;
  }

  _build() {
    if (this._dom) return this._dom;
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    // Here, not in the constructor: an element that is being created may not have attributes.
    this.classList.add('page');
    const style = element('style');
    style.textContent = `${DESIGN}\n${STYLE}\n${SETUP_STYLE}`;
    // Narrow or not is a class of this element, around the frame (design.css).
    const shell = element('div');
    const frame = element('div', 'frame');
    const brand = element('header', 'brand');
    const menu = element('button', 'menu');
    menu.type = 'button';
    menu.appendChild(symbol('menu'));
    menu.addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent('hass-toggle-menu', { bubbles: true, composed: true }));
    });
    const title = element('h1');
    brand.append(menu, logo(), title);
    const list = element('div', 'tabs');
    list.setAttribute('role', 'tablist');
    list.addEventListener('keydown', (event) => this._onTabKey(event));
    // The open tab's node goes in here; it is the panel (makePanel).
    const main = element('main');
    frame.append(brand, this._leave.button, list, main);
    shell.append(frame, this._leave.dialog);
    root.replaceChildren(style, shell);
    this._dom = { shell, frame, menu, title, list, main };
    return this._dom;
  }

  _update() {
    if (!this._connected || !this._hass) return;
    const dom = this._build();
    const hass = this._hass;
    const narrow = this._narrow;
    this._data.connect(hass);
    // A message that came while connecting has drawn everything already.
    const data = this._data.snapshot();
    const overview = data.overview;
    const tabs = TABS.filter((tab) => tab.visible({ hass, overview, data, path: [], narrow }));
    if (tabs.length === 0) return;
    const { tab, path } = openTab(tabs, this._route);
    const prefix = this._route?.prefix || PAGE_PATH;
    const frame = {
      language: languageOf(hass),
      dark: Boolean(hass.themes?.darkMode),
      narrow,
      menu: menuShown(hass, narrow),
      tabs: tabs.map((candidate) => candidate.id).join(' '),
      open: tab.id,
      prefix,
    };
    const key = JSON.stringify(frame);
    if (key !== this._frame) {
      this._frame = key;
      this._drawFrame(dom, frame, tabs);
    }
    this._drawCounts(tabs, { hass, overview, data, path, narrow, prefix });
    // Nothing is pressed while the integration is of another version.
    const pressable = data.otherVersion ? null : overview;
    this._leave.update({ hass, overview: pressable });
    dom.shell.classList.toggle('has-action', !this._leave.button.hidden);
    this._press.update();
    if (data.otherVersion) {
      this._closeTab();
      this._showVersion(dom, hass, tab.id);
      return;
    }
    this._version?.remove();
    if (tab.id !== this._tabId) {
      // The line stays until another press or another tab.
      this._placing = true;
      this._press.clear();
      this._placing = false;
      this._closeTab();
      this._tab = tab.create();
      this._tabId = tab.id;
      makePanel(this._tab.node, tab.id);
      dom.main.appendChild(this._tab.node);
    }
    this._tab.update({ hass, overview, data, path, narrow, prefix, press: this._press.node, presser: this._press });
    // Today places the line itself, below its status field; every other tab gets it first.
    if (!this._press.node.hidden && this._press.node.parentNode !== this._tab.node) {
      this._tab.node.prepend(this._press.node);
    }
  }

  /** The card's sentences for another version, and nothing else below the header. */
  _showVersion(dom, hass, open) {
    if (!this._version) {
      this._version = element('div', 'content');
      const box = element('div', 'box wide');
      box.appendChild(element('p'));
      this._version.appendChild(box);
    }
    setText(this._version.firstChild.firstChild, textsFor(hass).version);
    makePanel(this._version, open);
    if (this._version.parentNode !== dom.main) dom.main.appendChild(this._version);
  }

  _labelCount(link, tab, hass) {
    const count = this._counts.get(tab.id) ?? 0;
    if (count > 0) link.setAttribute('aria-label', countLabel(tab.label(hass), count, hass));
    else if (link.hasAttribute('aria-label')) link.removeAttribute('aria-label');
  }

  /** The number on a tab: only its text changes, so the focus stays. */
  _drawCounts(tabs, context) {
    for (const tab of tabs) {
      if (!tab.count) continue;
      const link = this._links.get(tab.id);
      const mark = link.querySelector('.count');
      const count = tab.count(context);
      if (this._counts.get(tab.id) === count) continue;
      this._counts.set(tab.id, count);
      setText(mark, count > 0 ? String(count) : '');
      mark.hidden = count === 0;
      this._labelCount(link, tab, context.hass);
    }
  }

  _drawFrame(dom, frame, tabs) {
    const hass = this._hass;
    const texts = textsOf(TEXTS, hass);
    this.classList.toggle('dark', frame.dark);
    // Wide the tabs stand beside the name, narrow in a bar at the bottom.
    dom.shell.classList.toggle('narrow', frame.narrow);
    dom.frame.lang = frame.language;
    setText(dom.title, texts.title);
    dom.menu.hidden = !frame.menu;
    dom.menu.setAttribute('aria-label', texts.menu);
    dom.list.setAttribute('aria-label', texts.tabs);
    const links = tabs.map((tab) => {
      const link = this._links.get(tab.id) ?? this._createLink(tab);
      const open = tab.id === frame.open;
      link.setAttribute('href', `${frame.prefix}/${tab.id}`);
      link.setAttribute('aria-selected', String(open));
      // Tab leads to the open tab and on into the page, arrows to the others.
      link.tabIndex = open ? 0 : -1;
      setText(link.querySelector('.label'), tab.label(hass));
      if (tab.count) this._labelCount(link, tab, hass);
      return link;
    });
    setChildren(dom.list, links);
  }

  _createLink(tab) {
    const link = element('a', 'tab');
    link.id = `tab-${tab.id}`;
    link.setAttribute('role', 'tab');
    link.setAttribute('aria-controls', 'panel');
    link.append(tab.icon(), element('span', 'label'));
    if (tab.count) {
      // The number is read as part of the tab's name, see _drawCounts.
      const mark = element('span', 'count');
      mark.setAttribute('aria-hidden', 'true');
      mark.hidden = true;
      link.appendChild(mark);
    }
    this._links.set(tab.id, link);
    return link;
  }

  /** Arrows, Home and End open another tab; the space bar opens its own. */
  _onTabKey(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const links = [...this._dom.list.children];
    const index = links.indexOf(event.target.closest('[role="tab"]'));
    if (index < 0) return;
    const next = event.key === ' ' ? index : tabForKey(event.key, index, links.length);
    if (next === null) return;
    event.preventDefault();
    links[next].focus();
    // A click on the link, so that Home Assistant routes it.
    if (links[next].getAttribute('aria-selected') !== 'true') links[next].click();
  }
}

// After an update the new file is loaded into a page that still has the old
// element, and defining a name twice throws.
if (globalThis.customElements && !globalThis.customElements.get(PAGE_TAG)) {
  globalThis.customElements.define(PAGE_TAG, SillyWalksPage);
}
