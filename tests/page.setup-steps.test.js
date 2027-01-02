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
  const state = { progress: { ...progress } };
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
        case 'silly_walks/viewers':
          return Promise.resolve({ users: USERS.map((user) => ({ ...user })) });
        default:
          return save ? save(message) : Promise.resolve({});
      }
    }),
  };
  return hass;
}

async function open(hass, path = []) {
  const tab = setup.create();
  document.body.appendChild(tab.node);
  const context = { hass, overview: FLAT, data: null, path, narrow: false, prefix: '/silly_walks' };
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
      expect(ways.querySelector('span.small').textContent).toBe(language === 'en' ? 'Step 1 of 2' : 'Schritt 1 von 2');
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
    expect($$(tab, 'ol.steps li').map((li) => li.querySelector('b').textContent)).toEqual(['Rooms', 'Who sees']);
    expect($(tab, 'ol.steps li[aria-current="step"]').querySelector('i').textContent).toBe('1');
    expect($$(tab, 'section.box.wide .row.setting').map((row) => row.querySelector('strong').textContent)).toEqual(['Study', 'Hall']);
    expect($(tab, 'p.small.wide').textContent).toContain('Every step is saved at once.');
    expect($$(tab, '.actions .button').map((button) => button.textContent)).toEqual(['Take over 2 rooms']);

    await click($(tab, '.actions .button.main'));
    expect(sent(hass, 'silly_walks/areas/take_detectors')).toHaveLength(1);
    expect(sent(hass, 'silly_walks/setup/progress/save')).toEqual([
      { type: 'silly_walks/setup/progress/save', step: 5, left_out: [], done: false },
    ]);
    expect(window.location.pathname).toBe('/silly_walks/setup/start/5');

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
    expect(rows.map((row) => row.querySelector('.small').textContent)).toEqual(['2 rooms on the page', 'Everybody']);
    expect(rows.map((row) => row.querySelector('a.button').textContent)).toEqual(['Change', 'Change']);
    expect($(tab, 'a.button.main').textContent).toBe('Go to Today');
    expect($(tab, 'a.button.main').getAttribute('href')).toBe('/silly_walks/today');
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
    expect(sent(hass, 'silly_walks/setup/progress/save').at(-1).step).toBe(1);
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
    const row = $$(tab, 'section.box.wide .row.setting')[1];
    expect(row.querySelector('.mark.unknown').textContent).toBe('?');
    expect(row.querySelector('.small').textContent).toBe('ausgelassen');
    const catchUp = row.querySelector('a.button');
    expect(catchUp.textContent).toBe('Nachholen');
    expect(catchUp.getAttribute('href')).toBe('/silly_walks/setup/start/5');
    await goTo(tab, context, ['start', '5']);
    expect($$(tab, 'ol.steps li')[1].classList.contains('left-out')).toBe(true);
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
    expect(lines).toEqual(['0 rooms on the page', 'Everybody but Robin']);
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

describe('the helpers', () => {
  it('skips steps that are not built', () => {
    expect(steps.builtFrom(1)).toBe(1);
    expect(steps.builtFrom(2)).toBe(5);
    expect(steps.builtFrom(5)).toBe(5);
    expect(steps.builtFrom(6)).toBe(6);
    expect(steps.builtFrom(99)).toBe(6);
    expect(steps.builtBefore(5)).toBe(1);
    expect(steps.builtBefore(1)).toBeNull();
  });

  it('has the same keys in both languages', () => {
    expect(Object.keys(steps.TEXTS.de).sort()).toEqual(Object.keys(steps.TEXTS.en).sort());
  });
});
