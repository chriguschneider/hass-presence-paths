// @vitest-environment jsdom
// Setup > Floors and plan: the list of floors and the page of one floor.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { floor, message, sensor } from './page.data.js';

let floors;
let setup;

beforeAll(async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  floors = await import('../custom_components/silly_walks/frontend/page/setup-floors.js');
  setup = await import('../custom_components/silly_walks/frontend/page/setup.js');
});

afterEach(() => {
  document.body.replaceChildren();
});

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

const withPicture = (id, picture, extra = {}) => ({ ...floor(id, extra), picture });
const noPlan = (id, extra = {}) => ({ ...floor(id, extra), plan: false, id: `floor_${id}` });
const overviewOf = (...list) => message({ floors: list });

const AREAS = {
  floors: [
    { id: 'attic', name: 'Attic', level: 2, has_plan: false, hidden: true, areas: [] },
    { id: 'cellar', name: 'Cellar', level: -1, has_plan: false, hidden: false, areas: [] },
  ],
  other: [],
};

function hassOf({ language = 'en', admin = true, areas = AREAS, save } = {}) {
  return {
    language,
    locale: { language },
    user: { is_admin: admin },
    callWS: vi.fn((msg) => {
      if (msg.type === 'silly_walks/areas') return Promise.resolve(areas);
      if (msg.type === 'silly_walks/areas/save' && save) return save(msg);
      return Promise.resolve({});
    }),
  };
}

function open(hass, overview, path = []) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const page = floors.create(() => host.replaceChildren(...page.nodes));
  const context = { hass, overview, path, prefix: '/silly-walks' };
  const show = () => host.replaceChildren(...page.nodes);
  page.update(context);
  show();
  return { page, host, context, show };
}

const lines = (host) => [...host.querySelectorAll('a.row')].map((row) => [row.querySelector('strong').textContent, row.querySelector('.small').textContent]);

describe('the list', () => {
  it.each([
    [{ night: true, night_fits: true, aligned: true }, 'Plan, picture for day and night'],
    [{ night: false, night_fits: false, aligned: true }, 'Plan, picture for the day'],
    [null, 'Plan, no picture'],
    [{ night: false, night_fits: false, aligned: false }, 'Plan, picture not fitted yet'],
  ])('says %j as "%s"', async (picture, line) => {
    const { host } = open(hassOf(), overviewOf(withPicture('flat', picture)));
    expect(host.querySelector('.way-back a').getAttribute('href')).toBe('/silly-walks/setup');
    expect(lines(host)[0]).toEqual(['flat', line]);
    expect(host.querySelector('a.row').getAttribute('href')).toBe('/silly-walks/setup/floors/flat');
  });

  it('lists floors in order, without plan, then the hidden ones dimmed, then the button', async () => {
    const { host, show, page } = open(hassOf(), overviewOf(withPicture('flat', null), noPlan('cellar'), { ...floor('g'), plan: false, group: 'other' }));
    await flush();
    show();
    expect(lines(host)).toEqual([
      ['flat', 'Plan, no picture'],
      ['cellar', 'No plan'],
      ['Attic', 'No plan'],
    ]);
    const rows = host.querySelectorAll('a.row');
    expect(rows[1].style.opacity).toBe('');
    expect(rows[2].style.opacity).toBe('0.6');
    expect(host.querySelector('h3').textContent).toBe('Not shown');
    expect(rows[2].getAttribute('href')).toBe('/silly-walks/setup/floors/floor_attic');
    const last = host.lastElementChild;
    expect(last.className).toBe('button plain');
    expect(last.textContent).toBe('Add a floor with sensors in Home Assistant');
    expect(last.getAttribute('href')).toBe('/config/integrations/integration/silly_walks');
    page.stop();
  });

  it('speaks German', async () => {
    const { host, show } = open(hassOf({ language: 'de' }), overviewOf(withPicture('flat', { night: true, night_fits: true, aligned: true }), noPlan('cellar')));
    await flush();
    show();
    expect(lines(host)).toEqual([
      ['flat', 'Plan, Bild für Tag und Nacht'],
      ['cellar', 'Ohne Plan'],
      ['Attic', 'Ohne Plan'],
    ]);
    expect(host.querySelector('h3').textContent).toBe('Nicht angezeigt');
    expect(host.lastElementChild.textContent).toBe('Stockwerk mit Sensoren in Home Assistant hinzufügen');
  });

  it('shows nothing to anybody but an admin', () => {
    const { page } = open(hassOf({ admin: false }), overviewOf(withPicture('flat', null)));
    expect(page.nodes).toHaveLength(0);
  });
});

