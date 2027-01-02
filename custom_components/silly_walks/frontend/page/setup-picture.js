// Setup > "Picture of the floor", admins only (ADR-0013): the rows in Setup, the
// sub page `setup/picture/<floor>` where the day and the night picture are
// chosen and removed, and the preparing of a file in the browser. A file is
// drawn through an <img> (where no script of an SVG runs) into a canvas and sent
// as PNG or JPEG; it is never read as text and never put into the document.
import { createAlign } from './align.js';
import { DEFAULT_PREFIX, hasPlan } from './house.js';
import { symbol } from './icons.js';
import { setChildren, setText, textsOf } from './texts.js';

export const COMMAND_PICTURE = 'silly_walks/picture';
export const URL_PICTURE = '/api/silly_walks/picture';
export const TYPES = ['image/png', 'image/jpeg', 'image/svg+xml'];
/** The most the browser takes, the longest side it draws and what the server takes (ADR-0013). */
export const MAX_FILE = 20 * 1024 * 1024;
export const MAX_SIDE = 4096;
export const MAX_SEND = 5 * 1024 * 1024;

export const TEXTS = {
  en: {
    row: 'Picture of the floor',
    day_night: 'day and night',
    day: 'day',
    none: 'none',
    unfitted: 'not fitted yet',
    title: 'Picture of the floor · {floor}',
    back: 'Back',
    not_found: 'This floor does not exist, or you may not see it.',
    loading: 'Loading',
    no_picture: 'No picture. The plan shows the rooms as drawn.',
    choose: 'Choose a picture',
    other: 'Choose another',
    day_title: 'Day',
    night_title: 'Night, if you like',
    night_help: 'Without one, the day picture is also shown at night.',
    remove: 'Remove picture',
    keep: 'Keep it',
    ask: 'Remove the picture? The plan looks as before. Your rooms and places stay.',
    format: 'PNG, JPG or SVG, seen straight from above. Only somebody who is signed in can open the picture.',
    preview_day: 'Day picture',
    preview_night: 'Night picture',
    saving: 'Saving',
    saved: 'Saved',
    removed: 'Picture removed.',
    not_picture: 'This is not a picture the page can use.',
    too_large: 'The picture is too large. It may have up to 20 MB and must stay below 5 MB once it is prepared.',
    night_shape: 'The night picture has another shape than the day picture.',
    not_saved: 'Not saved.',
    no_answer: 'Home Assistant does not answer.',
  },
  de: {
    row: 'Bild des Stockwerks',
    day_night: 'Tag und Nacht',
    day: 'Tag',
    none: 'keins',
    unfitted: 'noch nicht angepasst',
    title: 'Bild des Stockwerks · {floor}',
    back: 'Zurück',
    not_found: 'Dieses Stockwerk gibt es nicht, oder du darfst es nicht sehen.',
    loading: 'Lädt',
    no_picture: 'Kein Bild. Der Plan zeigt die Räume wie gezeichnet.',
    choose: 'Bild wählen',
    other: 'Anderes wählen',
    day_title: 'Tag',
    night_title: 'Nacht, wenn du willst',
    night_help: 'Ohne Nachtbild gilt das Tagbild auch in der Nacht.',
    remove: 'Bild entfernen',
    keep: 'Behalten',
    ask: 'Bild entfernen? Der Plan sieht aus wie vorher. Räume und Orte bleiben.',
    format: 'PNG, JPG oder SVG, gerade von oben. Nur wer angemeldet ist, kann das Bild öffnen.',
    preview_day: 'Tagbild',
    preview_night: 'Nachtbild',
    saving: 'Speichert',
    saved: 'Gespeichert',
    removed: 'Bild entfernt.',
    not_picture: 'Das ist kein Bild, das die Seite brauchen kann.',
    too_large: 'Das Bild ist zu gross. Es darf bis 20 MB haben und muss nach dem Vorbereiten unter 5 MB bleiben.',
    night_shape: 'Das Nachtbild hat eine andere Form als das Tagbild.',
    not_saved: 'Nicht gespeichert.',
    no_answer: 'Home Assistant antwortet nicht.',
  },
};

