// @vitest-environment jsdom
// Setup > Step by step (ADR-0015): the choice on top, the steps rooms and who
// sees the page, and the summary.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FLAT } from './page.data.js';

let steps;
let setup;

beforeAll(async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  steps = await import('../custom_components/silly_walks/frontend/page/setup-steps.js');
  setup = await import('../custom_components/silly_walks/frontend/page/setup.js');
});

afterEach(() => {
  document.body.replaceChildren();
});

const flush = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

const USERS = [
  { id: 'u1', name: 'Alex', admin: true, on: true },
  { id: 'u2', name: 'Robin', admin: false, on: true },
];
const AREAS = {
  floors: [
    {
      id: 'ground',
      name: 'Ground floor',
      hidden: false,
      areas: [
        { id: 'study', name: 'Study', hidden: false, outdoors: false },
        { id: 'hall', name: 'Hall', hidden: false, outdoors: false },
      ],
    },
  ],
  other: [],
};

function hassOf({ language = 'en', progress = { step: 1, left_out: [], done: false, started: false, fresh: true }, save, admin = true } = {}) {
  const state = {
    progress: { ...progress },
    away: 5,
    people: [],
    persons: [
      { entity_id: 'person.alex', name: 'Alex' },
      { entity_id: 'person.robin', name: 'Robin' },
    ],
  };
  const hass = {
    language,
    locale: { language },
    user: { is_admin: admin },
    panels: { silly_walks: { require_admin: false, show_in_sidebar: true } },
    state,
    callWS: vi.fn((message) => {
      switch (message.type) {
        case 'silly_walks/setup/progress':
          return Promise.resolve({ ...state.progress });
        case 'silly_walks/setup/progress/save':
          if (save) return save(message);
          state.progress = { ...state.progress, step: message.step, left_out: message.left_out, done: message.done, started: true };
          return Promise.resolve({});
        case 'silly_walks/areas/save':
          state.hidden = message.hidden_areas;
          return Promise.resolve({});
        case 'silly_walks/areas': {
          const found = JSON.parse(JSON.stringify(AREAS));
          for (const area of found.floors[0].areas) area.hidden = (state.hidden ?? []).includes(area.id);
          return Promise.resolve(found);
        }
        case 'silly_walks/areas/take_detectors':
          return Promise.resolve({ rooms: 2 });
        case 'silly_walks/household/setup':
          return Promise.resolve({
            away_minutes: state.away,
            people: state.people.map((one) => ({ ...one })),
            persons: state.persons.map((one) => ({ ...one })),
            colors: [],
            sleep_candidates: [],
          });
        case 'silly_walks/household/person/save':
          if (save) return save(message);
          state.persons = state.persons.filter((one) => one.entity_id !== message.person);
          state.people.push({
            id: `id_${message.person}`,
            person: message.person,
            name: message.person.split('.')[1],
            color: '#c2185b',
            can_stay_behind: false,
            sleep_entity: null,
          });
          return Promise.resolve({ id: `id_${message.person}` });
        case 'silly_walks/household/save':
          if (save) return save(message);
          state.away = message.away_minutes;
          return Promise.resolve({});
        case 'silly_walks/viewers':
          return Promise.resolve({ users: USERS.map((user) => ({ ...user })) });
        default:
          return save ? save(message) : Promise.resolve({});
      }
    }),
  };
  return hass;
}

async function open(hass, path = [], overview = FLAT) {
  const tab = setup.create();
  document.body.appendChild(tab.node);
  const context = { hass, overview, data: null, path, narrow: false, prefix: '/silly_walks' };
  tab.update(context);
  await flush();
  tab.update(context);
  await flush();
  return { tab, context };
}

async function goTo(tab, context, path) {
  const next = { ...context, path };
  tab.update(next);
  await flush();
  tab.update(next);
  await flush();
  return next;
}

