// @vitest-environment jsdom
// The tab Setup (ADR-0011): the way to the forms, and the two settings of the
// page, each sent at once to Home Assistant.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLAT, floor, message, room, sensor } from './page.data.js';

let setup;
let tabs;
let PAGE_TAG;

beforeAll(async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  setup = await import('../custom_components/silly_walks/frontend/page/setup.js');
  tabs = await import('../custom_components/silly_walks/frontend/page/tabs.js');
  ({ PAGE_TAG } = await import('../custom_components/silly_walks/frontend/silly-walks-page.js'));
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-01-01T10:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

const panelOf = (over = {}) => ({ require_admin: true, show_in_sidebar: true, ...over });

function hassOf({ language = 'en', panel = panelOf(), callWS } = {}) {
  return {
    language,
    locale: { language },
    user: { is_admin: true },
    panels: panel === null ? {} : { silly_walks: panel },
    callWS: callWS ?? vi.fn(() => Promise.resolve()),
  };
}

function open(hass, overview = FLAT) {
  const tab = setup.create();
  document.body.appendChild(tab.node);
  tab.update({ hass, overview, data: null, path: [], narrow: false });
  return tab;
}

const $ = (tab, selector) => tab.node.querySelector(selector);
const status = (tab) => $(tab, '[role="status"]');
const radio = (tab, index) => tab.node.querySelectorAll('input[type="radio"]')[index];
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

describe('areas', () => {
  const overviewOf = (...floors) => message({ floors });
  const rows = (tab) => [...tab.node.querySelectorAll('.setup-col > .box:first-child a.row')];
  const second = (tab, index) => rows(tab)[index].querySelector('.small').textContent;
  const withSensor = (id) => room(id, false, { sensors: ['s'] });
  const bare = (id, extra = {}) => room(id, false, { sensors: [], signals: [], ...extra });

  it('has Rooms and Floors and plan with their counts and the picture rows after them', () => {
    const tab = open(
      hassOf(),
      overviewOf(
        floor('a', { rooms: [withSensor('x'), bare('y'), bare('q', { signals: [{ domain: 'binary_sensor', device_class: 'motion' }] })] }),
        { ...floor('b', { rooms: [bare('z', { signals: [{ domain: 'light', device_class: null }] })] }), plan: false },
      ),
    );
    expect($(tab, 'h2').textContent).toBe('Areas');
    const [roomsRow, floorsRow, , , pictureRow] = rows(tab);
    expect(roomsRow.getAttribute('href')).toBe('/silly_walks/setup/areas');
    expect(roomsRow.querySelector('strong').textContent).toBe('Rooms');
    expect(roomsRow.querySelector('svg')).not.toBeNull();
    expect(second(tab, 0)).toBe('4 rooms, 2 with detectors');
    expect(floorsRow.getAttribute('href')).toBe('/config/integrations/integration/silly_walks');
    expect(floorsRow.querySelector('strong').textContent).toBe('Floors and plan');
    expect(second(tab, 1)).toBe('2 floors, 1 with a plan');
    expect(pictureRow.textContent).toContain('Picture of the floor');
  });

  it('says one for one, and leaves out a part with 0', () => {
    const tab = open(hassOf(), overviewOf(floor('a', { rooms: [bare('x', { sensors: ['s'] })] })));
    expect(second(tab, 0)).toBe('1 room, 1 with detectors');
    expect(second(tab, 1)).toBe('1 floor, 1 with a plan');
    tab.update({
      hass: hassOf(),
      overview: overviewOf({ ...floor('g', { rooms: [bare('x'), bare('y')] }), plan: false, group: 'other' }),
      data: null,
      path: [],
      narrow: false,
    });
    expect(second(tab, 0)).toBe('2 rooms');
    expect(second(tab, 1)).toBe('');
  });

  it('has empty second lines before the first message', () => {
    const tab = open(hassOf(), null);
    expect(second(tab, 0)).toBe('');
    expect(second(tab, 1)).toBe('');
  });

  it('speaks German', () => {
    const tab = open(
      hassOf({ language: 'de' }),
      overviewOf(floor('a', { rooms: [withSensor('x'), bare('y')] })),
    );
    expect($(tab, 'h2').textContent).toBe('Bereiche');
    expect(second(tab, 0)).toBe('2 Räume, 1 mit Meldern');
    expect(second(tab, 1)).toBe('1 Stockwerk, 1 mit Plan');
    expect(rows(tab)[0].querySelector('strong').textContent).toBe('Räume');
    expect(rows(tab)[1].querySelector('strong').textContent).toBe('Stockwerke und Plan');
    tab.update({ hass: hassOf({ language: 'de' }), overview: overviewOf(floor('a', { rooms: [bare('x')] })), data: null, path: [], narrow: false });
    expect(second(tab, 0)).toBe('1 Raum');
  });

  it('exports its rows as a list', () => {
    expect(setup.AREAS.map((area) => area.id)).toEqual(['rooms', 'floors', 'people', 'house']);
  });
});

describe('connections', () => {
  const box = (tab) => tab.node.querySelector('.setup-col > .box:nth-child(2)');
  const line = (tab) => box(tab).querySelector('.small').textContent;
  const mark = (tab) => box(tab).querySelector('.mark.little');
  const overviewOf = (...floors) => message({ floors });

  it('says so without a sensor, with no mark', () => {
    const tab = open(hassOf(), overviewOf(floor('a', { sensors: [] })));
    expect(box(tab).querySelector('h2').textContent).toBe('Connections');
    expect(box(tab).querySelector('strong').textContent).toBe('Presence sensors');
    expect(line(tab)).toBe('None set up');
    expect(mark(tab).hidden).toBe(true);
  });

  it('marks ok when all answer, counting a sensor once', () => {
    const shared = sensor('s1');
    const tab = open(hassOf(), overviewOf(floor('a', { sensors: [shared] }), floor('b', { sensors: [shared, sensor('s2')] })));
    expect(line(tab)).toBe('2 answer');
    expect(mark(tab).classList.contains('ok')).toBe(true);
    expect(mark(tab).hidden).toBe(false);
  });

  it('marks a notice and names the floors of the silent ones', () => {
    const tab = open(
      hassOf(),
      overviewOf(
        floor('a', { sensors: [sensor('s1'), sensor('s2', 1700000000)] }),
        floor('b', { sensors: [sensor('s2', 1700000000), sensor('s3')] }),
      ),
    );
    expect(line(tab)).toBe('2 answer, 1 silent: a, b');
    expect(mark(tab).classList.contains('notice')).toBe(true);
  });

  it('speaks German', () => {
    const tab = open(hassOf({ language: 'de' }), overviewOf(floor('a', { sensors: [sensor('s1'), sensor('s2', 5)] })));
    expect(box(tab).querySelector('h2').textContent).toBe('Verbindungen');
    expect(box(tab).querySelector('strong').textContent).toBe('Präsenzsensoren');
    expect(line(tab)).toBe('1 melden sich, 1 still: a');
    tab.update({ hass: hassOf({ language: 'de' }), overview: overviewOf(floor('a', { sensors: [] })), data: null, path: [], narrow: false });
    expect(line(tab)).toBe('Keine eingerichtet');
  });

  it('keeps the nodes and the focus over a new message', () => {
    const tab = open(hassOf(), overviewOf(floor('a', { sensors: [sensor('s1')] })));
    const link = tab.node.querySelector('a.row');
    link.focus();
    const before = [box(tab), mark(tab)];
    tab.update({ hass: hassOf(), overview: overviewOf(floor('a', { sensors: [sensor('s1', 9)] })), data: null, path: [], narrow: false });
    expect([box(tab), mark(tab)]).toEqual(before);
    expect(tab.node.querySelector('a.row')).toBe(link);
    expect(document.activeElement).toBe(link);
    expect(mark(tab).classList.contains('notice')).toBe(true);
  });

  it('answers at /setup/overview like at /setup, and lays out column and third', () => {
    const tab = setup.create();
    document.body.appendChild(tab.node);
    tab.update({ hass: hassOf(), overview: FLAT, data: null, path: ['overview'], narrow: false });
    expect([...tab.node.children].map((one) => one.className)).toEqual(['two-thirds setup-col', 'box third']);
  });
});

describe('this page', () => {
  it('shows what Home Assistant stored', () => {
    const tab = open(hassOf({ panel: panelOf({ require_admin: false, show_in_sidebar: false }) }));
    expect($(tab, 'input[role="switch"]').checked).toBe(false);
    expect(radio(tab, 0).checked).toBe(false);
    expect(radio(tab, 1).checked).toBe(true);
    const group = $(tab, 'fieldset');
    expect(group.querySelectorAll('input[type="radio"]').length).toBe(2);
    expect(group.textContent).toContain('Admins');
    expect(group.textContent).toContain('Everybody');
    expect(tab.node.textContent).toContain('Show in the sidebar');
    expect(tab.node.textContent).toContain('Who sees this page');
  });

  it('sends the sidebar change and nothing else', async () => {
    const hass = hassOf();
    const tab = open(hass);
    const toggle = $(tab, 'input[role="switch"]');
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    expect(hass.callWS).toHaveBeenCalledTimes(1);
    expect(hass.callWS).toHaveBeenCalledWith({
      type: 'frontend/update_panel',
      url_path: 'silly_walks',
      show_in_sidebar: false,
    });
  });

  it('sends the change of who sees it and nothing else', () => {
    const hass = hassOf();
    const tab = open(hass);
    radio(tab, 1).checked = true;
    radio(tab, 1).dispatchEvent(new Event('change'));
    expect(hass.callWS).toHaveBeenCalledWith({
      type: 'frontend/update_panel',
      url_path: 'silly_walks',
      require_admin: false,
    });
  });

  it('says Saving with both controls disabled, then Saved', async () => {
    let done;
    const hass = hassOf({ callWS: vi.fn(() => new Promise((resolve) => (done = resolve))) });
    const tab = open(hass);
    radio(tab, 1).checked = true;
    radio(tab, 1).dispatchEvent(new Event('change'));
    expect(status(tab).textContent).toBe('Saving');
    expect($(tab, 'input[role="switch"]').disabled).toBe(true);
    expect(radio(tab, 0).disabled && radio(tab, 1).disabled).toBe(true);
    done();
    await flush();
    expect(status(tab).textContent).toBe('Saved');
    expect(status(tab).querySelector('svg')).not.toBeNull();
    expect($(tab, 'input[role="switch"]').disabled).toBe(false);
    // The chosen value stays until Home Assistant sends the panels.
    expect(radio(tab, 1).checked).toBe(true);
  });

  it('shows Saved again in an element made within 10 s, and not after', async () => {
    const hass = hassOf();
    const tab = open(hass);
    $(tab, 'input[role="switch"]').checked = false;
    $(tab, 'input[role="switch"]').dispatchEvent(new Event('change'));
    await flush();
    // Home Assistant builds the page again: the old element leaves the document.
    tab.node.remove();
    tab.stop();
    vi.advanceTimersByTime(9000);
    expect(status(open(hass))).toHaveProperty('textContent', 'Saved');
    vi.advanceTimersByTime(2000);
    expect(status(open(hass)).textContent).toBe('');
  });

  it('forgets the save when the tab is left while the page stays', async () => {
    const hass = hassOf();
    const tab = open(hass);
    $(tab, 'input[role="switch"]').checked = false;
    $(tab, 'input[role="switch"]').dispatchEvent(new Event('change'));
    await flush();
    tab.stop();
    expect(status(open(hass)).textContent).toBe('');
  });

  it('forgets the save at the next change', async () => {
    const hass = hassOf();
    const tab = open(hass);
    $(tab, 'input[role="switch"]').checked = false;
    $(tab, 'input[role="switch"]').dispatchEvent(new Event('change'));
    await flush();
    tab.node.remove();
    tab.stop();
    const next = open(hass);
    expect(status(next).textContent).toBe('Saved');
    radio(next, 1).checked = true;
    radio(next, 1).dispatchEvent(new Event('change'));
    expect(status(next).textContent).toBe('Saving');
  });

  it('goes back to the old value and says why when Home Assistant refuses', async () => {
    const hass = hassOf({ callWS: vi.fn(() => Promise.reject({ code: 'unauthorized', message: 'Unauthorized' })) });
    const tab = open(hass);
    radio(tab, 1).checked = true;
    radio(tab, 1).dispatchEvent(new Event('change'));
    await flush();
    expect(status(tab).textContent).toBe('Not saved. Unauthorized');
    expect(status(tab).querySelector('svg')).not.toBeNull();
    expect(radio(tab, 0).checked).toBe(true);
    expect(radio(tab, 1).checked).toBe(false);
    expect($(tab, 'input[role="switch"]').disabled).toBe(false);
  });

  it('says that Home Assistant does not answer when there is no reason', async () => {
    const hass = hassOf({ callWS: vi.fn(() => Promise.reject(new Error(''))) });
    const tab = open(hass);
    $(tab, 'input[role="switch"]').checked = false;
    $(tab, 'input[role="switch"]').dispatchEvent(new Event('change'));
    await flush();
    expect(status(tab).textContent).toBe('Not saved. Home Assistant does not answer.');
    expect($(tab, 'input[role="switch"]').checked).toBe(true);
    // A failure does not count as a save.
    tab.stop();
    expect(status(open(hass)).textContent).toBe('');
  });

  it('writes the reason as text', async () => {
    const hass = hassOf({ callWS: vi.fn(() => Promise.reject({ message: '<b>x</b>' })) });
    const tab = open(hass);
    $(tab, 'input[role="switch"]').checked = false;
    $(tab, 'input[role="switch"]').dispatchEvent(new Event('change'));
    await flush();
    expect(status(tab).querySelector('b')).toBeNull();
    expect(status(tab).textContent).toContain('<b>x</b>');
  });

  it('takes a value the panels now have, and speaks German', async () => {
    const hass = hassOf({ language: 'de' });
    const tab = open(hass);
    radio(tab, 1).checked = true;
    radio(tab, 1).dispatchEvent(new Event('change'));
    expect(status(tab).textContent).toBe('Speichert');
    await flush();
    expect(status(tab).textContent).toBe('Gespeichert');
    tab.update({
      hass: { ...hass, panels: { silly_walks: panelOf({ require_admin: false }) } },
      overview: FLAT,
      data: null,
      path: [],
      narrow: false,
    });
    expect(radio(tab, 1).checked).toBe(true);
    expect(tab.node.textContent).toContain('Wer sieht diese Seite');
    expect(tab.node.textContent).toContain('Alle');
  });

  it('works without the panel in hass.panels, with the controls off', () => {
    const tab = open(hassOf({ panel: null }));
    expect($(tab, 'input[role="switch"]').disabled).toBe(true);
    expect(radio(tab, 0).disabled).toBe(true);
  });
});

describe('rooms and areas sub page', () => {
  const AREAS = {
    floors: [
      {
        id: 'up',
        name: 'Upstairs',
        level: 1,
        has_plan: false,
        hidden: false,
        areas: [{ id: 'study', name: 'Study', hidden: false, outdoors: false, saved: true }],
      },
      { id: 'cellar', name: 'Cellar <b>', level: null, has_plan: true, hidden: false, areas: [] },
    ],
    other: [{ id: 'garden', name: 'Garden', hidden: true, outdoors: true, saved: false }],
  };

  function wsOf(extra = {}) {
    return vi.fn((msg) => {
      if (extra[msg.type]) return extra[msg.type](msg);
      if (msg.type === 'silly_walks/areas') return Promise.resolve(AREAS);
      return Promise.resolve({});
    });
  }

  async function openAreas(callWS, language = 'en') {
    const hass = hassOf({ callWS, language });
    const tab = setup.create();
    document.body.appendChild(tab.node);
    tab.update({ hass, overview: FLAT, data: null, path: ['areas'], narrow: false, prefix: '/silly_walks' });
    await flush();
    return tab;
  }

  const scope = (tab) => tab.node;
  const toggle = (input, value) => {
    input.checked = value;
    input.dispatchEvent(new Event('change'));
  };

  it('has a row that leads to it, and counts only floors with a plan', () => {
    const tab = open(hassOf(), message({ floors: [floor('a'), { ...floor('b'), plan: false }] }));
    const rows = tab.node.querySelectorAll('a.row');
    expect(rows[0].getAttribute('href')).toBe('/silly_walks/setup/areas');
    expect(rows[1].querySelector('.small').textContent).toBe('2 floors, 1 with a plan');
  });

  it('shows the boxes with switches, an arrow back and the level hint', async () => {
    const tab = await openAreas(wsOf());
    expect(scope(tab).querySelector('a.button').getAttribute('href')).toBe('/silly_walks/setup');
    const text = scope(tab).textContent;
    expect(text).toContain('Show floor');
    expect(text).toContain('Outdoors');
    expect(text).toContain('Areas without a floor');
    expect(text).toContain('Cellar <b> has no level, so it stands after the others.');
    expect(scope(tab).querySelector('b')).toBeNull();
    const link = [...scope(tab).querySelectorAll('a')].find((a) => a.textContent === 'Set the level');
    expect(link.getAttribute('href')).toBe('/config/areas/dashboard');
    const [floorShow, studyShow, studyOut, gardenShow, gardenOut] = scope(tab).querySelectorAll('input.switch');
    expect([floorShow, studyShow, studyOut, gardenShow, gardenOut].map((i) => i.checked)).toEqual([
      true,
      true,
      false,
      false,
      true,
    ]);
  });

  it('lays its boxes out by the one .content of the page', async () => {
    const tab = await openAreas(wsOf());
    expect(tab.node.className).toBe('content');
    expect(tab.node.querySelector('.content')).toBeNull();
    const kids = [...tab.node.children];
    expect(kids.every((one) => one.classList.contains('wide'))).toBe(true);
    // Take over detectors first, then every floor as a box over the whole width.
    expect(kids.map((one) => one.querySelector('h3')?.textContent ?? one.tagName)).toEqual([
      'DIV',
      'P',
      'SECTION',
      'Upstairs',
      'Cellar <b>',
      'Areas without a floor',
    ]);
    expect(kids[2].querySelector('button')).not.toBeNull();
  });

  it('draws areas without a border and names the group by the area; an empty floor says so', async () => {
    const tab = await openAreas(wsOf());
    const set = tab.node.querySelector('fieldset.area');
    expect(set.className).toBe('area');
    expect(set.querySelector('legend').textContent).toBe('Study');
    expect(set.closest('.areas')).not.toBeNull();
    const cellar = [...tab.node.querySelectorAll('section')].find((one) => one.querySelector('h3')?.textContent === 'Cellar <b>');
    expect(cellar.textContent).toContain('All rooms of this floor are on the plan.');
    const de = await openAreas(wsOf(), 'de');
    expect(de.node.textContent).toContain('Alle Räume dieses Stockwerks sind auf dem Plan.');
  });

  it('sends the complete three lists at once and reloads', async () => {
    const callWS = wsOf();
    const tab = await openAreas(callWS);
    const [, studyShow] = scope(tab).querySelectorAll('input.switch');
    studyShow.focus();
    toggle(studyShow, false);
    expect(scope(tab).querySelector('[role="status"]').textContent).toBe('Saving');
    await flush();
    expect(callWS).toHaveBeenCalledWith({
      type: 'silly_walks/areas/save',
      hidden_floors: [],
      hidden_areas: ['garden', 'study'].sort(),
      outdoor_areas: ['garden'],
    });
    expect(scope(tab).querySelector('[role="status"]').textContent).toBe('Saved');
    expect(document.activeElement).toBe(studyShow);
  });

  it('goes back and says why when saving fails', async () => {
    const callWS = wsOf({ 'silly_walks/areas/save': () => Promise.reject({ message: 'No way' }) });
    const tab = await openAreas(callWS);
    const [, , studyOut] = scope(tab).querySelectorAll('input.switch');
    toggle(studyOut, true);
    await flush();
    expect(studyOut.checked).toBe(false);
    expect(scope(tab).querySelector('[role="status"]').textContent).toBe('Not saved. No way');
  });

  it('takes over the detectors and says how many rooms', async () => {
    const callWS = wsOf({ 'silly_walks/areas/take_detectors': () => Promise.resolve({ rooms: 3 }) });
    const tab = await openAreas(callWS);
    expect(scope(tab).textContent).toContain('Every room that was never set up counts its motion and presence detectors.');
    scope(tab).querySelector('button').click();
    await flush();
    expect(callWS).toHaveBeenCalledWith({ type: 'silly_walks/areas/take_detectors' });
    expect(scope(tab).querySelector('[role="status"]').textContent).toBe('3 rooms set up');
  });

  it('speaks German', async () => {
    const tab = await openAreas(wsOf(), 'de');
    expect(scope(tab).textContent).toContain('Stockwerk zeigen');
    expect(scope(tab).textContent).toContain('Draussen');
    expect(scope(tab).textContent).toContain('Melder übernehmen');
    expect(scope(tab).textContent).toContain('Ebene eintragen');
  });

  it('asks nothing of a user who is no admin', async () => {
    const callWS = wsOf();
    const hass = { ...hassOf({ callWS }), user: { is_admin: false } };
    const tab = setup.create();
    document.body.appendChild(tab.node);
    tab.update({ hass, overview: FLAT, data: null, path: ['areas'], narrow: false });
    await flush();
    expect(callWS).not.toHaveBeenCalled();
  });
});

describe('who sees the tab', () => {
  it('is in the tabs for admins only', () => {
    const entry = tabs.TABS.find((tab) => tab.id === 'setup');
    const context = (admin) => ({ hass: { user: { is_admin: admin } }, overview: FLAT });
    expect(entry.visible(context(true))).toBe(true);
    expect(entry.visible(context(false))).toBe(false);
  });

  it('shows Today to somebody who is no admin under this address', () => {
    const page = document.createElement(PAGE_TAG);
    page.route = { prefix: '/silly_walks', path: '/setup' };
    page.hass = {
      ...hassOf(),
      user: { is_admin: false },
      connection: { subscribeMessage: () => Promise.resolve(() => {}) },
    };
    document.body.appendChild(page);
    const selected = page.shadowRoot.querySelector('a[role="tab"][aria-selected="true"]');
    expect(selected.id).toBe('tab-today');
    expect(page.shadowRoot.querySelector('#tab-setup')).toBeNull();
  });
});

describe('setup-style.js', () => {
  it('wraps long texts and brings no colour of its own', async () => {
    const { SETUP_STYLE } = await import('../custom_components/silly_walks/frontend/page/setup-style.js');
    expect(SETUP_STYLE).toContain('a.button:not(.round-only) { white-space: normal;');
    expect(SETUP_STYLE).toContain('.setup-col { display: grid; gap: var(--s3);');
    expect(SETUP_STYLE).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(|hsl\(/i);
  });
});
