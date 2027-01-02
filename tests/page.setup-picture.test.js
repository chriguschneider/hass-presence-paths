// @vitest-environment jsdom
// Setup > Picture of the floor (ADR-0013): the rows, the sub page, the preparing
// of a file, sending and removing.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { floor, message } from './page.data.js';

let picture;
let setup;

beforeAll(async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  picture = await import('../custom_components/silly_walks/frontend/page/setup-picture.js');
  setup = await import('../custom_components/silly_walks/frontend/page/setup.js');
});

afterEach(() => {
  document.body.replaceChildren();
});

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

const URLS = {
  day: { url: '/api/silly_walks/picture/flat/day?v=1&authSig=x', width: 800, height: 600 },
  night: { url: '/api/silly_walks/picture/flat/night?v=1&authSig=y', width: 800, height: 600 },
};

/** A floor as the overview sends it, with the state of its picture. */
const withPicture = (id, state, extra = {}) => ({ ...floor(id, extra), picture: state });
const overviewOf = (...floors) => message({ floors });

function hassOf({ language = 'en', admin = true, sent, fetchWithAuth } = {}) {
  const listeners = [];
  const unsub = vi.fn();
  const hass = {
    language,
    locale: { language },
    user: { is_admin: admin },
    callWS: vi.fn(() => Promise.resolve()),
    fetchWithAuth: fetchWithAuth ?? vi.fn(() => Promise.resolve({ ok: true, status: 200 })),
    connection: {
      subscribeMessage: vi.fn((callback, payload) => {
        listeners.push(callback);
        if (sent !== undefined) callback(sent);
        return Promise.resolve(unsub);
      }),
    },
    send: (value) => listeners.forEach((callback) => callback(value)),
    unsub,
  };
  return hass;
}

function openSub(hass, { overview = overviewOf(withPicture('flat', null)), prepare } = {}) {
  const sub = picture.create(() => {}, { prepare: prepare ?? (() => Promise.resolve(new Blob(['x'], { type: 'image/png' }))) });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const show = () => host.replaceChildren(...sub.nodes);
  const context = { hass, overview, path: ['picture', 'flat'], prefix: '/silly-walks' };
  sub.update(context);
  show();
  return { sub, host, show, context };
}

const buttons = (host) => [...host.querySelectorAll('button')].filter((one) => !one.hidden && one.offsetParent !== undefined);
const byText = (host, text) => [...host.querySelectorAll('button')].find((one) => one.textContent === text);
const fileOf = (name, type, size = 10) => new File([new Uint8Array(size)], name, { type });

function choose(host, label, file) {
  const input = host.querySelector('input[type="file"]');
  const click = vi.spyOn(input, 'click').mockImplementation(() => {});
  byText(host, label).click();
  expect(click).toHaveBeenCalled();
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
}

describe('the rows in Setup', () => {
  it.each([
    [null, 'none'],
    [{ night: false, night_fits: false, aligned: false }, 'not fitted yet'],
    [{ night: false, night_fits: false, aligned: true }, 'day'],
    [{ night: true, night_fits: true, aligned: true }, 'day and night'],
    [{ night: true, night_fits: false, aligned: true }, 'day'],
  ])('says %j as "%s"', (state, word) => {
    const rows = picture.createRows();
    rows.update({ hass: hassOf(), overview: overviewOf(withPicture('flat', state)), prefix: '/silly-walks' });
    expect(rows.nodes).toHaveLength(1);
    expect(rows.nodes[0].getAttribute('href')).toBe('/silly-walks/setup/picture/flat');
    expect(rows.nodes[0].querySelector('strong').textContent).toBe('Picture of the floor');
    expect(rows.nodes[0].querySelector('.small').textContent).toBe(`flat · ${word}`);
  });

  it('speaks German', () => {
    const rows = picture.createRows();
    rows.update({ hass: hassOf({ language: 'de' }), overview: overviewOf(withPicture('flat', null)), prefix: '' });
    expect(rows.nodes[0].querySelector('strong').textContent).toBe('Bild des Stockwerks');
    expect(rows.nodes[0].querySelector('.small').textContent).toBe('flat · keins');
  });

  it('has a row only for a floor with a plan, and none for anybody but an admin', () => {
    const rows = picture.createRows();
    const group = { ...floor('group'), plan: false };
    rows.update({ hass: hassOf(), overview: overviewOf(group, withPicture('flat', null)) });
    expect(rows.nodes).toHaveLength(1);
    rows.update({ hass: hassOf({ admin: false }), overview: overviewOf(withPicture('flat', null)) });
    expect(rows.nodes).toHaveLength(0);
    rows.update({ hass: hassOf(), overview: null });
    expect(rows.nodes).toHaveLength(0);
  });

  it('stands in the Setup tab and opens the sub page there', () => {
    const tab = setup.create();
    document.body.appendChild(tab.node);
    const hass = hassOf();
    tab.update({ hass, overview: overviewOf(withPicture('flat', null)), data: null, path: [], narrow: false });
    expect(tab.node.querySelector('a.row[href$="/setup/picture/flat"]')).not.toBeNull();
    tab.update({ hass, overview: overviewOf(withPicture('flat', null)), data: null, path: ['picture', 'flat'], narrow: false });
    expect(tab.node.querySelector('.way-back h2').textContent).toBe('Picture of the floor · flat');
    expect(tab.node.querySelector('a.row')).toBeNull();
    tab.stop();
  });
});

