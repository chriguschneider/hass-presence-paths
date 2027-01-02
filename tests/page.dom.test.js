// @vitest-environment jsdom
// The frame of the page (ADR-0011): header, tabs, the menu button, languages,
// dark and light, and that a new `hass` only reaches the open tab.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FLAT, fakeConnection, household, message, person } from './page.data.js';

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '../custom_components/silly_walks/frontend');
const PAGE_DIR = join(FRONTEND, 'page');

let PAGE_TAG;
let TABS;
let SECTIONS;
let openTab;
let routeParts;
let STYLE;
let SETUP_STYLE;
let DESIGN;
let SYMBOLS;
let tabForKey;

beforeAll(async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  ({ PAGE_TAG, openTab, routeParts, tabForKey } = await import(
    '../custom_components/silly_walks/frontend/silly-walks-page.js'
  ));
  ({ STYLE } = await import('../custom_components/silly_walks/frontend/page/style.js'));
  ({ SETUP_STYLE } = await import('../custom_components/silly_walks/frontend/page/setup-style.js'));
  ({ DESIGN } = await import('../custom_components/silly_walks/frontend/page/design.js'));
  ({ SYMBOLS } = await import('../custom_components/silly_walks/frontend/page/icons.js'));
  ({ TABS } = await import('../custom_components/silly_walks/frontend/page/tabs.js'));
  ({ SECTIONS } = await import('../custom_components/silly_walks/frontend/page/today.js'));
});

function hassOf({
  language = 'en',
  admin = true,
  dark = false,
  docked = 'docked',
  kiosk = false,
  external = false,
  connection = fakeConnection(FLAT),
} = {}) {
  return {
    connection,
    connected: true,
    language,
    locale: { language },
    user: { is_admin: admin },
    themes: { darkMode: dark },
    dockedSidebar: docked,
    kioskMode: kiosk,
    auth: external ? { external: { config: { hasSidebar: true } } } : {},
    states: {},
  };
}

function mount({ hass = hassOf(), narrow = false, path = '' } = {}) {
  const page = document.createElement(PAGE_TAG);
  page.narrow = narrow;
  page.route = { prefix: '/silly_walks', path };
  page.hass = hass;
  document.body.appendChild(page);
  return page;
}

const $ = (page, selector) => page.shadowRoot.querySelector(selector);
const $$ = (page, selector) => [...page.shadowRoot.querySelectorAll(selector)];
const links = (page) => $$(page, '[role="tablist"] > a[role="tab"]');
const current = (page) => $(page, 'a[role="tab"][aria-selected="true"]');

/** Replaces the `create` of a tab with one whose instance is watched. */
function watchTab(id) {
  const tab = TABS.find((candidate) => candidate.id === id);
  const original = tab.create;
  const spy = { created: 0, updates: [], stops: 0 };
  tab.create = () => {
    spy.created += 1;
    const node = document.createElement('div');
    node.className = `watched-${id}`;
    return {
      node,
      update: (context) => spy.updates.push(context),
      stop: () => {
        spy.stops += 1;
      },
    };
  };
  spy.restore = () => {
    tab.create = original;
  };
  return spy;
}

const restores = [];

afterEach(() => {
  document.body.replaceChildren();
  while (restores.length) restores.pop()();
});

