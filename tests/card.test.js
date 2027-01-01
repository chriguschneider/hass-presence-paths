// The bundled card in Node: pure helpers and version sync. No browser.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CARD_TAG,
  CARD_VERSION,
  BLUE_RAMP,
  BLUE_RAMP_DARK,
  COVERAGE_SEEN_S,
  HOLD_MS,
  ORANGE,
  SillyWalksCard,
  TEXTS,
  VIEWS,
  ariaText,
  blueAt,
  blueRamp,
  boundsRect,
  boxesPath,
  boxToSvg,
  cellBounds,
  FAN_DEG,
  FAN_M,
  coverageAriaText,
  coverageBlocks,
  coverageByRoom,
  coveragePercent,
  coveragePixels,
  durationText,
  editedConfig,
  editorSchema,
  loadHaForm,
  fanPath,
  floorUnknown,
  FONT_PX,
  fontSizeFor,
  heatAriaText,
  heatIsEmpty,
  heatMapPixels,
  heatSummary,
  heldPlaces,
  isRoomOccupied,
  isDarkTheme,
  isRoomUnknown,
  isUnknown,
  outlinePath,
  percentile,
  rampGradient,
  roomCells,
  roomCoverage,
  roomHeat,
  roomLayout,
  roomOfDevice,
  roomOptions,
  roomOutline,
  sensorTransform,
  movedText,
  sinceText,
  textsFor,
  toSvg,
  trackPeople,
  validateConfig,
  viewBoxFor,
} from '../custom_components/silly_walks/frontend/silly-walks-card.js';
import {
  estimateWidth,
  heldRadius,
  labelLayout,
  nameCuts,
} from '../custom_components/silly_walks/frontend/silly-walks-card.js';
import {
  cellsIn,
  HEAT,
  HEAT_COVERAGE,
  HEAT_EMPTY,
  HEAT_OFF,
  LAYOUT,
  LAYOUT_COVERAGE,
  STATE,
  STATE_UNKNOWN,
  stateWith,
} from './card.data.js';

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

  it('chooses the first view, live without one', () => {
    for (const view of VIEWS) expect(validateConfig({ floor: 'f', view }).view).toBe(view);
    expect(VIEWS).toEqual(['live', 'heat_map', 'coverage']);
    expect(() => validateConfig({ floor: 'f', view: 'map' })).toThrow(/view/);
  });

});

/** hass.devices of two floors, as Home Assistant has them. */
const DEVICES = {
  dev_study: {
    identifiers: [['silly_walks', 'room_study']],
    config_entries: ['entry_flat'],
    model: 'Room',
    name: 'Study',
    name_by_user: null,
  },
  dev_bedroom: {
    identifiers: [['silly_walks', 'room_bedroom']],
    config_entries: ['entry_flat'],
    model: 'Room',
    name: 'Bedroom',
    name_by_user: 'Alex sleeps here',
  },
  dev_aaa: {
    identifiers: [['silly_walks', 'room_aaa']],
    config_entries: ['entry_flat'],
    model: 'Room',
    name: 'Ärmel',
  },
  dev_attic: {
    identifiers: [['silly_walks', 'room_attic']],
    config_entries: ['entry_top'],
    model: 'Room',
    name: 'Attic',
  },
  dev_sensor: {
    identifiers: [['silly_walks', 'sensor_desk']],
    config_entries: ['entry_flat'],
    model: 'Shelly Presence',
    name: 'Desk sensor',
  },
  dev_place: {
    identifiers: [['silly_walks', 'place_desk']],
    config_entries: ['entry_flat'],
    model: 'Place',
    name: 'Desk',
  },
  dev_other: {
    identifiers: [['other_integration', 'room']],
    config_entries: ['entry_flat'],
    model: 'Room',
    name: 'Not ours',
  },
};
const hassWith = (language = 'en', devices = DEVICES) => ({ locale: { language }, devices });

describe('the form', () => {
  const field = (schema, name) => schema.find((f) => f.name === name);
  const labels = (options) => options.map((o) => o.label);

  it('offers only the rooms of the chosen floor, by the name the user gave them', () => {
    expect(roomOptions(hassWith(), 'entry_flat')).toEqual([
      { value: 'dev_bedroom', label: 'Alex sleeps here' },
      { value: 'dev_aaa', label: 'Ärmel' },
      { value: 'dev_study', label: 'Study' },
    ]);
    expect(roomOptions(hassWith(), 'entry_top')).toEqual([{ value: 'dev_attic', label: 'Attic' }]);
    expect(roomOptions(hassWith(), 'entry_none')).toEqual([]);
    expect(roomOptions(hassWith(), '')).toEqual([]);
    expect(roomOptions({ locale: { language: 'en' } }, 'entry_flat')).toEqual([]);
  });

  it("sorts the rooms in the user's language", () => {
    const devices = {
      a: { identifiers: [['silly_walks', 'a']], config_entries: ['f'], model: 'Room', name: 'Zimmer' },
      b: { identifiers: [['silly_walks', 'b']], config_entries: ['f'], model: 'Room', name: 'Ärmel' },
      c: { identifiers: [['silly_walks', 'c']], config_entries: ['f'], model: 'Room', name: 'Bad' },
    };
    expect(labels(roomOptions(hassWith('de', devices), 'f'))).toEqual(['Ärmel', 'Bad', 'Zimmer']);
    expect(labels(roomOptions(hassWith('sv', devices), 'f'))).toEqual(['Bad', 'Zimmer', 'Ärmel']);
  });

  it('offers the floors of this integration, required', () => {
    const [floor] = editorSchema(hassWith(), { floor: '' });
    expect(floor).toEqual({
      name: 'floor',
      required: true,
      selector: { config_entry: { integration: 'silly_walks' } },
    });
  });

  it('offers the rooms after the floor, optional, as a dropdown', () => {
    const schema = editorSchema(hassWith(), { floor: 'entry_flat' });
    // What it shows first, then how it looks.
    expect(schema.map((f) => f.name)).toEqual(['floor', 'room', 'view', 'title']);
    const room = field(schema, 'room');
    expect(room.required).toBeUndefined();
    expect(room.selector.select.mode).toBe('dropdown');
    expect(room.selector.select.options.map((o) => o.value)).toEqual([
      'dev_bedroom',
      'dev_aaa',
      'dev_study',
    ]);
  });

  it('leaves the room out without a floor or for a floor without rooms', () => {
    expect(editorSchema(hassWith(), { floor: '' }).map((f) => f.name)).toEqual([
      'floor',
      'view',
      'title',
    ]);
    expect(field(editorSchema(hassWith(), { floor: 'entry_none' }), 'room')).toBeUndefined();
    expect(field(editorSchema({ locale: { language: 'en' } }, { floor: 'entry_flat' }), 'room'))
      .toBeUndefined();
  });

  it('keeps a room that no longer exists visible as chosen', () => {
    const schema = editorSchema(hassWith('de'), { floor: 'entry_flat', room: 'dev_old' });
    expect(field(schema, 'room').selector.select.options.at(-1)).toEqual({
      value: 'dev_old',
      label: 'Raum gibt es nicht mehr',
    });
    // A floor without rooms shows it too.
    const alone = editorSchema(hassWith(), { floor: 'entry_none', room: 'dev_old' });
    expect(field(alone, 'room').selector.select.options).toEqual([
      { value: 'dev_old', label: 'Room no longer exists' },
    ]);
  });

  it('offers the view', () => {
    const view = field(editorSchema(hassWith(), { floor: 'f' }), 'view');
    expect(view.required).toBeUndefined();
    expect(view.selector.select.options.map((option) => option.value)).toEqual(VIEWS);
  });

  it("labels the views in the user's language, English otherwise", () => {
    const options = (language) =>
      labels(field(editorSchema(hassWith(language), { floor: 'f' }), 'view').selector.select.options);
    expect(options('de-CH')).toEqual(['Live', 'Heatmap', 'Abdeckung']);
    expect(options('fr')).toEqual(['Live', 'Heat map', 'Coverage']);
  });

  it('keeps the keys the form does not know', () => {
    const config = { type: 'custom:silly-walks-card', floor: 'entry_flat', grid_options: { rows: 4 } };
    expect(editedConfig(config, { floor: 'entry_flat', title: 'Up' }, hassWith())).toEqual({
      ...config,
      title: 'Up',
    });
  });

  it('removes an emptied field', () => {
    const config = { floor: 'entry_flat', room: 'dev_study', title: 'Up', view: 'heat_map' };
    expect(editedConfig(config, { floor: 'entry_flat', title: '' }, hassWith())).toEqual({
      floor: 'entry_flat',
    });
  });

  it('removes a room that is not on the new floor', () => {
    const config = { floor: 'entry_flat', room: 'dev_study' };
    expect(editedConfig(config, { floor: 'entry_top', room: 'dev_study' }, hassWith())).toEqual({
      floor: 'entry_top',
    });
    // Back and forth with a room of the new floor keeps it.
    expect(
      editedConfig({ floor: 'entry_top' }, { floor: 'entry_top', room: 'dev_attic' }, hassWith()),
    ).toEqual({ floor: 'entry_top', room: 'dev_attic' });
    // Without hass.devices nothing can be told.
    expect(editedConfig(config, { floor: 'entry_top', room: 'dev_study' }, {})).toEqual({
      floor: 'entry_top',
      room: 'dev_study',
    });
    // The same floor keeps a room that no longer exists.
    expect(
      editedConfig({ floor: 'entry_flat', room: 'dev_old' }, { floor: 'entry_flat', room: 'dev_old' }, hassWith()),
    ).toEqual({ floor: 'entry_flat', room: 'dev_old' });
  });

  it('says so when ha-form cannot be loaded, and throws nothing', async () => {
    const registry = { get: () => undefined };
    await expect(loadHaForm({ customElements: registry })).resolves.toBe(false);
    const failing = { customElements: registry, loadCardHelpers: () => Promise.reject(new Error('x')) };
    await expect(loadHaForm(failing)).resolves.toBe(false);
    expect(TEXTS.de.form_unavailable).toBeTruthy();
  });

  it('loads ha-form through the editor of an entities card', async () => {
    const defined = new Set();
    const created = [];
    class Entities {
      static async getConfigElement() {
        defined.add('ha-form');
      }
    }
    const win = {
      customElements: { get: (tag) => defined.has(tag) || undefined },
      loadCardHelpers: async () => ({
        createCardElement: (config) => {
          created.push(config);
          return new Entities();
        },
      }),
    };
    await expect(loadHaForm(win)).resolves.toBe(true);
    expect(created).toEqual([{ type: 'entities', entities: [] }]);
  });
});

