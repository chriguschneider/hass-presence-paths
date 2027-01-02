// @vitest-environment jsdom
// "We are leaving" and "We are here" with Undo (issue #290): the button of the
// header, its dialog, the line that says what came of a press.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FLAT, fakeConnection, household, message } from './page.data.js';

let PAGE_TAG;
let leave;
let press;

beforeAll(async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  ({ PAGE_TAG } = await import('../custom_components/silly_walks/frontend/silly-walks-page.js'));
  leave = await import('../custom_components/silly_walks/frontend/page/leave.js');
  press = await import('../custom_components/silly_walks/frontend/page/press.js');
  // jsdom has no modal dialog.
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

afterEach(() => document.body.replaceChildren());

const withHousehold = (options = {}, extra = {}) => ({ ...FLAT, household: { ...household(options), ...extra } });

function mount({ overview = withHousehold(), language = 'en', narrow = false, callWS = vi.fn(async () => ({ undo: 7 })), path = '' } = {}) {
  const hass = {
    connection: fakeConnection(overview),
    connected: true,
    language,
    locale: { language },
    user: { is_admin: true },
    themes: { darkMode: false },
    dockedSidebar: 'docked',
    auth: {},
    states: {},
    callWS,
  };
  const page = document.createElement(PAGE_TAG);
  page.narrow = narrow;
  page.route = { prefix: '/silly_walks', path };
  page.hass = hass;
  document.body.appendChild(page);
  return { page, hass, callWS };
}

const $ = (page, selector) => page.shadowRoot.querySelector(selector);
const $$ = (page, selector) => [...page.shadowRoot.querySelectorAll(selector)];
const button = (page) => $(page, '.frame > button.button.main.action');
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the texts', () => {
  it('have the same keys in both languages', () => {
    expect(Object.keys(leave.TEXTS.de)).toEqual(Object.keys(leave.TEXTS.en));
    expect(Object.keys(press.TEXTS.de)).toEqual(Object.keys(press.TEXTS.en));
  });
});

describe('the button', () => {
  it('is a direct child of the frame, with a symbol and its name', () => {
    const { page } = mount();
    const main = button(page);
    expect(main.hidden).toBe(false);
    expect(main.querySelector('svg')).not.toBeNull();
    expect(main.textContent).toBe('We are leaving');
    expect(main.getAttribute('aria-label')).toBe('We are leaving');
    expect(page.shadowRoot.querySelector('.has-action')).not.toBeNull();
  });

  it('is hidden without the right', () => {
    const { page } = mount({ overview: withHousehold({}, { can_press: false }) });
    expect(button(page).hidden).toBe(true);
    expect(page.shadowRoot.querySelector('.has-action')).toBeNull();
  });

  it('is hidden without a household', () => {
    const { page } = mount({ overview: FLAT });
    expect(button(page).hidden).toBe(true);
  });

  it.each([
    ['home', 'We are leaving', 'Wir gehen'],
    ['asleep', 'We are leaving', 'Wir gehen'],
    ['away', 'We are here', 'Wir sind da'],
    ['holidays', 'We are here', 'Wir sind da'],
  ])('says the right words for %s', (status, en, de) => {
    expect(button(mount({ overview: withHousehold({ status }) }).page).textContent).toBe(en);
    document.body.replaceChildren();
    const german = button(mount({ overview: withHousehold({ status }), language: 'de' }).page);
    expect(german.textContent).toBe(de);
    expect(german.getAttribute('aria-label')).toBe(de);
  });

  it('sends "here" at once, without a dialog', async () => {
    const { page, callWS } = mount({ overview: withHousehold({ status: 'away' }) });
    button(page).click();
    await settle();
    expect(callWS).toHaveBeenCalledWith({ type: 'silly_walks/household/here' });
    expect($(page, 'dialog').open).toBe(false);
  });
});

