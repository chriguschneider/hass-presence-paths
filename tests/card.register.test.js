// @vitest-environment jsdom
// The registration of the card when Home Assistant replaces the registry.
import { afterEach, expect, it, vi } from 'vitest';

const URL = '../custom_components/silly_walks/frontend/silly-walks-card.js';

/** A registry that knows only what was defined in it. */
class FakeRegistry {
  constructor() {
    this.defined = new Map();
    this.waiting = new Map();
  }

  get(tag) {
    return this.defined.get(tag);
  }

  define(tag, element) {
    if (this.defined.has(tag)) throw new Error(`${tag} is defined already`);
    this.defined.set(tag, element);
    this.waiting.get(tag)?.();
  }

  whenDefined(tag) {
    if (this.defined.has(tag)) return Promise.resolve();
    return new Promise((resolve) => {
      this.waiting.set(tag, resolve);
    });
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('is defined again in the registry that Home Assistant puts in place', async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const before = new FakeRegistry();
  vi.stubGlobal('customElements', before);
  vi.stubGlobal('customCards', []);
  vi.resetModules();
  const { CARD_TAG, EDITOR_TAG } = await import(URL);
  expect(before.get(CARD_TAG)).toBeDefined();

  const after = new FakeRegistry();
  vi.stubGlobal('customElements', after);
  before.define('home-assistant', class {});
  await settle();

  expect(after.get(CARD_TAG)).toBe(before.get(CARD_TAG));
  expect(after.get(EDITOR_TAG)).toBe(before.get(EDITOR_TAG));
  // The card picker lists the card once.
  expect(globalThis.customCards).toHaveLength(1);
});

it('changes nothing when the registry stays', async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const registry = new FakeRegistry();
  vi.stubGlobal('customElements', registry);
  vi.stubGlobal('customCards', []);
  vi.resetModules();
  const { CARD_TAG } = await import(URL);
  const element = registry.get(CARD_TAG);
  registry.define('home-assistant', class {});
  await settle();
  expect(registry.get(CARD_TAG)).toBe(element);
  expect(globalThis.customCards).toHaveLength(1);
});
