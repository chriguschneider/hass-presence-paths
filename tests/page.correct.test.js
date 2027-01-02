// @vitest-environment jsdom
// "That is wrong" for a person and the home, and "Visitors are here" (issue #291):
// nothing without the right, each command with its argument, Undo in place, an
// error that goes back to what holds, the focus that stays. Invented people.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEXTS as HOME_TEXTS, create as createHome } from '../custom_components/silly_walks/frontend/page/home.js';
import { TEXTS as PEOPLE_TEXTS, create as createPeople } from '../custom_components/silly_walks/frontend/page/people.js';
import { TEXTS as PERSON_TEXTS, create as createPerson } from '../custom_components/silly_walks/frontend/page/person.js';
import { createPress } from '../custom_components/silly_walks/frontend/page/press.js';
import { setChildren } from '../custom_components/silly_walks/frontend/page/texts.js';
import { floor, household, message, person, room } from './page.data.js';

const hassOf = (language, callWS) => ({ language, locale: { language, time_format: '24' }, user: { is_admin: true }, callWS });
const FLOORS = [floor('flat', { rooms: [room('study', true)] })];
const ALEX = person('p1', 'Alex', 'home');
const ROBIN = person('p2', 'Robin', 'asleep', { sleeping: true });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => document.body.replaceChildren());

function overviewOf({ can_press = true, status = 'home', visitors = false } = {}) {
  const one = household({ people: [ALEX, ROBIN], status, visitors });
  one.can_press = can_press;
  return message({ floors: FLOORS, household: one });
}

/** A part with a real press line, drawn again on every message. */
function mount(create, { overview = overviewOf(), language = 'en', callWS = vi.fn(async () => ({ undo: 5 })), path = [] } = {}) {
  const hass = hassOf(language, callWS);
  // Like the page: a line that comes or goes draws the tab again.
  const press = createPress(() => context.hass, () => draw());
  const part = create();
  const wrap = document.createElement('div');
  document.body.appendChild(wrap);
  const context = { overview, hass, prefix: '/silly_walks', path, now: Date.now(), press: press.node, presser: press };
  const draw = (next = {}) => {
    Object.assign(context, next);
    part.update(context);
    setChildren(wrap, part.nodes ?? [part.node]);
  };
  draw();
  return { part, wrap, press, callWS, draw, context };
}

const words = (nodes) => [...nodes].map((node) => node.textContent);
const checked = (group) => [...group.querySelectorAll('[role="radio"]')].filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent);

describe('the texts', () => {
  it('have the same keys in both languages', () => {
    for (const texts of [HOME_TEXTS, PEOPLE_TEXTS, PERSON_TEXTS]) {
      expect(Object.keys(texts.de)).toEqual(Object.keys(texts.en));
    }
  });
});