/** A refused file: `reason` is a key of TEXTS. */
export class PictureProblem extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

/**
 * The word under "Picture of the floor" for a floor, from `floor.picture`
 * (`null`, or `{ night, night_fits, aligned }`).
 */
export function pictureState(picture) {
  if (!picture) return 'none';
  if (!picture.aligned) return 'unfitted';
  return picture.night && picture.night_fits ? 'day_night' : 'day';
}

function whichDefaults() {
  return {
    createUrl: (file) => URL.createObjectURL(file),
    revokeUrl: (url) => URL.revokeObjectURL(url),
    loadImage: (url) =>
      new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('image'));
        image.src = url;
      }),
    createCanvas: (width, height) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      return canvas;
    },
  };
}

function encode(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), type, quality));
}

/**
 * A file chosen by the user, as the blob to send: PNG, or JPEG when the source
 * was one or the PNG is above 5 MB, at most 4096 px on the longer side. Drawing
 * it also drops the location data of a photo. Rejects with a PictureProblem.
 * `deps` are the browser's parts, replaced in tests.
 */
export async function prepareFile(file, deps = {}) {
  const env = { ...whichDefaults(), ...deps };
  if (!file || !TYPES.includes(file.type)) throw new PictureProblem('not_picture');
  if (file.size > MAX_FILE) throw new PictureProblem('too_large');
  const url = env.createUrl(file);
  try {
    let image;
    try {
      image = await env.loadImage(url);
    } catch {
      throw new PictureProblem('not_picture');
    }
    let width = Number(image.naturalWidth) || 0;
    let height = Number(image.naturalHeight) || 0;
    if (width <= 0 || height <= 0) {
      // An SVG without a size of its own is drawn square at the largest size.
      if (file.type !== 'image/svg+xml') throw new PictureProblem('not_picture');
      width = MAX_SIDE;
      height = MAX_SIDE;
    }
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const drawnWidth = Math.max(1, Math.round(width * scale));
    const drawnHeight = Math.max(1, Math.round(height * scale));
    const canvas = env.createCanvas(drawnWidth, drawnHeight);
    const context = canvas.getContext('2d');
    if (!context) throw new PictureProblem('not_picture');
    context.drawImage(image, 0, 0, drawnWidth, drawnHeight);
    let blob = null;
    if (file.type !== 'image/jpeg') blob = await encode(canvas, 'image/png');
    if (!blob || file.type === 'image/jpeg' || blob.size > MAX_SEND) {
      // JPEG has no transparency: the plan's background would turn black.
      context.save();
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = 'Canvas'; // the system's own background, no colour of ours
      context.fillRect(0, 0, drawnWidth, drawnHeight);
      context.restore();
      blob = await encode(canvas, 'image/jpeg', 0.9);
    }
    if (!blob) throw new PictureProblem('not_picture');
    if (blob.size > MAX_SEND) throw new PictureProblem('too_large');
    return blob;
  } finally {
    env.revokeUrl(url);
  }
}