describe('the sub page', () => {
  it('has the way back, the title and a loading line before the first message', () => {
    const { host } = openSub(hassOf());
    expect(host.querySelector('.way-back h2').textContent).toBe('Picture of the floor · flat');
    expect(host.querySelector('.way-back a').getAttribute('href')).toBe('/silly-walks/setup');
    expect(host.textContent).toContain('Loading');
  });

  it('subscribes for the floor and stops with the page', async () => {
    const hass = hassOf();
    const { sub } = openSub(hass);
    await flush();
    expect(hass.connection.subscribeMessage).toHaveBeenCalledTimes(1);
    expect(hass.connection.subscribeMessage.mock.calls[0][1]).toEqual({ type: 'silly_walks/picture', entry_id: 'flat' });
    sub.stop();
    expect(hass.unsub).toHaveBeenCalled();
  });

  it('without a picture says so and offers one button', () => {
    const { host } = openSub(hassOf({ sent: { day: null, night: null, points: null } }));
    expect(host.textContent).toContain('No picture. The plan shows the rooms as drawn.');
    expect(byText(host, 'Choose a picture')).toBeDefined();
    expect(byText(host, 'Remove picture')).toBeUndefined();
    expect(host.textContent).toContain('PNG, JPG or SVG, seen straight from above. Only somebody who is signed in can open the picture.');
  });

  it('with a day picture shows it, the empty night and the way to remove it', () => {
    const { host } = openSub(hassOf({ sent: { day: URLS.day, night: null, points: null } }));
    const images = [...host.querySelectorAll('img')];
    expect(images[0].getAttribute('src')).toBe(URLS.day.url);
    expect(images[1].hidden).toBe(true);
    expect(host.textContent).toContain('Day');
    expect(host.textContent).toContain('Night, if you like');
    expect(host.textContent).toContain('Without one, the day picture is also shown at night.');
    expect(byText(host, 'Choose another')).toBeDefined();
    expect(byText(host, 'Choose a picture')).toBeDefined();
    expect(byText(host, 'Remove picture')).toBeDefined();
  });

  it('shows a small preview that keeps its aspect ratio', () => {
    const { host } = openSub(hassOf({ sent: { day: URLS.day, night: null, points: null } }));
    for (const image of host.querySelectorAll('img')) {
      expect(image.style.maxWidth).toBe('100%');
      expect(image.style.maxHeight).toBe('240px');
      expect(image.style.width).toBe('auto');
      expect(image.style.height).toBe('auto');
    }
  });

  it('with both pictures offers another for each and no help for the night', () => {
    const { host } = openSub(hassOf({ sent: { day: URLS.day, night: URLS.night, points: null } }));
    const images = [...host.querySelectorAll('img')];
    expect(images[1].getAttribute('src')).toBe(URLS.night.url);
    expect([...host.querySelectorAll('button')].filter((one) => one.textContent === 'Choose another')).toHaveLength(2);
    expect(host.querySelector('.small[hidden]')).not.toBeNull();
  });

  it('speaks German', () => {
    const { host } = openSub(hassOf({ language: 'de', sent: { day: URLS.day, night: null, points: null } }));
    expect(host.querySelector('.way-back h2').textContent).toBe('Bild des Stockwerks · flat');
    expect(host.textContent).toContain('Nacht, wenn du willst');
    expect(host.textContent).toContain('Ohne Nachtbild gilt das Tagbild auch in der Nacht.');
    expect(byText(host, 'Bild entfernen')).toBeDefined();
    expect(byText(host, 'Anderes wählen')).toBeDefined();
  });

  it('says so for a floor that is not there and for a lost connection', () => {
    const { host } = openSub(hassOf(), { overview: overviewOf(withPicture('other', null)) });
    expect(host.textContent).toContain('This floor does not exist');
  });

  it('shows nothing to anybody but an admin', () => {
    const { sub } = openSub(hassOf({ admin: false, sent: { day: null, night: null, points: null } }));
    expect(sub.nodes).toHaveLength(0);
  });
});