const $ = (tab, selector) => tab.node.querySelector(selector);
const $$ = (tab, selector) => [...tab.node.querySelectorAll(selector)];
const sent = (hass, type) => hass.callWS.mock.calls.map(([message]) => message).filter((message) => message.type === type);
const click = async (node) => {
  node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await flush();
};

describe('where /setup opens', () => {
  it.each([
    ['fresh', { step: 1, left_out: [], done: false, started: false, fresh: true }, true],
    ['started', { step: 5, left_out: [], done: false, started: true, fresh: false }, true],
    ['done', { step: 6, left_out: [], done: true, started: true, fresh: false }, false],
    ['set up before, never started', { step: 1, left_out: [], done: false, started: false, fresh: false }, false],
  ])('%s: steps is %s', async (_, progress, inSteps) => {
    const { tab } = await open(hassOf({ progress }));
    expect(Boolean($(tab, 'ol.steps'))).toBe(inSteps);
    expect(Boolean($(tab, '.setup-col'))).toBe(!inSteps);
  });

  it('opens the overview at /setup/overview whatever was saved', async () => {
    const { tab } = await open(hassOf(), ['overview']);
    expect($(tab, 'ol.steps')).toBeNull();
    expect($(tab, '.setup-col')).not.toBeNull();
  });

  it('puts the choice first on the overview and on the steps, in both languages', async () => {
    for (const [language, overview, stepByStep] of [
      ['en', 'Overview', 'Step by step'],
      ['de', 'Übersicht', 'Schritt für Schritt'],
    ]) {
      const { tab, context } = await open(hassOf({ language }), ['overview']);
      let ways = tab.node.firstElementChild;
      expect(ways.className).toBe('ways wide');
      const links = [...ways.querySelectorAll('.choice a')];
      expect(links.map((link) => link.textContent)).toEqual([overview, stepByStep]);
      expect(links[0].getAttribute('aria-current')).toBe('page');
      expect(links[0].getAttribute('href')).toBe('/silly_walks/setup/overview');
      expect(links[1].getAttribute('href')).toBe('/silly_walks/setup/start/1');
      await goTo(tab, context, ['start', '1']);
      ways = tab.node.firstElementChild;
      expect(ways.className).toBe('ways wide');
      expect(ways.querySelector('.choice a[aria-current="page"]').textContent).toBe(stepByStep);
      expect(ways.querySelector('span.small').textContent).toBe(language === 'en' ? 'Step 1 of 5' : 'Schritt 1 von 5');
      tab.stop();
      document.body.replaceChildren();
    }
  });

  it('shows nothing of it to somebody who is not an admin', async () => {
    const hass = hassOf({ admin: false });
    const { tab } = await open(hass);
    expect(hass.callWS).not.toHaveBeenCalled();
    expect($(tab, '.ways')).toBeNull();
  });
});