describe('the address', () => {
  it('splits route.path into its parts', () => {
    expect(routeParts({ path: '/plan/abc' })).toEqual(['plan', 'abc']);
    expect(routeParts({ path: '' })).toEqual([]);
    expect(routeParts(undefined)).toEqual([]);
  });

  it('gives the rest of the address to the open tab', () => {
    expect(openTab(TABS, { path: '/plan/abc' })).toEqual({ tab: TABS[1], path: ['abc'] });
    expect(openTab(TABS, { path: '/nope/x' })).toEqual({ tab: TABS[0], path: [] });
  });

  it.each([
    ['', 'today'],
    ['/', 'today'],
    ['/today', 'today'],
    ['/plan', 'plan'],
    ['/plan/abc', 'plan'],
    ['/setup', 'setup'],
    ['/nope', 'today'],
  ])('%j opens %s for an admin', (path, id) => {
    const page = mount({ path });
    expect(current(page).getAttribute('href')).toBe(`/silly_walks/${id}`);
    expect($$(page, '[role="tab"][aria-selected="true"]')).toHaveLength(1);
  });

  it('passes the rest of the address as path', () => {
    const spy = watchTab('plan');
    restores.push(spy.restore);
    mount({ path: '/plan/abc' });
    expect(spy.updates.at(-1).path).toEqual(['abc']);
    expect(spy.updates.at(-1).overview).toEqual(FLAT);
  });

  it('shows Setup to an admin only, and opens Today for somebody else', () => {
    const admin = mount({ path: '/setup' });
    expect(links(admin).map((link) => link.getAttribute('href'))).toEqual([
      '/silly_walks/today',
      '/silly_walks/plan',
      '/silly_walks/setup',
    ]);
    const user = mount({ path: '/setup', hass: hassOf({ admin: false }) });
    expect(links(user).map((link) => link.getAttribute('href'))).toEqual([
      '/silly_walks/today',
      '/silly_walks/plan',
    ]);
    expect(current(user).getAttribute('href')).toBe('/silly_walks/today');
  });

  it('follows a new route and stops the tab it leaves', () => {
    const spy = watchTab('today');
    restores.push(spy.restore);
    const page = mount();
    expect(spy.created).toBe(1);
    page.route = { prefix: '/silly_walks', path: '/plan' };
    expect(spy.stops).toBe(1);
    expect($(page, '.watched-today')).toBeNull();
    expect(current(page).getAttribute('href')).toBe('/silly_walks/plan');
    expect($(page, '#panel silly-walks-card')).not.toBeNull();
  });

  it('leaves Setup when the rights are taken away', () => {
    const page = mount({ path: '/setup' });
    page.hass = hassOf({ admin: false });
    expect(current(page).getAttribute('href')).toBe('/silly_walks/today');
    expect(links(page)).toHaveLength(2);
  });
});

describe('the frame', () => {
  it('has the icon, the name as h1 and labelled tabs with a symbol', () => {
    const page = mount();
    const icon = $(page, 'header svg.logo');
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(icon.children.length).toBeGreaterThan(10);
    expect($(page, 'h1').textContent).toBe('Silly Walks');
    expect($(page, '[role="tablist"]').getAttribute('aria-label')).toBe('Tabs');
    expect(links(page).map((link) => link.textContent)).toEqual(['Today', 'Plan', 'Setup']);
    for (const link of links(page)) {
      expect(link.querySelector('svg').getAttribute('aria-hidden')).toBe('true');
    }
    expect($$(page, '[class^="ha-"], ha-card, ha-form, ha-icon')).toHaveLength(0);
  });

  it('is narrow or wide as Home Assistant says, with the same nodes', () => {
    const page = mount({ narrow: true });
    const before = links(page);
    const around = $(page, '.frame').parentNode;
    expect(around.className).toBe('narrow');
    expect(page.classList.contains('narrow')).toBe(false);
    page.narrow = false;
    expect(around.classList.contains('narrow')).toBe(false);
    expect($(page, '.frame').parentNode).toBe(around);
    expect(links(page)).toEqual(before);
    expect($$(page, '[role="tablist"]')).toHaveLength(1);
  });

  it('has the classes of design.css: page and dark on the host, narrow around the frame', () => {
    const page = mount({ narrow: true, hass: hassOf({ dark: true }) });
    expect([...page.classList].sort()).toEqual(['dark', 'page']);
    const around = $(page, '.frame').parentNode;
    expect(around.parentNode).toBe(page.shadowRoot);
    expect([...around.classList]).toEqual(['narrow']);
  });

  it('takes its look from design.css first, then adds its own', () => {
    const style = $(mount(), 'style').textContent;
    expect(style.startsWith(DESIGN)).toBe(true);
    expect(style.endsWith(`${STYLE}\n${SETUP_STYLE}`)).toBe(true);
  });

  it('speaks German', () => {
    const page = mount({ hass: hassOf({ language: 'de-CH' }) });
    expect(links(page).map((link) => link.textContent)).toEqual(['Heute', 'Plan', 'Einrichten']);
    expect($(page, '[role="tablist"]').getAttribute('aria-label')).toBe('Register');
    expect($(page, '.menu').getAttribute('aria-label')).toBe('Menü');
    expect($(page, '.status strong').textContent).toBe('Kein Raum belegt');
    expect($(page, '.frame').lang).toBe('de-CH');
  });

  it('changes the language when the user does', () => {
    const page = mount();
    page.hass = hassOf({ language: 'de' });
    expect(current(page).textContent).toBe('Heute');
    expect($(page, '.status strong').textContent).toBe('Kein Raum belegt');
    page.hass = hassOf({ language: 'fr' });
    expect(current(page).textContent).toBe('Today');
  });

  it('is dark or light as the theme says', () => {
    const page = mount({ hass: hassOf({ dark: true }) });
    expect(page.classList.contains('dark')).toBe(true);
    page.hass = hassOf({ dark: false });
    expect(page.classList.contains('dark')).toBe(false);
  });
});