describe('sending', () => {
  it('sends the day picture to the right address and says Saved', async () => {
    const hass = hassOf({ sent: { day: null, night: null, points: null } });
    const { host } = openSub(hass);
    choose(host, 'Choose a picture', fileOf('a.png', 'image/png'));
    expect(host.querySelector('[role="status"]').textContent).toBe('Saving');
    await flush();
    const [address, options] = hass.fetchWithAuth.mock.calls[0];
    expect(address).toBe('/api/silly_walks/picture/flat/day');
    expect(options.method).toBe('POST');
    expect(options.headers['Content-Type']).toBe('image/png');
    expect(host.querySelector('[role="status"]').textContent).toBe('Saved');
  });

  it('sends the night picture to the night address', async () => {
    const hass = hassOf({ sent: { day: URLS.day, night: null, points: null } });
    const { host } = openSub(hass);
    choose(host, 'Choose a picture', fileOf('a.png', 'image/png'));
    await flush();
    expect(hass.fetchWithAuth.mock.calls[0][0]).toBe('/api/silly_walks/picture/flat/night');
  });

  it('keeps the focus on the button that sent, and moves it on when that one is gone', async () => {
    const hass = hassOf({ sent: { day: URLS.day, night: null, points: null } });
    const { host } = openSub(hass);
    const button = byText(host, 'Choose a picture');
    button.focus();
    choose(host, 'Choose a picture', fileOf('a.png', 'image/png'));
    await flush();
    expect(document.activeElement).toBe(button);

    const empty = hassOf({ sent: { day: null, night: null, points: null } });
    const second = openSub(empty);
    byText(second.host, 'Choose a picture').focus();
    choose(second.host, 'Choose a picture', fileOf('a.png', 'image/png'));
    empty.send({ day: URLS.day, night: null, points: null });
    await flush();
    expect(second.host.contains(document.activeElement)).toBe(true);
  });

  it.each([
    [413, {}, 'The picture is too large.'],
    [400, { message: 'The night picture has another ratio' }, 'The night picture has another shape than the day picture.'],
    [400, { message: 'Not a PNG or JPEG' }, 'This is not a picture the page can use.'],
    [500, {}, 'Not saved.'],
  ])('says why an upload of %i is refused', async (status, body, text) => {
    const fetchWithAuth = vi.fn(() => Promise.resolve({ ok: false, status, json: () => Promise.resolve(body) }));
    const { host } = openSub(hassOf({ fetchWithAuth, sent: { day: null, night: null, points: null } }));
    choose(host, 'Choose a picture', fileOf('a.png', 'image/png'));
    await flush();
    const line = host.querySelector('[role="status"]');
    expect(line.textContent).toContain(text);
    expect(line.className).toContain('problem');
  });

  it('says so when a file cannot be prepared, and sends nothing', async () => {
    const hass = hassOf({ sent: { day: null, night: null, points: null } });
    const { host } = openSub(hass, { prepare: () => Promise.reject(new picture.PictureProblem('too_large')) });
    choose(host, 'Choose a picture', fileOf('a.png', 'image/png'));
    await flush();
    expect(hass.fetchWithAuth).not.toHaveBeenCalled();
    expect(host.querySelector('[role="status"]').textContent).toContain('too large');
  });

  it('says so when Home Assistant does not answer', async () => {
    const fetchWithAuth = vi.fn(() => Promise.reject(new Error('down')));
    const { host } = openSub(hassOf({ fetchWithAuth, sent: { day: null, night: null, points: null } }));
    choose(host, 'Choose a picture', fileOf('a.png', 'image/png'));
    await flush();
    expect(host.querySelector('[role="status"]').textContent).toBe('Home Assistant does not answer.');
  });
});

