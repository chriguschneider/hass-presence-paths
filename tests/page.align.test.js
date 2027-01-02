// @vitest-environment jsdom
// Setup > Picture of the floor > "Two points you know" (ADR-0013): four taps, the
// values they send, snapping, a refusal, the keyboard and both languages.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

let align;

beforeAll(async () => {
  align = await import('../custom_components/silly_walks/frontend/page/align.js');
});

afterEach(() => {
  document.body.replaceChildren();
});

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

const DAY = { url: '/api/silly_walks/picture/flat/day?v=1&authSig=x', width: 800, height: 600 };
/** One room, 4 x 3 m: the plan is drawn from x -0.5 to 4.5 and y -3.5 to 0.5 (SVG). */
const LAYOUT = {
  type: 'layout',
  floor: { name: 'Flat', box: null },
  rooms: [{ id: 'study', name: 'Study', boxes: [{ x_from: 0, x_to: 4, y_from: 0, y_to: 3 }], sensors: [] }],
  places: [],
  sensors: [],
};

function hassOf({ language = 'en', layout = LAYOUT, callWS } = {}) {
  const unsub = vi.fn();
  return {
    language,
    locale: { language },
    user: { is_admin: true },
    callWS: callWS ?? vi.fn(() => Promise.resolve()),
    connection: {
      subscribeMessage: vi.fn((callback) => {
        if (layout) callback(layout);
        return Promise.resolve(unsub);
      }),
    },
    unsub,
  };
}

/** Pictures 400 px wide (so 1 px is 1/400 of the width), the plan 500 x 400 px: 100 px per metre. */
function open({ hass = hassOf(), points = null } = {}) {
  const box = align.createAlign();
  document.body.appendChild(box.node);
  const rect = (width, height) => () => ({ left: 0, top: 0, width, height, right: width, bottom: height });
  const patch = () => {
    for (const [frame, width, height] of [[box.node.querySelector('.align-picture'), 400, 300], [box.node.querySelector('.align-plan'), 500, 400]]) {
      if (frame) frame.getBoundingClientRect = rect(width, height);
    }
  };
  const update = () => box.update({ hass, floorId: 'flat', day: DAY, points });
  update();
  patch();
  const picture = box.node.querySelector('.align-picture');
  const plan = box.node.querySelector('.align-plan');
  return { box, hass, update, picture, plan, patch };
}

const click = (frame, x, y) => frame.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
const key = (frame, name, extra = {}) => frame.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra }));
const text = (box) => box.node.textContent;

async function tapAll(ui) {
  click(ui.picture, 100, 75); // u 0.25, v 0.1875
  click(ui.plan, 60, 340); // 0.1 m / -0.1 m from the corner (0, 0): snaps
  click(ui.picture, 300, 150); // u 0.75, v 0.375
  click(ui.plan, 450, 50); // the corner (4, 3)
  await flush();
}

