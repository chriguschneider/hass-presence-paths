// The bundled card in Node: pure helpers and version sync. No browser.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CARD_TAG,
  CARD_VERSION,
  HOLD_MS,
  SillyWalksCard,
  TEXTS,
  ariaText,
  boxToSvg,
  fontSizeFor,
  heldPlaces,
  sensorTransform,
  textsFor,
  toSvg,
  trackPeople,
  validateConfig,
  viewBoxFor,
} from '../custom_components/silly_walks/frontend/silly-walks-card.js';
import { LAYOUT, STATE, stateWith } from './card.data.js';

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

describe('plan to SVG', () => {
  it('turns y upside down and keeps metres', () => {
    expect(toSvg(2, 3)).toEqual({ x: 2, y: -3 });
    expect(toSvg(0, 0)).toEqual({ x: 0, y: 0 });
    expect(toSvg(1.5, -2)).toEqual({ x: 1.5, y: 2 });
  });

  it('draws a box from its upper left corner', () => {
    expect(boxToSvg({ x_from: 1, y_from: 2, x_to: 4, y_to: 6 })).toEqual({
      x: 1,
      y: -6,
      width: 3,
      height: 4,
    });
    // A box entered the other way round is the same box.
    expect(boxToSvg({ x_from: 4, y_from: 6, x_to: 1, y_to: 2 })).toEqual(
      boxToSvg({ x_from: 1, y_from: 2, x_to: 4, y_to: 6 }),
    );
  });

  it('turns a sensor against the clock on the plan, with it in SVG', () => {
    expect(sensorTransform({ x: 1, y: 2, heading: 90 })).toBe('translate(1 -2) rotate(-90)');
    expect(sensorTransform({ x: 0, y: 0, heading: 0 })).toBe('translate(0 0) rotate(0)');
  });
});

describe('viewBox', () => {
  it('is the floor box when the floor has one', () => {
    expect(viewBoxFor(LAYOUT)).toEqual({ x: 0, y: -5, width: 8, height: 5 });
  });

  it('is everything in the layout plus half a metre without one', () => {
    const layout = { ...LAYOUT, floor: { name: 'Flat', box: null } };
    const view = viewBoxFor(layout);
    expect(view.x).toBeCloseTo(-0.5);
    expect(view.y).toBeCloseTo(-5.5);
    expect(view.width).toBeCloseTo(9);
    expect(view.height).toBeCloseTo(6);
  });

  it('counts sensors outside every box', () => {
    const layout = {
      floor: { name: 'Flat', box: null },
      rooms: [],
      places: [],
      sensors: [{ id: 's', name: 's', x: -2, y: 1, heading: 0 }],
    };
    expect(viewBoxFor(layout)).toEqual({ x: -2.5, y: -1.5, width: 1, height: 1 });
  });

  it('has a size for an empty floor', () => {
    const view = viewBoxFor({ floor: { name: 'Empty', box: null } });
    expect(view.width).toBeGreaterThan(0);
    expect(view.height).toBeGreaterThan(0);
  });

  it('keeps text readable at 360 px', () => {
    const view = viewBoxFor(LAYOUT);
    const pxPerMetre = 360 / view.width;
    expect(fontSizeFor(view) * pxPerMetre).toBeGreaterThanOrEqual(11);
  });
});

describe('held places', () => {
  it('are occupied places with nobody drawn in their box', () => {
    const people = [{ id: '1', x: 1.2, y: 4.0 }];
    expect(heldPlaces(LAYOUT, STATE, people)).toEqual(['place_bed']);
  });

  it('are not held while someone is in the box, the edge included', () => {
    const people = [
      { id: '1', x: 1.2, y: 4.0 },
      { id: '2', x: 7, y: 2.5 },
    ];
    expect(heldPlaces(LAYOUT, STATE, people)).toEqual([]);
  });

  it('are none while nothing is occupied or the state is unknown', () => {
    expect(heldPlaces(LAYOUT, stateWith([]), [])).toEqual([]);
    expect(heldPlaces(LAYOUT, null, [])).toEqual([]);
    const unknown = { ...STATE, places: { place_bed: { count: null, occupied: null } } };
    expect(heldPlaces(LAYOUT, unknown, [])).toEqual([]);
  });
});

describe('aria text', () => {
  it('names the floor, the people and the occupied places', () => {
    const text = ariaText(TEXTS.en, LAYOUT, STATE, [{ id: '1', x: 1, y: 4 }]);
    expect(text).toBe('Plan of Flat. 1 person seen. Occupied: Desk, Bed.');
  });

  it('says when nobody is seen and nothing is occupied', () => {
    expect(ariaText(TEXTS.en, LAYOUT, stateWith([]), [])).toBe(
      'Plan of Flat. Nobody seen. No place occupied.',
    );
  });

  it('counts several people, in German too', () => {
    const people = [
      { id: '1', x: 1, y: 1 },
      { id: '2', x: 2, y: 2 },
    ];
    expect(ariaText(TEXTS.de, LAYOUT, stateWith(people), people)).toBe(
      'Plan von Flat. 2 Personen gesehen. Kein Platz besetzt.',
    );
  });
});

describe('people over missing messages', () => {
  it('keeps a person missing in one or two messages, then drops it after 3 s', () => {
    let known = trackPeople(new Map(), [{ id: 7, x: 1, y: 1 }], 0);
    known = trackPeople(known, [], 1000);
    expect(known.get('7')).toMatchObject({ x: 1, y: 1, missing: true });
    known = trackPeople(known, [], 2000);
    expect(known.has('7')).toBe(true);
    known = trackPeople(known, [{ id: 7, x: 2, y: 1 }], 3000);
    expect(known.get('7')).toMatchObject({ x: 2, missing: false, seen: 3000 });
    known = trackPeople(known, [], 6000);
    expect(known.has('7')).toBe(true);
    known = trackPeople(known, [], 6001);
    expect(known.has('7')).toBe(false);
  });

  it('holds for HOLD_MS, which is 3 s', () => {
    expect(HOLD_MS).toBe(3000);
  });

  it('does not keep anybody who was never seen', () => {
    expect(trackPeople(new Map(), [], 0).size).toBe(0);
    expect(trackPeople(undefined, undefined, 0).size).toBe(0);
  });
});