describe('config, room', () => {
  it('takes a device id as room', () => {
    expect(validateConfig({ floor: 'f', room: 'device_1' }).room).toBe('device_1');
    expect(validateConfig({ floor: 'f', room: '' }).room).toBe('');
    expect(() => validateConfig({ floor: 'f', room: 7 })).toThrow(/room/);
  });
});

describe('one room', () => {
  /**
   * The flat with a place in no room, a door sensor that names both rooms, a
   * sensor without rooms, and two more rooms: a hall that no sensor names,
   * which the engine gives the sensor without rooms, and an attic that no
   * sensor sees. `sensors` of the rooms as websocket.py resolves them.
   */
  function flat() {
    const layout = structuredClone(LAYOUT);
    layout.rooms[0].sensors = ['sensor_door', 'sensor_study'];
    layout.rooms[1].sensors = ['sensor_bedroom', 'sensor_door'];
    layout.rooms.push(
      {
        id: 'room_hall',
        name: 'Hall',
        boxes: [{ x_from: 8, y_from: 0, x_to: 10, y_to: 5 }],
        sensors: ['sensor_any'],
      },
      {
        id: 'room_attic',
        name: 'Attic',
        boxes: [{ x_from: 10, y_from: 0, x_to: 12, y_to: 5 }],
        sensors: [],
      },
    );
    layout.places.push({
      id: 'place_chair',
      name: 'Chair',
      kind: 'chair',
      box: { x_from: 3.8, y_from: 0, x_to: 4.2, y_to: 0.4 },
      room: null,
    });
    layout.sensors.push(
      { id: 'sensor_door', name: 'Door sensor', x: 4, y: 2, heading: 0, rooms: ['room_bedroom', 'room_study'] },
      { id: 'sensor_any', name: 'Any sensor', x: 4, y: 4, heading: 0, rooms: [] },
    );
    return layout;
  }

  it('keeps the room, its places and the sensors of its `sensors`, in the layout order', () => {
    const study = roomLayout(flat(), 'room_study');
    expect(study.rooms.map((r) => r.id)).toEqual(['room_study']);
    expect(study.places.map((p) => p.id)).toEqual(['place_desk']);
    expect(study.sensors.map((s) => s.id)).toEqual(['sensor_study', 'sensor_door']);
    const bedroom = roomLayout(flat(), 'room_bedroom');
    expect(bedroom.places.map((p) => p.id)).toEqual(['place_bed']);
    expect(bedroom.sensors.map((s) => s.id)).toEqual(['sensor_bedroom', 'sensor_door']);
  });

  it('takes a sensor without rooms where the engine lets it see, and none for an unseen room', () => {
    expect(roomLayout(flat(), 'room_hall').sensors.map((s) => s.id)).toEqual(['sensor_any']);
    const attic = roomLayout(flat(), 'room_attic');
    expect(attic.sensors).toEqual([]);
    // Nothing but the room: its boxes and the margin.
    expect(viewBoxFor(attic)).toEqual({ x: 9.5, y: -5.5, width: 3, height: 6 });
  });

  it('lists the sensors of the room only, in the coverage too', () => {
    const layout = flat();
    const coverage = {
      // All of the hall and the attic seen, but only sensor_any sees the hall.
      sensor_any: [...cellsIn(80, 0, 119, 49)],
      sensor_study: [...cellsIn(80, 0, 99, 49)],
    };
    const [hall, attic] = coverageByRoom(layout, layout.rooms.slice(2), coverage, 0.1);
    expect(hall.sensors.map(({ sensor, share }) => [sensor.id, share])).toEqual([['sensor_any', 1]]);
    expect(hall.all).toBe(1);
    // No sensor sees the attic: what was seen in it does not count.
    expect(attic.sensors).toEqual([]);
    expect(attic.all).toBe(0);
  });

  it('drops the floor box and names the plan after the room', () => {
    const study = roomLayout(flat(), 'room_study');
    expect(study.floor).toEqual({ name: 'Study', box: null });
    // Study 0..4 x 0..5, the sensors at (0, 0) and (4, 2), plus the margin.
    expect(viewBoxFor(study)).toEqual({ x: -0.5, y: -5.5, width: 5, height: 6 });
    expect(ariaText(TEXTS.en, study, null, [])).toMatch(/^Plan of Study\. /);
  });

  it('has no layout for a room it does not know', () => {
    expect(roomLayout(flat(), 'room_cellar')).toBeNull();
    expect(roomLayout(null, 'room_study')).toBeNull();
  });

  it('leaves the layout it was given as it was', () => {
    const layout = flat();
    const before = structuredClone(layout);
    roomLayout(layout, 'room_study');
    expect(layout).toEqual(before);
  });

  it('keeps only the cells whose middle lies in the room', () => {
    const study = LAYOUT.rooms[0];
    const heat = roomHeat(HEAT, study);
    // [10, 40] and [30, 20..32, 20] are in the study (x < 4), [60, 15] is not.
    expect(heat.cells.map(([ix, iy]) => [ix, iy])).toEqual([
      [10, 40],
      [30, 20],
      [31, 20],
      [32, 20],
    ]);
    expect(heat.coverage).toEqual({
      sensor_bedroom: [[30, 20, 5]],
      sensor_study: [
        [10, 40, 5],
        [30, 20, 5],
      ],
    });
    // The legend's longest stay is the study's.
    expect(heatSummary(heat.cells).maxStay).toBe(600);
    expect(heat.since).toBe(HEAT.since);
    expect(roomHeat(HEAT_OFF, study)).toBe(HEAT_OFF);
    // A cell on the wall counts where its middle is.
    const edge = roomHeat({ ...HEAT, cells: [[39, 0, 60, 0], [40, 0, 60, 0]] }, study);
    expect(edge.cells).toEqual([[39, 0, 60, 0]]);
  });

  it('gives a room the same coverage as the whole floor, also on its wall', () => {
    // The study ends at x = 4. Block 13 (cells 39 to 41) lies on the wall: 2 s
    // on this side and 3 s beyond it make the 5 s of a seen block.
    const study = LAYOUT.rooms[0];
    const coverage = { s: [[39, 0, 2], [40, 0, 3], [42, 0, 60]] };
    const heat = roomHeat({ ...HEAT, coverage }, study);
    expect(heat.coverage).toEqual({ s: [[39, 0, 2], [40, 0, 3]] });
    const floor = roomCoverage(coverage, 0.1, study, ['s']);
    expect(floor.all).toBeGreaterThan(0);
    expect(roomCoverage(heat.coverage, 0.1, study, ['s'])).toEqual(floor);
  });

  it('finds the room of a device by its silly_walks identifier', () => {
    const hass = {
      devices: {
        dev_study: {
          identifiers: [['other', 'x'], ['silly_walks', 'room_study']],
          config_entries: ['entry_flat'],
        },
        dev_attic: { identifiers: [['silly_walks', 'room_attic']], config_entries: ['entry_top'] },
        dev_other: { identifiers: [['other', 'x']], config_entries: ['entry_flat'] },
      },
    };
    expect(roomOfDevice(hass, 'dev_study', 'entry_flat')).toEqual({ id: 'room_study' });
    expect(roomOfDevice(hass, 'dev_attic', 'entry_flat')).toEqual({ problem: 'room_elsewhere' });
    expect(roomOfDevice(hass, 'dev_other', 'entry_flat')).toEqual({ problem: 'room_gone' });
    expect(roomOfDevice(hass, 'dev_gone', 'entry_flat')).toEqual({ problem: 'room_gone' });
    expect(roomOfDevice({}, 'dev_study', 'entry_flat')).toEqual({ problem: 'room_gone' });
  });
});