describe('the steps', () => {
  it('goes rooms, who sees the page, summary, and stores each step', async () => {
    const hass = hassOf();
    const { tab, context } = await open(hass);
    const title = $(tab, 'section.box.wide h2');
    expect(title.textContent).toBe('Which rooms should the page show?');
    expect(document.activeElement).toBe(title);
    expect($$(tab, 'ol.steps li').map((li) => li.querySelector('b').textContent)).toEqual(['Rooms', 'People', 'House', 'Picture', 'Who sees']);
    expect($(tab, 'ol.steps li[aria-current="step"]').querySelector('i').textContent).toBe('1');
    expect($$(tab, 'section.box.wide .row.setting').map((row) => row.querySelector('strong').textContent)).toEqual(['Study', 'Hall']);
    expect($(tab, 'p.small.wide').textContent).toContain('Every step is saved at once.');
    expect($$(tab, '.actions .button').map((button) => button.textContent)).toEqual(['Take over 2 rooms']);

    await click($(tab, '.actions .button.main'));
    expect(sent(hass, 'silly_walks/areas/take_detectors')).toHaveLength(1);
    expect(sent(hass, 'silly_walks/setup/progress/save')).toEqual([
      { type: 'silly_walks/setup/progress/save', step: 2, left_out: [], done: false },
    ]);
    expect(window.location.pathname).toBe('/silly_walks/setup/start/2');

    const second = await goTo(tab, context, ['start', '5']);
    expect($(tab, 'section.box.wide h2').textContent).toBe('Who sees the page?');
    expect(document.activeElement).toBe($(tab, 'section.box.wide h2'));
    expect($$(tab, 'section.box.wide .row.setting strong').map((node) => node.textContent)).toEqual(['Alex', 'Robin']);
    expect($(tab, 'ol.steps li.done i svg')).not.toBeNull();
    expect($$(tab, '.actions .button').map((button) => button.textContent)).toEqual(['Finish', 'Back', 'Leave out']);
    expect($(tab, 'p.small.wide')).toBeNull();

    await click($(tab, '.actions .button.main'));
    expect(sent(hass, 'silly_walks/setup/progress/save').at(-1)).toEqual({
      type: 'silly_walks/setup/progress/save',
      step: 6,
      left_out: [],
      done: true,
    });
    await goTo(tab, second, ['start', '6']);
    expect($(tab, '.status.wide.ok strong').textContent).toBe('Silly Walks is set up');
    expect($(tab, '.status').textContent).toContain('Every step is done');
    expect($(tab, '.status .quip').textContent).toContain('All walks approved');
    expect(document.activeElement).toBe($(tab, '.status strong'));
    const rows = $$(tab, 'section.box.wide .row.setting');
    expect(rows.map((row) => row.querySelector('.small').textContent)).toEqual(['2 rooms on the page', '0 people', 'Away after 5 minutes', 'none', 'Everybody']);
    expect(rows.map((row) => row.querySelector('a.button').textContent)).toEqual(['Change', 'Change', 'Change', 'Change', 'Change']);
    expect($(tab, 'a.button.main').textContent).toBe('Go to Today');
    expect($(tab, 'a.button.main').getAttribute('href')).toBe('/silly_walks/today');
  });

  it.each([
    ['en', 'Admins only'],
    ['de', 'Nur Admins'],
  ])('%s: the summary says who sees the page while only admins do', async (language, words) => {
    const hass = hassOf({ language, progress: { step: 6, left_out: [], done: true, started: true, fresh: false } });
    hass.panels = { silly_walks: { require_admin: true } };
    const { tab, context } = await open(hass);
    await goTo(tab, context, ['start', '6']);
    const rows = $$(tab, 'section.box.wide .row.setting');
    expect(rows.at(-1).querySelector('.small').textContent).toBe(words);
  });

  it('comes back at the saved step', async () => {
    const hass = hassOf({ progress: { step: 5, left_out: [], done: false, started: true, fresh: false } });
    const { tab } = await open(hass);
    expect($(tab, 'section.box.wide h2').textContent).toBe('Who sees the page?');
    expect($$(tab, '.choice a')[1].getAttribute('href')).toBe('/silly_walks/setup/start/5');
  });

  it('goes back and takes the step before', async () => {
    const hass = hassOf({ progress: { step: 5, left_out: [], done: false, started: true, fresh: false } });
    const { tab } = await open(hass);
    await click($$(tab, '.actions .button')[1]);
    expect(sent(hass, 'silly_walks/setup/progress/save').at(-1).step).toBe(4);
  });

  it('leaves a step out and catches it up', async () => {
    const hass = hassOf({ language: 'de', progress: { step: 5, left_out: [], done: false, started: true, fresh: false } });
    const { tab, context } = await open(hass, ['start', '5']);
    await click($$(tab, '.actions .button')[2]);
    expect(sent(hass, 'silly_walks/setup/progress/save').at(-1)).toEqual({
      type: 'silly_walks/setup/progress/save',
      step: 6,
      left_out: ['viewers'],
      done: true,
    });
    await goTo(tab, context, ['start', '6']);
    expect($(tab, '.status').textContent).toContain('1 Schritt wurde ausgelassen');
    const row = $$(tab, 'section.box.wide .row.setting')[4];
    expect(row.querySelector('.mark.unknown').textContent).toBe('?');
    expect(row.querySelector('.small').textContent).toBe('ausgelassen');
    const catchUp = row.querySelector('a.button');
    expect(catchUp.textContent).toBe('Nachholen');
    expect(catchUp.getAttribute('href')).toBe('/silly_walks/setup/start/5');
    await goTo(tab, context, ['start', '5']);
    expect($$(tab, 'ol.steps li')[4].classList.contains('left-out')).toBe(true);
    await click($(tab, '.actions .button.main'));
    expect(sent(hass, 'silly_walks/setup/progress/save').at(-1).left_out).toEqual([]);
  });

  it('says "Everybody but" and counts what was switched off', async () => {
    const hass = hassOf({ progress: { step: 6, left_out: [], done: false, started: true, fresh: false } });
    hass.callWS.mockImplementation((message) => {
      if (message.type === 'silly_walks/viewers') return Promise.resolve({ users: [USERS[0], { ...USERS[1], on: false }] });
      if (message.type === 'silly_walks/areas') return Promise.resolve({ floors: [], other: [{ id: 'study', name: 'Study', hidden: true }] });
      return Promise.resolve({ step: 6, left_out: [], done: false, started: true, fresh: false });
    });
    const { tab } = await open(hass, ['start', '6']);
    const lines = $$(tab, 'section.box.wide .row.setting .small').map((node) => node.textContent);
    expect(lines).toEqual(['0 rooms on the page', '0 people', 'Away after 5 minutes', 'none', 'Everybody but Robin']);
  });

  it('saves a room switch at once, and a setting shows in the overview', async () => {
    const hass = hassOf();
    const { tab, context } = await open(hass);
    const [first] = $$(tab, 'section.box.wide input[role="switch"]');
    first.checked = false;
    first.dispatchEvent(new Event('change'));
    await flush();
    const save = sent(hass, 'silly_walks/areas/save').at(-1);
    expect(save.hidden_areas).toEqual(['study']);
    expect($(tab, '.actions .button.main').textContent).toBe('Take over 1 room');
    expect($(tab, 'p.answer[role="status"]').textContent).toContain('Saved');
    await goTo(tab, context, ['overview']);
    expect($(tab, '.setup-col')).not.toBeNull();
  });

  it('stays on the step and says why when the progress is not saved', async () => {
    const hass = hassOf({
      save: (message) => (message.type === 'silly_walks/setup/progress/save' ? Promise.reject(new Error('Disk full')) : Promise.resolve({})),
    });
    const { tab } = await open(hass);
    await click($(tab, '.actions .button.main'));
    const line = $(tab, 'p.answer.problem[role="status"]');
    expect(line.textContent).toContain('Not saved. Disk full');
    expect($(tab, 'section.box.wide h2').textContent).toBe('Which rooms should the page show?');
  });

  it('writes names as text, never as markup', async () => {
    const hass = hassOf();
    hass.callWS.mockImplementation((message) => {
      if (message.type === 'silly_walks/areas') {
        return Promise.resolve({ floors: [], other: [{ id: 'x', name: '<img src=x onerror=alert(1)>', hidden: false }] });
      }
      return Promise.resolve({ step: 1, left_out: [], done: false, started: false, fresh: true });
    });
    const { tab } = await open(hass);
    expect(tab.node.querySelector('img')).toBeNull();
  });
});