describe('the page of a floor with a plan', () => {
  const flat = () => withPicture('flat', { night: false, night_fits: false, aligned: true }, { sensors: [sensor('a'), sensor('b', 1798797600)] });
  const withPlaces = () => ({ ...flat(), places: [{ id: 'p1', name: 'Desk' }, { id: 'p2', name: 'Bed' }] });

  it('has the name, the picture link, sensors, places and the forms link', async () => {
    const { host } = open(hassOf(), overviewOf(withPlaces()), ['floors', 'flat']);
    await flush();
    expect(host.querySelector('.way-back h2').textContent).toBe('flat');
    expect(host.querySelector('.way-back a').getAttribute('href')).toBe('/silly-walks/setup/floors');
    const name = host.querySelector('div.row');
    expect(name.textContent).toContain('Name');
    expect(name.querySelector('.value').textContent).toBe('flat');
    expect(name.textContent).toContain('A floor with a plan is always shown.');
    expect(host.querySelector('input.switch')).toBeNull();
    const link = host.querySelector('a.row');
    expect(link.getAttribute('href')).toBe('/silly-walks/setup/picture/flat');
    expect(link.textContent).toContain('Picture of the floor');
    expect(link.querySelector('.small').textContent).toBe('flat · day');
    const boxes = [...host.querySelectorAll('section.box')];
    expect(boxes.map((box) => box.querySelector('h3')?.textContent)).toEqual([undefined, 'Sensors', 'Places']);
    const sensorRows = boxes[1].querySelectorAll('.row');
    expect(sensorRows).toHaveLength(2);
    expect(sensorRows[0].querySelector('.mark.little')).not.toBeNull();
    expect(sensorRows[0].querySelector('.small').textContent).toBe('Answers');
    expect(sensorRows[1].querySelector('.small').textContent).toMatch(/^Silent since /);
    expect(boxes[1].querySelector('a')).toBeNull();
    expect([...boxes[2].querySelectorAll('.row strong')].map((one) => one.textContent)).toEqual(['Desk', 'Bed']);
    const last = host.lastElementChild;
    expect(last.textContent).toBe('Change name, sensors and places in Home Assistant');
    expect(last.getAttribute('href')).toBe('/config/integrations/integration/silly_walks');
  });

  it('says so without a sensor or a place, in German too', async () => {
    const { host } = open(hassOf({ language: 'de' }), overviewOf(withPicture('flat', null, { sensors: [] })), ['floors', 'flat']);
    await flush();
    const texts = [...host.querySelectorAll('.empty')].map((one) => one.textContent);
    expect(texts).toEqual(['Noch kein Sensor.', 'Noch kein Ort.']);
    expect(host.querySelector('div.row').textContent).toContain('Ein Stockwerk mit Plan wird immer gezeigt.');
    expect(host.lastElementChild.textContent).toBe('Name, Sensoren und Orte in Home Assistant ändern');
    expect(host.querySelector('a.row').textContent).toContain('Bild des Stockwerks');
  });

  it('says a silent sensor in German', async () => {
    const { host } = open(hassOf({ language: 'de' }), overviewOf(flat()), ['floors', 'flat']);
    await flush();
    expect([...host.querySelectorAll('.small')].some((one) => /^Still seit /.test(one.textContent))).toBe(true);
  });

  it('leads back from the picture page to the floor', () => {
    const tab = setup.create();
    document.body.appendChild(tab.node);
    const hass = hassOf();
    tab.update({ hass, overview: overviewOf(flat()), data: null, path: ['floors', 'flat'], narrow: false });
    tab.update({ hass, overview: overviewOf(flat()), data: null, path: ['picture', 'flat'], narrow: false });
    expect(tab.node.querySelector('.way-back a').getAttribute('href')).toBe('/silly_walks/setup/floors/flat');
    tab.stop();
  });
});

