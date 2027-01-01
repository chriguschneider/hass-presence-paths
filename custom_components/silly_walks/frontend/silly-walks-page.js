// Silly Walks page in the sidebar (ADR-0011): the frame with the header and
// the tabs. Plain ES module, no build step, no element of Home Assistant.
//
// Home Assistant sets `hass` on every state change anywhere, and `narrow`,
// `route` and `panel`. The frame draws only when the language, dark or light,
// the rights, the width or the address change; otherwise `hass` only goes on
// to the open tab. After 5 minutes in the background Home Assistant removes
// the element and makes a new one, so what must survive is in the address.
import { languageOf } from './silly-walks-card.js';
import { logo, symbol } from './page/icons.js';
import { STYLE } from './page/style.js';
import { TABS } from './page/tabs.js';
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

const Base = globalThis.HTMLElement ?? class {};

export class SillyWalksPage extends Base {
  constructor() {
    super();
    this._hass = null;
    this._narrow = false;
    this._route = null;
    this._panel = null;
    this._overview = null;
    this._connected = false;
    this._dom = null;
    this._frame = null;
    /** The links of the tabs by id. They stay, so the focus does too. */
    this._links = new Map();
    this._tab = null;
    this._tabId = null;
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
    const style = element('style');
    style.textContent = STYLE;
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
    const middle = element('main', 'middle');
    const panel = element('div', 'panel');
    panel.id = 'panel';
    panel.setAttribute('role', 'tabpanel');
    // A tab may have nothing in it that takes the focus, and it scrolls.
    panel.tabIndex = 0;
    middle.appendChild(panel);
    frame.append(brand, list, middle);
    root.replaceChildren(style, frame);
    this._dom = { frame, menu, title, list, panel };
    return this._dom;
  }

  _update() {
    if (!this._connected || !this._hass) return;
    const dom = this._build();
    const hass = this._hass;
    const narrow = this._narrow;
    const overview = this._overview;
    const tabs = TABS.filter((tab) => tab.visible({ hass, overview, path: [], narrow }));
    if (tabs.length === 0) return;
    const { tab, path } = openTab(tabs, this._route);
    const frame = {
      language: languageOf(hass),
      dark: Boolean(hass.themes?.darkMode),
      narrow,
      menu: menuShown(hass, narrow),
      tabs: tabs.map((candidate) => candidate.id).join(' '),
      open: tab.id,
      prefix: this._route?.prefix || PAGE_PATH,
    };
    const key = JSON.stringify(frame);
    if (key !== this._frame) {
      this._frame = key;
      this._drawFrame(dom, frame, tabs);
    }
    if (tab.id !== this._tabId) {
      this._closeTab();
      this._tab = tab.create();
      this._tabId = tab.id;
      dom.panel.appendChild(this._tab.node);
    }
    this._tab.update({ hass, overview, path, narrow });
  }

  _drawFrame(dom, frame, tabs) {
    const hass = this._hass;
    const texts = textsOf(TEXTS, hass);
    this.classList.toggle('dark', frame.dark);
    // Wide the tabs stand beside the name, narrow in a bar at the bottom.
    this.classList.toggle('narrow', frame.narrow);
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
      setText(link.lastElementChild, tab.label(hass));
      return link;
    });
    setChildren(dom.list, links);
    dom.panel.setAttribute('aria-labelledby', `tab-${frame.open}`);
  }

  _createLink(tab) {
    const link = element('a', 'tab');
    link.id = `tab-${tab.id}`;
    link.setAttribute('role', 'tab');
    link.setAttribute('aria-controls', 'panel');
    link.append(tab.icon(), element('span'));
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
