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
  const second = (tab) => $(tab, 'a.row .small').textContent;

  it('links to the forms with the count of what is set', () => {
    const tab = open(
      hassOf(),
      overviewOf(
        floor('a', { rooms: [room('x', false), room('y', false)], sensors: [sensor('s1'), sensor('s2')] }),
        floor('b', { rooms: [room('z', false)], sensors: [sensor('s3')] }),
      ),
    );
    const link = $(tab, 'a.row');
    expect(link.getAttribute('href')).toBe('/config/integrations/integration/silly_walks');
    expect($(tab, 'a.row strong').textContent).toBe('Floors, rooms and sensors');
    expect(second(tab)).toBe('2 floors, 3 rooms, 3 sensors');
    expect($(tab, 'h2').textContent).toBe('Areas');
    expect(tab.node.textContent).toContain('They are set up in the forms of the integration.');
  });

  it('says one for one, leaves out a part with 0, and says so without a floor', () => {
    const tab = open(hassOf(), overviewOf(floor('a', { rooms: [], sensors: [sensor('s1')] })));
    expect(second(tab)).toBe('1 floor, 1 sensor');
    tab.update({ hass: hassOf(), overview: overviewOf(), data: null, path: [], narrow: false });
    expect(second(tab)).toBe('No floor yet');
  });

  it('has an empty second line before the first message', () => {
    expect(second(open(hassOf(), null))).toBe('');
  });

  it('speaks German', () => {
    const tab = open(
      hassOf({ language: 'de' }),
      overviewOf(floor('a', { rooms: [room('x', false), room('y', false)], sensors: [sensor('s1')] })),
    );
    expect(second(tab)).toBe('1 Stockwerk, 2 Räume, 1 Sensor');
    expect($(tab, 'a.row strong').textContent).toBe('Stockwerke, Räume und Sensoren');
    expect($(tab, 'h2').textContent).toBe('Bereiche');
    tab.update({ hass: hassOf({ language: 'de' }), overview: overviewOf(), data: null, path: [], narrow: false });
    expect(second(tab)).toBe('Noch kein Stockwerk');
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
    expect(tab.node.textContent).toContain('Du richtest sie in den Formularen der Integration ein.');
  });

  it('works without the panel in hass.panels, with the controls off', () => {
    const tab = open(hassOf({ panel: null }));
    expect($(tab, 'input[role="switch"]').disabled).toBe(true);
    expect(radio(tab, 0).disabled).toBe(true);
  });
});

describe('floors and rooms on the page', () => {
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
    expect(rows[1].getAttribute('href')).toBe('/silly_walks/setup/areas');
    expect(rows[1].textContent).toContain('Floors and rooms on the page');
    expect(rows[0].querySelector('.small').textContent).toBe('1 floor, 1 sensor');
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

  it('puts the sentence of the forms at the row of the floors', () => {
    const tab = open(hassOf(), message({ floors: [floor('a')] }));
    const rows = tab.node.querySelectorAll('a.row');
    expect(rows[0].textContent).toContain('They are set up in the forms of the integration.');
    expect(rows[1].textContent).not.toContain('forms of the integration');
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