describe('the tabs', () => {
  /** Home Assistant's part: a click on a link becomes a new route. */
  function routed(options) {
    const page = mount(options);
    const visited = [];
    page.addEventListener('click', (event) => {
      const link = event.composedPath().find((node) => node.tagName === 'A');
      if (!link) return;
      event.preventDefault();
      visited.push(link.getAttribute('href'));
      page.route = { prefix: '/silly_walks', path: link.getAttribute('href').slice('/silly_walks'.length) };
    });
    return { page, visited };
  }

  function press(page, key, options = {}) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...options });
    page.shadowRoot.activeElement.dispatchEvent(event);
    return event;
  }

  /** The panel is the node of the open tab, with its four attributes. */
  function expectPanel(page) {
    const panels = $$(page, '[role="tabpanel"]');
    expect(panels).toHaveLength(1);
    const [panel] = panels;
    expect(panel.id).toBe('panel');
    expect(panel.getAttribute('tabindex')).toBe('0');
    expect(panel.getAttribute('aria-labelledby')).toBe(current(page).id);
    expect(panel.classList.contains('content')).toBe(true);
    expect(panel.parentNode.tagName).toBe('MAIN');
    for (const link of links(page)) expect(link.getAttribute('aria-controls')).toBe(panel.id);
    return panel;
  }

  describe('People', () => {
    const WITH = message({
      floors: FLAT.floors,
      household: household({ people: [person('p1', 'Alex', 'home')] }),
    });
    const ids = (page) => links(page).map((link) => link.id);

    it('is a tab between Plan and Setup only while there are people', () => {
      expect(ids(mount({ path: '/plan', hass: hassOf({ connection: fakeConnection(WITH) }) }))).toEqual([
        'tab-today',
        'tab-plan',
        'tab-people',
        'tab-setup',
      ]);
      expect(ids(mount({ path: '/plan' }))).not.toContain('tab-people');
    });

    it('opens the list and the page of a person in the panel', () => {
      const hass = hassOf({ connection: fakeConnection(WITH) });
      const list = mount({ path: '/people', hass });
      expect(current(list).id).toBe('tab-people');
      expect(expectPanel(list).querySelectorAll('a.row')).toHaveLength(1);
      document.body.replaceChildren();
      const one = mount({ path: '/people/p1', hass });
      expect(current(one).id).toBe('tab-people');
      expect(expectPanel(one).querySelector('h2').textContent).toBe('Alex');
    });

    it('falls back to the first tab when nobody is left', () => {
      expect(current(mount({ path: '/people/p1' })).id).toBe('tab-today');
    });
  });

  it('belong to the panel, and the panel to the open one', () => {
    const page = mount({ path: '/plan' });
    expectPanel(page);
    expect(links(page).map((link) => link.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
    expect($$(page, '.middle, .panel')).toHaveLength(0);
  });

  it('make the node of the open tab the panel, also after a change of the tab', () => {
    const page = mount({ path: '/plan' });
    const plan = expectPanel(page);
    page.route = { prefix: '/silly_walks', path: '/setup' };
    const setup = expectPanel(page);
    expect(setup).not.toBe(plan);
    expect(plan.isConnected).toBe(false);
    page.route = { prefix: '/silly_walks', path: '/today' };
    expect(expectPanel(page).querySelector('.status')).not.toBeNull();
  });

  it('make the sentences for another version the panel', () => {
    const page = mount({ path: '/plan', hass: hassOf({ connection: fakeConnection({ ...FLAT, version: '0.0.1' }) }) });
    const panel = expectPanel(page);
    expect(panel.querySelector('silly-walks-card')).toBeNull();
    expect(panel.textContent).toContain('integration');
  });

  it('have only the open one in the tab order', () => {
    const page = mount({ path: '/plan' });
    expect(links(page).map((link) => link.tabIndex)).toEqual([-1, 0, -1]);
    page.route = { prefix: '/silly_walks', path: '/setup' };
    expect(links(page).map((link) => link.tabIndex)).toEqual([-1, -1, 0]);
  });

  it.each([
    ['ArrowRight', 0, 1],
    ['ArrowRight', 2, 0],
    ['ArrowLeft', 1, 0],
    ['ArrowLeft', 0, 2],
    ['Home', 2, 0],
    ['End', 0, 2],
    ['a', 0, null],
  ])('%s leads from %i to %s', (key, from, to) => {
    expect(tabForKey(key, from, 3)).toBe(to);
  });

  it('open with the arrows, Home and End, and the focus goes along', () => {
    const { page, visited } = routed();
    links(page)[0].focus();
    for (const [key, id] of [
      ['ArrowRight', 'plan'],
      ['End', 'setup'],
      ['ArrowRight', 'today'],
      ['ArrowLeft', 'setup'],
      ['Home', 'today'],
    ]) {
      expect(press(page, key).defaultPrevented).toBe(true);
      expect(visited.at(-1)).toBe(`/silly_walks/${id}`);
      expect(current(page).getAttribute('href')).toBe(`/silly_walks/${id}`);
      expect(page.shadowRoot.activeElement).toBe(current(page));
    }
    expect(visited).toHaveLength(5);
  });

  it('do not open the open one again and leave other keys alone', () => {
    const { page, visited } = routed();
    links(page)[0].focus();
    press(page, 'Home');
    expect(press(page, ' ').defaultPrevented).toBe(true);
    expect(press(page, 'Enter').defaultPrevented).toBe(false);
    expect(press(page, 'ArrowRight', { altKey: true }).defaultPrevented).toBe(false);
    expect(visited).toEqual([]);
  });

  it('keep the focus when the language, the width or the theme changes', () => {
    const page = mount({ path: '/plan' });
    links(page)[1].focus();
    page.hass = hassOf({ language: 'de', dark: true });
    page.narrow = true;
    expect(page.shadowRoot.activeElement).toBe(links(page)[1]);
    page.hass = hassOf({ language: 'de', admin: false });
    expect(page.shadowRoot.activeElement).toBe(links(page)[1]);
  });

  it('have the symbols all sibling integrations use', () => {
    const page = mount();
    const drawn = links(page).map((link) => link.querySelector('svg.symbol path').getAttribute('d'));
    expect(drawn).toEqual([SYMBOLS.today, SYMBOLS.plan, SYMBOLS.setup]);
    // mdi:calendar-today, mdi:floor-plan and mdi:cog
    expect(drawn[0]).toMatch(/^M7,10H12V15H7M19,19H5V8H19/);
    expect(drawn[1]).toMatch(/^M10,5V10H9V5H5V13H9V12H10V17/);
    expect(drawn[2]).toMatch(/^M12,15\.5A3\.5,3\.5/);
  });
});

