// Section Needs you of Today: the whole width, only when something needs
// somebody (ADR-0011): the repairs of Silly Walks, sensors that are silent and
// floors that are not running. One small function makes the rows of each kind,
// so later slices can add kinds. The number of rows is the number `needs()` of
// status.js counts, which is also the number on the tab. Everything that comes
// from outside goes into `textContent`.
import { durationText } from '../heat.js';
import { textsFor } from '../texts.js';
import { roomHref } from './house.js';
import { symbol } from './icons.js';
import { STUCK_KEY, createQuip, quipOf } from './quips.js';
import { needs } from './status.js';
import { languageCode, setChildren, setText, textsOf } from './texts.js';

export const TEXTS = {
  en: {
    heading: 'Needs you',
    notice: 'Notice',
    problem: 'Problem',
    view: 'View',
    silent: '{sensor} is silent',
    silent_where: 'On {floor}, for {duration}.',
    unknown_floor: 'Until it is back, the floor is unknown.',
    others_go_on: 'The others go on.',
    not_running: '{floor} is not running',
    nothing_known: 'Nothing is known about it.',
    found: 'Silly Walks found a problem on {floor}.',
  },
  de: {
    heading: 'Braucht dich',
    notice: 'Hinweis',
    problem: 'Problem',
    view: 'Ansehen',
    silent: '{sensor} ist still',
    silent_where: 'Auf {floor}, seit {duration}.',
    unknown_floor: 'Bis er wieder da ist, ist das Stockwerk unbekannt.',
    others_go_on: 'Die anderen zählen weiter.',
    not_running: '{floor} läuft nicht',
    nothing_known: 'Dort ist nichts bekannt.',
    found: 'Silly Walks hat auf {floor} ein Problem gefunden.',
  },
};

export const REPAIRS_PATH = '/config/repairs';
export const INTEGRATION_PATH = '/config/integrations/integration/silly_walks';
/** The minutes of a silent sensor are brought up to date this often. */
export const TICK_MS = 60000;

function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all));
}

const isSilent = (sensor) => sensor.offline_since !== null && sensor.offline_since !== undefined;
const isSevere = (repair) => repair.severity === 'error' || repair.severity === 'critical';

/** Seconds since `since` (seconds since 1970); a clock that is a bit wrong never gives less than 0. */
export function silentSeconds(since, nowMs) {
  return Math.max(0, nowMs / 1000 - since);
}

function floorName(overview, id) {
  return (overview.floors ?? []).find((floor) => floor.id === id)?.name ?? '';
}

/**
 * The text of a repair from the translations of the integration, or '' when
 * there is none: no function, it throws, or the key is unknown.
 */
function localized(localize, key, part, placeholders) {
  if (typeof localize !== 'function') return '';
  try {
    const text = localize(`component.silly_walks.issues.${key}.${part}`, placeholders ?? {});
    return typeof text === 'string' ? text : '';
  } catch {
    return '';
  }
}

/** Rows of the repairs: `severe` ones or the other ones. */
function repairRows(overview, texts, localize, severe, prefix) {
  const seen = new Map();
  const rows = [];
  for (const repair of overview.repairs ?? []) {
    const id = `repair:${repair.floor}:${repair.key}`;
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    if (isSevere(repair) !== severe) continue;
    const title = localized(localize, repair.key, 'title', repair.placeholders);
    rows.push({
      key: `${id}:${n}`,
      state: isSevere(repair) ? 'problem' : 'notice',
      title: title || fill(texts.found, { floor: floorName(overview, repair.floor) }),
      quip: repair.key === STUCK_KEY ? 'stuck' : null,
      text: localized(localize, repair.key, 'description', repair.placeholders),
      // A repair of a room goes to the room, any other to the repairs.
      href: typeof repair.room === 'string' && repair.room ? roomHref(prefix, repair.room) : REPAIRS_PATH,
    });
  }
  return rows;
}

function silentRows(overview, texts, cardTexts, nowMs) {
  const rows = [];
  const counted = new Set();
  for (const floor of overview.floors ?? []) {
    const sensors = floor.sensors ?? [];
    const all = sensors.every(isSilent);
    for (const sensor of sensors) {
      // The same sensor in two elements is one row: the first one wins.
      if (counted.has(sensor.id)) continue;
      counted.add(sensor.id);
      if (!isSilent(sensor)) continue;
      const where = fill(texts.silent_where, {
        floor: floor.name,
        duration: durationText(cardTexts, silentSeconds(sensor.offline_since, nowMs)),
      });
      rows.push({
        key: `sensor:${floor.id}:${sensor.id}`,
        state: 'notice',
        title: fill(texts.silent, { sensor: sensor.name }),
        text: `${where} ${all ? texts.unknown_floor : texts.others_go_on}`,
        href: INTEGRATION_PATH,
        silent: true,
      });
    }
  }
  return rows;
}