const progressAt = (step) => ({ step, left_out: [], done: false, started: true, fresh: false });
const buttons = (tab) => $$(tab, '.actions .button').map((button) => button.textContent);

describe('the step people', () => {
  it.each([
    ['en', 'Who lives here?', ['Add 2 people', 'Back', 'Leave out'], 'Add 1 person', 'added', 'Next'],
    ['de', 'Wer wohnt hier?', ['2 Personen hinzufügen', 'Zurück', 'Auslassen'], '1 Person hinzufügen', 'dabei', 'Weiter'],
  ])('%s: adds the people that are on, once only', async (language, title, labels, one, added, next) => {
    const hass = hassOf({ language, progress: progressAt(2) });
    const { tab, context } = await open(hass);
    expect($(tab, 'section.box.wide h2').textContent).toBe(title);
    expect(document.activeElement).toBe($(tab, 'section.box.wide h2'));
    expect(buttons(tab)).toEqual(labels);
    const rows = $$(tab, 'section.box.wide .row.setting');
    expect(rows.map((row) => row.querySelector('strong').textContent)).toEqual(['Alex', 'Robin']);
    expect(rows.every((row) => row.querySelector('input[role="switch"]').checked)).toBe(true);

    const [, robin] = $$(tab, 'section.box.wide input[role="switch"]');
    robin.checked = false;
    robin.dispatchEvent(new Event('change'));
    await flush();
    expect($(tab, '.actions .button.main').textContent).toBe(one);

    await click($(tab, '.actions .button.main'));
    expect(sent(hass, 'silly_walks/household/person/save')).toEqual([{ type: 'silly_walks/household/person/save', person: 'person.alex' }]);
    expect(sent(hass, 'silly_walks/setup/progress/save').at(-1).step).toBe(3);

    // Back and forth: Alex is added, Robin stays off, nothing is sent twice.
    await goTo(tab, context, ['start', '3']);
    await click($(tab, '.actions .button.plain'));
    await goTo(tab, context, ['start', '2']);
    const again = $$(tab, 'section.box.wide .row');
    expect(again[0].tagName).toBe('A');
    expect(again[0].querySelector('.small').textContent).toBe(added);
    expect(again[1].querySelector('input[role="switch"]').checked).toBe(false);
    expect($(tab, '.actions .button.main').textContent).toBe(next);
    await click($(tab, '.actions .button.main'));
    expect(sent(hass, 'silly_walks/household/person/save')).toHaveLength(1);
  });

  it('stays on the step and says why when a person is refused', async () => {
    const hass = hassOf({
      progress: progressAt(2),
      save: (message) => (message.type === 'silly_walks/household/person/save' ? Promise.reject(new Error('Person added already')) : Promise.resolve({})),
    });
    const { tab } = await open(hass);
    await click($(tab, '.actions .button.main'));
    expect($(tab, 'p.answer.problem[role="status"]').textContent).toContain('Not saved. Person added already');
    expect($(tab, 'section.box.wide h2').textContent).toBe('Who lives here?');
    expect(sent(hass, 'silly_walks/setup/progress/save')).toHaveLength(0);
  });

  it.each([
    ['en', 'Home Assistant knows no person yet.', 'Create a person in Home Assistant'],
    ['de', 'Home Assistant kennt noch keine Person.', 'Person in Home Assistant anlegen'],
  ])('%s: says so when Home Assistant knows nobody', async (language, words, create) => {
    const hass = hassOf({ language, progress: progressAt(2) });
    hass.state.persons = [];
    const { tab } = await open(hass);
    expect($(tab, 'p.empty').textContent).toBe(words);
    const link = $(tab, 'a.button.plain');
    expect(link.textContent).toBe(create);
    expect(link.getAttribute('href')).toBe('/config/person');
    expect($(tab, '.actions .button.main').textContent).toBe(language === 'en' ? 'Next' : 'Weiter');
  });

  it('leads to the page of a person and back to the step, with the focus on the row', async () => {
    const hass = hassOf({ progress: progressAt(2) });
    hass.state.persons = [];
    hass.state.people = [{ id: 'p1', person: 'person.alex', name: 'Alex', color: '#c2185b', can_stay_behind: false, sleep_entity: null }];
    const { tab, context } = await open(hass);
    const row = $(tab, 'section.box.wide a.row');
    expect(row.getAttribute('href')).toBe('/silly_walks/setup/people/p1');
    row.addEventListener('click', (event) => event.preventDefault());
    await click(row);
    const there = await goTo(tab, context, ['people', 'p1']);
    expect($(tab, '.way-back a').getAttribute('href')).toBe('/silly_walks/setup/start/2');
    expect(document.activeElement).toBe($(tab, '.way-back h2'));
    await goTo(tab, there, ['start', '2']);
    expect(document.activeElement).toBe($(tab, 'section.box.wide a.row'));
    expect($(tab, 'section.box.wide h2').textContent).toBe('Who lives here?');
  });

  it('keeps the way back when the step is drawn again between the click and the new address', async () => {
    const hass = hassOf({ progress: progressAt(2) });
    hass.state.persons = [];
    hass.state.people = [{ id: 'p1', person: 'person.alex', name: 'Alex', color: '#c2185b', can_stay_behind: false, sleep_entity: null }];
    const { tab, context } = await open(hass);
    const row = $(tab, 'section.box.wide a.row');
    row.addEventListener('click', (event) => event.preventDefault());
    await click(row);
    // Home Assistant pushes a new state before the address has changed.
    tab.update(context);
    await flush();
    await goTo(tab, context, ['people', 'p1']);
    expect($(tab, '.way-back a').getAttribute('href')).toBe('/silly_walks/setup/start/2');
  });

  it('leaves the step out', async () => {
    const hass = hassOf({ progress: progressAt(2) });
    const { tab } = await open(hass);
    await click($$(tab, '.actions .button')[2]);
    expect(sent(hass, 'silly_walks/setup/progress/save').at(-1)).toEqual({
      type: 'silly_walks/setup/progress/save',
      step: 3,
      left_out: ['people'],
      done: false,
    });
    expect(sent(hass, 'silly_walks/household/person/save')).toHaveLength(0);
  });
});