describe('the dialog', () => {
  it('asks only away or holidays, Away chosen', () => {
    const { page } = mount();
    button(page).click();
    const dialog = $(page, 'dialog.dialog');
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('h2').textContent).toBe('We are leaving');
    const radios = [...dialog.querySelectorAll('.choice input[type="radio"]')];
    expect(radios.map((radio) => radio.value)).toEqual(['away', 'holidays']);
    expect(radios.map((radio) => radio.checked)).toEqual([true, false]);
    expect([...dialog.querySelectorAll('.choice label')].map((label) => label.textContent)).toEqual(['Away', 'Holidays']);
    expect(dialog.querySelector('.actions .button.main').textContent).toBe('Leave');
    expect(dialog.querySelectorAll('input:not([type="radio"])').length).toBe(0);
  });

  it('speaks German with du and ss', () => {
    const { page } = mount({ language: 'de' });
    button(page).click();
    const dialog = $(page, 'dialog.dialog');
    expect(dialog.querySelector('h2').textContent).toBe('Wir gehen');
    expect([...dialog.querySelectorAll('.choice label')].map((label) => label.textContent)).toEqual(['Weg', 'Ferien']);
    expect([...dialog.querySelectorAll('.actions .button')].map((one) => one.textContent)).toEqual(['Abbrechen', 'Gehen']);
    expect(dialog.querySelector('.top .button').getAttribute('aria-label')).toBe('Schliessen');
  });

  it.each([
    ['away', 0],
    ['holidays', 1],
  ])('sends leave with mode %s', async (mode, index) => {
    const { page, callWS } = mount();
    button(page).click();
    const dialog = $(page, 'dialog.dialog');
    const radio = dialog.querySelectorAll('input[type="radio"]')[index];
    radio.checked = true;
    dialog.querySelector('.actions .button.main').click();
    await settle();
    expect(callWS).toHaveBeenCalledWith({ type: 'silly_walks/household/leave', mode });
    expect(dialog.open).toBe(false);
  });

  it('sends nothing on Cancel, and the focus goes back to the button', () => {
    const { page, callWS } = mount();
    button(page).click();
    $(page, 'dialog.dialog .actions .button:not(.main)').click();
    expect($(page, 'dialog.dialog').open).toBe(false);
    expect(callWS).not.toHaveBeenCalled();
    expect(page.shadowRoot.activeElement).toBe(button(page));
  });

  it('closes with the cross and with Escape, the focus goes back', () => {
    const { page } = mount();
    const dialog = $(page, 'dialog.dialog');
    button(page).click();
    dialog.querySelector('.top .button').click();
    expect(dialog.open).toBe(false);
    expect(page.shadowRoot.activeElement).toBe(button(page));
    button(page).click();
    // What the browser does for Escape.
    dialog.close();
    expect(page.shadowRoot.activeElement).toBe(button(page));
  });

  it('starts at Away again after it was closed on Holidays', () => {
    const { page } = mount();
    button(page).click();
    const dialog = $(page, 'dialog.dialog');
    dialog.querySelectorAll('input[type="radio"]')[1].checked = true;
    dialog.close();
    button(page).click();
    expect(dialog.querySelector('input[type="radio"]').checked).toBe(true);
  });
});