describe('room outline', () => {
  const length = (segments) =>
    segments.reduce((sum, [x1, y1, x2, y2]) => sum + Math.hypot(x2 - x1, y2 - y1), 0);

  it('is the four edges of a single box', () => {
    const segments = roomOutline(LAYOUT.rooms[0].boxes);
    expect(segments).toHaveLength(4);
    expect(length(segments)).toBeCloseTo(18);
  });

  it('leaves out where the two boxes of an L-shaped room touch', () => {
    // Bedroom: 4..8 x 0..3 and 4..6 x 3..5.
    const segments = roomOutline(LAYOUT.rooms[1].boxes);
    expect(length(segments)).toBeCloseTo(18);
    const onSeam = segments.filter(
      ([x1, y1, x2, y2]) => y1 === 3 && y2 === 3 && Math.min(x1, x2) < 6 - 1e-9,
    );
    expect(onSeam).toEqual([]);
    expect(segments).toContainEqual([6, 3, 8, 3]);
  });

  it('keeps a shared outer edge and drops edges inside an overlap', () => {
    // Two overlapping boxes with the same left edge: the union is 0..4 x 0..6.
    const boxes = [
      { x_from: 0, y_from: 0, x_to: 4, y_to: 4 },
      { x_from: 0, y_from: 2, x_to: 4, y_to: 6 },
    ];
    const segments = roomOutline(boxes);
    // Neither box's inner edge (y = 2, y = 4) is drawn.
    expect(segments.filter(([, y1, , y2]) => y1 === y2 && (y1 === 2 || y1 === 4))).toEqual([]);
    // Both draw their part of the left edge: together all of 0..6.
    const left = segments.filter(([x1, , x2]) => x1 === 0 && x2 === 0);
    expect(left).toEqual([
      [0, 0, 0, 4],
      [0, 2, 0, 6],
    ]);
  });

  it('copes with reversed boxes and none', () => {
    expect(length(roomOutline([{ x_from: 2, y_from: 2, x_to: 0, y_to: 0 }]))).toBeCloseTo(8);
    expect(roomOutline(undefined)).toEqual([]);
  });

  it('becomes an SVG path with y down', () => {
    expect(outlinePath([[0, 1, 2, 1]])).toBe('M0 -1L2 -1');
  });
});

describe('sensor fan', () => {
  it('is 1.2 m long and 100 degrees wide, around +x', () => {
    expect(FAN_M).toBe(1.2);
    expect(FAN_DEG).toBe(100);
    const half = (50 * Math.PI) / 180;
    const x = Math.round(1.2 * Math.cos(half) * 1e4) / 1e4;
    const y = Math.round(1.2 * Math.sin(half) * 1e4) / 1e4;
    expect(fanPath()).toBe(`M0 0L${x} ${-y}A1.2 1.2 0 0 1 ${x} ${y}Z`);
  });
});

describe('coverage blocks', () => {
  it('joins cells to blocks of 0.3 m, negative ones too', () => {
    const coverage = {
      a: [
        [0, 0, 5],
        [2, 2, 5],
        [3, 0, 5],
        [-1, -1, 5],
        [-3, -3, 5],
        [-4, 0, 5],
      ],
    };
    const { cellM, coverage: blocks } = coverageBlocks(coverage, 0.1);
    expect(cellM).toBeCloseTo(0.3);
    expect(blocks.a).toEqual([
      [0, 0],
      [1, 0],
      [-1, -1],
      [-2, 0],
    ]);
  });

  it('counts a sensor once per block, however many of its cells it saw', () => {
    const coverage = {
      a: [
        [0, 0, 5],
        [1, 1, 5],
      ],
      b: [[2, 2, 5]],
    };
    const { cellM, coverage: blocks } = coverageBlocks(coverage, 0.1);
    const bounds = cellBounds({ x: 0, y: -0.3, width: 0.3, height: 0.3 }, cellM);
    expect(bounds.width).toBe(1);
    expect(bounds.height).toBe(1);
    // Two sensors see the one block: the medium blue.
    expect([...coveragePixels(blocks, bounds).data]).toEqual([...BLUE_RAMP[1], 255]);
  });

  it('keeps cells as they are when they are as large as a block', () => {
    const { cellM, coverage: blocks } = coverageBlocks({ a: [[-1, 5, 5]] }, 0.3);
    expect(cellM).toBeCloseTo(0.3);
    expect(blocks.a).toEqual([[-1, 5]]);
  });

  it('sees a block once the seconds of its cells add up to 5', () => {
    expect(COVERAGE_SEEN_S).toBe(5);
    // A walk through block (0, 0): one second in each of five cells.
    const walk = [
      [0, 0, 1],
      [1, 0, 1],
      [2, 0, 1],
      [2, 1, 1],
      [2, 2, 1],
    ];
    expect(coverageBlocks({ a: walk }, 0.1).coverage.a).toEqual([[0, 0]]);
    expect(coverageBlocks({ a: walk.slice(1) }, 0.1).coverage.a).toEqual([]);
    // 4 s in one cell and 1 s in another of the same block.
    expect(coverageBlocks({ a: [[1, 1, 4], [0, 2, 1]] }, 0.1).coverage.a).toEqual([[0, 0]]);
  });

  it('adds up the seconds per sensor, never across sensors', () => {
    const coverage = { a: [[0, 0, 3]], b: [[1, 1, 2]] };
    expect(coverageBlocks(coverage, 0.1).coverage).toEqual({ a: [], b: [] });
  });

  it('adds up the seconds of a block on negative coordinates', () => {
    // Cells -1 to -3 make block -1; cell -4 is in block -2.
    const coverage = { a: [[-1, -1, 2], [-3, -3, 3], [-4, -1, 4]] };
    expect(coverageBlocks(coverage, 0.1).coverage.a).toEqual([[-1, -1]]);
  });
});