describe('the step house', () => {
  it.each([
    ['en', 'When is the house empty?', 'A phone that drops out of the Wi-Fi for a moment should not empty the house.', 'Away after', '6 min', 'Next'],
    ['de', 'Wann ist das Haus leer?', 'Ein Handy, das kurz aus dem WLAN fällt, soll das Haus nicht leeren.', 'Weg nach', '6 Min.', 'Weiter'],
  ])('%s: shows the row of the page House and saves at once', async (language, title, help, away, value, next) => {
    const hass = hassOf({ language, progress: progressAt(3) });
    const { tab } = await open(hass);
    expect($(tab, 'section.box.wide h2').textContent).toBe(title);
    expect($(tab, 'section.box.wide p.small').textContent).toBe(help);
    const row = $(tab, 'section.box.wide .row.setting');
    expect(row.querySelector('strong').textContent).toBe(away);
    expect(row.querySelector('.value').textContent).toBe(language === 'en' ? '5 min' : '5 Min.');
    const more = row.querySelectorAll('.stepper button')[1];
    await click(more);
    expect(sent(hass, 'silly_walks/household/save')).toEqual([{ type: 'silly_walks/household/save', away_minutes: 6 }]);
    expect(row.querySelector('.value').textContent).toBe(value);
    expect($(tab, 'p.answer[role="status"]').textContent).toContain(language === 'en' ? 'Saved' : 'Gespeichert');
    expect($(tab, '.actions .button.main').textContent).toBe(next);
    expect(buttons(tab)).toHaveLength(2);
  });

  it('puts the value back and says why when it is not saved', async () => {
    const hass = hassOf({
      progress: progressAt(3),
      save: (message) => (message.type === 'silly_walks/household/save' ? Promise.reject(new Error('Too long')) : Promise.resolve({})),
    });
    const { tab } = await open(hass);
    const row = $(tab, 'section.box.wide .row.setting');
    await click(row.querySelectorAll('.stepper button')[1]);
    expect($(tab, 'p.answer.problem[role="status"]').textContent).toContain('Not saved. Too long');
    expect(row.querySelector('.value').textContent).toBe('5 min');
  });
});