describe('removing', () => {
  const open = (hass) => openSub(hass ?? hassOf({ sent: { day: URLS.day, night: URLS.night, points: null } }));

  it('asks first and sends nothing before the answer', () => {
    const hass = hassOf({ sent: { day: URLS.day, night: URLS.night, points: null } });
    const { host } = open(hass);
    byText(host, 'Remove picture').click();
    expect(hass.fetchWithAuth).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Remove the picture? The plan looks as before. Your rooms and places stay.');
    expect(byText(host, 'Keep it')).toBeDefined();
    expect(byText(host, 'Remove picture').className).toContain('danger');
    expect(document.activeElement).toBe(byText(host, 'Keep it'));
  });

  it('keeps the picture when asked to and gives the focus back', () => {
    const hass = hassOf({ sent: { day: URLS.day, night: URLS.night, points: null } });
    const { host } = open(hass);
    byText(host, 'Remove picture').click();
    byText(host, 'Keep it').click();
    expect(hass.fetchWithAuth).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain('Remove the picture?');
    expect(document.activeElement).toBe(byText(host, 'Remove picture'));
  });

  it('removes after the answer with DELETE', async () => {
    const hass = hassOf({ sent: { day: URLS.day, night: URLS.night, points: null } });
    const { host } = open(hass);
    byText(host, 'Remove picture').click();
    byText(host, 'Remove picture').click();
    await flush();
    expect(hass.fetchWithAuth).toHaveBeenCalledWith('/api/silly_walks/picture/flat', { method: 'DELETE' });
    hass.send({ day: null, night: null, points: null });
    await flush();
    expect(host.querySelector('[role="status"]').textContent).toBe('Picture removed.');
    expect(host.contains(document.activeElement)).toBe(true);
  });

  it('says so when removing failed', async () => {
    const fetchWithAuth = vi.fn(() => Promise.resolve({ ok: false, status: 500 }));
    const { host } = open(hassOf({ fetchWithAuth, sent: { day: URLS.day, night: null, points: null } }));
    byText(host, 'Remove picture').click();
    byText(host, 'Remove picture').click();
    await flush();
    expect(host.querySelector('[role="status"]').textContent).toContain('Not saved.');
  });
});

