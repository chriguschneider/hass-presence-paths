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
      // What Home Assistant saved is what the next reading says.
      if (msg.type === mod.COMMAND_PERSON_SAVE && msg.person_id) {
        const { type, person_id: id, person, ...changes } = msg;
        hass.state.people = hass.state.people.map((one) => (one.id === id ? { ...one, ...changes } : one));
      }
      if (msg.type === mod.COMMAND_SAVE) {
        const { type, ...changes } = msg;
        Object.assign(hass.state, changes);
      }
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
    expect(host.querySelectorAll('section.box.wide')).toHaveLength(3);
    expect(host.querySelectorAll('.swatches input[type="radio"]')).toHaveLength(10);
    expect(host.querySelector('.swatches input:checked').value).toBe('#c2185b');
    expect(rowOf(host, t.colour)).toBeTruthy();
    expect(rowOf(host, t.stays).querySelector('.small').textContent).toBe(t.stays_help);
    expect(rowOf(host, t.stays).querySelector('input.switch').checked).toBe(true);
    const choice = rowOf(host, t.sleep);
    expect(choice.querySelector('select')).toBeNull();
    expect(choice.querySelector('.sleep-current strong').textContent).toBe('Alex asleep');
    expect(choice.querySelector('.sleep-current .small').textContent).toBe('input_boolean.alex_asleep');
    expect(host.querySelector('button.danger').textContent).toBe(t.remove);
  });

  it('saves a colour, the switch and the sleep signal at once', async () => {
    const hass = hassOf({ state: answer([ALEX, { ...ROBIN, sleep_mode: 'entity' }]) });
    const { host } = open(hass, ['people', 'p2']);
    await flush();
    host.querySelectorAll('.swatches input')[3].click();
    await flush();
    expect(hass.sent.at(-1)).toMatchObject({ type: mod.COMMAND_PERSON_SAVE, person_id: 'p2', person: 'person.robin', color: '#ef6c00' });
    const toggle = host.querySelector('input.switch');
    toggle.click();
    await flush();
    expect(hass.sent.at(-1)).toMatchObject({ person_id: 'p2', can_stay_behind: true });
    const choice = host.querySelector('.sleep-list');
    choice.querySelector('button.button').click();
    [...choice.querySelectorAll('.candidates .row')].find((one) => one.textContent.includes('input_boolean.robin_asleep')).click();
    await flush();
    expect(hass.sent.at(-1)).toMatchObject({ person_id: 'p2', sleep_entity: 'input_boolean.robin_asleep' });
    const clear = [...choice.querySelectorAll('button.button')].find((one) => one.textContent === 'None');
    clear.click();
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
    expect(hass.sent.at(-1)).toEqual({ type: mod.COMMAND_SAVE, away_minutes: 5 });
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

const SIGNS_ALEX = {
  ...ALEX,
  sleep_mode: 'signs',
  bed_entity: 'binary_sensor.bed_alex',
  sleep_signs: ['binary_sensor.phone_charging'],
  sleep_against: ['switch.desk_alex'],
  sleep_room: 'bedroom',
};

function sleepAnswer(people) {
  return answer(people, {
    bed_candidates: [
      { entity_id: 'binary_sensor.bed_alex', name: 'Bed of Alex' },
      { entity_id: 'binary_sensor.bed_robin', name: 'Bed of Robin' },
    ],
    sign_candidates: [
      { entity_id: 'binary_sensor.phone_charging', name: 'Phone charging' },
      { entity_id: 'binary_sensor.watch_sleep', name: 'Watch asleep' },
    ],
    against_candidates: [
      { entity_id: 'switch.desk_alex', name: 'Desk of Alex' },
      { entity_id: 'light.lamp', name: 'Lamp' },
    ],
    night_start: '20:00',
    night_end: '08:00',
    earliest_wake: '05:30',
    latest_wake: '12:00',
  });
}

const modeRows = (host) => [...host.querySelectorAll('.sleep-mode > button[role="radio"]')];
const pickMode = async (host, index) => {
  modeRows(host)[index].click();
  await flush();
};
const titleOf = (host, name) => [...host.querySelectorAll('.row.setting, .sleep-list')].find((one) => one.querySelector('strong').textContent === name);

describe('how sleep is known', () => {
  it.each([
    ['en', ['Not at all', 'A switch or schedule', 'Signs'], 'How is sleep known?', 'Recognised from bed and phone'],
    ['de', ['Gar nicht', 'Ein Schalter oder Plan', 'Zeichen'], 'Woran erkennt man den Schlaf?', 'Am Bett und am Handy erkannt'],
  ])('offers three choices and only the fields of the chosen one (%s)', async (language, names, how, signsHelp) => {
    const t = texts(language);
    const hass = hassOf({ language, state: sleepAnswer([{ ...ALEX, sleep_mode: 'entity' }, ROBIN]) });
    const { host } = open(hass, ['people', 'p1']);
    await flush();
    expect(host.querySelector('.sleep-mode').getAttribute('role')).toBe('radiogroup');
    expect(host.querySelector('h3').textContent).toBe(how);
    expect(modeRows(host).map((one) => one.querySelector('strong').textContent)).toEqual(names);
    expect(modeRows(host)[2].querySelector('.small').textContent).toBe(signsHelp);
    expect(modeRows(host).map((one) => one.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(titleOf(host, t.sleep)).toBeTruthy();
    expect(titleOf(host, t.bed)).toBeUndefined();
    expect(titleOf(host, t.room).querySelector('.small').textContent).toBe(t.room_help);
    await pickMode(host, 0);
    expect(hass.sent.at(-1)).toMatchObject({ person_id: 'p1', sleep_mode: 'none' });
  });

  it.each(['en', 'de'])('shows no field at all for "not at all" (%s)', async (language) => {
    const t = texts(language);
    const { host } = open(hassOf({ language, state: sleepAnswer([ALEX, ROBIN]) }), ['people', 'p2']);
    await flush();
    expect(modeRows(host)[0].getAttribute('aria-checked')).toBe('true');
    expect(titleOf(host, t.room)).toBeUndefined();
    expect(host.querySelector('.sleep-list')).toBeNull();
  });

  it.each(['en', 'de'])('shows bed, signs, what speaks against it and the room (%s)', async (language) => {
    const t = texts(language);
    const { host } = open(hassOf({ language, state: sleepAnswer([SIGNS_ALEX, ROBIN]) }), ['people', 'p1']);
    await flush();
    const bed = titleOf(host, t.bed);
    expect(bed.querySelector('.small').textContent).toBe(t.bed_help);
    expect(bed.querySelector('select')).toBeNull();
    expect(bed.querySelector('.sleep-current strong').textContent).toBe('Bed of Alex');
    expect(bed.querySelector('.sleep-current .small').textContent).toBe('binary_sensor.bed_alex');
    bed.querySelector('button.button').click();
    expect(bed.querySelector('input[type="search"]')).toBeTruthy();
    expect([...bed.querySelectorAll('.candidates .row strong')].map((one) => one.textContent)).toEqual(['Bed of Robin']);
    const signs = titleOf(host, t.signs);
    expect(signs.querySelector('.small').textContent).toBe(t.signs_help);
    expect(signs.querySelector('.sleep-items strong').textContent).toBe('Phone charging');
    expect(signs.querySelector('button.button:not(.round-only)').textContent).toBe(t.add_signs);
    const against = titleOf(host, t.against);
    expect(against.querySelector('.small').textContent).toBe(t.against_help);
    expect(against.querySelector('.sleep-items strong').textContent).toBe('Desk of Alex');
    expect(against.querySelector('button.button:not(.round-only)').textContent).toBe(t.add_against);
    const room = titleOf(host, t.room).querySelector('select');
    expect([...room.options].map((one) => one.textContent)).toEqual([t.sleep_none, 'Study', 'Bedroom']);
    expect(room.value).toBe('bedroom');
    expect(host.querySelector('.sleep-mode ~ p.small')).toBeNull();
  });

  it('stacks the title and the help of the lists, and names the switch apart from "Signs"', async () => {
    const { STYLE } = await import('../custom_components/silly_walks/frontend/page/style.js');
    expect(STYLE).toMatch(/\.sleep-list > \.text \{ display: grid;/);
    expect(mod.TEXTS.en.sleep).not.toBe(mod.TEXTS.en.mode_signs);
    expect(mod.TEXTS.de.sleep).toBe('Schalter oder Plan');
    expect(mod.TEXTS.de.sleep).not.toContain('Zeichen');
  });

  it('keeps what was entered for the others when switching', async () => {
    const hass = hassOf({ state: sleepAnswer([SIGNS_ALEX, ROBIN]) });
    const { host } = open(hass, ['people', 'p1']);
    await flush();
    await pickMode(host, 1);
    expect(hass.sent.at(-1)).toEqual({ type: mod.COMMAND_PERSON_SAVE, person_id: 'p1', person: 'person.alex', sleep_mode: 'entity' });
    expect(titleOf(host, 'Bed')).toBeUndefined();
    await pickMode(host, 2);
    expect(hass.sent.at(-1).sleep_mode).toBe('signs');
    expect(Object.keys(hass.sent.at(-1))).not.toContain('sleep_signs');
  });

  it('needs a bed and a sign, and sends the mode with the last one', async () => {
    const hass = hassOf({ state: sleepAnswer([ALEX, ROBIN]) });
    const { host } = open(hass, ['people', 'p2']);
    await flush();
    const before = hass.sent.length;
    await pickMode(host, 2);
    expect(hass.sent).toHaveLength(before);
    expect(modeRows(host)[2].getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('.sleep-mode ~ .small[role="status"]').textContent).toBe('Choose a bed and at least one sign');
    await addEntity(host, 'Bed', 'binary_sensor.bed_robin');
    expect(hass.sent.at(-1)).toMatchObject({ bed_entity: 'binary_sensor.bed_robin' });
    expect(hass.sent.at(-1).sleep_mode).toBeUndefined();
    await addEntity(host, 'Signs of their own', 'Watch asleep');
    expect(hass.sent.at(-1)).toMatchObject({ sleep_signs: ['binary_sensor.watch_sleep'], sleep_mode: 'signs' });
  });

  it('does not send a saved way of signs without its last sign', async () => {
    const hass = hassOf({ state: sleepAnswer([SIGNS_ALEX, ROBIN]) });
    const { host } = open(hass, ['people', 'p1']);
    await flush();
    const before = hass.sent.length;
    titleOf(host, 'Signs of their own').querySelector('.sleep-items button').click();
    await flush();
    expect(hass.sent).toHaveLength(before);
    expect(host.querySelector('p.answer').textContent).toBe('Not saved. Choose a bed and at least one sign');
    expect(titleOf(host, 'Signs of their own').querySelectorAll('.sleep-items .row')).toHaveLength(1);
  });

  async function addEntity(host, name, entity) {
    const list = titleOf(host, name);
    list.querySelector('button.button:not(.round-only)').click();
    const row = [...list.querySelectorAll('.candidates .row')].find((one) => one.textContent.includes(entity));
    row.click();
    await flush();
  }

  it('adds and removes a sign', async () => {
    const hass = hassOf({ state: sleepAnswer([SIGNS_ALEX, ROBIN]) });
    const { host } = open(hass, ['people', 'p1']);
    await flush();
    await addEntity(host, 'Signs of their own', 'Watch asleep');
    expect(hass.sent.at(-1)).toMatchObject({ sleep_signs: ['binary_sensor.phone_charging', 'binary_sensor.watch_sleep'] });
    const remove = titleOf(host, 'Signs of their own').querySelector('.sleep-items button');
    expect(remove.getAttribute('aria-label')).toBe('Remove Phone charging');
    remove.click();
    await flush();
    expect(hass.sent.at(-1)).toMatchObject({ sleep_signs: ['binary_sensor.watch_sleep'] });
    await addEntity(host, 'Speaks against it', 'Lamp');
    expect(hass.sent.at(-1)).toMatchObject({ sleep_against: ['switch.desk_alex', 'light.lamp'] });
    expect(document.activeElement).toBe(titleOf(host, 'Speaks against it').querySelector('button.button:not(.round-only)'));
  });

  it('searches the list and names the entries as text', async () => {
    const state = sleepAnswer([SIGNS_ALEX, ROBIN]);
    state.sign_candidates.push({ entity_id: 'switch.tricky', name: '<b>Tricky</b>' });
    const { host } = open(hassOf({ state }), ['people', 'p1']);
    await flush();
    const list = titleOf(host, 'Signs of their own');
    list.querySelector('button.button:not(.round-only)').click();
    const search = list.querySelector('input[type="search"]');
    search.value = 'tricky';
    search.dispatchEvent(new Event('input'));
    const rows = list.querySelectorAll('.candidates .row');
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector('strong').textContent).toBe('<b>Tricky</b>');
    expect(rows[0].querySelector('b')).toBeNull();
  });

  it('chooses the room and none', async () => {
    const hass = hassOf({ state: sleepAnswer([SIGNS_ALEX, ROBIN]) });
    const { host } = open(hass, ['people', 'p1']);
    await flush();
    const room = titleOf(host, 'Their room').querySelector('select');
    room.value = 'study';
    room.dispatchEvent(new Event('change'));
    await flush();
    expect(hass.sent.at(-1)).toMatchObject({ sleep_room: 'study' });
    room.value = '';
    room.dispatchEvent(new Event('change'));
    await flush();
    expect(hass.sent.at(-1).sleep_room).toBeNull();
  });

  it('keeps the nodes and the focus', async () => {
    const hass = hassOf({ state: sleepAnswer([SIGNS_ALEX, ROBIN]) });
    const { host } = open(hass, ['people', 'p1']);
    await flush();
    const radio = modeRows(host)[1];
    radio.focus();
    radio.click();
    await flush();
    expect(modeRows(host)[1]).toBe(radio);
    expect(modeRows(host)[1].getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(radio);
    modeRows(host)[2].click();
    await flush();
    const bed = titleOf(host, 'Bed');
    const opener = bed.querySelector('button.button');
    opener.click();
    [...bed.querySelectorAll('.candidates .row')].find((one) => one.textContent.includes('binary_sensor.bed_robin')).click();
    await flush();
    expect(titleOf(host, 'Bed').querySelector('button.button')).toBe(opener);
    expect(document.activeElement).toBe(opener);
  });
});

describe('the sleep times', () => {
  const fields = (host) => [...host.querySelectorAll('input[type="time"]')];

  it.each([
    ['en', 'Sleep times', ['Night starts', 'Falling asleep until', 'Earliest wake-up', 'Everybody awake at'], 'Between night start and the earliest wake-up nothing wakes anybody except leaving home.'],
    ['de', 'Schlafzeiten', ['Nacht beginnt', 'Einschlafen bis', 'Frühestes Aufwachen', 'Alle wach um'], 'Vor dem frühesten Aufwachen weckt nur, wer das Haus verlässt.'],
  ])('has four fields and the note (%s)', async (language, heading, names, note) => {
    const { host } = open(hassOf({ language, state: sleepAnswer([]) }), ['house']);
    await flush();
    expect(host.querySelector('h3').textContent).toBe(heading);
    expect(fields(host).map((one) => one.closest('label').querySelector('strong').textContent)).toEqual(names);
    expect(fields(host).map((one) => one.value)).toEqual(['20:00', '08:00', '05:30', '12:00']);
    expect(host.querySelector('section.box.wide:nth-of-type(2) > p.small').textContent).toBe(note);
  });

  it('saves one time at once', async () => {
    const hass = hassOf({ state: sleepAnswer([]) });
    const { host } = open(hass, ['house']);
    await flush();
    const [start] = fields(host);
    start.focus();
    start.value = '21:15';
    start.dispatchEvent(new Event('change'));
    start.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();
    expect(hass.sent.at(-1)).toEqual({ type: mod.COMMAND_SAVE, night_start: '21:15' });
    expect(fields(host)[0]).toBe(start);
    expect(document.activeElement).toBe(start);
    expect(host.querySelector('p.answer').textContent).toBe('Saved');
  });

  it('saves once with the last value of several changes while typing', async () => {
    const hass = hassOf({ state: sleepAnswer([]) });
    const { host } = open(hass, ['house']);
    await flush();
    const [start] = fields(host);
    start.focus();
    const before = hass.sent.length;
    for (const typed of ['02:00', '21:00', '21:30']) {
      start.value = typed;
      start.dispatchEvent(new Event('change'));
    }
    await flush();
    expect(hass.sent).toHaveLength(before);
    start.blur();
    await flush();
    expect(hass.sent.slice(before)).toEqual([{ type: mod.COMMAND_SAVE, night_start: '21:30' }]);
  });

  it('saves after a pause without blur, as a picker needs', async () => {
    vi.useFakeTimers();
    try {
      const hass = hassOf({ state: sleepAnswer([]) });
      const { host } = open(hass, ['house']);
      await vi.advanceTimersByTimeAsync(0);
      const [start] = fields(host);
      start.focus();
      const before = hass.sent.length;
      start.value = '22:00';
      start.dispatchEvent(new Event('change'));
      await vi.advanceTimersByTimeAsync(mod.TIME_PAUSE_MS + 10);
      expect(hass.sent.slice(before)).toEqual([{ type: mod.COMMAND_SAVE, night_start: '22:00' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds the typed value inside a shadow root, as on the page', async () => {
    const hass = hassOf({ state: sleepAnswer([]) });
    const outer = document.createElement('div');
    document.body.appendChild(outer);
    const host = outer.attachShadow({ mode: 'open' });
    const sub = mod.create(() => setChildren(host, sub.nodes));
    sub.update({ hass, overview: FLAT, path: ['house'], prefix: '/silly-walks' });
    setChildren(host, sub.nodes);
    await flush();
    const start = host.querySelector('input[type="time"]');
    start.focus();
    const before = hass.sent.length;
    start.value = '02:00';
    start.dispatchEvent(new Event('change'));
    await flush();
    expect(hass.sent).toHaveLength(before);
    start.value = '21:30';
    start.dispatchEvent(new Event('change'));
    start.blur();
    await flush();
    expect(hass.sent.slice(before)).toEqual([{ type: mod.COMMAND_SAVE, night_start: '21:30' }]);
  });

  it('saves only the last value when the field seems to lose the focus in between, as in Chrome', async () => {
    vi.useFakeTimers();
    try {
      const hass = hassOf({ state: sleepAnswer([]) });
      const { host } = open(hass, ['house']);
      await vi.advanceTimersByTimeAsync(0);
      const [start] = fields(host);
      const before = hass.sent.length;
      // No focus at all: what `activeElement` says must not matter.
      for (const typed of ['09:00', '21:00', '21:03', '21:35']) {
        start.value = typed;
        start.dispatchEvent(new Event('change'));
        await vi.advanceTimersByTimeAsync(200);
      }
      expect(hass.sent).toHaveLength(before);
      await vi.advanceTimersByTimeAsync(mod.TIME_PAUSE_MS + 10);
      expect(hass.sent.slice(before)).toEqual([{ type: mod.COMMAND_SAVE, night_start: '21:35' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the typed value when a redraw comes during typing', async () => {
    const hass = hassOf({ state: sleepAnswer([]) });
    const { host, sub, show, context } = open(hass, ['house']);
    await flush();
    const [start] = fields(host);
    start.focus();
    start.value = '21:00';
    start.dispatchEvent(new Event('change'));
    sub.update({ ...context, hass: { ...hass, language: 'de', locale: { language: 'de' } } });
    show();
    await flush();
    expect(host.querySelector('h3').textContent).toBe('Schlafzeiten');
    expect(fields(host)[0].value).toBe('21:00');
  });

  it.each([
    ['en', 'Not saved. The times do not fit in this order.'],
    ['de', 'Nicht gespeichert. Die Zeiten passen so nicht zueinander.'],
  ])('says so when the order is refused and goes back (%s)', async (language, said) => {
    const hass = hassOf({ language, state: sleepAnswer([]), fail: true });
    const { host } = open(hass, ['house']);
    await flush();
    const late = fields(host)[3];
    late.value = '04:00';
    late.dispatchEvent(new Event('change'));
    late.dispatchEvent(new Event('blur'));
    await flush();
    expect(host.querySelector('p.answer').textContent).toBe(said);
    expect(late.value).toBe('12:00');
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