/** What the server answered to a refused upload, as a key of TEXTS. */
async function problemOf(response) {
  if (response.status === 413) return 'too_large';
  if (response.status === 400) {
    let message = '';
    try {
      message = String((await response.json())?.message ?? '');
    } catch {
      message = '';
    }
    if (/ratio/i.test(message)) return 'night_shape';
    if (/needs a day/i.test(message)) return 'not_saved';
    return 'not_picture';
  }
  return 'not_saved';
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function reasonOf(error) {
  const message = typeof error === 'string' ? error : error?.message;
  return typeof message === 'string' ? message.trim() : '';
}

/**
 * The rows in Setup: one per floor with a plan. `{ nodes, update(context) }`;
 * `nodes` is empty for anybody but an admin and before the first message.
 */
export function createRows() {
  const rows = new Map();
  const result = { nodes: [], update };
  function update(context) {
    const texts = textsOf(TEXTS, context.hass);
    const floors = context.hass?.user?.is_admin === false ? [] : (context.overview?.floors ?? []).filter(hasPlan);
    const seen = new Set();
    for (const floor of floors) {
      seen.add(floor.id);
      if (!rows.has(floor.id)) {
        const link = element('a', 'row');
        const round = element('span', 'round');
        round.appendChild(symbol('plan'));
        const text = element('span', 'text');
        const title = element('strong');
        const detail = element('span', 'small');
        text.append(title, detail);
        const arrow = element('span', 'arrow');
        arrow.appendChild(symbol('arrow'));
        link.append(round, text, arrow);
        rows.set(floor.id, { link, title, detail });
      }
      const row = rows.get(floor.id);
      const href = `${context.prefix || DEFAULT_PREFIX}/setup/picture/${encodeURIComponent(floor.id)}`;
      if (row.link.getAttribute('href') !== href) row.link.setAttribute('href', href);
      setText(row.title, texts.row);
      setText(row.detail, `${floor.name} · ${texts[pictureState(floor.picture)]}`);
    }
    for (const id of [...rows.keys()]) if (!seen.has(id)) rows.delete(id);
    result.nodes = floors.map((floor) => rows.get(floor.id).link);
  }
  return result;
}

/**
 * The sub page. Same interface as `setup-areas.js`: `nodes` are the boxes
 * directly in the tab's .content, `onNodes` tells when they change.
 * `options.prepare` replaces `prepareFile` in tests.
 */
export function create(onNodes = () => {}, options = {}) {
  const prepare = options.prepare ?? prepareFile;

  const head = element('div', 'wide way-back');
  const arrow = element('a', 'button round-only');
  arrow.appendChild(symbol('back'));
  const heading = element('h2');
  head.append(arrow, heading);

  const line = element('p', 'answer wide');
  line.setAttribute('role', 'status');
  const mark = element('span');
  const lineText = element('span');

  const box = element('section', 'box wide');
  const input = element('input');
  input.type = 'file';
  input.accept = TYPES.join(',');
  input.hidden = true;

  const align = createAlign();
  const loadingText = element('p', 'small');
  const lostText = element('p', 'small');

  const emptyBlock = element('div', 'stack');
  const emptyRound = element('span', 'round');
  emptyRound.appendChild(symbol('plan'));
  const emptyText = element('p');
  const emptyChoose = button('button main');
  emptyBlock.append(emptyRound, emptyText, emptyChoose);

  function button(className) {
    const node = element('button', className);
    node.type = 'button';
    return node;
  }

  function slot() {
    const block = element('div', 'stack');
    const title = element('h3');
    const image = element('img');
    image.style.maxWidth = '100%';
    // A small preview: 900 x 1170 px must not make the page screens long.
    image.style.maxHeight = '240px';
    image.style.width = 'auto';
    image.style.height = 'auto';
    image.style.objectFit = 'contain';
    image.style.display = 'block';
    const choose = button('button');
    const help = element('p', 'small');
    block.append(title, image, choose, help);
    return { block, title, image, choose, help };
  }
  const day = slot();
  const night = slot();

  const removeButton = button('button');
  const question = element('div', 'stack');
  const askText = element('p');
  const confirm = button('button danger');
  const keep = button('button');
  const answers = element('div', 'actions');
  answers.append(confirm, keep);
  question.append(askText, answers);
  const format = element('p', 'small');

  let context = null;
  let floorId = null;
  /** The message of the subscription: `{ day, night, points }`, or null before the first. */
  let pictures = null;
  let subscribed = null;
  let status = null;
  let busy = false;
  let asking = false;
  let lost = false;
  let stopped = false;
  let hidden = false;
  let markKind = null;
  let pending = null;
  let floorNodes = [];
  let focusTarget = null;

  const result = { nodes: [], stop, update };
  function publish() {
    result.nodes = hidden ? [] : [head, line, ...floorNodes];
    onNodes();
  }

  function idOf(path) {
    const raw = path?.[1];
    if (raw === undefined) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  function unsubscribe() {
    const token = subscribed;
    subscribed = null;
    if (token?.unsub) {
      try {
        token.unsub();
      } catch {
        // A closed connection has nothing to stop.
      }
    }
  }

  function subscribe() {
    const hass = context?.hass;
    if (!hass?.connection || subscribed?.id === floorId) return;
    unsubscribe();
    pictures = null;
    lost = false;
    const token = { id: floorId, unsub: null };
    subscribed = token;
    hass.connection
      .subscribeMessage(
        (received) => {
          if (subscribed !== token) return;
          pictures = received ?? { day: null, night: null, points: null };
          render();
        },
        { type: COMMAND_PICTURE, entry_id: floorId },
      )
      .then(
        (unsub) => {
          if (subscribed === token) token.unsub = unsub;
          else unsub();
        },
        () => {
          if (subscribed !== token) return;
          lost = true;
          render();
        },
      );
  }

  /** Runs one change: the answer stands where one pressed, and the focus stays. */
  async function run(action, done) {
    if (busy || !context) return;
    busy = true;
    asking = false;
    status = { kind: 'saving' };
    // The floor this was started for: the answer is no news on another floor's page.
    const started = floorId;
    render();
    let result;
    try {
      await action(started);
      result = { kind: done };
    } catch (error) {
      result = error instanceof PictureProblem ? { kind: 'problem', reason: error.reason } : { kind: 'error', reason: reasonOf(error) };
    }
    busy = false;
    if (floorId === started) status = result;
    if (!stopped) render();
  }

  async function send(kind, file, id) {
    const blob = await prepare(file);
    let response;
    try {
      response = await context.hass.fetchWithAuth(`${URL_PICTURE}/${encodeURIComponent(id)}/${kind}`, {
        method: 'POST',
        headers: { 'Content-Type': blob.type },
        body: blob,
      });
    } catch {
      throw new PictureProblem('no_answer');
    }
    if (!response.ok) throw new PictureProblem(await problemOf(response));
  }

  async function erase(id) {
    let response;
    try {
      response = await context.hass.fetchWithAuth(`${URL_PICTURE}/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      throw new PictureProblem('no_answer');
    }
    if (!response.ok) throw new PictureProblem('not_saved');
  }

  /** What was pressed may be gone after the change: the focus goes to its successor, not to the page. */
  function keepFocus(target) {
    focusTarget = target;
    settleFocus();
  }

  /** The new picture arrives by the subscription, maybe after the answer: wait for it. */
  function settleFocus() {
    if (!focusTarget || stopped || box.contains(document.activeElement)) {
      if (box.contains(document.activeElement)) focusTarget = null;
      return;
    }
    if (!focusTarget.isConnected || focusTarget.hidden) return;
    focusTarget.focus();
    focusTarget = null;
  }

  function choose(kind) {
    if (busy) return;
    pending = kind;
    input.value = '';
    input.click();
  }

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    const kind = pending;
    pending = null;
    if (file && kind) run((id) => send(kind, file, id), 'saved').then(() => keepFocus(day.choose));
  });
  emptyChoose.addEventListener('click', () => choose('day'));
  day.choose.addEventListener('click', () => choose('day'));
  night.choose.addEventListener('click', () => choose('night'));
  removeButton.addEventListener('click', () => {
    if (busy) return;
    asking = true;
    render();
    keep.focus();
  });
  keep.addEventListener('click', () => {
    asking = false;
    render();
    removeButton.focus();
  });
  confirm.addEventListener('click', () => {
    if (busy) return;
    run(erase, 'removed').then(() => keepFocus(emptyChoose));
  });

  function message(texts) {
    if (!status) return '';
    if (status.kind === 'saving') return texts.saving;
    if (status.kind === 'saved' || status.kind === 'removed') return texts[status.kind];
    if (status.kind === 'problem') return texts[status.reason] ?? texts.not_saved;
    return [texts.not_saved, status.reason || texts.no_answer].join(' ');
  }

  function setSlot(part, texts, title, picture, label, emptyLabel, help) {
    setText(part.title, title);
    setText(part.choose, picture ? texts.other : emptyLabel);
    part.choose.setAttribute('aria-disabled', busy ? 'true' : 'false');
    const src = picture?.url ?? null;
    part.image.hidden = !picture;
    if (src && part.image.getAttribute('src') !== src) part.image.setAttribute('src', src);
    if (!src && part.image.hasAttribute('src')) part.image.removeAttribute('src');
    part.image.setAttribute('alt', picture ? label : '');
    setText(part.help, picture ? '' : help);
    part.help.hidden = Boolean(picture);
  }

  function render() {
    if (!context || stopped) return;
    const texts = textsOf(TEXTS, context.hass);
    const floor = (context.overview?.floors ?? []).find((one) => one.id === floorId && hasPlan(one));
    setText(heading, texts.title.replace('{floor}', floor?.name ?? ''));
    arrow.setAttribute('href', `${context.prefix || DEFAULT_PREFIX}/setup`);
    arrow.setAttribute('aria-label', texts.back);

    let shown;
    if (!context.overview) {
      setText(loadingText, texts.loading);
      shown = [loadingText];
    } else if (!floor) {
      setText(lostText, texts.not_found);
      shown = [lostText];
    } else if (lost && !pictures) {
      setText(lostText, texts.no_answer);
      shown = [lostText];
    } else if (!pictures) {
      setText(loadingText, texts.loading);
      shown = [loadingText];
    } else if (!pictures.day) {
      setText(emptyText, texts.no_picture);
      setText(emptyChoose, texts.choose);
      emptyChoose.setAttribute('aria-disabled', busy ? 'true' : 'false');
      shown = [emptyBlock, format];
    } else {
      setSlot(day, texts, texts.day_title, pictures.day, texts.preview_day, texts.choose, '');
      setSlot(night, texts, texts.night_title, pictures.night, texts.preview_night, texts.choose, texts.night_help);
      setText(removeButton, texts.remove);
      removeButton.setAttribute('aria-disabled', busy ? 'true' : 'false');
      setText(askText, texts.ask);
      setText(confirm, texts.remove);
      setText(keep, texts.keep);
      confirm.setAttribute('aria-disabled', busy ? 'true' : 'false');
      shown = [day.block, night.block, asking ? question : removeButton, format];
    }
    setText(format, texts.format);
    setChildren(box, [...shown, input]);
    if (pictures?.day) {
      align.update({ hass: context.hass, floorId, day: pictures.day, points: pictures.points });
      floorNodes = [align.node, box];
    } else {
      floorNodes = [box];
    }

    const text = message(texts);
    const icon = status?.kind === 'saved' || status?.kind === 'removed' ? 'check' : status?.kind === 'error' || status?.kind === 'problem' ? 'problem' : null;
    if (icon !== markKind) {
      markKind = icon;
      setChildren(mark, icon ? [symbol(icon)] : []);
    }
    setText(lineText, text);
    setChildren(line, text ? [mark, lineText] : []);
    const lineClass = icon === 'problem' ? 'answer problem wide' : 'answer wide';
    if (line.className !== lineClass) line.className = lineClass;
    publish();
    settleFocus();
  }

  function update(next) {
    context = next;
    // Only an admin has the page; anybody else gets no nodes at all.
    if (next.hass?.user?.is_admin === false) {
      hidden = true;
      publish();
      return;
    }
    hidden = false;
    const id = idOf(next.path);
    if (id !== floorId) {
      floorId = id;
      status = null;
      asking = false;
      pictures = null;
      unsubscribe();
    }
    if (floorId) subscribe();
    render();
  }

  function stop() {
    stopped = true;
    align.stop();
    unsubscribe();
  }

  return result;
}