describe('the step picture', () => {
  const withPicture = (picture) => ({ ...FLAT, floors: [{ ...FLAT.floors[0], name: 'Ground floor', picture }] });

  it.each([
    ['en', 'A picture behind the plan?', 'Picture of the floor'],
    ['de', 'Ein Bild hinter dem Plan?', 'Bild des Stockwerks'],
  ])('%s: links the floor with a plan to its picture and back', async (language, title) => {
    const hass = hassOf({ language, progress: progressAt(4) });
    const { tab, context } = await open(hass, [], withPicture(null));
    expect($(tab, 'section.box.wide h2').textContent).toBe(title);
    const row = $(tab, 'section.box.wide a.row');
    expect(row.querySelector('strong').textContent).toBe('Ground floor');
    expect(row.getAttribute('href')).toBe('/silly_walks/setup/picture/flat');
    row.addEventListener('click', (event) => event.preventDefault());
    await click(row);
    // A render of the step before the address changes must not lose the way back.
    tab.update(context);
    await flush();
    const there = { ...context, path: ['picture', 'flat'] };
    tab.update(there);
    await flush();
    expect($(tab, '.way-back a').getAttribute('href')).toBe('/silly_walks/setup/start/4');
    await goTo(tab, there, ['start', '4']);
    expect(document.activeElement).toBe($(tab, 'section.box.wide a.row'));
    expect($(tab, '.actions .button.main').textContent).toBe(language === 'en' ? 'Next' : 'Weiter');
  });

  it.each([
    ['en', 'No floor with sensors yet. You can add the picture later.'],
    ['de', 'Noch kein Stockwerk mit Sensoren. Das Bild kannst du später wählen.'],
  ])('%s: says so without a floor with a plan', async (language, words) => {
    const hass = hassOf({ language, progress: progressAt(4) });
    const { tab } = await open(hass, [], { ...FLAT, floors: [{ ...FLAT.floors[0], plan: false }] });
    expect($(tab, 'p.empty').textContent).toBe(words);
    expect($(tab, 'section.box.wide a.row')).toBeNull();
  });

  it('counts the pictures in the summary, in the singular too', async () => {
    const picture = { night: false, night_fits: false, aligned: true };
    const one = await open(hassOf({ progress: progressAt(6) }), ['start', '6'], withPicture(picture));
    expect($$(one.tab, 'section.box.wide .row.setting .small').map((node) => node.textContent)).toContain('1 picture');
    const de = await open(hassOf({ language: 'de', progress: progressAt(6) }), ['start', '6'], withPicture(picture));
    expect($$(de.tab, 'section.box.wide .row.setting .small').map((node) => node.textContent)).toContain('1 Bild');
  });
});