describe('the page of a person', () => {
  const open = (options) => mount(() => createPerson('p1'), options);

  it.each([
    ['en', 'That is wrong', 'What is right?', ['At home', 'Asleep', 'Away']],
    ['de', 'Stimmt nicht', 'Was stimmt?', ['Zu Hause', 'Schläft', 'Weg']],
  ])('shows a quiet button and then three choices in %s', (language, wrong, right, labels) => {
    const { wrap } = open({ language });
    const button = wrap.querySelector('.box button.button.plain');
    expect(button.textContent).toBe(wrong);
    const group = wrap.querySelector('.correct');
    expect(group.hidden).toBe(true);
    button.click();
    expect(group.hidden).toBe(false);
    expect(group.querySelector('p').textContent).toBe(right);
    expect(words(group.querySelectorAll('.choice [role="radio"]'))).toEqual(labels);
    expect(checked(group)).toEqual([labels[0]]);
  });

  it('has nothing of it without the right', () => {
    const { wrap } = open({ overview: overviewOf({ can_press: false }) });
    expect(wrap.querySelector('.box button.button.plain').hidden).toBe(true);
    expect(wrap.querySelector('.correct').hidden).toBe(true);
  });

  it('sends person with the id and the status, closes, and keeps the focus in the box', async () => {
    const { wrap, callWS } = open();
    const button = wrap.querySelector('.box button.button.plain');
    button.click();
    wrap.querySelectorAll('.choice [role="radio"]')[2].click();
    await settle();
    expect(callWS).toHaveBeenCalledWith({ type: 'silly_walks/household/person', person: 'p1', status: 'away' });
    expect(wrap.querySelector('.correct').hidden).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('puts the answer below the box with Undo, and undo sends its token', async () => {
    const { wrap, callWS } = open();
    wrap.querySelector('.box button.button.plain').click();
    wrap.querySelectorAll('.choice [role="radio"]')[1].click();
    await settle();
    const box = wrap.querySelector('section.box');
    expect(box.nextElementSibling).toBe(document.querySelector('p.answer'));
    document.querySelector('p.answer .button.plain').click();
    await settle();
    expect(callWS).toHaveBeenLastCalledWith({ type: 'silly_walks/household/undo', undo: 5 });
  });

  it('puts the answer in place when the page draws again', async () => {
    const mounted = open();
    mounted.wrap.querySelector('.box button.button.plain').click();
    mounted.wrap.querySelectorAll('.choice [role="radio"]')[1].click();
    await settle();
    mounted.draw();
    const box = mounted.wrap.querySelector('section.box');
    expect(box.nextElementSibling).toBe(mounted.press.node);
    expect(mounted.wrap.querySelectorAll('p.answer')).toHaveLength(1);
  });

  it.each([
    ['en', 'Not saved. No such person'],
    ['de', 'Nicht gespeichert. No such person'],
  ])('goes back to what holds and says why in %s', async (language, line) => {
    const callWS = vi.fn(async () => {
      throw { code: 'not_found', message: 'No such person' };
    });
    const { wrap } = open({ callWS, language });
    wrap.querySelector('.box button.button.plain').click();
    wrap.querySelectorAll('.choice [role="radio"]')[2].click();
    await settle();
    expect(document.querySelector('p.answer').children[1].textContent).toBe(line);
    // What is chosen is what the overview says, not what was pressed.
    expect(checked(wrap.querySelector('.correct'))).toEqual([language === 'en' ? 'At home' : 'Zu Hause']);
  });

  it('chooses what the overview says after a message', () => {
    const mounted = open();
    const one = household({ people: [{ ...ALEX, status: 'asleep' }] });
    mounted.draw({ overview: message({ floors: FLOORS, household: one }) });
    expect(checked(mounted.wrap.querySelector('.correct'))).toEqual(['Asleep']);
  });

  it('keeps its nodes when a new message comes', () => {
    const mounted = open();
    const button = mounted.wrap.querySelector('.box button.button.plain');
    const radio = mounted.wrap.querySelector('.choice [role="radio"]');
    button.click();
    radio.focus();
    mounted.draw({ hass: hassOf('de', mounted.callWS) });
    expect(mounted.wrap.querySelector('.box button.button.plain')).toBe(button);
    expect(mounted.wrap.querySelector('.choice [role="radio"]')).toBe(radio);
    expect(radio.textContent).toBe('Zu Hause');
    expect(document.activeElement).toBe(radio);
  });

  it('does not send twice for a double tap', async () => {
    const { wrap, callWS } = open();
    wrap.querySelector('.box button.button.plain').click();
    const radio = wrap.querySelectorAll('.choice [role="radio"]')[1];
    radio.click();
    radio.click();
    await settle();
    // The timeline of the page asks for itself (issue #293); only the press counts here.
    expect(callWS.mock.calls.filter(([message]) => message.type !== 'silly_walks/timeline')).toHaveLength(1);
  });
});

describe('the page of the home', () => {
  const open = (options) => mount(createHome, options);

  it.each([
    ['en', 'Change status', ['At home', 'Asleep', 'Away', 'Holidays']],
    ['de', 'Status ändern', ['Zu Hause', 'Schläft', 'Weg', 'Ferien']],
  ])('shows four choices in %s, the current one chosen', (language, label, labels) => {
    const { wrap } = open({ language, overview: overviewOf({ status: 'away' }) });
    const group = wrap.querySelector('.correct');
    expect(group.hidden).toBe(false);
    expect(group.querySelector('p').textContent).toBe(label);
    expect(words(group.querySelectorAll('[role="radio"]'))).toEqual(labels);
    expect(checked(group)).toEqual([labels[2]]);
    expect(group.querySelector('.choice').classList.contains('wraps')).toBe(true);
  });

  it('has nothing of it without the right', () => {
    const { wrap } = open({ overview: overviewOf({ can_press: false }) });
    expect(wrap.querySelector('.correct').hidden).toBe(true);
  });

  it.each([
    [0, 'home'],
    [1, 'asleep'],
    [2, 'away'],
    [3, 'holidays'],
  ])('sends status for button %i', async (index, status) => {
    const { wrap, callWS } = open();
    wrap.querySelectorAll('.choice [role="radio"]')[index].click();
    await settle();
    expect(callWS).toHaveBeenCalledWith({ type: 'silly_walks/household/status', status });
  });

  it('puts the answer below the status box, with Undo in place', async () => {
    const { wrap, callWS } = open();
    const radio = wrap.querySelectorAll('.choice [role="radio"]')[1];
    radio.click();
    await settle();
    expect(wrap.querySelector('section.box').nextElementSibling).toBe(document.querySelector('p.answer'));
    expect(document.activeElement).toBe(radio);
    document.querySelector('p.answer .button.plain').click();
    await settle();
    expect(callWS).toHaveBeenLastCalledWith({ type: 'silly_walks/household/undo', undo: 5 });
    expect(document.querySelector('p.answer').children[1].textContent).toBe('Taken back');
  });

  it('says it went wrong and keeps what holds chosen', async () => {
    const callWS = vi.fn(async () => {
      throw { code: 'unauthorized', message: 'Unauthorized' };
    });
    const { wrap } = open({ callWS });
    wrap.querySelectorAll('.choice [role="radio"]')[3].click();
    await settle();
    expect(document.querySelector('p.answer').children[1].textContent).toBe('Not saved. Unauthorized');
    expect(document.querySelector('p.answer').className).toContain('problem');
    expect(checked(wrap.querySelector('.correct'))).toEqual(['At home']);
  });
});

describe('the visitors box', () => {
  const open = (options) => mount(createPeople, options);
  const toggle = (wrap) => wrap.querySelector('.box.third:last-of-type button.button');

  it.each([
    ['en', false, 'Visitors are here'],
    ['en', true, 'Visitors have left'],
    ['de', false, 'Besuch ist da'],
    ['de', true, 'Besuch ist weg'],
  ])('says the right words in %s for visitors %s', (language, visitors, text) => {
    const { wrap } = open({ language, overview: overviewOf({ visitors }) });
    expect(toggle(wrap).textContent).toBe(text);
    expect(toggle(wrap).hidden).toBe(false);
  });

  it('has nothing of it without the right', () => {
    const { wrap } = open({ overview: overviewOf({ can_press: false }) });
    expect(toggle(wrap).hidden).toBe(true);
  });

  it.each([
    [false, true],
    [true, false],
  ])('sends visitors here=%s the other way round', async (visitors, here) => {
    const { wrap, callWS } = open({ overview: overviewOf({ visitors }) });
    toggle(wrap).click();
    await settle();
    expect(callWS).toHaveBeenCalledWith({ type: 'silly_walks/household/visitors', here });
  });

  it('puts the answer below the box, Undo in place, and the focus stays', async () => {
    const { wrap, callWS } = open();
    const button = toggle(wrap);
    button.focus();
    button.click();
    await settle();
    expect(button.closest('section').nextElementSibling).toBe(document.querySelector('p.answer'));
    expect(document.activeElement).toBe(button);
    document.querySelector('p.answer .button.plain').click();
    await settle();
    expect(callWS).toHaveBeenLastCalledWith({ type: 'silly_walks/household/undo', undo: 5 });
  });

  it('says why when it failed', async () => {
    const callWS = vi.fn(async () => {
      throw { message: 'Broken' };
    });
    const { wrap } = open({ callWS, language: 'de' });
    toggle(wrap).click();
    await settle();
    expect(document.querySelector('p.answer').children[1].textContent).toBe('Nicht gespeichert. Broken');
  });
});
