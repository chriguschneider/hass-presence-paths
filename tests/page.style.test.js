// @vitest-environment jsdom
// What design.js and style.js together do to the nodes the modules really
// build (issues #179, #193). jsdom has no layout, so each test collects the
// rules whose selector matches a node, also inside of @media and @container,
// and reads what they say, or which of them wins. That finds a rule meant for
// something else.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlocker } from '../custom_components/silly_walks/frontend/page/data.js';
import { DESIGN } from '../custom_components/silly_walks/frontend/page/design.js';
import { SYMBOLS } from '../custom_components/silly_walks/frontend/page/icons.js';
import { section as house } from '../custom_components/silly_walks/frontend/page/house.js';
import { section as needs } from '../custom_components/silly_walks/frontend/page/needs.js';
import * as setup from '../custom_components/silly_walks/frontend/page/setup.js';
import { STYLE } from '../custom_components/silly_walks/frontend/page/style.js';
import { FLAT, floor, message, room, sensor } from './page.data.js';

const hass = { language: 'en', locale: { language: 'en' }, user: { is_admin: true }, panels: {} };

/**
 * The document stands in for the shadow root and `body.page` for the host. A
 * container query counts as if it held: the tests ask what a rule says, not
 * how wide the page is.
 */
beforeEach(() => {
  const style = document.createElement('style');
  style.textContent = `${DESIGN}\n${STYLE}`
    .replaceAll(/@container page \([^)]*\)/g, '@media all')
    .replaceAll(/:host\(([^)]*)\)/g, 'body$1')
    .replaceAll(':host', 'body');
  document.head.appendChild(style);
  document.body.className = 'page';
});
afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
  document.body.className = '';
});

/** Splits a selector list at the commas that are not inside of parentheses. */
function selectors(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  [...text].forEach((char, i) => {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  });
  parts.push(text.slice(start).trim());
  return parts;
}