describe('the answer', () => {
  const answer = (page) => $(page, 'p.answer');
  /** The sentence of the line, without the words of the button. */
  const said = (page) => answer(page).children[1].textContent;

  async function pressed(options) {
    const mounted = mount(options);
    button(mounted.page).click();
    const dialog = $(mounted.page, 'dialog.dialog');
    dialog.querySelector('.actions .button.main').click();
    return mounted;
  }

  it('says Saving, then Status changed with Undo, below the status field', async () => {
    let finish;
    const callWS = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    const { page } = await pressed({ callWS });
    expect(answer(page).hidden).toBe(false);
    expect(said(page)).toBe('Saving');
    finish({ undo: 3 });
    await settle();
    expect(said(page)).toBe('Status changed');
    const undo = answer(page).querySelector('.button.plain');
    expect(undo.hidden).toBe(false);
    expect(undo.textContent).toBe('Undo');
    const content = $(page, '.content');
    expect(answer(page).previousElementSibling).toBe(content.firstElementChild);
    expect(content.firstElementChild.className).toContain('status');
  });

  it('is in German', async () => {
    const { page } = await pressed({ language: 'de' });
    await settle();
    expect(said(page)).toBe('Status geändert');
  });

  it('sends undo with its token and says it was taken back', async () => {
    const { page, callWS } = await pressed();
    await settle();
    answer(page).querySelector('.button.plain').click();
    expect(answer(page).querySelector('.button.plain').getAttribute('data-busy')).toBe('true');
    // Pressed twice, sent once.
    answer(page).querySelector('.button.plain').click();
    await settle();
    expect(callWS.mock.calls.filter(([message]) => message.type === 'silly_walks/household/undo')).toEqual([
      [{ type: 'silly_walks/household/undo', undo: 7 }],
    ]);
    expect(said(page)).toBe('Taken back');
  });

  it('says what changed in between when undo is outdated', async () => {
    const callWS = vi.fn(async (sent) => {
      if (sent.type.endsWith('/undo')) throw { code: 'outdated', message: 'Not the last press' };
      return { undo: 7 };
    });
    const { page } = await pressed({ callWS });
    await settle();
    answer(page).querySelector('.button.plain').click();
    await settle();
    expect(said(page)).toBe('Something has changed in between.');
    expect(answer(page).className).toContain('problem');
  });

  it('says it in German', async () => {
    const callWS = vi.fn(async (sent) => {
      if (sent.type.endsWith('/undo')) throw { code: 'outdated' };
      return { undo: 7 };
    });
    const { page } = await pressed({ callWS, language: 'de' });
    await settle();
    answer(page).querySelector('.button.plain').click();
    await settle();
    expect(said(page)).toBe('Inzwischen hat sich etwas geändert.');
  });

  it('says Not saved with the message for any other error', async () => {
    const callWS = vi.fn(async () => {
      throw { code: 'unauthorized', message: 'Unauthorized' };
    });
    const { page } = await pressed({ callWS });
    await settle();
    expect(said(page)).toBe('Not saved. Unauthorized');
    expect(answer(page).querySelector('.button.plain').hidden).toBe(true);
    const german = await pressed({ callWS, language: 'de' });
    await settle();
    expect(said(german.page)).toBe('Nicht gespeichert. Unauthorized');
  });

  it('writes a message as text, never as markup', async () => {
    const callWS = vi.fn(async () => {
      throw { message: '<img src=x>' };
    });
    const { page } = await pressed({ callWS });
    await settle();
    expect(answer(page).querySelector('img')).toBeNull();
  });

  it('keeps its nodes and the focus when a new message comes', async () => {
    const mounted = await pressed();
    await settle();
    const undo = answer(mounted.page).querySelector('.button.plain');
    undo.focus();
    const line = answer(mounted.page);
    mounted.page.hass = { ...mounted.hass, states: { x: 1 } };
    mounted.page.hass = { ...mounted.hass, language: 'de', locale: { language: 'de' } };
    expect(answer(mounted.page)).toBe(line);
    expect(line.querySelector('.button.plain')).toBe(undo);
    expect(undo.textContent).toBe('Rückgängig');
    expect(mounted.page.shadowRoot.activeElement).toBe(undo);
  });

  it('stays on Today, and goes with another tab', async () => {
    const { page } = await pressed();
    await settle();
    expect(answer(page).hidden).toBe(false);
    page.route = { prefix: '/silly_walks', path: '/plan' };
    expect(answer(page)).toBeNull();
  });

  it('is in place on the page of a room too', async () => {
    const { page } = await pressed();
    await settle();
    expect(answer(page).parentNode).toBe($(page, '.content'));
  });

  it('changes the button after the press, when the overview says away', async () => {
    const mounted = mount();
    const main = button(mounted.page);
    mounted.hass.connection.send(withHousehold({ status: 'away' }));
    expect(button(mounted.page)).toBe(main);
    expect(main.textContent).toBe('We are here');
    expect($$(mounted.page, '.frame > .action').length).toBe(1);
  });
});

describe('the style', () => {
  it('has no scrollbar-making width and the rules of the issue', async () => {
    const { STYLE } = await import('../custom_components/silly_walks/frontend/page/style.js');
    expect(STYLE).toContain('dialog.dialog::backdrop');
    expect(STYLE).toContain('@container page (max-width: 700px) { .frame > .action { padding: 0 13px; } .frame > .action span { display: none; } }');
    expect(STYLE).toContain('.narrow:not(.has-action) .content { padding-bottom: 24px; }');
  });
});