describe('preparing a file', () => {
  /** The browser's parts, with an image of `width` x `height` and a canvas that records what it drew. */
  function fakes({ width = 800, height = 600, sizes = { 'image/png': 100, 'image/jpeg': 50 } } = {}) {
    const drawn = { encoded: [] };
    return {
      drawn,
      deps: {
        createUrl: () => 'blob:x',
        revokeUrl: vi.fn(),
        loadImage: () => Promise.resolve({ naturalWidth: width, naturalHeight: height }),
        createCanvas: (w, h) => {
          drawn.size = [w, h];
          return {
            getContext: () => ({ drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), fillRect: vi.fn() }),
            toBlob: (callback, type) => {
              drawn.encoded.push(type);
              callback(new Blob([new Uint8Array(sizes[type])], { type }));
            },
          };
        },
      },
    };
  }

  it('sends a PNG as PNG', async () => {
    const { deps, drawn } = fakes();
    const blob = await picture.prepareFile(fileOf('a.png', 'image/png'), deps);
    expect(blob.type).toBe('image/png');
    expect(drawn.size).toEqual([800, 600]);
    expect(deps.revokeUrl).toHaveBeenCalledWith('blob:x');
  });

  it('sends an SVG as image/png', async () => {
    const { deps } = fakes();
    const blob = await picture.prepareFile(fileOf('a.svg', 'image/svg+xml'), deps);
    expect(blob.type).toBe('image/png');
  });

  it('sends a JPEG as JPEG', async () => {
    const { deps, drawn } = fakes();
    const blob = await picture.prepareFile(fileOf('a.jpg', 'image/jpeg'), deps);
    expect(blob.type).toBe('image/jpeg');
    expect(drawn.encoded).toEqual(['image/jpeg']);
  });

  it('scales to 4096 px on the longer side', async () => {
    const { deps, drawn } = fakes({ width: 8192, height: 4096 });
    await picture.prepareFile(fileOf('a.png', 'image/png'), deps);
    expect(drawn.size).toEqual([4096, 2048]);
  });

  it('draws an SVG without a size of its own at 4096 px', async () => {
    const { deps, drawn } = fakes({ width: 0, height: 0 });
    await picture.prepareFile(fileOf('a.svg', 'image/svg+xml'), deps);
    expect(drawn.size).toEqual([4096, 4096]);
  });

  it('takes a JPEG when the PNG is above 5 MB', async () => {
    const { deps, drawn } = fakes({ sizes: { 'image/png': 6 * 1024 * 1024, 'image/jpeg': 1000 } });
    const blob = await picture.prepareFile(fileOf('a.png', 'image/png'), deps);
    expect(blob.type).toBe('image/jpeg');
    expect(drawn.encoded).toEqual(['image/png', 'image/jpeg']);
  });

  it('refuses what is still above 5 MB', async () => {
    const big = 6 * 1024 * 1024;
    const { deps } = fakes({ sizes: { 'image/png': big, 'image/jpeg': big } });
    await expect(picture.prepareFile(fileOf('a.png', 'image/png'), deps)).rejects.toMatchObject({ reason: 'too_large' });
  });

  it('refuses a file above 20 MB and a type that is no picture', async () => {
    const { deps } = fakes();
    const large = { type: 'image/png', size: 20 * 1024 * 1024 + 1 };
    await expect(picture.prepareFile(large, deps)).rejects.toMatchObject({ reason: 'too_large' });
    await expect(picture.prepareFile(fileOf('a.gif', 'image/gif'), deps)).rejects.toMatchObject({ reason: 'not_picture' });
    await expect(picture.prepareFile(fileOf('a.txt', 'text/plain'), deps)).rejects.toMatchObject({ reason: 'not_picture' });
  });

  it('refuses a file the browser cannot draw', async () => {
    const { deps } = fakes();
    deps.loadImage = () => Promise.reject(new Error('broken'));
    await expect(picture.prepareFile(fileOf('a.png', 'image/png'), deps)).rejects.toMatchObject({ reason: 'not_picture' });
    expect(deps.revokeUrl).toHaveBeenCalled();
  });

  it('never reads the file as text', async () => {
    const { deps } = fakes();
    const file = fileOf('a.svg', 'image/svg+xml');
    const text = vi.spyOn(file, 'text');
    await picture.prepareFile(file, deps);
    expect(text).not.toHaveBeenCalled();
  });
});

describe('another floor while it works', () => {
  it('uploads to the floor it was started for and says nothing on the new one', async () => {
    let release;
    const prepare = () => new Promise((resolve) => (release = () => resolve(new Blob(['x'], { type: 'image/png' }))));
    const hass = hassOf({ sent: { day: null, night: null, points: null } });
    const overview = overviewOf(withPicture('flat', null), withPicture('attic', null));
    const { sub, host, show, context } = openSub(hass, { overview, prepare });
    choose(host, 'Choose a picture', fileOf('a.png', 'image/png'));
    sub.update({ ...context, path: ['picture', 'attic'] });
    show();
    release();
    await flush();
    expect(hass.fetchWithAuth.mock.calls[0][0]).toBe('/api/silly_walks/picture/flat/day');
    expect(host.querySelector('[role="status"]').textContent).toBe('');
  });
});