describe('the four taps', () => {
  it('send picture values divided by the width and plan values in metres, y up', async () => {
    const ui = open();
    await tapAll(ui);
    expect(ui.hass.callWS).toHaveBeenCalledTimes(1);
    expect(ui.hass.callWS).toHaveBeenCalledWith({
      type: 'silly_walks/picture/align',
      entry_id: 'flat',
      points: [
        { picture: [0.25, 0.1875], plan: [0, 0] },
        { picture: [0.75, 0.375], plan: [4, 3] },
      ],
    });
    expect(text(ui.box)).toContain('Saved: both points fit');
  });

  it('say what to tap next, one line at a time', () => {
    const ui = open();
    expect(text(ui.box)).toContain('Tap point 1 on the picture.');
    click(ui.picture, 100, 75);
    expect(text(ui.box)).toContain('Tap point 1 on the plan.');
    click(ui.plan, 150, 250);
    expect(text(ui.box)).toContain('Tap point 2 on the picture.');
    click(ui.picture, 300, 150);
    expect(text(ui.box)).toContain('Tap point 2 on the plan.');
  });

  it('ignore a tap on the side that is not asked for', () => {
    const ui = open();
    click(ui.plan, 150, 250);
    expect(text(ui.box)).toContain('Tap point 1 on the picture.');
    expect(ui.box.node.querySelectorAll('.align-mark')).toHaveLength(0);
  });

  it('are marked 1 and 2 as they are made', () => {
    const ui = open();
    click(ui.picture, 100, 75);
    expect([...ui.picture.querySelectorAll('.align-mark-text')].map((one) => one.textContent)).toEqual(['1']);
    expect(ui.plan.querySelectorAll('.align-mark')).toHaveLength(0);
  });

  it('start again clears them', () => {
    const ui = open();
    click(ui.picture, 100, 75);
    const again = [...ui.box.node.querySelectorAll('button')].find((one) => one.textContent === 'Start again');
    again.click();
    expect(ui.box.node.querySelectorAll('.align-mark')).toHaveLength(0);
    expect(text(ui.box)).toContain('Tap point 1 on the picture.');
    expect(ui.hass.callWS).not.toHaveBeenCalled();
  });
});

describe('snapping on the plan', () => {
  it('goes to a corner within 22 screen pixels', () => {
    expect(align.snapToCorner(LAYOUT, 0.1, 0.1, 100)).toEqual({ x: 0, y: 0 });
    expect(align.snapToCorner(LAYOUT, 3.85, 2.85, 100)).toEqual({ x: 4, y: 3 });
  });

  it('stays where tapped beyond 22 pixels', () => {
    expect(align.snapToCorner(LAYOUT, 0.3, 0, 100)).toEqual({ x: 0.3, y: 0 });
    expect(align.snapToCorner({ rooms: [] }, 1, 1, 100)).toEqual({ x: 1, y: 1 });
  });

  it('counts pixels, not metres', () => {
    expect(align.snapToCorner(LAYOUT, 0.3, 0, 20)).toEqual({ x: 0, y: 0 });
  });

  it('keeps a tap that is not near a corner as tapped', async () => {
    const ui = open();
    click(ui.picture, 100, 75);
    click(ui.plan, 150, 250); // x 1, y 1
    click(ui.picture, 300, 150);
    click(ui.plan, 350, 150); // x 3, y 2
    await flush();
    expect(ui.hass.callWS.mock.calls[0][0].points.map((point) => point.plan)).toEqual([
      [1, 1],
      [3, 2],
    ]);
  });
});

describe('a refusal', () => {
  it('says why in one sentence, and the taps can be repeated', async () => {
    const callWS = vi
      .fn()
      .mockRejectedValueOnce({ code: 'invalid_format', message: 'Picture points too close' })
      .mockResolvedValueOnce(undefined);
    const ui = open({ hass: hassOf({ callWS }) });
    await tapAll(ui);
    expect(text(ui.box)).toContain('The two points are too close together. Tap two points further apart.');
    expect(text(ui.box)).toContain('Tap point 1 on the picture.');
    await tapAll(ui);
    expect(callWS).toHaveBeenCalledTimes(2);
    expect(text(ui.box)).toContain('Saved: both points fit');
  });

  it('says "not saved" for any other answer', async () => {
    const callWS = vi.fn().mockRejectedValue(new Error('Home Assistant is down'));
    const ui = open({ hass: hassOf({ callWS }) });
    await tapAll(ui);
    expect(text(ui.box)).toContain('Not saved. Home Assistant is down');
  });
});

