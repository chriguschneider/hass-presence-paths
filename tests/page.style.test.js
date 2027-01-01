// @vitest-environment jsdom
// What style.js does to the nodes the modules really build (issue #179). jsdom
// has no layout, so each test collects the rules whose selector matches a node
// and reads what they say. That finds a rule meant for something else.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBlocker } from '../custom_components/silly_walks/frontend/page/data.js';
import { section as house } from '../custom_components/silly_walks/frontend/page/house.js';
import { section as needs } from '../custom_components/silly_walks/frontend/page/needs.js';
import * as setup from '../custom_components/silly_walks/frontend/page/setup.js';
import { STYLE } from '../custom_components/silly_walks/frontend/page/style.js';
import { FLAT, floor, message, room, sensor } from './page.data.js';

const hass = { language: 'en', locale: { language: 'en' }, user: { is_admin: true }, panels: {} };

/** The document stands in for the shadow root, its `.narrow` for the host's. */
beforeEach(() => {
  const style = document.createElement('style');
  style.textContent = STYLE.replaceAll(/:host\(([^)]*)\)/g, '$1').replaceAll(':host', ':root');
  document.head.appendChild(style);
});
afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
  document.body.className = '';
});

/** Every rule for `node`, also those inside of media queries. */
function rulesOf(node, rules = document.styleSheets[0].cssRules) {
  return [...rules].flatMap((rule) => {
    if (rule.selectorText) return node.matches(rule.selectorText) ? [rule.style] : [];
    return rule.media ? rulesOf(node, rule.cssRules) : [];
  });
}

/** What the rules say about `property`, in their order; empty when none does. */
const said = (node, property) =>
  rulesOf(node)
    .map((style) => style.getPropertyValue(property))
    .filter((value) => value !== '');

function open(part, overview) {
  const opened = part.create();
  document.body.appendChild(opened.node);
  opened.update({ hass, overview, data: null, path: [], narrow: false });
  return opened.node;
}

describe('the windows of the house', () => {
  const rooms = [room('living', true), room('bath', null), room('bedroom', false)];
  const draw = () => open(house, message({ floors: [floor('a', { rooms })] }));

  it('have only the sign, nothing behind it and no movement', () => {
    for (const shape of draw().querySelectorAll('.window:not(.unknown) > .shape')) {
      expect(said(shape, 'background')).toEqual([]);
      // `none` is what prefers-reduced-motion says to everything.
      expect(said(shape, 'animation').filter((value) => value !== 'none')).toEqual([]);
    }
  });

  it('share the whole width of the row, from 96 px on', () => {
    const node = draw();
    const list = node.querySelector('.windows');
    expect(said(list, 'display')).toEqual(['flex']);
    expect(said(list, 'flex-wrap')).toEqual(['wrap']);
    expect(said(node.querySelector('.window'), 'flex')).toEqual(['1 1 96px']);
  });

  it('give a long name two lines', () => {
    const name = draw().querySelector('.window > .name');
    expect(said(name, '-webkit-line-clamp')).toEqual(['2']);
    expect(said(name, 'white-space')).toEqual([]);
  });
});

describe('the quiet shapes of loading', () => {
  it('have a surface and move', () => {
    const waiting = createBlocker();
    document.body.appendChild(waiting.node);
    waiting.update({ hass, overview: null, data: { waiting: true, slow: true } });
    const shapes = document.querySelectorAll('.loading > .shape');
    expect(shapes).toHaveLength(2);
    for (const shape of shapes) {
      expect(said(shape, 'background')).toEqual(['var(--soft)']);
      expect(said(shape, 'animation').join(' ')).toContain('breathe');
      expect(said(shape, 'height')).toHaveLength(1);
    }
  });
});

describe('the number on a tab', () => {
  const draw = () => {
    document.body.innerHTML = '<a class="tab"><span class="count">1</span></a>';
    return [document.querySelector('.tab'), document.querySelector('.count')];
  };

  it('lies on the symbol in the bar at the bottom', () => {
    document.body.className = 'narrow';
    const [tab, count] = draw();
    expect(said(tab, 'position')).toEqual(['relative']);
    expect(said(count, 'position')).toEqual(['absolute']);
    expect(said(count, 'top')).toEqual(['0px']);
    expect(said(count, 'left')).toEqual(['calc(50% + 6px)']);
  });

  it('stands behind the word in the header', () => {
    expect(said(draw()[1], 'position')).toEqual([]);
  });
});

describe('the rows', () => {
  it('have the sign beside the title under Needs you', () => {
    const node = open(needs, message({ floors: [floor('a', { sensors: [sensor('s', 1), sensor('t')] })] }));
    expect(said(node.querySelector('.row'), 'align-items')).toEqual(['center', 'flex-start']);
  });

  it('without a sign stay centred', () => {
    const node = open(setup, FLAT);
    expect(said(node.querySelector('a.row'), 'align-items')).toEqual(['center']);
  });
});

describe('Saved in Setup', () => {
  it('belongs to the row above and stands apart from the help below', () => {
    const line = open(setup, FLAT).querySelector('.done');
    expect(said(line, 'margin-top')).toEqual(['0px']);
    expect(line.nextElementSibling.className).toBe('stack');
    expect(said(line.nextElementSibling, 'margin-top')).toEqual(['var(--s3)']);
  });
});

describe('the frame and the content in the middle', () => {
  const draw = (narrow = false) => {
    document.body.className = narrow ? 'narrow' : '';
    document.body.innerHTML = '<div class="frame"><div class="middle"><div class="content"></div></div></div>';
    return [document.querySelector('.frame'), document.querySelector('.content')];
  };
  /** The declarations of the rule whose selector is `selector`, from the text. */
  const block = (selector) => STYLE.split('}').find((part) => part.includes(`\n${selector} {`)) ?? '';

  it('keep the content at --page-width and centre it', () => {
    const [, content] = draw();
    expect(said(content, 'max-width')).toEqual(['var(--page-width)']);
    expect(said(content, 'margin')).toEqual(['0px auto']);
    expect(block(':host')).toContain('--page-width: 1240px;');
  });

  it('give the frame an edge on both sides', () => {
    expect(block('.frame')).toContain('var(--edge) auto minmax(0, 1fr) var(--edge)');
    expect(block('.frame')).toContain('--edge: max(0px, (100% - var(--page-width)) / 2);');
  });

  it('let a plan take the whole width, the head goes along', () => {
    expect(STYLE).toContain('.frame:has(.content.full) { --page-width: 100%; }');
    expect(STYLE).not.toContain('.content.full { max-width');
  });

  it('have no edge when narrow', () => {
    const narrow = block(':host(.narrow) .frame');
    expect(narrow).toContain("'brand' auto 'middle' minmax(0, 1fr) 'tabs' auto / minmax(0, 1fr)");
    expect(narrow).not.toContain('--edge');
    draw(true);
  });
});
