// @vitest-environment jsdom
// Setup > People and House: the lines in Areas, the list, the page of a person,
// the house; in both languages, with invented people (Alex, Robin).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FLAT, household, message } from './page.data.js';

let mod;
let setup;
let setChildren;

beforeAll(async () => {
  ({ setChildren } = await import('../custom_components/silly_walks/frontend/page/texts.js'));
  vi.spyOn(console, 'info').mockImplementation(() => {});
  mod = await import('../custom_components/silly_walks/frontend/page/setup-household.js');
  setup = await import('../custom_components/silly_walks/frontend/page/setup.js');
});

afterEach(() => {
  document.body.replaceChildren();
});

const flush = async () => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
};

const COLORS = ['#c2185b', '#c62828', '#d84315', '#ef6c00', '#f9a825', '#2e7d32', '#00838f', '#1565c0', '#4527a0', '#6a1b9a'];

const ALEX = {
  id: 'p1',
  person: 'person.alex',
  name: 'Alex',
  color: '#c2185b',
  can_stay_behind: true,
  sleep_entity: 'input_boolean.alex_asleep',
};
const ROBIN = { id: 'p2', person: 'person.robin', name: 'Robin', color: '#1565c0', can_stay_behind: false, sleep_entity: null };

function answer(people = [ALEX, ROBIN], extra = {}) {
  return {
    away_minutes: 5,
    people,
    persons: [{ entity_id: 'person.sam', name: 'Sam' }],
    sleep_candidates: [
      { entity_id: 'input_boolean.alex_asleep', name: 'Alex asleep' },
      { entity_id: 'input_boolean.robin_asleep', name: 'Robin asleep' },
    ],
    colors: COLORS,
    ...extra,
  };
}

/** A hass whose callWS answers the reading from `state` and records what was sent. */
function hassOf({ language = 'en', admin = true, state = answer(), fail = null } = {}) {
  const sent = [];
  const hass = {
    language,
    locale: { language },
    user: { is_admin: admin },
    sent,
    state,
    callWS: vi.fn((msg) => {
      if (msg.type === mod.COMMAND_SETUP) return Promise.resolve(JSON.parse(JSON.stringify(hass.state)));
      sent.push(msg);
      if (fail) return Promise.reject(fail === true ? new Error('Person added already') : fail);
      if (msg.type === mod.COMMAND_PERSON_SAVE && !msg.person_id) return Promise.resolve({ id: 'p3' });
      return Promise.resolve({});
    }),
  };
  return hass;
}

function open(hass, path, { overview = FLAT } = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  let sub;
  // The tab puts the nodes into its .content whenever they change.
  const show = () => sub && setChildren(host, sub.nodes);
  sub = mod.create(show);
  const context = { hass, overview, path, prefix: '/silly-walks' };
  sub.update(context);
  show();
  return { sub, host, show, context };
}

const texts = (language) => mod.TEXTS[language];

describe('the rows in Areas', () => {
  it.each([
    ['en', 'People', 'Who counts, home and sleep signals', 'House', 'Away after 5 minutes'],
    ['de', 'Personen', 'Wer zählt, Zeichen für zu Hause und Schlaf', 'Haus', 'Weg nach 5 Minuten'],
  ])('show before the first household (%s)', (language, people, peopleDetail, house, houseDetail) => {
    const tab = setup.create();
    document.body.appendChild(tab.node);
    tab.update({ hass: hassOf({ language }), overview: FLAT, path: [], prefix: '/silly-walks' });
    const rows = [...tab.node.querySelectorAll('a.row')];
    const one = rows.find((row) => row.querySelector('strong').textContent === people);
    expect(one.getAttribute('href')).toBe('/silly-walks/setup/people');
    expect(one.querySelector('.small').textContent).toBe(peopleDetail);
    const two = rows.find((row) => row.querySelector('strong').textContent === house);
    expect(two.getAttribute('href')).toBe('/silly-walks/setup/house');
    expect(two.querySelector('.small').textContent).toBe(houseDetail);
  });

  it.each([
    ['en', '2 people, Who counts', 'Away after 30 minutes'],
    ['de', '2 Personen, Wer zählt', 'Weg nach 30 Minuten'],
  ])('count the people and show the waiting time (%s)', (language, people, house) => {
    const overview = message({ household: household({ people: [{ name: 'Alex' }, { name: 'Robin' }] }) });
    expect(mod.peopleLine(overview, texts(language)).startsWith(people)).toBe(true);
    expect(mod.houseLine(overview, texts(language))).toBe(house);
  });
});