describe('the box', () => {
  it('asks for the rooms first on a floor without rooms', () => {
    const ui = open({ hass: hassOf({ layout: { ...LAYOUT, rooms: [] } }) });
    expect(text(ui.box)).toContain('Add the rooms first.');
    expect(ui.box.node.querySelector('.align-frame')).toBeNull();
  });

  it('draws nothing before the layout has arrived', () => {
    const ui = open({ hass: hassOf({ layout: null }) });
    expect(text(ui.box)).not.toContain('Add the rooms first.');
    expect(ui.box.node.querySelector('.align-frame')).toBeNull();
  });

  it('says so when the layout is refused and asks again later, not at every update', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const hass = hassOf();
      let refuse = true;
      const answer = hass.connection.subscribeMessage.getMockImplementation();
      hass.connection.subscribeMessage.mockImplementation((callback, payload) =>
        refuse ? Promise.reject(new Error('no')) : answer(callback, payload),
      );
      const ui = open({ hass });
      await flush();
      expect(text(ui.box)).toContain('Home Assistant does not answer.');
      ui.update();
      await flush();
      expect(hass.connection.subscribeMessage).toHaveBeenCalledTimes(1);
      refuse = false;
      vi.setSystemTime(Date.now() + align.RETRY_MS + 1);
      ui.update();
      await flush();
      expect(hass.connection.subscribeMessage).toHaveBeenCalledTimes(2);
      expect(ui.box.node.querySelector('.align-frame')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps only the layout: it stops listening and takes no other message', async () => {
    const hass = hassOf();
    open({ hass });
    await flush();
    expect(hass.connection.subscribeMessage).toHaveBeenCalledTimes(1);
    expect(hass.connection.subscribeMessage.mock.calls[0][1]).toEqual({ type: 'silly_walks/live', entry_id: 'flat' });
    expect(hass.unsub).toHaveBeenCalledTimes(1);
  });

  it('shows the marks 1 and 2 on both with saved points', () => {
    const ui = open({
      points: [
        { picture: [0.25, 0.1875], plan: [0, 0] },
        { picture: [0.75, 0.375], plan: [4, 3] },
      ],
    });
    for (const frame of [ui.picture, ui.plan]) {
      expect([...frame.querySelectorAll('.align-mark-text')].map((one) => one.textContent)).toEqual(['1', '2']);
    }
  });

  it('shows the picture in an <img>, with the text of the plan beside it', () => {
    const ui = open();
    expect(ui.picture.querySelector('img').getAttribute('src')).toBe(DAY.url);
    expect(ui.plan.querySelector('.align-walls').getAttribute('d')).not.toBe('');
  });

  it('speaks German', () => {
    const ui = open({ hass: hassOf({ language: 'de' }) });
    expect(text(ui.box)).toContain('Zwei bekannte Punkte');
    expect(text(ui.box)).toContain('Tippe Punkt 1 auf dem Bild an.');
  });

  it('has the same keys in both languages', () => {
    expect(Object.keys(align.TEXTS.de).sort()).toEqual(Object.keys(align.TEXTS.en).sort());
  });

  it('says the saved answer in German', async () => {
    const ui = open({ hass: hassOf({ language: 'de' }) });
    await tapAll(ui);
    expect(text(ui.box)).toContain('Gespeichert: beide Punkte passen');
  });
});