describe('the page of a floor without a plan', () => {
  it('has the switch, the level note and the name link', async () => {
    const { host } = open(hassOf(), overviewOf(noPlan('cellar')), ['floors', 'floor_cellar']);
    await flush();
    const input = host.querySelector('input.switch');
    expect(input.checked).toBe(true);
    expect(host.querySelector('label.toggle').textContent).toBe('Show floor');
    expect(host.textContent).toContain('cellar has no level');
    expect(host.textContent).toContain('Set the level');
    expect(host.querySelectorAll('section.box')).toHaveLength(1);
    const last = host.lastElementChild;
    expect(last.textContent).toBe('Change the name in Home Assistant');
    expect(last.getAttribute('href')).toBe('/config/areas/dashboard');
  });

  it('hides the floor at once with areas/save', async () => {
    const hass = hassOf();
    const { host } = open(hass, overviewOf(noPlan('cellar')), ['floors', 'floor_cellar']);
    await flush();
    const input = host.querySelector('input.switch');
    input.checked = false;
    input.dispatchEvent(new Event('change'));
    await flush();
    const call = hass.callWS.mock.calls.map(([msg]) => msg).find((msg) => msg.type === 'silly_walks/areas/save');
    expect(call.hidden_floors).toEqual(['attic', 'cellar']);
    expect(host.querySelector('[role="status"]').textContent).toBe('Saved');
  });

  it('goes back and says so when saving fails', async () => {
    const hass = hassOf({ save: () => Promise.reject(new Error('nope')) });
    const { host } = open(hass, overviewOf(noPlan('cellar')), ['floors', 'floor_cellar']);
    await flush();
    const input = host.querySelector('input.switch');
    const status = host.querySelector('[role="status"]');
    input.checked = false;
    input.dispatchEvent(new Event('change'));
    await flush();
    expect(input.checked).toBe(true);
    expect(host.querySelector('input.switch')).toBe(input);
    expect(status.textContent).toBe('Not saved. nope');
    expect(status.className).toContain('problem');
  });

  it('keeps a second press made before the list is read again (#346)', async () => {
    const loads = [];
    const hass = hassOf();
    const answer = hass.callWS.getMockImplementation();
    hass.callWS.mockImplementation((msg) => {
      // The first list read is the page's own; later ones are held back.
      if (msg.type === 'silly_walks/areas' && loads.armed) return new Promise((resolve) => loads.push(resolve));
      return answer(msg);
    });
    const { host } = open(hass, overviewOf(noPlan('cellar')), ['floors', 'floor_cellar']);
    await flush();
    loads.armed = true;
    const input = host.querySelector('input.switch');
    input.checked = false;
    input.dispatchEvent(new Event('change'));
    await flush();
    expect(loads).toHaveLength(1);
    input.checked = true;
    input.dispatchEvent(new Event('change'));
    await flush();
    // The older list still says "hidden"; it must not put the switch back.
    loads[0](AREAS);
    await flush();
    const saves = hass.callWS.mock.calls.map(([msg]) => msg).filter((msg) => msg.type === 'silly_walks/areas/save');
    expect(saves.at(-1).hidden_floors).toEqual(['attic']);
    expect(host.querySelector('input.switch')).toBe(input);
    expect(input.checked).toBe(true);
  });

  it('shows a hidden floor with the switch off', async () => {
    const { host } = open(hassOf(), overviewOf(withPicture('flat', null)), ['floors', 'floor_attic']);
    await flush();
    expect(host.querySelector('.way-back h2').textContent).toBe('Attic');
    expect(host.querySelector('input.switch').checked).toBe(false);
  });

  it('says so for a floor that is not there', async () => {
    const { host } = open(hassOf(), overviewOf(withPicture('flat', null)), ['floors', 'nowhere']);
    await flush();
    expect(host.textContent).toContain('This floor does not exist');
  });
});

describe('in the Setup tab', () => {
  it('opens the list, the floor and the old address', async () => {
    const tab = setup.create();
    document.body.appendChild(tab.node);
    const hass = hassOf();
    const overview = overviewOf(withPicture('flat', null));
    tab.update({ hass, overview, data: null, path: ['floors'], narrow: false });
    await flush();
    expect(tab.node.querySelector('.way-back h2').textContent).toBe('Floors and plan');
    tab.update({ hass, overview, data: null, path: ['areas'], narrow: false });
    expect(tab.node.querySelector('.way-back h2').textContent).toBe('Floors and plan');
    tab.update({ hass, overview, data: null, path: ['floors', 'flat'], narrow: false });
    expect(tab.node.querySelector('.way-back h2').textContent).toBe('flat');
    tab.stop();
  });
});