describe('the list of people', () => {
  it.each(['en', 'de'])('has a row per person with what is set (%s)', async (language) => {
    const t = texts(language);
    const { host } = open(hassOf({ language }), ['people']);
    await flush();
    const rows = [...host.querySelectorAll('section.box.wide a.row')];
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('strong').textContent).toBe('Alex');
    expect(rows[0].querySelector('.small').textContent).toBe(`${t.stays_row}, ${t.sleep_row}`);
    expect(rows[0].querySelector('.person').textContent).toBe('A');
    expect(rows[0].querySelector('.person').style.getPropertyValue('--person')).toBe('#c2185b');
    expect(rows[1].querySelector('.small').textContent).toBe(t.nothing_else);
    expect(rows[0].getAttribute('href')).toBe('/silly-walks/setup/people/p1');
    expect(host.querySelector('a.button.plain').getAttribute('href')).toBe('/config/person');
    expect(host.querySelector('a.button.plain').textContent).toBe(t.create);
  });

  it.each(['en', 'de'])('says what to do without a person (%s)', async (language) => {
    const { host } = open(hassOf({ language, state: answer([]) }), ['people']);
    await flush();
    expect(host.querySelector('section.box.wide p').textContent).toBe(texts(language).none_yet);
    expect(host.querySelectorAll('section.box.wide a.row')).toHaveLength(0);
  });

  it.each(['en', 'de'])('adds a person by choosing and opens it (%s)', async (language) => {
    const hass = hassOf({ language });
    const { host, context } = open(hass, ['people']);
    await flush();
    const select = host.querySelector('.select select');
    expect([...select.options].map((one) => one.textContent)).toEqual([texts(language).choose, 'Sam']);
    const opened = vi.fn((event) => event.preventDefault());
    document.addEventListener('click', opened);
    select.value = 'person.sam';
    select.dispatchEvent(new Event('change'));
    await flush();
    expect(hass.sent).toEqual([{ type: mod.COMMAND_PERSON_SAVE, person: 'person.sam' }]);
    expect(opened).toHaveBeenCalled();
    expect(opened.mock.calls[0][0].target.getAttribute('href')).toBe('/silly-walks/setup/people/p3');
    document.removeEventListener('click', opened);
    void context;
  });

  it('says why a person was not added and the select goes back', async () => {
    const hass = hassOf({ fail: true });
    const { host } = open(hass, ['people']);
    await flush();
    const select = host.querySelector('.select select');
    select.value = 'person.sam';
    select.dispatchEvent(new Event('change'));
    await flush();
    const line = host.querySelector('p.answer[role="status"]');
    expect(line.classList.contains('problem')).toBe(true);
    expect(line.textContent).toBe('Not saved. Person added already');
    expect(select.value).toBe('');
  });
});

