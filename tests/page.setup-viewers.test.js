// @vitest-environment jsdom
// Setup > Who sees the page (ADR-0015): the row in "This page" and the sub page
// with one switch per user.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FLAT } from './page.data.js';

let viewers;
let setup;

beforeAll(async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  viewers = await import('../custom_components/silly_walks/frontend/page/setup-viewers.js');
  setup = await import('../custom_components/silly_walks/frontend/page/setup.js');
});

afterEach(() => {
  document.body.replaceChildren();
});

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

const USERS = [
  { id: 'u1', name: 'Alex', admin: true, on: true },
  { id: 'u2', name: 'Robin', admin: false, on: true },
  { id: 'u3', name: 'Sam', admin: false, on: true },
];
const copy = (users) => users.map((user) => ({ ...user }));

function hassOf({ language = 'en', users = USERS, panel = { require_admin: false, show_in_sidebar: true }, save } = {}) {
  return {
    language,
    locale: { language },
    user: { is_admin: true },
    panels: { silly_walks: panel },
    callWS: vi.fn((message) => {
      if (message.type === viewers.COMMAND_VIEWERS) return Promise.resolve({ users: copy(users) });
      return save ? save(message) : Promise.resolve();
    }),
  };
}

const saves = (hass) => hass.callWS.mock.calls.map(([message]) => message).filter((message) => message.type !== viewers.COMMAND_VIEWERS && message.type !== 'silly_walks/setup/progress');

async function openTab(hass, path = []) {
  const tab = setup.create();
  document.body.appendChild(tab.node);
  const context = { hass, overview: FLAT, data: null, path, narrow: false, prefix: '/silly_walks' };
  tab.update(context);
  await flush();
  tab.update(context);
  return { tab, context };
}

const $ = (root, selector) => root.querySelector(selector);
const switches = (tab) => [...tab.node.querySelectorAll('section.box.wide input[role="switch"]')];
const status = (tab) => tab.node.querySelector('p.answer[role="status"]');
const press = (input, on) => {
  input.checked = on;
  input.dispatchEvent(new Event('change'));
};

describe('the row in This page', () => {
  it.each([
    ['en', USERS, 'Everybody'],
    ['de', USERS, 'Alle'],
    ['en', [USERS[0], { ...USERS[1], on: false }, USERS[2]], 'Everybody but Robin'],
    ['de', [USERS[0], { ...USERS[1], on: false }, USERS[2]], 'Alle ausser Robin'],
    ['en', [USERS[0], { ...USERS[1], on: false }, { ...USERS[2], on: false }], 'Everybody but 2 users'],
    ['de', [USERS[0], { ...USERS[1], on: false }, { ...USERS[2], on: false }], 'Alle ausser 2 Benutzern'],
  ])('says %s %j as "%s"', async (language, users, line) => {
    const { tab } = await openTab(hassOf({ language, users }));
    const row = $(tab.node, 'a.row[href="/silly_walks/setup/viewers"]');
    expect(row.querySelector('strong').textContent).toBe(language === 'en' ? 'Who sees the page' : 'Wer die Seite sieht');
    expect(row.querySelector('.small').textContent).toBe(line);
    expect(row.querySelector('span.arrow svg')).not.toBeNull();
  });

  it.each([
    ['en', 'Admins only', 'Everybody'],
    ['de', 'Nur Admins', 'Alle'],
  ])('says the former choice Admins in %s until the first change', async (language, admins, everybody) => {
    const hass = hassOf({ language, panel: { require_admin: true, show_in_sidebar: true } });
    const { tab, context } = await openTab(hass);
    const line = () => $(tab.node, 'a.row[href="/silly_walks/setup/viewers"] .small').textContent;
    expect(line()).toBe(admins);
    const sub = await openTab(hass, ['viewers']);
    press(switches(sub.tab)[0], false);
    await flush();
    tab.update(context);
    expect(line()).toBe(everybody);
  });

  it('replaces the choice Admins / Everybody', async () => {
    const { tab } = await openTab(hassOf());
    expect(tab.node.querySelector('input[type="radio"]')).toBeNull();
    expect(tab.node.textContent).not.toContain('"Everybody" shows');
  });

  it('is not asked for by somebody who is not an admin', async () => {
    const hass = hassOf();
    hass.user.is_admin = false;
    await openTab(hass);
    expect(hass.callWS).not.toHaveBeenCalled();
  });
});