describe('the menu button', () => {
  it.each([
    ['narrow', { narrow: true }, true],
    ['wide, sidebar docked', { narrow: false }, false],
    ['wide, sidebar always hidden', { narrow: false, docked: 'always_hidden' }, true],
    ['narrow in kiosk mode', { narrow: true, kiosk: true }, false],
    ['hidden sidebar in kiosk mode', { docked: 'always_hidden', kiosk: true }, false],
    ['narrow in the app with its own sidebar', { narrow: true, external: true }, false],
  ])('%s: shown %s', (_name, { narrow = false, ...options }, shown) => {
    const page = mount({ narrow, hass: hassOf(options) });
    expect($(page, '.menu').hidden).toBe(!shown);
  });

  it('comes first in the header', () => {
    const page = mount({ narrow: true });
    expect($(page, 'header').firstElementChild).toBe($(page, '.menu'));
  });

  it('sends hass-toggle-menu out of the shadow root', () => {
    const page = mount({ narrow: true });
    const events = [];
    document.addEventListener('hass-toggle-menu', (event) => events.push(event));
    $(page, '.menu').click();
    expect(events).toHaveLength(1);
    expect(events[0].bubbles).toBe(true);
    expect(events[0].composed).toBe(true);
  });
});

describe('a new hass', () => {
  it('100 times adds no node and calls only update of the open tab', () => {
    const spy = watchTab('today');
    restores.push(spy.restore);
    const page = mount();
    const before = spy.updates.length;
    const labels = TABS.map((tab) => vi.spyOn(tab, 'label'));
    const observer = new MutationObserver(() => {});
    observer.observe(page.shadowRoot, { subtree: true, childList: true, attributes: true, characterData: true });
    const host = new MutationObserver(() => {});
    host.observe(page, { attributes: true });
    for (let i = 0; i < 100; i += 1) page.hass = hassOf();
    expect(observer.takeRecords()).toHaveLength(0);
    expect(host.takeRecords()).toHaveLength(0);
    observer.disconnect();
    host.disconnect();
    expect(spy.created).toBe(1);
    expect(spy.stops).toBe(0);
    expect(spy.updates).toHaveLength(before + 100);
    for (const label of labels) expect(label).not.toHaveBeenCalled();
    for (const label of labels) label.mockRestore();
  });

  it('changes nothing in the real Today either', () => {
    const page = mount();
    const observer = new MutationObserver(() => {});
    observer.observe(page.shadowRoot, { subtree: true, childList: true, attributes: true, characterData: true });
    for (let i = 0; i < 100; i += 1) page.hass = hassOf();
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });
});