describe('the page of a person', () => {
  const rowOf = (host, name) => [...host.querySelectorAll('.row.setting')].find((one) => one.querySelector('strong').textContent === name);

  it.each(['en', 'de'])('has the three settings (%s)', async (language) => {
    const t = texts(language);
    const { host } = open(hassOf({ language }), ['people', 'p1']);
    await flush();
    expect(host.querySelector('.way-back h2').textContent).toBe('Alex');
    expect(host.querySelectorAll('section.box.wide')).toHaveLength(2);
    expect(host.querySelectorAll('.swatches input[type="radio"]')).toHaveLength(10);
    expect(host.querySelector('.swatches input:checked').value).toBe('#c2185b');
    expect(rowOf(host, t.colour)).toBeTruthy();
    expect(rowOf(host, t.stays).querySelector('.small').textContent).toBe(t.stays_help);
    expect(rowOf(host, t.stays).querySelector('input.switch').checked).toBe(true);
    const select = rowOf(host, t.sleep).querySelector('select');
    expect([...select.options].map((one) => one.textContent)).toEqual([t.sleep_none, 'Alex asleep', 'Robin asleep']);
    expect(select.value).toBe('input_boolean.alex_asleep');
    expect(host.querySelector('button.danger').textContent).toBe(t.remove);
  });

  it('saves a colour, the switch and the sleep signal at once', async () => {
    const hass = hassOf();
    const { host } = open(hass, ['people', 'p2']);
    await flush();
    host.querySelectorAll('.swatches input')[3].click();
    await flush();
    expect(hass.sent.at(-1)).toMatchObject({ type: mod.COMMAND_PERSON_SAVE, person_id: 'p2', person: 'person.robin', color: '#ef6c00' });
    const toggle = host.querySelector('input.switch');
    toggle.click();
    await flush();
    expect(hass.sent.at(-1)).toMatchObject({ person_id: 'p2', can_stay_behind: true });
    const select = host.querySelector('.row.setting .select select');
    select.value = 'input_boolean.robin_asleep';
    select.dispatchEvent(new Event('change'));
    await flush();
    expect(hass.sent.at(-1)).toMatchObject({ person_id: 'p2', sleep_entity: 'input_boolean.robin_asleep' });
    select.value = '';
    select.dispatchEvent(new Event('change'));
    await flush();
    expect(hass.sent.at(-1).sleep_entity).toBeNull();
    expect(host.querySelector('p.answer').textContent).toBe('Saved');
  });

  it.each([
    ['en', 'Not saved. Person added already', 'Not saved. Home Assistant does not answer.'],
    ['de', 'Nicht gespeichert. Person added already', 'Nicht gespeichert. Home Assistant antwortet nicht.'],
  ])('says why it was not saved, and the control goes back (%s)', async (language, withReason, without) => {
    const hass = hassOf({ language, fail: true });
    const { host } = open(hass, ['people', 'p1']);
    await flush();
    const toggle = host.querySelector('input.switch');
    toggle.click();
    await flush();
    expect(host.querySelector('p.answer').textContent).toBe(withReason);
    expect(host.querySelector('p.answer').classList.contains('problem')).toBe(true);
    expect(toggle.checked).toBe(true);
    hass.callWS.mockImplementation((msg) => (msg.type === mod.COMMAND_SETUP ? Promise.resolve(answer()) : Promise.reject(new Error(''))));
    toggle.click();
    await flush();
    expect(host.querySelector('p.answer').textContent).toBe(without);
    expect(toggle.checked).toBe(true);
  });

  it('keeps the nodes and the focus over a save', async () => {
    const hass = hassOf();
    const { host } = open(hass, ['people', 'p1']);
    await flush();
    const toggle = host.querySelector('input.switch');
    const line = host.querySelector('p.answer');
    toggle.focus();
    toggle.click();
    await flush();
    expect(host.querySelector('input.switch')).toBe(toggle);
    expect(host.querySelector('p.answer')).toBe(line);
    expect(document.activeElement).toBe(toggle);
  });

  it.each([
    ['en', 'Remove Alex? Their entities go too. The person stays in Home Assistant.', 'Keep'],
    ['de', 'Alex entfernen? Die Entitäten gehen mit. In Home Assistant bleibt die Person.', 'Behalten'],
  ])('removes only after the question (%s)', async (language, ask, keepLabel) => {
    const hass = hassOf({ language });
    const { host } = open(hass, ['people', 'p1']);
    await flush();
    const remove = host.querySelector('button.danger');
    remove.click();
    expect(hass.sent).toEqual([]);
    expect(host.querySelector('section:last-of-type p').textContent).toBe(ask);
    const keep = [...host.querySelectorAll('button')].find((one) => one.textContent === keepLabel);
    expect(document.activeElement).toBe(keep);
    keep.click();
    expect(hass.sent).toEqual([]);
    expect(host.querySelector('button.danger').textContent).toBe(texts(language).remove);
    host.querySelector('button.danger').click();
    [...host.querySelectorAll('button.danger')].find((one) => one.closest('.actions')).click();
    await flush();
    expect(hass.sent).toEqual([{ type: mod.COMMAND_PERSON_REMOVE, person_id: 'p1' }]);
  });

  it('goes back to the list after removing, and keeps the person when refused', async () => {
    const hass = hassOf({ fail: true });
    const { host } = open(hass, ['people', 'p1']);
    await flush();
    host.querySelector('button.danger').click();
    [...host.querySelectorAll('.actions button.danger')][0].click();
    await flush();
    expect(host.querySelector('p.answer').classList.contains('problem')).toBe(true);
    expect(host.querySelector('.way-back h2').textContent).toBe('Alex');
    expect(document.activeElement).toBe(host.querySelector('button.danger'));
  });
});