describe('coverage per room', () => {
  const box = (x_from, y_from, x_to, y_to) => ({ x_from, y_from, x_to, y_to });
  const room = (id, ...boxes) => ({ id, name: id, boxes });

  it('gives half of a room seen by a sensor that saw one column of blocks', () => {
    // 6 x 6 cells; the sensor's cell (1, 1) and (1, 4) make blocks (0, 0) and (0, 1).
    const square = room('a', box(0, 0, 0.6, 0.6));
    expect(roomCells(square, 0.1)).toHaveLength(36);
    const result = roomCoverage({ s: [[1, 1, 5], [1, 4, 5]] }, 0.1, square, ['s']);
    expect(result.all).toBe(0.5);
    expect(result.sensors).toEqual({ s: 0.5 });
  });

  it('counts only the cells of an L-shaped room', () => {
    const shape = room('l', box(0, 0, 0.6, 0.3), box(0, 0.3, 0.3, 0.6));
    expect(roomCells(shape, 0.1)).toHaveLength(27);
    // Block (1, 1) lies in the notch of the L: nothing of the room.
    expect(roomCoverage({ s: [[4, 4, 5]] }, 0.1, shape, ['s']).all).toBe(0);
    expect(roomCoverage({ s: [[0, 0, 5]] }, 0.1, shape, ['s']).all).toBeCloseTo(1 / 3);
  });

  it('counts a cell of overlapping boxes once', () => {
    const overlap = room('o', box(0, 0, 0.6, 0.6), box(0.3, 0, 0.9, 0.6));
    expect(roomCells(overlap, 0.1)).toHaveLength(54);
    const result = roomCoverage({ s: [[0, 0, 5], [0, 3, 5]] }, 0.1, overlap, ['s']);
    expect(result.all).toBeCloseTo(1 / 3);
  });

  it('works on negative coordinates', () => {
    const west = room('w', box(-0.6, -0.3, 0, 0));
    expect(roomCells(west, 0.1)).toHaveLength(18);
    expect(roomCoverage({ s: [[-1, -1, 5]] }, 0.1, west, ['s']).all).toBe(0.5);
    expect(roomCoverage({ s: [[-1, -1, 5], [-4, -2, 5]] }, 0.1, west, ['s']).all).toBe(1);
  });

  it('counts a block across the edge of two rooms in both, as the picture draws it', () => {
    const left = room('left', box(0, 0, 0.4, 0.3));
    const right = room('right', box(0.4, 0, 0.9, 0.3));
    // Cell (5, 0) lies in the right room; its block holds cells 3 to 5.
    const coverage = { s: [[5, 0, 5]] };
    expect(roomCoverage(coverage, 0.1, left, ['s']).all).toBe(3 / 12);
    expect(roomCoverage(coverage, 0.1, right, ['s']).all).toBe(6 / 15);
  });

  it('counts a cell seen by several sensors once in all', () => {
    const square = room('a', box(0, 0, 0.6, 0.6));
    const result = roomCoverage(
      { s: [[0, 0, 5]], t: [[0, 0, 5], [4, 4, 5]] },
      0.1,
      square,
      ['s', 't'],
    );
    expect(result.sensors).toEqual({ s: 0.25, t: 0.5 });
    expect(result.all).toBe(0.5);
  });

  it('gives nothing for a sensor it has no cells of, or a room without boxes', () => {
    expect(roomCoverage({}, 0.1, room('a', box(0, 0, 1, 1)), ['s'])).toEqual({
      all: 0,
      sensors: { s: 0 },
    });
    expect(roomCoverage({ s: [[0, 0, 5]] }, 0.1, room('none'), ['s']).all).toBe(0);
  });

  it('agrees with the picture on blocks whose seconds add up', () => {
    const square = room('a', box(0, 0, 0.6, 0.6));
    // Block (0, 0) has 5 s over three cells, block (1, 1) only 4 s.
    const coverage = { s: [[0, 0, 2], [1, 1, 2], [2, 2, 1], [3, 3, 4]] };
    const { coverage: blocks } = coverageBlocks(coverage, 0.1);
    expect(blocks.s).toEqual([[0, 0]]);
    expect(roomCoverage(coverage, 0.1, square, ['s']).all).toBe(0.25);
  });

  it('rounds down to whole per cent, and more than nothing to at least 1', () => {
    expect(coveragePercent(0)).toBe(0);
    expect(coveragePercent(0.004)).toBe(1);
    expect(coveragePercent(0.999)).toBe(99);
    expect(coveragePercent(1)).toBe(100);
    expect(coveragePercent(0.29)).toBe(29);
    expect(coveragePercent(0.72)).toBe(72);
    expect(coveragePercent(999 / 1000)).toBe(99);
  });

  it('lists the sensors in each room’s `sensors`, and only their cells count', () => {
    const rows = coverageByRoom(LAYOUT_COVERAGE, LAYOUT_COVERAGE.rooms, HEAT_COVERAGE.coverage, 0.1);
    const text = rows.map(({ room, all, sensors }) => [
      room.name,
      coveragePercent(all),
      sensors.map(({ sensor, share }) => [sensor.name, coveragePercent(share)]),
    ]);
    expect(text).toEqual([
      [
        'Study',
        48,
        [
          ['Study sensor', 48],
          ['Door sensor', 1],
        ],
      ],
      [
        'Bedroom',
        75,
        [
          ['Bedroom sensor', 75],
          ['Door sensor', 1],
        ],
      ],
    ]);
  });

  it('has no sensor for a room no sensor sees, whatever was seen in it', () => {
    const hall = { ...room('room_hall', box(0, 4.5, 0.9, 4.8)), sensors: [] };
    const [row] = coverageByRoom(LAYOUT_COVERAGE, [hall], HEAT_COVERAGE.coverage, 0.1);
    expect(row.sensors).toEqual([]);
    expect(row.all).toBe(0);
  });

  it('lists a sensor in the room’s `sensors` that has seen nothing yet', () => {
    const hall = { ...room('room_hall', box(8, 0, 10, 5)), sensors: ['sensor_hall'] };
    const [row] = coverageByRoom(LAYOUT_COVERAGE, [hall], HEAT_COVERAGE.coverage, 0.1);
    expect(row.sensors.map(({ sensor, share }) => [sensor.id, share])).toEqual([['sensor_hall', 0]]);
  });
});

/** The pixel of a cell, as [r, g, b, a]. */
function pixel(pixels, bounds, ix, iy) {
  const offset = ((bounds.iy - iy) * bounds.width + (ix - bounds.ix)) * 4;
  return [...pixels.data.slice(offset, offset + 4)];
}

describe('cell bounds', () => {
  it('covers the viewBox, one cell per pixel, the top row first', () => {
    const bounds = cellBounds(viewBoxFor(LAYOUT), 0.1);
    expect(bounds).toEqual({ ix: 0, iy: 49, width: 80, height: 50, cellM: 0.1 });
    const rect = boundsRect(bounds);
    expect(rect.x).toBeCloseTo(0);
    expect(rect.y).toBeCloseTo(-5);
    expect(rect.width).toBeCloseTo(8);
    expect(rect.height).toBeCloseTo(5);
  });

  it('takes in cells cut by the edge, negative ones too', () => {
    const view = { x: -0.25, y: -1.05, width: 0.5, height: 1 };
    const bounds = cellBounds(view, 0.1);
    // x from -0.25 to 0.25: cells -3 to 2; y from 0.05 to 1.05: cells 0 to 10.
    expect(bounds).toEqual({ ix: -3, iy: 10, width: 6, height: 11, cellM: 0.1 });
  });

  it('has at least one pixel', () => {
    const bounds = cellBounds({ x: 1, y: -1, width: 0, height: 0 }, 0.1);
    expect(bounds.width).toBe(1);
    expect(bounds.height).toBe(1);
  });
});