describe('lists that later slices add to', () => {
  it('shows an invented tab when its visible says so', () => {
    let wanted = false;
    const tab = {
      id: 'people',
      label: () => 'People',
      icon: () => document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
      create: () => {
        const node = document.createElement('p');
        node.className = 'invented';
        return { node, update: () => {}, stop: () => {} };
      },
      visible: () => wanted,
    };
    TABS.splice(TABS.length - 1, 0, tab);
    restores.push(() => TABS.splice(TABS.indexOf(tab), 1));

    const page = mount({ path: '/people' });
    expect(links(page).map((link) => link.textContent)).toEqual(['Today', 'Plan', 'Setup']);
    expect(current(page).textContent).toBe('Today');
    wanted = true;
    page.hass = hassOf();
    expect(links(page).map((link) => link.textContent)).toEqual(['Today', 'Plan', 'People', 'Setup']);
    expect(current(page).getAttribute('href')).toBe('/silly_walks/people');
    expect($(page, '#panel.invented')).not.toBeNull();
  });

  it('shows an invented section of Today when its visible says so', () => {
    let wanted = false;
    const stops = [];
    const section = {
      id: 'status',
      create: () => {
        const node = document.createElement('section');
        node.className = 'status ok';
        return {
          node,
          update: (context) => {
            node.textContent = context.hass.language;
          },
          stop: () => stops.push('status'),
        };
      },
      visible: () => wanted,
    };
    const real = SECTIONS.splice(0, SECTIONS.length, section);
    restores.push(() => SECTIONS.splice(0, SECTIONS.length, ...real));

    const page = mount();
    expect($(page, '#panel .empty')).not.toBeNull();
    wanted = true;
    page.hass = hassOf({ language: 'de' });
    expect($(page, '#panel .empty')).toBeNull();
    expect($(page, '#panel .status').textContent).toBe('de');
    wanted = false;
    page.hass = hassOf();
    expect(stops).toEqual(['status']);
    expect($(page, '#panel .status')).toBeNull();
    expect($(page, '#panel .empty p').textContent).toBe('Nothing here yet.');
  });
});

describe('the life of the element', () => {
  it('stops the tab when it is removed and starts anew when it is back', () => {
    const spy = watchTab('today');
    restores.push(spy.restore);
    const page = mount();
    page.remove();
    expect(spy.stops).toBe(1);
    document.body.appendChild(page);
    expect(spy.created).toBe(2);
    expect($$(page, '.watched-today')).toHaveLength(1);
  });

  it('draws nothing before it has hass', () => {
    const page = document.createElement(PAGE_TAG);
    document.body.appendChild(page);
    expect(page.shadowRoot).toBeNull();
  });

  it('is defined only when the name is free', async () => {
    const first = customElements.get(PAGE_TAG);
    vi.resetModules();
    await import('../custom_components/silly_walks/frontend/silly-walks-page.js');
    expect(customElements.get(PAGE_TAG)).toBe(first);
  });
});