/** Specificity as one number, good enough for the selectors of these two files. */
function specificity(selector) {
  const text = selector.replaceAll(/:(not|has|is)\(/g, '(');
  const ids = (text.match(/#[\w-]+/g) ?? []).length;
  const classes = (text.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) ?? []).length;
  const types = (text.replaceAll(/\[[^\]]+\]|\.[\w-]+|#[\w-]+|:[\w-]+/g, '').match(/(^|[\s>+~(])[a-z][\w-]*/g) ?? [])
    .length;
  return ids * 10000 + classes * 100 + types;
}

/** Every rule for `node` in its order: `{ style, weight }`, also inside of @media. */
function rulesOf(node, rules = document.styleSheets[0].cssRules) {
  return [...rules].flatMap((rule) => {
    if (rule.selectorText) {
      const matching = selectors(rule.selectorText).filter((part) => node.matches(part));
      if (matching.length === 0) return [];
      return [{ style: rule.style, weight: Math.max(...matching.map(specificity)) }];
    }
    return rule.media ? rulesOf(node, rule.cssRules) : [];
  });
}

/** What the rules say about `property`, in their order; empty when none does. */
const said = (node, property) =>
  rulesOf(node)
    .map(({ style }) => style.getPropertyValue(property))
    .filter((value) => value !== '');

/** The value of `property` that wins: important first, then specificity, then order. */
function wins(node, property) {
  let best = null;
  for (const [order, { style, weight }] of rulesOf(node).entries()) {
    const value = style.getPropertyValue(property);
    if (value === '') continue;
    const rank = [style.getPropertyPriority(property) === 'important' ? 1 : 0, weight, order];
    if (!best || rank[0] > best.rank[0] || (rank[0] === best.rank[0] && (rank[1] > best.rank[1] || (rank[1] === best.rank[1] && rank[2] > best.rank[2])))) {
      best = { rank, value };
    }
  }
  return best?.value ?? null;
}

function open(part, overview, context = {}) {
  const opened = part.create();
  document.body.appendChild(opened.node);
  opened.update({ hass, overview, data: null, path: [], narrow: false, ...context });
  return opened;
}

/** The frame as silly-walks-page.js builds it, narrow or wide. */
function frame(narrow, inner) {
  document.body.innerHTML = `<div class="${narrow ? 'narrow' : ''}"><div class="frame">${inner}</div></div>`;
}

describe('the room cards of Today', () => {
  const rooms = [
    room('living', true),
    room('empty', false),
    room('silent', null, { sensors: ['a_1', 'a_2'] }),
    room('none', null, { sensors: [] }),
    room('unknown', null, { sensors: ['a_1'] }),
  ];
  const sensors = [sensor('a_1'), sensor('a_2', 1700000000)];
  const draw = () => open(house, message({ floors: [floor('a', { rooms, sensors })] })).node;
  const cards = () => Object.fromEntries([...draw().querySelectorAll('a.room')].map((card) => [card.querySelector('strong').textContent.toLowerCase(), card]));

  it('hatch unknown, silent and no sensor the same, and not empty', () => {
    const { living, empty, silent, none, unknown } = cards();
    const hatching = (card) => wins(card, 'background');
    expect(hatching(unknown)).toContain('var(--soft-strong)');
    expect(hatching(silent)).toBe(hatching(unknown));
    expect(hatching(none)).toBe(hatching(unknown));
    expect(hatching(empty)).not.toBe(hatching(unknown));
    expect(hatching(living)).not.toBe(hatching(unknown));
    expect(said(empty, 'background-image').join(' ')).not.toContain('var(--soft-strong)');
  });

  it('carry the exclamation mark on the silent one alone', () => {
    const all = cards();
    const marks = Object.fromEntries(Object.entries(all).map(([name, card]) => [name, card.querySelector('.mark')]));
    expect(marks.silent.hidden).toBe(false);
    expect(marks.silent.className).toBe('mark little notice');
    expect(marks.silent.querySelector('path').getAttribute('d')).toBe(SYMBOLS.notice);
    for (const name of ['empty', 'none', 'unknown']) expect(marks[name].hidden, name).toBe(true);
    expect(marks.living.hidden).toBe(false);
    expect(marks.living.className).toBe('mark little ok');
  });

  it('have no rule of their own for a colour, a size or an edge', () => {
    const text = STYLE.replaceAll(/\/\*[\s\S]*?\*\//g, '');
    const own = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => /\.room\b/.test(selector));
    expect(own.length).toBeGreaterThan(0);
    for (const [, selector, body] of own) {
      for (const declaration of body.split(';').map((part) => part.trim()).filter(Boolean)) {
        const [property, value] = declaration.split(/:\s*/);
        expect(property, selector).not.toMatch(/^(background|border|outline|box-shadow|width|height|min-|max-|padding|font)/);
        if (property === 'color') expect(value, selector).toBe('inherit');
      }
    }
  });

  it('let the word and the time wrap inside a narrow card', () => {
    const small = cards().living.querySelector('.small');
    expect(said(small, 'white-space')).toEqual([]);
  });
});

describe('the quiet shapes of loading', () => {
  it('have the surface of design.css, move and have a height of their own', () => {
    const waiting = createBlocker();
    document.body.appendChild(waiting.node);
    waiting.update({ hass, overview: null, data: { waiting: true, slow: true } });
    const shapes = document.querySelectorAll('.shapes > .loading');
    expect(shapes).toHaveLength(2);
    expect([...shapes].map((shape) => wins(shape, 'height'))).toEqual(['70px', '240px']);
    for (const shape of shapes) {
      expect(wins(shape, 'background')).toBe('var(--soft)');
      expect(said(shape, 'animation').join(' ')).toContain('breathe');
    }
  });
});

describe('the menu button', () => {
  const draw = (narrow, hidden) => {
    frame(narrow, `<header class="brand"><button class="menu"${hidden ? ' hidden' : ''}></button></header>`);
    return document.querySelector('.menu');
  };

  it.each([
    ['wide', false],
    ['narrow', true],
  ])('shows when it is not hidden, %s', (_name, narrow) => {
    expect(wins(draw(narrow, false), 'display')).toBe('grid');
    expect(wins(draw(narrow, true), 'display')).toBe('none');
  });
});

describe('the tabs and the choices', () => {
  it.each([
    ['wide', false],
    ['narrow', true],
  ])('a link in .tabs has the height and the corners of the button, %s', (_name, narrow) => {
    frame(narrow, '<div class="tabs"><a aria-selected="true"></a><button aria-selected="true"></button></div>');
    const [link, button] = [document.querySelector('.tabs a'), document.querySelector('.tabs button')];
    for (const property of ['min-height', 'border-radius', 'padding', 'background', 'color', 'flex-direction']) {
      expect(wins(link, property), property).toBe(wins(button, property));
    }
    expect(wins(link, 'text-decoration')).toBe('none');
  });

  it('a link or a label in .choice has the height and the corners of the button', () => {
    document.body.innerHTML =
      '<div class="choice"><a aria-current="page"></a><label><input type="radio" checked></label><button aria-checked="true"></button></div>';
    const button = document.querySelector('.choice button');
    for (const node of [document.querySelector('.choice a'), document.querySelector('.choice label')]) {
      for (const property of ['min-height', 'border-radius', 'padding', 'background', 'color', 'font-weight']) {
        expect(wins(node, property), property).toBe(wins(button, property));
      }
    }
  });

  it('the input over the label stays invisible and keeps the focus', () => {
    document.body.innerHTML = '<div class="choice"><label><input type="radio"></label></div>';
    const input = document.querySelector('input');
    expect(wins(input, 'opacity')).toBe('0');
    expect(wins(input, 'position')).toBe('absolute');
  });
});

describe('the number on a tab', () => {
  const draw = (narrow) => {
    frame(narrow, '<div class="tabs"><a><span class="count">1</span></a></div>');
    return [document.querySelector('.tabs a'), document.querySelector('.count')];
  };

  it('lies on the symbol in the bar at the bottom', () => {
    const [tab, count] = draw(true);
    expect(wins(tab, 'position')).toBe('relative');
    expect(wins(count, 'position')).toBe('absolute');
    expect(wins(count, 'top')).toBe('0px');
    expect(wins(count, 'left')).toBe('calc(50% + 6px)');
  });

  it('stands behind the word in the header', () => {
    expect(said(draw(false)[1], 'position')).toEqual([]);
  });
});

describe('the boxes and rows', () => {
  it('a box that could not be loaded has the surface of a problem', () => {
    const waiting = createBlocker();
    document.body.appendChild(waiting.node);
    waiting.update({ hass, overview: null, data: { failed: true } });
    const box = document.querySelector('.box.problem');
    expect(wins(box, 'background')).toBe('var(--problem-soft)');
    expect(wins(box, 'border-color')).toBe('transparent');
  });

  it('have the sign beside the title under Needs you', () => {
    const { node } = open(needs, message({ floors: [floor('a', { sensors: [sensor('s', 1), sensor('t')] })] }));
    expect(wins(node.querySelector('.row'), 'align-items')).toBe('flex-start');
  });

  it('without a sign stay centred', () => {
    const { node } = open(setup, FLAT);
    expect(wins(node.querySelector('a.row'), 'align-items')).toBe('center');
    expect(wins(node.querySelector('a.row'), 'text-decoration')).toBe('none');
  });
});

describe('the switch in Setup', () => {
  it('is drawn by design.css on a check box, filled when on', () => {
    const { node } = open(setup, FLAT);
    const input = node.querySelector('input.switch');
    expect(wins(input, 'appearance')).toBe('none');
    expect(wins(input, 'width')).toBe('44px');
    input.checked = true;
    expect(wins(input, 'background')).toBe('var(--accent)');
  });
});

describe('the answer in Setup', () => {
  const panels = { silly_walks: { require_admin: true, show_in_sidebar: true } };

  it('is :empty and takes no room until something is said', () => {
    const { node } = open(setup, FLAT, { hass: { ...hass, panels } });
    const answer = node.querySelector('.answer');
    expect(answer.getAttribute('role')).toBe('status');
    expect(answer.matches(':empty')).toBe(true);
    expect(wins(answer, 'position')).toBe('absolute');
    expect(answer.nextElementSibling.className).toBe('stack');
    expect(wins(answer.nextElementSibling, 'margin-top')).toBe('var(--s3)');
  });

  it('says Saving, and a problem after an error', async () => {
    let fail;
    const callWS = vi.fn(() => new Promise((_resolve, reject) => (fail = reject)));
    const { node } = open(setup, FLAT, { hass: { ...hass, panels, callWS } });
    const answer = node.querySelector('.answer');
    node.querySelector('input.switch').click();
    expect(answer.matches(':empty')).toBe(false);
    expect(answer.textContent).toBe('Saving');
    expect(wins(answer, 'position')).toBeNull();
    fail(new Error('Nope'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(answer.className).toBe('answer problem');
    expect(wins(answer, 'background')).toBe('var(--problem-soft)');
    expect(said(answer, 'padding')).toContain('8px 12px');
  });
});

describe('the frame', () => {
  it('is as high as the window, less the insets Home Assistant pads it by', () => {
    frame(false, '');
    expect(wins(document.querySelector('.frame'), 'height')).toBe(
      'calc(var(--screen) - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px))',
    );
  });

  it('makes .content an item of its grid through <main>', () => {
    frame(false, '<main><div class="content"></div></main>');
    expect(wins(document.querySelector('main'), 'display')).toBe('contents');
    expect(wins(document.querySelector('.content'), 'grid-area')).toBe('content');
  });

  it('keeps no room for a main button at the bottom, narrow', () => {
    frame(true, '<main><div class="content"></div></main><div class="tabs"></div>');
    expect(wins(document.querySelector('.content'), 'padding-bottom')).toBe('24px');
    expect(wins(document.querySelector('.tabs'), 'padding-bottom')).toBe('8px');
  });

  it('leaves the boxes side by side to design.css', () => {
    expect(DESIGN).toContain('@container page (max-width: 584px)');
    expect(STYLE).not.toMatch(/grid-column: span|--page-width|\.full\b/);
  });
});

describe('the bar of the trial', () => {
  /** Ids, classes and elements of a plain selector, as one number. */
  const specificity = (selector) => {
    const ids = selector.match(/#[\w-]+/g)?.length ?? 0;
    const classes = selector.match(/\.[\w-]+|\[[^\]]*\]/g)?.length ?? 0;
    const elements = selector.match(/(^|[\s>+~])[a-z][\w-]*/gi)?.length ?? 0;
    return ids * 10000 + classes * 100 + elements;
  };

  it('has three rules that beat `.bar i` of the shared design, in any order of the sheets', () => {
    expect(DESIGN).toMatch(/^\.bar i \{[^}]*background/m);
    for (const state of ['present', 'empty', 'unknown']) {
      const selectors = [...STYLE.matchAll(/^([^{}\n]+?) *\{[^}]*background[^}]*\}/gm)]
        .map((match) => match[1])
        .filter((selector) => selector.endsWith(`.trial-${state}`) && !selector.startsWith('.legend'));
      expect(selectors).toEqual([`.trial-bar i.trial-${state}`]);
      expect(specificity(selectors[0])).toBeGreaterThan(specificity('.bar i'));
    }
  });
});