describe('the keyboard', () => {
  it('sets a point on each side with arrow keys and Enter', async () => {
    const ui = open();
    // The cross starts in the middle of the picture: u 0.5, v 0.375.
    key(ui.picture, 'ArrowRight');
    key(ui.picture, 'ArrowDown', { shiftKey: true });
    key(ui.picture, 'Enter');
    // The cross on the plan starts in the middle: (2, 1.5); one step is 0.1 m.
    key(ui.plan, 'Enter');
    key(ui.picture, 'Enter');
    key(ui.plan, 'ArrowRight', { shiftKey: true });
    key(ui.plan, 'Enter');
    await flush();
    expect(ui.hass.callWS).toHaveBeenCalledTimes(1);
    const [first, second] = ui.hass.callWS.mock.calls[0][0].points;
    expect(first.picture[0]).toBeCloseTo(0.51);
    expect(first.picture[1]).toBeCloseTo(0.375 + 0.05);
    expect(first.plan).toEqual([2, 1.5]);
    expect(second.picture[0]).toBeCloseTo(0.5);
    expect(second.plan[0]).toBeCloseTo(2.5);
  });

  it('snaps the plan like a tap', async () => {
    const ui = open();
    click(ui.picture, 100, 75);
    const room = LAYOUT.rooms[0].boxes[0];
    // Move the cross to about 0.15 m from the corner (4, 3): 2 m right = 20 steps, 1.5 m up = 15 steps.
    for (let i = 0; i < 19; i += 1) key(ui.plan, 'ArrowRight');
    for (let i = 0; i < 14; i += 1) key(ui.plan, 'ArrowUp');
    key(ui.plan, 'Enter');
    click(ui.picture, 300, 150);
    key(ui.plan, 'Enter');
    await flush();
    expect(room.x_to).toBe(4);
    expect(ui.hass.callWS.mock.calls[0][0].points[0].plan[0]).toBeCloseTo(4);
    expect(ui.hass.callWS.mock.calls[0][0].points[0].plan[1]).toBeCloseTo(3);
  });

  it('draws the cross only on the side that is asked for', () => {
    const ui = open();
    expect(ui.picture.querySelectorAll('.align-cross')).toHaveLength(1);
    expect(ui.plan.querySelectorAll('.align-cross')).toHaveLength(0);
    click(ui.picture, 100, 75);
    expect(ui.picture.querySelectorAll('.align-cross')).toHaveLength(0);
    expect(ui.plan.querySelectorAll('.align-cross')).toHaveLength(1);
  });

  it('can be reached: each side takes the focus', () => {
    const ui = open();
    expect(ui.picture.tabIndex).toBe(0);
    expect(ui.plan.tabIndex).toBe(0);
  });
});

describe('another floor or another picture', () => {
  const DAY_2 = { ...DAY, url: '/api/silly_walks/picture/flat/day?v=2&authSig=z' };
  const marks = (ui) => ui.box.node.querySelectorAll('.align-mark').length;

  it('drops taps and crosses when the day picture is another one', () => {
    const ui = open();
    click(ui.picture, 100, 75);
    click(ui.plan, 60, 340);
    expect(marks(ui)).toBe(2);
    ui.box.update({ hass: ui.hass, floorId: 'flat', day: DAY_2, points: null });
    expect(marks(ui)).toBe(0);
    expect(text(ui.box)).toContain('Tap point 1 on the picture.');
  });

  it('keeps the taps when only the signature is new', () => {
    const ui = open();
    click(ui.picture, 100, 75);
    ui.box.update({ hass: ui.hass, floorId: 'flat', day: { ...DAY, url: '/api/silly_walks/picture/flat/day?v=1&authSig=other' }, points: null });
    expect(marks(ui)).toBe(1);
  });

  it('drops the "fits" line when another picture comes', async () => {
    const ui = open();
    await tapAll(ui);
    expect(text(ui.box)).toContain('Saved: both points fit');
    ui.box.update({ hass: ui.hass, floorId: 'flat', day: DAY_2, points: null });
    expect(text(ui.box)).not.toContain('both points fit');
  });

  it('writes no answer into the view of another floor', async () => {
    let finish;
    const callWS = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    const ui = open({ hass: hassOf({ callWS }) });
    await tapAll(ui);
    expect(callWS.mock.calls[0][0].entry_id).toBe('flat');
    ui.box.update({ hass: ui.hass, floorId: 'other', day: { ...DAY, url: '/api/silly_walks/picture/other/day?v=1&authSig=q' }, points: null });
    click(ui.picture, 100, 75);
    finish();
    await flush();
    expect(text(ui.box)).not.toContain('both points fit');
    expect(marks(ui)).toBe(1);
  });

  it('reads the revision from the address', () => {
    expect(align.revisionOf(DAY.url)).toBe('1');
    expect(align.revisionOf(null)).toBe(null);
  });
});