describe('the look (ADR-0011, amendment)', () => {
  const values = (pattern) => [...new Set([...STYLE.matchAll(pattern)].map((match) => match[1]))].sort();

  it('leaves the blue of the sibling pages to design.css', () => {
    expect(DESIGN).toContain('--accent: var(--ha-family-accent, #44739e);');
    expect(DESIGN).toContain('--primary-color: var(--accent);');
    expect(STYLE).not.toMatch(/--accent:|--primary-color:|--silly-walks-accent|--sw-/);
  });

  it('has only the agreed sizes and weights of text', () => {
    for (const size of values(/font(?:-size)?: (?:\d+ )?(\d+px)/g)) expect(['12px', '13px', '15px', '18px']).toContain(size);
    for (const weight of values(/font-weight: (\w+)/g)) expect(['400', '600']).toContain(weight);
    // 12 px stands only under the symbols of the bar at the bottom, which design.css draws,
    // and on the times under the bar of the last 24 hours (issue #293).
    const small = [...STYLE.matchAll(/([^{}]+)\{[^{}]*font-size: 12px/g)].map((match) =>
      match[1].replace(/\/\*[\s\S]*?\*\//g, '').trim(),
    );
    expect(small).toEqual(['.timeline .trial-times']);
  });

  it('keeps none of the names of an older state of the look', () => {
    expect(STYLE).not.toMatch(/--hatch|--line\b|--on-notice|--page-width|:host\(\.(narrow|dark)\)/);
    expect(STYLE).not.toMatch(/\.group\b|\.done\b|\.hatched\b|\.middle\b|\.panel\b|\.full\b/);
  });

  it('has no shadow, nothing fixed, and no green of the theme', () => {
    expect(STYLE).not.toMatch(/box-shadow|position: fixed;|--success-color/);
  });

  it('uses only variables of design.css, its own or those of Home Assistant', () => {
    const defined = (text) => [...text.matchAll(/(?:^|[\s;{])(--[\w-]+):/gm)].map((match) => match[1]);
    const known = new Set([...defined(DESIGN), ...defined(STYLE)]);
    const others = values(/var\((--[\w-]+)/g).filter((name) => !known.has(name));
    expect(others).toEqual([
      '--card-background-color',
      '--divider-color',
      '--mdc-dialog-scrim-color',
      '--secondary-text-color',
    ]);
  });
});

describe('the modules of the page', () => {
  const files = readdirSync(PAGE_DIR).filter((name) => name.endsWith('.js'));

  it('has a colour only in design.js and icons.js', () => {
    const colour = /#[0-9a-f]{3,8}\b|rgba?\(/i;
    // The one exception: the fallback of Home Assistant's own scrim variable under a dialog (issue #290).
    const scrim = /^dialog\.dialog::backdrop .*$/m;
    const found = [...files.map((name) => join(PAGE_DIR, name)), join(FRONTEND, 'silly-walks-page.js')]
      .filter((path) => colour.test(readFileSync(path, 'utf-8').replace(scrim, '')))
      .map((path) => path.split(/[\\/]/).pop())
      .sort();
    expect(found).toEqual(['design.js', 'icons.js']);
  });

  it('has the same keys in both languages and no ß', async () => {
    expect(files).toEqual(
      expect.arrayContaining([
        'data.js',
        'house.js',
        'icons.js',
        'needs.js',
        'plan.js',
        'setup.js',
        'status.js',
        'style.js',
        'tabs.js',
        'texts.js',
        'today.js',
      ]),
    );
    for (const name of files) {
      const module = await import(join(PAGE_DIR, name));
      if (!module.TEXTS) continue;
      expect(Object.keys(module.TEXTS).sort(), name).toEqual(['de', 'en']);
      expect(Object.keys(module.TEXTS.de).sort(), name).toEqual(Object.keys(module.TEXTS.en).sort());
      expect(JSON.stringify(module.TEXTS), name).not.toContain('ß');
    }
  });

  it('is plain: no ha- element, no innerHTML, no library', () => {
    for (const path of [...files.map((name) => join(PAGE_DIR, name)), join(FRONTEND, 'silly-walks-page.js')]) {
      const text = readFileSync(path, 'utf-8');
      // The one exception: ha-icon, the only element that draws any chosen name (ADR-0011, amendment).
      const allowed = path.endsWith('icons.js') ? text.replace("createElement('ha-icon')", '') : text;
      expect(allowed, path).not.toMatch(/innerHTML|createElement\(['"]ha-/);
      if (path.endsWith('icons.js')) expect(text.match(/createElement\(['"]ha-[\w-]+/g)).toEqual(["createElement('ha-icon"]);
      for (const [, from] of text.matchAll(/from '([^']+)'/g)) expect(from, path).toMatch(/^\.\.?\/.+\.js$/);
    }
  });
});