describe('heat map pixels', () => {
  const bounds = cellBounds(viewBoxFor(LAYOUT), HEAT.cell_m);

  it('has one RGBA pixel per cell', () => {
    const pixels = heatMapPixels(HEAT.cells, bounds);
    expect(pixels.width).toBe(80);
    expect(pixels.height).toBe(50);
    expect(pixels.data).toHaveLength(80 * 50 * 4);
  });

  it('draws staying on a log scale from 5 s to the longest stay', () => {
    const row = { ix: 0, iy: 0, width: 3, height: 1, cellM: 0.1 };
    const cells = [
      [0, 0, 5, 0],
      [1, 0, 50, 0],
      [2, 0, 500, 0],
    ];
    const pixels = heatMapPixels(cells, row);
    expect(pixel(pixels, row, 0, 0)).toEqual([...BLUE_RAMP[0], 255]);
    expect(pixel(pixels, row, 1, 0)).toEqual([...BLUE_RAMP[1], 255]);
    expect(pixel(pixels, row, 2, 0)).toEqual([...BLUE_RAMP[2], 255]);
  });

  it('places the longest stay at the dark end and a shorter one between', () => {
    const pixels = heatMapPixels(HEAT.cells, bounds);
    expect(pixel(pixels, bounds, 60, 15)).toEqual([...BLUE_RAMP[2], 255]);
    const t = Math.log(600 / 5) / Math.log(10800 / 5);
    expect(pixel(pixels, bounds, 10, 40)).toEqual([...blueAt(t), 255]);
  });

  it('leaves a cell below 5 s empty', () => {
    const pixels = heatMapPixels(HEAT.cells, bounds);
    expect(pixel(pixels, bounds, 32, 20)).toEqual([0, 0, 0, 0]);
    expect(pixel(pixels, bounds, 0, 0)).toEqual([0, 0, 0, 0]);
  });

  it('draws walking in orange, opaque from the 95th percentile on', () => {
    // Walks 1, 2 and 4: the 95th percentile is 4.
    const pixels = heatMapPixels(HEAT.cells, bounds);
    expect(pixel(pixels, bounds, 30, 20)).toEqual([...ORANGE, 255]);
    expect(pixel(pixels, bounds, 31, 20)).toEqual([...ORANGE, 128]);
  });

  it('lets staying win over walking from 60 s on', () => {
    const pixels = heatMapPixels(HEAT.cells, bounds);
    // 30 s and two walks: walking. Three hours and one walk: staying.
    expect(pixel(pixels, bounds, 31, 20).slice(0, 3)).toEqual(ORANGE);
    expect(pixel(pixels, bounds, 60, 15).slice(0, 3)).toEqual(BLUE_RAMP[2]);
  });

  it('switches the two layers', () => {
    const walkOnly = heatMapPixels(HEAT.cells, bounds, { stay: false, walk: true });
    expect(pixel(walkOnly, bounds, 60, 15)).toEqual([...ORANGE, 64]);
    expect(pixel(walkOnly, bounds, 10, 40)).toEqual([0, 0, 0, 0]);
    const stayOnly = heatMapPixels(HEAT.cells, bounds, { stay: true, walk: false });
    expect(pixel(stayOnly, bounds, 31, 20)[3]).toBe(255);
    expect(pixel(stayOnly, bounds, 31, 20).slice(0, 3)).not.toEqual(ORANGE);
    expect(pixel(stayOnly, bounds, 30, 20)).toEqual([0, 0, 0, 0]);
  });

  it('drops cells outside the bounds', () => {
    const small = { ix: 0, iy: 0, width: 1, height: 1, cellM: 0.1 };
    const pixels = heatMapPixels([[5, 5, 100, 0], [-1, 0, 100, 0]], small);
    expect([...pixels.data]).toEqual([0, 0, 0, 0]);
  });

  it('copes with nothing', () => {
    const pixels = heatMapPixels([], bounds);
    expect(pixels.data.every((v) => v === 0)).toBe(true);
    expect(heatMapPixels(undefined, bounds).width).toBe(80);
  });

  it('takes the nearest-rank percentile', () => {
    expect(percentile([], 0.95)).toBe(0);
    expect(percentile([3], 0.95)).toBe(3);
    expect(percentile([...Array(100).keys()].map((i) => i + 1), 0.95)).toBe(95);
  });
});

describe('coverage pixels', () => {
  const bounds = cellBounds(viewBoxFor(LAYOUT), HEAT.cell_m);

  it('is light where one sensor sees, medium for two, dark from three on', () => {
    const coverage = { ...HEAT.coverage, sensor_hall: [[30, 20]], sensor_attic: [[30, 20]] };
    const pixels = coveragePixels(HEAT.coverage, bounds);
    expect(pixel(pixels, bounds, 10, 40)).toEqual([...BLUE_RAMP[0], 255]);
    expect(pixel(pixels, bounds, 30, 20)).toEqual([...BLUE_RAMP[1], 255]);
    expect(pixel(pixels, bounds, 0, 0)).toEqual([0, 0, 0, 0]);
    const more = coveragePixels(coverage, bounds);
    expect(pixel(more, bounds, 30, 20)).toEqual([...BLUE_RAMP[2], 255]);
  });

  it('shows only the cells of one sensor', () => {
    const pixels = coveragePixels(HEAT.coverage, bounds, 'sensor_study');
    expect(pixel(pixels, bounds, 10, 40)).toEqual([...BLUE_RAMP[1], 255]);
    expect(pixel(pixels, bounds, 30, 20)).toEqual([...BLUE_RAMP[1], 255]);
    expect(pixel(pixels, bounds, 60, 15)).toEqual([0, 0, 0, 0]);
  });

  it('turns the steps round on a dark theme: more is lighter', () => {
    const ramp = blueRamp(true);
    expect(ramp).toBe(BLUE_RAMP_DARK);
    expect(blueRamp(false)).toBe(BLUE_RAMP);
    const coverage = { ...HEAT.coverage, sensor_hall: [[30, 20]], sensor_attic: [[30, 20]] };
    const pixels = coveragePixels(coverage, bounds, null, ramp);
    expect(pixel(pixels, bounds, 10, 40)).toEqual([...BLUE_RAMP_DARK[0], 255]);
    expect(pixel(pixels, bounds, 30, 20)).toEqual([...BLUE_RAMP_DARK[2], 255]);
    const one = coveragePixels(HEAT.coverage, bounds, 'sensor_study', ramp);
    expect(pixel(one, bounds, 10, 40)).toEqual([...BLUE_RAMP_DARK[1], 255]);
  });
});