describe('the sub page', () => {
  it('has the way back, one box, and a person per row', async () => {
    const { tab } = await openTab(hassOf(), ['viewers']);
    expect($(tab.node, '.way-back h2').textContent).toBe('Who sees the page');
    expect($(tab.node, '.way-back a').getAttribute('href')).toBe('/silly_walks/setup');
    const box = tab.node.querySelectorAll('section.box.wide');
    expect(box).toHaveLength(1);
    const people = [...box[0].querySelectorAll('.row')];
    expect(people.map((row) => row.querySelector('strong').textContent)).toEqual(['Alex', 'Robin', 'Sam']);
    expect(people.map((row) => row.querySelector('.person').textContent)).toEqual(['A', 'R', 'S']);
    expect(people[0].querySelector('.person').style.getPropertyValue('--person')).toBe('var(--accent)');
    const small = tab.node.querySelectorAll('p.small');
    expect(small[small.length - 2].textContent).toBe(
      'Who is switched off has no entry in the sidebar and cannot open the page by its address either.',
    );
    expect(small[small.length - 1].textContent).toContain('A wall tablet that shows the page or the card stays switched on.');
  });

  it('gives an admin no switch but the words "administrator" and "always"', async () => {
    const { tab } = await openTab(hassOf(), ['viewers']);
    const admin = tab.node.querySelector('section.box .row');
    expect(admin.querySelector('input')).toBeNull();
    expect(admin.textContent).toContain('administrator');
    expect(admin.textContent).toContain('always');
    expect(switches(tab)).toHaveLength(2);
  });

  it('speaks German', async () => {
    const { tab } = await openTab(hassOf({ language: 'de' }), ['viewers']);
    expect($(tab.node, '.way-back h2').textContent).toBe('Wer die Seite sieht');
    const admin = tab.node.querySelector('section.box .row');
    expect(admin.textContent).toContain('Administrator');
    expect(admin.textContent).toContain('immer');
    expect(tab.node.textContent).toContain('Wer ausgeschaltet ist, hat keinen Eintrag in der Seitenleiste');
    expect(tab.node.textContent).toContain('Die Entitäten in Home Assistant bleiben lesbar.');
  });

  it('switches off and on, sends the command and shows the answer', async () => {
    const hass = hassOf();
    const { tab } = await openTab(hass, ['viewers']);
    const [robin] = switches(tab);
    robin.focus();
    press(robin, false);
    expect(status(tab).textContent).toBe('Saving');
    await flush();
    expect(saves(hass)).toEqual([{ type: 'silly_walks/viewers/save', user: 'u2', on: false }]);
    expect(status(tab).textContent).toBe('Saved');
    expect(robin.checked).toBe(false);
    expect(switches(tab)[0]).toBe(robin);
    press(robin, true);
    await flush();
    expect(saves(hass)[1]).toEqual({ type: 'silly_walks/viewers/save', user: 'u2', on: true });
    expect(robin.checked).toBe(true);
  });

  it('keeps the same nodes and the focus over a save', async () => {
    const hass = hassOf();
    const { tab } = await openTab(hass, ['viewers']);
    const [robin] = switches(tab);
    const status1 = status(tab);
    robin.focus();
    press(robin, false);
    await flush();
    expect(switches(tab)[0]).toBe(robin);
    expect(status(tab)).toBe(status1);
    expect(robin.ownerDocument.activeElement).toBe(robin);
    expect(robin.disabled).toBe(false);
  });

  it('puts the switch back and says why when the save fails, in both languages', async () => {
    for (const [language, text] of [
      ['en', 'Not saved. Unauthorized'],
      ['de', 'Nicht gespeichert. Unauthorized'],
    ]) {
      const hass = hassOf({ language, save: () => Promise.reject({ message: 'Unauthorized' }) });
      const { tab } = await openTab(hass, ['viewers']);
      const [robin] = switches(tab);
      press(robin, false);
      await flush();
      expect(robin.checked).toBe(true);
      expect(status(tab).textContent).toBe(text);
      expect(status(tab).className).toContain('problem');
      tab.stop();
      document.body.replaceChildren();
    }
  });

  it('says that Home Assistant does not answer when there is no reason', async () => {
    const { tab } = await openTab(hassOf({ save: () => Promise.reject(new Error('')) }), ['viewers']);
    press(switches(tab)[0], false);
    await flush();
    expect(status(tab).textContent).toBe('Not saved. Home Assistant does not answer.');
  });

  it('writes a name as text, never as markup', async () => {
    const { tab } = await openTab(hassOf({ users: [{ id: 'x', name: '<b>Eve</b>', admin: false, on: true }] }), ['viewers']);
    expect(tab.node.querySelector('section.box b')).toBeNull();
    expect(tab.node.querySelector('section.box strong').textContent).toBe('<b>Eve</b>');
  });

  it('clears the old value Admins first, once, and says so above the list', async () => {
    const hass = hassOf({ panel: { require_admin: true, show_in_sidebar: true } });
    const { tab } = await openTab(hass, ['viewers']);
    const note = [...tab.node.querySelectorAll('p.small')].find((one) => one.textContent.startsWith('At the moment only admins'));
    expect(note.textContent).toBe('At the moment only admins have the page in the sidebar. With your first change here, the list counts.');
    expect(note.compareDocumentPosition(tab.node.querySelector('section.box'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const [robin, sam] = switches(tab);
    press(robin, false);
    await flush();
    expect(saves(hass)).toEqual([
      { type: 'frontend/update_panel', url_path: 'silly_walks', require_admin: false },
      { type: 'silly_walks/viewers/save', user: 'u2', on: false },
    ]);
    press(sam, false);
    await flush();
    expect(saves(hass)).toHaveLength(3);
    expect(saves(hass)[2].type).toBe('silly_walks/viewers/save');
    expect(tab.node.textContent).not.toContain('At the moment only admins');
  });

  it('says the old value in German, and sends no list change when clearing it fails', async () => {
    const hass = hassOf({
      language: 'de',
      panel: { require_admin: true, show_in_sidebar: true },
      save: (message) => (message.type === 'frontend/update_panel' ? Promise.reject({ message: 'Nein' }) : Promise.resolve()),
    });
    const { tab } = await openTab(hass, ['viewers']);
    expect(tab.node.textContent).toContain('Im Moment haben nur Admins die Seite in der Seitenleiste.');
    const [robin] = switches(tab);
    press(robin, false);
    await flush();
    expect(saves(hass).map((message) => message.type)).toEqual(['frontend/update_panel']);
    expect(robin.checked).toBe(true);
    expect(status(tab).textContent).toBe('Nicht gespeichert. Nein');
  });

  it('shows no note when Home Assistant does not hold Admins', async () => {
    const { tab } = await openTab(hassOf(), ['viewers']);
    expect(tab.node.textContent).not.toContain('At the moment only admins');
  });

  it('says Loading, then gives one sentence and Try again when the list cannot be loaded', async () => {
    let fail = true;
    const hass = hassOf();
    const ask = hass.callWS.getMockImplementation();
    hass.callWS.mockImplementation((message) => (fail ? Promise.reject(new Error('')) : ask(message)));
    const tab = setup.create();
    document.body.appendChild(tab.node);
    const context = { hass, overview: FLAT, data: null, path: ['viewers'], narrow: false, prefix: '/silly_walks' };
    tab.update(context);
    expect(tab.node.textContent).toContain('Loading');
    await flush();
    expect($(tab.node, '.box.problem strong').textContent).toBe('The users could not be loaded.');
    const retry = $(tab.node, '.box.problem button');
    expect(retry.textContent).toBe('Try again');
    fail = false;
    retry.click();
    await flush();
    expect(switches(tab)).toHaveLength(2);
  });

  it('moves the focus to its heading, and back to the row with the way back', async () => {
    const hass = hassOf();
    const { tab, context } = await openTab(hass, []);
    const row = $(tab.node, 'a.row[href="/silly_walks/setup/viewers"]');
    tab.update({ ...context, path: ['viewers'] });
    expect(document.activeElement).toBe($(tab.node, '.way-back h2'));
    tab.update({ ...context, path: [] });
    expect(document.activeElement).toBe(row);
  });

  it('asks again after a visit, so the row shows the change', async () => {
    const hass = hassOf();
    const { tab, context } = await openTab(hass, ['viewers']);
    press(switches(tab)[0], false);
    await flush();
    hass.callWS.mockImplementation((message) =>
      Promise.resolve(message.type === viewers.COMMAND_VIEWERS ? { users: [USERS[0], { ...USERS[1], on: false }, USERS[2]] } : undefined),
    );
    tab.update({ ...context, path: [] });
    await flush();
    expect($(tab.node, 'a.row[href$="/setup/viewers"] .small').textContent).toBe('Everybody but Robin');
  });

  it('gives nothing to somebody who is not an admin', async () => {
    const hass = hassOf();
    hass.user.is_admin = false;
    const { tab } = await openTab(hass, ['viewers']);
    expect(tab.node.querySelector('input[role="switch"][aria-disabled]')).toBeNull();
    expect(tab.node.querySelectorAll('section.box.wide')).toHaveLength(0);
  });
});