function floorRows(overview, texts) {
  return (overview.floors ?? [])
    .filter((floor) => !floor.loaded)
    .map((floor) => ({
      key: `floor:${floor.id}`,
      state: 'notice',
      title: fill(texts.not_running, { floor: floor.name }),
      text: texts.nothing_known,
      href: INTEGRATION_PATH,
    }));
}

/**
 * The rows in the order they are shown: severe repairs, silent sensors, floors
 * that are not running, the other repairs. Each is
 * `{ key, state, title, text, href, silent? }`; `text` may be ''.
 */
export function needRows(overview, hass, { nowMs = Date.now(), localize = hass?.localize, prefix } = {}) {
  if (!overview) return [];
  const texts = textsOf(TEXTS, hass);
  return [
    ...repairRows(overview, texts, localize, true, prefix),
    ...silentRows(overview, texts, textsFor(hass), nowMs),
    ...floorRows(overview, texts),
    ...repairRows(overview, texts, localize, false, prefix),
  ];
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function createRow() {
  const node = element('div', 'row');
  node.setAttribute('role', 'listitem');
  const mark = element('span');
  const signs = { notice: symbol('notice'), problem: symbol('problem') };
  mark.appendChild(signs.notice);
  const word = element('span', 'sr-only');
  const text = element('div', 'text');
  const title = element('strong');
  // The plain title keeps its own node, and the expression is no part of any label.
  const titleText = element('span');
  const quip = createQuip();
  title.append(titleText, quip.node);
  const small = element('p', 'small');
  const actions = element('div', 'actions');
  const button = element('a', 'button');
  actions.appendChild(button);
  text.append(title, small, actions);
  node.append(mark, word, text);
  let state = null;
  return {
    node,
    fill(spec, { texts, admin, main, hass, plain }) {
      if (state !== spec.state) {
        state = spec.state;
        mark.className = `mark little ${state}`;
        mark.replaceChildren(signs[state]);
      }
      setText(word, texts[state]);
      setText(titleText, spec.title);
      quip.set(spec.quip ? quipOf(spec.quip, hass, plain) : '');
      setText(small, spec.text);
      small.hidden = spec.text === '';
      // An admin only: somebody else sees no button, not a disabled one.
      actions.hidden = !admin;
      if (!admin) return;
      setText(button, texts.view);
      button.setAttribute('aria-label', `${texts.view}: ${spec.title}`);
      button.setAttribute('href', spec.href);
      const className = main ? 'button main' : 'button plain';
      if (button.className !== className) button.className = className;
    },
  };
}

function create() {
  const node = element('section', 'box wide');
  const heading = element('h2');
  const list = element('div');
  list.setAttribute('role', 'list');
  node.append(heading, list);
  const open = new Map();
  /** Translations of the repairs by language: `{ localize }`, once per language. */
  const translations = new Map();
  let last = null;
  let timer = null;
  let stopped = false;

  function ensureTranslations(hass, overview) {
    const language = languageCode(hass);
    if (translations.has(language) || !(overview.repairs?.length > 0)) return;
    const entry = { localize: null };
    translations.set(language, entry);
    if (typeof hass?.loadBackendTranslation !== 'function') return;
    let promise;
    try {
      promise = Promise.resolve(hass.loadBackendTranslation('issues', 'silly_walks'));
    } catch {
      return;
    }
    promise.then(
      (localize) => {
        // The function that arrives knows the new texts; without one, the next hass does.
        if (typeof localize === 'function') entry.localize = localize;
        if (!stopped && last) render();
      },
      () => {},
    );
  }

  function render() {
    const { hass, overview, data } = last;
    const texts = textsOf(TEXTS, hass);
    ensureTranslations(hass, overview);
    const entry = translations.get(languageCode(hass));
    // Old data: the rows stay and the minutes stop where the data stopped.
    const since = data?.since ?? null;
    const nowMs = since ?? Date.now();
    const rows = needRows(overview, hass, {
      nowMs,
      localize: entry?.localize ?? hass?.localize,
      prefix: last.prefix,
    });
    const admin = hass?.user?.is_admin === true;
    setText(heading, texts.heading);
    const keys = new Set(rows.map((row) => row.key));
    for (const key of [...open.keys()]) if (!keys.has(key)) open.delete(key);
    const nodes = rows.map((spec, index) => {
      if (!open.has(spec.key)) open.set(spec.key, createRow());
      const row = open.get(spec.key);
      row.fill(spec, { texts, admin, main: index === 0, hass, plain: overview.plain });
      return row.node;
    });
    setChildren(list, nodes);
    const ticking = since === null && rows.some((row) => row.silent);
    if (ticking && timer === null) {
      timer = setInterval(() => {
        if (last) render();
      }, TICK_MS);
    } else if (!ticking && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    node,
    update(context) {
      last = context;
      stopped = false;
      render();
    },
    stop() {
      stopped = true;
      last = null;
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
  };
}

export const section = {
  id: 'needs',
  create,
  visible: (context) => needs(context.overview).count > 0,
};