describe('dark theme', () => {
  // Relative luminance and contrast ratio of WCAG 2.x.
  const luminance = (c) => {
    const [r, g, b] = c.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  it('goes from dark to light, each step apart from the one before', () => {
    const lum = BLUE_RAMP_DARK.map(luminance);
    expect(lum[0]).toBeLessThan(lum[1]);
    expect(lum[1]).toBeLessThan(lum[2]);
    // About 2 : 1 from one step to the next (issue #114).
    expect(contrast(BLUE_RAMP_DARK[0], BLUE_RAMP_DARK[1])).toBeGreaterThan(1.8);
    expect(contrast(BLUE_RAMP_DARK[1], BLUE_RAMP_DARK[2])).toBeGreaterThan(1.8);
  });

  it('reads the theme from hass, light when it does not say', () => {
    expect(isDarkTheme({ themes: { darkMode: true } })).toBe(true);
    expect(isDarkTheme({ themes: { darkMode: false } })).toBe(false);
    expect(isDarkTheme({ themes: {} })).toBe(false);
    expect(isDarkTheme({})).toBe(false);
    expect(isDarkTheme(null)).toBe(false);
  });

  it('draws the stay on the ramp of the theme', () => {
    const row = { ix: 0, iy: 0, width: 2, height: 1, cellM: 0.1 };
    const pixels = heatMapPixels([[0, 0, 5, 0], [1, 0, 500, 0]], row, undefined, BLUE_RAMP_DARK);
    expect(pixel(pixels, row, 0, 0)).toEqual([...BLUE_RAMP_DARK[0], 255]);
    expect(pixel(pixels, row, 1, 0)).toEqual([...BLUE_RAMP_DARK[2], 255]);
    expect(blueAt(1, BLUE_RAMP_DARK)).toEqual(BLUE_RAMP_DARK[2]);
    expect(rampGradient(BLUE_RAMP_DARK)).toBe(
      'linear-gradient(to right, rgb(30, 80, 145), rgb(66, 140, 226), rgb(202, 221, 245))',
    );
  });
});

describe('heat map texts', () => {
  it('says a duration in the largest unit that fits', () => {
    const t = TEXTS.en;
    expect(durationText(t, 5)).toBe('5 s');
    expect(durationText(t, 59.4)).toBe('59 s');
    expect(durationText(t, 59.6)).toBe('1 min');
    expect(durationText(t, 600)).toBe('10 min');
    expect(durationText(t, 3569)).toBe('59 min');
    expect(durationText(t, 3570)).toBe('1 h');
    expect(durationText(t, 10800)).toBe('3 h');
    expect(durationText(t, 2 * 86400)).toBe('2 d');
    expect(durationText(TEXTS.de, 2 * 86400)).toBe('2 T');
  });

  it("says since when, in the user's locale", () => {
    expect(sinceText(TEXTS.en, '2027-01-02', 'en-GB')).toBe('since 2 January 2027');
    expect(sinceText(TEXTS.de, '2027-01-02', 'de')).toBe('seit 2. Januar 2027');
    expect(sinceText(TEXTS.en, '2027-01-02', 'not a locale!')).toBe('since January 2, 2027');
    expect(sinceText(TEXTS.en, null, 'en')).toBe('');
    expect(sinceText(TEXTS.en, '2 Jan', 'en')).toBe('');
  });

  it('says a sensor was moved only for an exact true, with the date when there is one', () => {
    const heat = { since: '2027-01-02', moved: true };
    expect(movedText(TEXTS.en, heat, 'en-GB')).toMatch(/^A sensor was moved since 2 January 2027\. /);
    expect(movedText(TEXTS.de, heat, 'de')).toMatch(/^Seit 2\. Januar 2027 wurde ein Sensor /);
    expect(movedText(TEXTS.en, { moved: true }, 'en')).toBe(TEXTS.en.moved);
    expect(movedText(TEXTS.de, { since: 'x', moved: true }, 'de')).toBe(TEXTS.de.moved);
    for (const value of [false, undefined, 'true', 1]) {
      expect(movedText(TEXTS.en, { since: '2027-01-02', moved: value }, 'en')).toBe('');
    }
    expect(movedText(TEXTS.en, null, 'en')).toBe('');
  });

  it('names the button as its translation does', () => {
    const name = (language) =>
      JSON.parse(read(`custom_components/silly_walks/translations/${language}.json`)).entity
        .button.delete_heat_map.name;
    expect(TEXTS.de.moved).toContain(`«${name('de')}»`);
    expect(TEXTS.de.moved_since).toContain(`«${name('de')}»`);
    expect(TEXTS.en.moved).toContain(`button ${name('en')} starts`);
    expect(TEXTS.en.moved_since).toContain(`button ${name('en')} starts`);
  });

  it('names the longest stay by its place, not by coordinates', () => {
    expect(heatAriaText(TEXTS.en, LAYOUT, HEAT)).toBe('Plan of Flat. Longest stay: Bed, 3 h.');
    expect(heatAriaText(TEXTS.de, LAYOUT, HEAT)).toBe(
      'Plan von Flat. Längster Aufenthalt: Bed, 3 h.',
    );
  });

  it('names the room when the longest stay is in no place, and says when it is in neither', () => {
    const inRoom = { ...HEAT, cells: [[35, 45, 120, 0]] };
    expect(heatAriaText(TEXTS.en, LAYOUT, inRoom)).toBe('Plan of Flat. Longest stay: Study, 2 min.');
    const outside = { ...HEAT, cells: [[-10, -10, 120, 0]] };
    expect(heatAriaText(TEXTS.en, LAYOUT, outside)).toBe(
      'Plan of Flat. Longest stay outside every place: 2 min.',
    );
  });

  it('says when nothing was collected', () => {
    expect(heatAriaText(TEXTS.en, LAYOUT, HEAT_EMPTY)).toBe(
      'Plan of Flat. Nothing has been collected yet.',
    );
  });

  it('names the sensors of the coverage', () => {
    expect(coverageAriaText(TEXTS.en, LAYOUT)).toBe(
      'Plan of Flat. Seen by: Study sensor, Bedroom sensor.',
    );
    expect(coverageAriaText(TEXTS.en, LAYOUT, 'sensor_bedroom')).toBe(
      'Plan of Flat. Seen by: Bedroom sensor.',
    );
  });

  it('knows when a view has nothing to draw', () => {
    expect(heatIsEmpty(HEAT, 'heat_map')).toBe(false);
    expect(heatIsEmpty(HEAT, 'coverage')).toBe(false);
    expect(heatIsEmpty(HEAT_EMPTY, 'heat_map')).toBe(true);
    expect(heatIsEmpty(HEAT_EMPTY, 'coverage')).toBe(true);
    expect(heatIsEmpty(HEAT_OFF, 'heat_map')).toBe(true);
    expect(heatIsEmpty({ ...HEAT, coverage: { s: [] } }, 'coverage')).toBe(true);
    // Single seconds that make no block: nothing collected yet in this view.
    const sparse = { ...HEAT, coverage: { s: [[0, 0, 1], [10, 10, 4]] } };
    expect(heatIsEmpty(sparse, 'coverage')).toBe(true);
    expect(heatIsEmpty({ ...HEAT, coverage: { s: [[0, 0, 4], [1, 1, 1]] } }, 'coverage')).toBe(
      false,
    );
  });

  it('counts a stay under 5 s with no walk as nothing, and a walk as collected', () => {
    const row = { ix: 30, iy: 20, width: 2, height: 1, cellM: 0.1 };
    const flicker = { ...HEAT_EMPTY, cells: [[30, 20, 4, 0], [31, 20, 0, 0]] };
    expect(heatIsEmpty(flicker, 'heat_map')).toBe(true);
    expect(heatIsEmpty(null, 'heat_map')).toBe(true);
    expect(heatMapPixels(flicker.cells, row).data.every((v) => v === 0)).toBe(true);
    expect(heatAriaText(TEXTS.en, LAYOUT, flicker)).toBe(
      'Plan of Flat. Nothing has been collected yet.',
    );
    expect(heatAriaText(TEXTS.de, LAYOUT, flicker)).toBe(
      'Plan von Flat. Es wurde noch nichts gesammelt.',
    );
    expect(heatAriaText(TEXTS.en, LAYOUT, null)).toBe(
      'Plan of Flat. Nothing has been collected yet.',
    );
    expect(heatAriaText(TEXTS.en, LAYOUT, HEAT_OFF)).toBe(
      'Plan of Flat. Nothing has been collected yet.',
    );

    // 5 s is the first stay the picture draws.
    const stayed = { ...HEAT_EMPTY, cells: [[10, 40, 5, 0]] };
    expect(heatIsEmpty(stayed, 'heat_map')).toBe(false);
    expect(heatAriaText(TEXTS.en, LAYOUT, stayed)).toBe('Plan of Flat. Longest stay: Desk, 5 s.');

    const walked = { ...HEAT_EMPTY, cells: [[30, 20, 4, 0], [31, 20, 1, 2]] };
    expect(heatIsEmpty(walked, 'heat_map')).toBe(false);
    const pixels = heatMapPixels(walked.cells, row);
    expect(pixel(pixels, row, 30, 20)).toEqual([0, 0, 0, 0]);
    expect(pixel(pixels, row, 31, 20)[3]).toBeGreaterThan(0);
    for (const texts of Object.values(TEXTS)) {
      expect(texts.aria_walked).toBeTruthy();
      const spoken = heatAriaText(texts, LAYOUT, walked);
      expect(spoken).toContain(texts.aria_walked);
      expect(spoken).not.toContain(texts.heat_empty);
    }
    expect(heatAriaText(TEXTS.en, LAYOUT, walked)).toBe(
      'Plan of Flat. Walked through, no long stay.',
    );
    expect(heatAriaText(TEXTS.de, LAYOUT, walked)).toBe(
      'Plan von Flat. Durchgegangen, kein langer Aufenthalt.',
    );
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

  it('makes text 12 px high at 360 px without a scale', () => {
    const view = viewBoxFor(LAYOUT);
    expect(FONT_PX).toBe(12);
    expect(fontSizeFor(view) * (360 / view.width)).toBeCloseTo(12, 9);
  });

  it('makes text 12 px high at any scale', () => {
    const view = viewBoxFor(LAYOUT);
    for (const scale of [20, 45, 90, 196]) {
      expect(fontSizeFor(view, scale) * scale).toBeCloseTo(12, 9);
    }
    // Twice the pixels per metre, half the metres.
    expect(fontSizeFor(view, 90)).toBeCloseTo(fontSizeFor(view, 45) / 2, 9);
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
    expect(text).toBe(
      'Plan of Flat. 1 person seen. Occupied rooms: Study, Bedroom. Occupied: Desk, Bed.',
    );
  });

  it('says when nobody is seen and nothing is occupied', () => {
    expect(ariaText(TEXTS.en, LAYOUT, stateWith([]), [])).toBe(
      'Plan of Flat. Nobody seen. No room occupied. No place occupied.',
    );
  });

  it('says nothing of rooms on a floor without rooms', () => {
    const bare = { ...LAYOUT, rooms: [] };
    expect(ariaText(TEXTS.en, bare, { ...STATE, rooms: {} }, [])).toBe(
      'Plan of Flat. Nobody seen. Occupied: Desk, Bed.',
    );
  });

  it('names the unknown rooms before the places, in German too', () => {
    expect(ariaText(TEXTS.de, LAYOUT, STATE_UNKNOWN, [])).toBe(
      'Plan von Flat. Niemand gesehen. Kein Raum belegt. Unbekannte Räume: Bedroom. ' +
        'Kein Ort belegt. Unbekannt: Bed. Ob jemand auf dem Stockwerk ist, ist unbekannt.',
    );
    const state = { ...STATE, rooms: { ...STATE.rooms, room_study: { count: null, occupied: null } } };
    expect(ariaText(TEXTS.en, LAYOUT, state, [])).toBe(
      'Plan of Flat. Nobody seen. Occupied rooms: Bedroom. Unknown rooms: Study. ' +
        'Occupied: Desk, Bed.',
    );
  });

  it('counts several people, in German too', () => {
    const people = [
      { id: '1', x: 1, y: 1 },
      { id: '2', x: 2, y: 2 },
    ];
    expect(ariaText(TEXTS.de, LAYOUT, stateWith(people), people)).toBe(
      'Plan von Flat. 2 Personen gesehen. Belegte Räume: Study. Kein Ort belegt.',
    );
  });

  it('names unknown places and an unknown floor', () => {
    expect(ariaText(TEXTS.en, LAYOUT, STATE_UNKNOWN, [])).toBe(
      'Plan of Flat. Nobody seen. No room occupied. Unknown rooms: Bedroom. ' +
        'No place occupied. Unknown: Bed. ' +
        'Whether somebody is on the floor is unknown.',
    );
    expect(ariaText(TEXTS.de, LAYOUT, STATE_UNKNOWN, [])).toContain('Unbekannt: Bed.');
  });
});

describe('unknown', () => {
  it('is a place or floor whose occupied is null, not one without a state', () => {
    expect(isUnknown(STATE_UNKNOWN, 'place_bed')).toBe(true);
    expect(isUnknown(STATE_UNKNOWN, 'place_desk')).toBe(false);
    expect(isUnknown(null, 'place_bed')).toBe(false);
    expect(isUnknown(STATE, 'place_missing')).toBe(false);
    expect(floorUnknown(STATE_UNKNOWN)).toBe(true);
    expect(floorUnknown(STATE)).toBe(false);
    expect(floorUnknown(null)).toBe(false);
  });

  it('is a room whose occupied is null, not one of a state without rooms', () => {
    expect(isRoomUnknown(STATE_UNKNOWN, 'room_bedroom')).toBe(true);
    expect(isRoomUnknown(STATE_UNKNOWN, 'room_study')).toBe(false);
    expect(isRoomUnknown({ type: 'state', places: {} }, 'room_bedroom')).toBe(false);
    expect(isRoomUnknown(null, 'room_bedroom')).toBe(false);
    expect(isRoomOccupied(STATE, 'room_study')).toBe(true);
    expect(isRoomOccupied(STATE_UNKNOWN, 'room_bedroom')).toBe(false);
    expect(isRoomOccupied(null, 'room_study')).toBe(false);
  });
});

describe('room fill', () => {
  it('is one path of boxes, all drawn the same way round', () => {
    const bedroom = LAYOUT.rooms[1].boxes;
    expect(boxesPath(bedroom)).toBe('M4 -3h4v3h-4ZM4 -5h2v2h-2Z');
    expect(boxesPath([])).toBe('');
    expect(boxesPath(undefined)).toBe('');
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

  it('keeps the last room of a person missing for a moment, and takes the next one', () => {
    let known = trackPeople(new Map(), [{ id: 7, x: 1, y: 1, room: 'room_study' }], 0);
    known = trackPeople(known, [], 1000);
    expect(known.get('7')).toMatchObject({ room: 'room_study', missing: true });
    known = trackPeople(known, [{ id: 7, x: 5, y: 1, room: 'room_bedroom' }], 2000);
    expect(known.get('7').room).toBe('room_bedroom');
    known = trackPeople(known, [{ id: 7, x: 9, y: 1, room: null }], 3000);
    expect(known.get('7').room).toBeNull();
  });

  it('holds for HOLD_MS, which is 3 s', () => {
    expect(HOLD_MS).toBe(3000);
  });

  it('does not keep anybody who was never seen', () => {
    expect(trackPeople(new Map(), [], 0).size).toBe(0);
    expect(trackPeople(undefined, undefined, 0).size).toBe(0);
  });
});

describe('names on the plan', () => {
  const EPS = 1e-6;
  const box = (x0, y0, x1, y1) => ({ x_from: x0, y_from: y0, x_to: x1, y_to: y1 });
  const room = (id, name, boxes) => ({ id, name, boxes });
  const place = (id, name, b) => ({ id, name, box: b });
  const round = (value) => Math.round(value * 1e4) / 1e4;
  // A floor of 8 x 6 m: at 360 px one metre is 45 px, a place of 1 x 1 m is small.
  const plan = (rooms, places, sensors = []) => ({
    floor: { name: 'Home', box: box(0, 0, 8, 6) },
    rooms,
    places,
    sensors,
  });
  const touch = (a, b) =>
    a.x < b.x + b.width - EPS &&
    b.x < a.x + a.width - EPS &&
    a.y < b.y + b.height - EPS &&
    b.y < a.y + a.height - EPS;
  const within = (outer, inner) =>
    inner.x >= outer.x - EPS &&
    inner.y >= outer.y - EPS &&
    inner.x + inner.width <= outer.x + outer.width + EPS &&
    inner.y + inner.height <= outer.y + outer.height + EPS;
  const onCircle = (r, c) =>
    Math.hypot(
      Math.max(r.x - c.x, 0, c.x - (r.x + r.width)),
      Math.max(r.y - c.y, 0, c.y - (r.y + r.height)),
    ) < c.r;

  /** The names of a layout drawn on a plan `px` wide. */
  function layOut(layout, px = 360) {
    const view = viewBoxFor(layout);
    const scale = px / view.width;
    const size = fontSizeFor(view, scale);
    return { view, size, scale, ...labelLayout(layout, view, size) };
  }

  // Half the outer wall (5 px) lies inside the room, with the outline of a text.
  const WALL_PX = 2.5;

  /** Every rule of issue #112 that holds whatever the layout, and clear of the walls. */
  function expectReadable(layout, px = 360) {
    const result = layOut(layout, px);
    const { view, size, scale, rooms, places } = result;
    const all = [...rooms.values(), ...places.values()];
    for (const spot of all) expect(within(view, spot.box), spot.text).toBe(true);
    for (let i = 0; i < all.length; i += 1) {
      for (let j = i + 1; j < all.length; j += 1) {
        expect(touch(all[i].box, all[j].box), `${all[i].text} / ${all[j].text}`).toBe(false);
      }
    }
    for (const p of layout.places) {
      const spot = places.get(p.id);
      const rect = boxToSvg(p.box);
      const middle = {
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2,
        r: heldRadius(rect, size),
      };
      expect(onCircle(spot.box, middle), p.name).toBe(false);
      for (const other of layout.places) {
        if (other !== p) expect(touch(spot.box, boxToSvg(other.box)), p.name).toBe(false);
      }
    }
    for (const r of layout.rooms) {
      const spot = rooms.get(r.id);
      if (spot.where === 'fallback') continue;
      expect(r.boxes.some((b) => within(boxToSvg(b), spot.box)), r.name).toBe(true);
      for (const p of layout.places) expect(touch(spot.box, boxToSvg(p.box)), r.name).toBe(false);
      // The box it lies in, shrunk by the wall on every side, still holds it.
      const wall = WALL_PX / scale;
      const clear = r.boxes.map(boxToSvg).map((b) => ({
        x: b.x + wall,
        y: b.y + wall,
        width: b.width - 2 * wall,
        height: b.height - 2 * wall,
      }));
      expect(clear.some((b) => within(b, spot.box)), `${r.name} on the wall`).toBe(true);
    }
    return result;
  }

  it('holds the rules on plans 262, 360 and 1170 px wide', () => {
    const layouts = [
      plan(
        [room('study', 'Study', [box(0, 0, 4, 3)]), room('hall', 'Hall', [box(4, 0, 8, 3)])],
        [place('desk', 'Desk', box(0, 2, 1.5, 3))],
        [{ id: 's', name: 'Sensor', x: 4, y: 0, heading: 90 }],
      ),
      plan(
        [room('bedroom', 'Bedroom', [box(0, 0, 4, 2), box(0, 2, 2, 5)])],
        [place('wardrobe', 'Wardrobe', box(0, 4, 1.5, 5)), place('bed', 'Bed', box(2, 0, 4, 2))],
      ),
      plan(
        [room('living', 'Living room', [box(0, 0, 8, 6)])],
        [
          place('left', 'Armchair left', box(2, 2, 3, 3)),
          place('right', 'Armchair right', box(3, 2, 4, 3)),
          place('table', 'Dining table', box(5, 1, 7.5, 3.5)),
          place('shelf', 'Shelf by the window', box(7, 5, 8, 6)),
        ],
        [{ id: 's', name: 'Sensor', x: 0, y: 6, heading: 315 }],
      ),
    ];
    for (const layout of layouts) {
      for (const px of [262, 360, 1170]) expectReadable(layout, px);
    }
  });

  it('keeps a room name clear of the wall', () => {
    const layout = plan(
      [room('study', 'Study', [box(0, 0, 8, 6)])],
      [place('table', 'Dining table', box(2, 1, 5, 3.5))],
    );
    for (const px of [262, 360, 1170]) {
      const { rooms, size } = expectReadable(layout, px);
      const study = rooms.get('study');
      // Top left: 0.6 font sizes from the side, the baseline 1.4 below the top.
      expect(study.x).toBe(round(size * 0.6));
      expect(study.y).toBe(round(-6 + size * 1.4));
      // The wall (at most 2.5 px inside) and the text's box do not touch.
      expect(study.box.x * (px / 8)).toBeGreaterThan(WALL_PX);
      expect((study.box.y + 6) * (px / 8)).toBeGreaterThan(WALL_PX);
    }
  });

  it('measures a room name bold, a little wider', () => {
    expect(estimateWidth('Study', 1, true)).toBeCloseTo(estimateWidth('Study', 1) * 1.06, 9);
    const seen = [];
    const layout = plan([room('study', 'Study', [box(0, 0, 8, 6)])], [place('desk', 'Desk', box(2, 1, 5, 3.5))]);
    const view = viewBoxFor(layout);
    labelLayout(layout, view, fontSizeFor(view), (text, bold) => {
      seen.push([text, Boolean(bold)]);
      return text.length * 0.1;
    });
    expect(seen).toContainEqual(['Study', true]);
    expect(seen).toContainEqual(['Desk', false]);
    expect(seen).not.toContainEqual(['Study', false]);
  });

  it('keeps names of 4, 10 and 24 letters on places of 1 x 1 m clear of everything', () => {
    const layout = plan(
      [room('living', 'Living room', [box(0, 0, 8, 6)])],
      [
        place('sofa', 'Sofa', box(1, 1, 2, 2)),
        place('board', 'Sideboards', box(3.5, 1, 4.5, 2)),
        place('nook', 'Reading nook by the door', box(6, 1, 7, 2)),
        place('chair', 'Sofa', box(1, 3.5, 2, 4.5)),
        place('shelf', 'Sideboards', box(3.5, 3.5, 4.5, 4.5)),
        place('lamp', 'Reading nook by the door', box(6, 3.5, 7, 4.5)),
      ],
      [
        { id: 's1', name: 'Sensor', x: 0, y: 0, heading: 45 },
        { id: 's2', name: 'Sensor', x: 8, y: 6, heading: 225 },
      ],
    );
    const { places } = expectReadable(layout);
    // Too small for a name inside: the dot and the circle would cover it.
    for (const spot of places.values()) expect(spot.where).not.toBe('inside');
    expect(places.get('nook').text).toBe('Reading nook by the door');
  });

  it('moves a room name away from a place in its top left corner, complete', () => {
    const layout = plan(
      [room('study', 'Study', [box(0, 0, 4, 3)]), room('hall', 'Hall', [box(4, 0, 8, 3)])],
      [place('desk', 'Desk', box(0, 2, 1.5, 3))],
    );
    const { rooms, size } = expectReadable(layout);
    const study = rooms.get('study');
    expect(study.text).toBe('Study');
    expect(study.where).toBe('corner');
    // Not at the top left of the room, where the desk is.
    expect(study.x === round(size * 0.4) && study.y === round(-3 + size * 1.2)).toBe(false);
  });

  it('keeps names apart when a place covers a whole small room', () => {
    const layout = plan(
      [room('hall', 'Hall', [box(0, 0, 3, 6)]), room('wc', 'Washroom', [box(3, 2, 4.5, 3.5)])],
      [place('toilet', 'Toilet', box(3, 2, 4.5, 3.5))],
    );
    const { rooms } = expectReadable(layout);
    expect(rooms.get('wc').where).toBe('fallback');
  });

  it('keeps the names of two places side by side apart', () => {
    const layout = plan(
      [room('living', 'Living room', [box(0, 0, 8, 6)])],
      [
        place('left', 'Armchair left', box(2, 2, 3, 3)),
        place('right', 'Armchair right', box(3, 2, 4, 3)),
      ],
    );
    const { places } = expectReadable(layout);
    expect(places.get('left').text).toBe('Armchair left');
    expect(places.get('right').text).toBe('Armchair right');
  });

  it('keeps the name of a place at the edge of the plan within the plan', () => {
    const layout = plan(
      [room('living', 'Living room', [box(0, 0, 8, 6)])],
      [
        place('shelf', 'Shelf by the window', box(7, 5, 8, 6)),
        place('chest', 'Chest of drawers', box(7, 0, 8, 1)),
      ],
    );
    const { places } = expectReadable(layout);
    expect(places.get('shelf').where).toBe('below');
    expect(places.get('chest').where).toBe('above');
    expect(places.get('shelf').text).toBe('Shelf by the window');
  });

  it('keeps the name of an L-shaped room within the room', () => {
    const layout = plan(
      [room('bedroom', 'Bedroom', [box(0, 0, 4, 2), box(0, 2, 2, 5)])],
      [place('wardrobe', 'Wardrobe', box(0, 4, 1.5, 5))],
    );
    const { rooms } = expectReadable(layout);
    expect(rooms.get('bedroom').text).toBe('Bedroom');
    expect(rooms.get('bedroom').where).toBe('corner');
  });

  it('keeps the name of a big place where it always was, with room for a count', () => {
    const layout = plan(
      [room('living', 'Living room', [box(0, 0, 8, 6)])],
      [place('table', 'Dining table', box(2, 1, 5, 3.5))],
    );
    const { places, size } = expectReadable(layout);
    const table = places.get('table');
    expect(table.where).toBe('inside');
    expect(table.text).toBe('Dining table');
    expect(table.x).toBe(round(2 + size * 0.4));
    expect(table.y).toBe(round(-3.5 + size * 1.2));
    // A "?" or a count after the name stays in the box.
    const end = table.x + estimateWidth(table.text, size) + size * 0.4 + estimateWidth('?', size);
    expect(end).toBeLessThanOrEqual(table.box.x + table.box.width);
    expect(table.box.x + table.box.width).toBeLessThanOrEqual(5 + EPS);
  });

  it('moves a name to the left of its box before it cuts it', () => {
    const layout = {
      floor: { name: 'Loft', box: box(0, 0, 8, 6) },
      rooms: [],
      places: [place('chair', 'Reading chair', box(4, 3, 5, 4)), place('bed', 'Bed', box(5.2, 1, 7.5, 5))],
      sensors: [],
    };
    const { places } = expectReadable(layout);
    expect(places.get('chair').text).toBe('Reading chair');
    expect(places.get('chair').x).toBeLessThan(4);
  });

  it('cuts a name that is too long with "…", never below three letters', () => {
    expect(nameCuts('Bed')).toEqual(['Bed']);
    // "…" is as wide as the one letter it would stand for.
    expect(nameCuts('Sofa')).toEqual(['Sofa']);
    expect(nameCuts('Study')).toEqual(['Study', 'Stu…']);
    expect(nameCuts('ab cd')).toEqual(['ab cd']);
    const name = 'A very long name for a place that no small plan can ever show';
    const layout = {
      floor: { name: 'Box room', box: box(0, 0, 2, 1.5) },
      rooms: [],
      places: [place('p', name, box(0.5, 0.5, 1, 1))],
      sensors: [],
    };
    const { places } = expectReadable(layout);
    const spot = places.get('p');
    expect(spot.text.endsWith('…')).toBe(true);
    expect(Array.from(spot.text).length).toBeGreaterThanOrEqual(4);
    expect(name.startsWith(spot.text.slice(0, -1))).toBe(true);
  });

  it('measures with the given function', () => {
    const layout = plan(
      [room('living', 'Living room', [box(0, 0, 8, 6)])],
      [place('sofa', 'Sofa', box(1, 1, 2.5, 2))],
    );
    const view = viewBoxFor(layout);
    const size = fontSizeFor(view);
    expect(labelLayout(layout, view, size).places.get('sofa').where).not.toBe('inside');
    // Far narrower letters: the name fits inside the box.
    const narrow = labelLayout(layout, view, size, (text) => text.length * size * 0.05);
    expect(narrow.places.get('sofa').where).toBe('inside');
  });
});
