// @vitest-environment jsdom
// The line of a press stays the same node in the document while the tabs are
// updated: the focus on *Undo* stays and a screen reader does not read it again.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPress } from '../custom_components/silly_walks/frontend/page/press.js';
import { setChildren } from '../custom_components/silly_walks/frontend/page/texts.js';
import { create as createPlan } from '../custom_components/silly_walks/frontend/page/plan.js';
import { create as createSetup } from '../custom_components/silly_walks/frontend/page/setup.js';
import { message, floor } from './page.data.js';

afterEach(() => {
  document.body.replaceChildren();
});

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

const hass = () => ({
  language: 'en',
  locale: { language: 'en' },
  user: { is_admin: true },
  panels: {},
  callWS: vi.fn(() => Promise.resolve({ undo: 'token' })),
});

/** Sends a press and puts its line first in the tab, as the frame does. */
async function pressed(tab) {
  const press = createPress(() => hass());
  await press.send({ type: 'x' });
  tab.node.prepend(press.node);
  return press;
}

describe('setChildren', () => {
  it('leaves the line of a press where it is, first', async () => {
    const press = createPress(() => hass());
    await press.send({ type: 'x' });
    const parent = document.createElement('div');
    const a = document.createElement('p');
    const b = document.createElement('p');
    parent.append(press.node, a);
    document.body.appendChild(parent);
    const removed = vi.fn();
    new MutationObserver(removed).observe(parent, { childList: true });
    setChildren(parent, [b, a]);
    await flush();
    expect(parent.firstChild).toBe(press.node);
    expect([...parent.children].slice(1)).toEqual([b, a]);
    // Only b came in; the line was never taken out and put back.
    const records = removed.mock.calls.flatMap(([list]) => list);
    expect(records.flatMap((one) => [...one.removedNodes])).not.toContain(press.node);
  });

  it('still removes any other node that is not in the list', () => {
    const parent = document.createElement('div');
    const a = document.createElement('p');
    const b = document.createElement('p');
    parent.append(a, b);
    setChildren(parent, [b]);
    expect([...parent.children]).toEqual([b]);
  });
});

describe('the tabs keep the line', () => {
  it.each([
    ['Plan', () => createPlan()],
    ['Setup', () => createSetup()],
  ])('%s does not remove it on an update', async (_name, make) => {
    const tab = make();
    document.body.appendChild(tab.node);
    const context = { hass: hass(), overview: message({ floors: [floor('flat')] }), path: [], prefix: '/silly-walks', data: null, narrow: false };
    tab.update(context);
    const press = await pressed(tab);
    const removed = vi.fn();
    new MutationObserver(removed).observe(tab.node, { childList: true });
    tab.update({ ...context, hass: hass() });
    tab.update({ ...context, hass: hass() });
    await flush();
    expect(tab.node.firstChild).toBe(press.node);
    const gone = removed.mock.calls.flatMap(([list]) => list).flatMap((one) => [...one.removedNodes]);
    expect(gone).not.toContain(press.node);
    tab.stop?.();
  });
});