describe('the house', () => {
  it.each([
    ['en', 'Away after', 'How long somebody must be gone', '5 min'],
    ['de', 'Weg nach', 'So lange muss jemand weg sein', '5 Min.'],
  ])('steps the waiting time (%s)', async (language, title, help, value) => {
    const hass = hassOf({ language });
    const { host } = open(hass, ['house']);
    await flush();
    const row = host.querySelector('.row.setting');
    expect(row.querySelector('strong').textContent).toBe(title);
    expect(row.querySelector('.small').textContent).toBe(help);
    expect(host.querySelector('.stepper .value').textContent).toBe(value);
    const [less, more] = host.querySelectorAll('.stepper button');
    more.click();
    await flush();
    expect(hass.sent.at(-1)).toEqual({ type: mod.COMMAND_SAVE, away_minutes: 6 });
    less.click();
    await flush();
    expect(hass.sent.at(-1)).toEqual({ type: mod.COMMAND_SAVE, away_minutes: 4 });
  });

  it('stops at 0 and 60', async () => {
    const hass = hassOf({ state: answer([], { away_minutes: 60 }) });
    const { host } = open(hass, ['house']);
    await flush();
    const [, more] = host.querySelectorAll('.stepper button');
    more.click();
    await flush();
    expect(hass.sent).toEqual([]);
  });

  it('goes back to the old value when it is refused', async () => {
    const hass = hassOf({ fail: true });
    const { host } = open(hass, ['house']);
    await flush();
    host.querySelectorAll('.stepper button')[1].click();
    await flush();
    expect(host.querySelector('.stepper .value').textContent).toBe('5 min');
    expect(host.querySelector('p.answer').classList.contains('problem')).toBe(true);
  });
});

describe('who may see it', () => {
  it('shows nothing to anybody who is no admin', async () => {
    const hass = hassOf({ admin: false });
    const { sub } = open(hass, ['people']);
    await flush();
    expect(sub.nodes).toEqual([]);
    expect(hass.callWS).not.toHaveBeenCalled();
  });
});

describe('the focus', () => {
  it('goes to the heading of a page behind a row', async () => {
    const hass = hassOf();
    const { sub, show, context } = open(hass, ['people']);
    await flush();
    sub.idle();
    sub.update({ ...context, path: ['people'] });
    show();
    await flush();
    sub.update({ ...context, path: ['people', 'p1'] });
    show();
    await flush();
    expect(document.activeElement.tagName).toBe('H2');
    sub.update({ ...context, path: ['people'] });
    show();
    expect(document.activeElement.getAttribute('href')).toBe('/silly-walks/setup/people/p1');
  });
});