describe('the summary of people and house', () => {
  it('says one person, and the minutes', async () => {
    const hass = hassOf({ progress: progressAt(6) });
    hass.state.persons = [];
    hass.state.away = 1;
    hass.state.people = [{ id: 'p1', person: 'person.alex', name: 'Alex', color: '#c2185b', can_stay_behind: false, sleep_entity: null }];
    const { tab } = await open(hass, ['start', '6']);
    const lines = $$(tab, 'section.box.wide .row.setting .small').map((node) => node.textContent);
    expect(lines).toContain('1 person');
    expect(lines).toContain('Away after 1 minute');
  });
});

describe('the helpers', () => {
  it('skips steps that are not built', () => {
    expect(steps.builtFrom(1)).toBe(1);
    expect(steps.builtFrom(2)).toBe(2);
    expect(steps.builtFrom(5)).toBe(5);
    expect(steps.builtFrom(6)).toBe(6);
    expect(steps.builtFrom(99)).toBe(6);
    expect(steps.builtBefore(5)).toBe(4);
    expect(steps.builtBefore(2)).toBe(1);
    expect(steps.builtBefore(1)).toBeNull();
  });

  it('has the same keys in both languages', () => {
    expect(Object.keys(steps.TEXTS.de).sort()).toEqual(Object.keys(steps.TEXTS.en).sort());
  });
});
