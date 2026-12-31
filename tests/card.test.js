// The bundled card in Node: pure helpers and version sync. No browser.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CARD_TAG,
  CARD_VERSION,
  SillyWalksCard,
  TEXTS,
  textsFor,
  validateConfig,
} from '../custom_components/silly_walks/frontend/silly-walks-card.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('metadata', () => {
  it('keeps CARD_VERSION, package.json and manifest.json in sync', () => {
    const pkg = JSON.parse(read('package.json'));
    const manifest = JSON.parse(read('custom_components/silly_walks/manifest.json'));
    expect(CARD_VERSION).toBe(pkg.version);
    expect(CARD_VERSION).toBe(manifest.version);
  });

  it('uses a valid custom element name', () => {
    expect(CARD_TAG).toMatch(/^[a-z][a-z0-9._]*-[a-z0-9._-]*$/);
  });

  it('loads in Node without defining an element', () => {
    expect(globalThis.customCards).toBeUndefined();
  });
});

describe('texts', () => {
  it('has the same texts in English and German', () => {
    expect(Object.keys(TEXTS.de).sort()).toEqual(Object.keys(TEXTS.en).sort());
    expect(JSON.stringify(TEXTS.de)).not.toContain('ß');
  });

  it('follows the language of the user, English otherwise', () => {
    expect(textsFor({ locale: { language: 'de-CH' } })).toBe(TEXTS.de);
    expect(textsFor({ language: 'de' })).toBe(TEXTS.de);
    expect(textsFor({ language: 'fr' })).toBe(TEXTS.en);
    expect(textsFor(undefined)).toBe(TEXTS.en);
  });
});

describe('config', () => {
  it('accepts a card without a floor, so it can be added first', () => {
    expect(validateConfig(SillyWalksCard.getStubConfig())).toEqual({ floor: '' });
  });

  it('refuses a config that cannot be used', () => {
    expect(() => validateConfig(undefined)).toThrow(/no config/);
    expect(() => validateConfig({ floor: 3 })).toThrow(/floor/);
  });

  it('offers a form with the floors of this integration', () => {
    const [floor] = SillyWalksCard.getConfigForm().schema;
    expect(floor.selector).toEqual({ config_entry: { integration: 'silly_walks' } });
  });
});
