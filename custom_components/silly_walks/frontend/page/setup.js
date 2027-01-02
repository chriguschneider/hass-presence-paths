// Tab Setup, admins only: who sees the page, whether it is in the sidebar, and
// the way to the forms where floors are set up (ADR-0011). Home Assistant stores
// the two settings; this tab sends a change at once and keeps nothing itself
// except when it was saved.
import { DEFAULT_PREFIX, floorName } from './house.js';
import { symbol } from './icons.js';
import { LAUGH_MS, createJoke } from './quips.js';
import * as areaSetup from './setup-areas.js';
import * as household from './setup-household.js';
import * as pictureSetup from './setup-picture.js';
import { setChildren, setText, textsOf } from './texts.js';

/** The panel settings are stored by Home Assistant under this address. */
export const PANEL = 'silly_walks';
/** The command that saves whether the page keeps to plain words (admins only). */
export const COMMAND_PAGE_SAVE = 'silly_walks/page/save';
/** The integration's page, where floors, rooms and sensors are set up. */
export const FORMS_PATH = '/config/integrations/integration/silly_walks';
/** A new element made this long after a save shows "Saved" again. */
export const SAVED_HOLD_MS = 10000;

export const TEXTS = {
  en: {
    areas: 'Areas',
    rooms: 'Rooms',
    rooms_count: '{count} rooms',
    rooms_count_one: '{count} room',
    rooms_detectors: '{count} with detectors',
    floors: 'Floors and plan',
    floors_count: '{count} floors',
    floors_count_one: '{count} floor',
    floors_plan: '{count} with a plan',
    connections: 'Connections',
    presence_sensors: 'Presence sensors',
    sensors_none: 'None set up',
    sensors_answer: '{count} answer',
    sensors_silent: '{count} silent: {floors}',
    page: 'This page',
    sidebar: 'Show in the sidebar',
    who: 'Who sees this page',
    admins: 'Admins',
    everybody: 'Everybody',
    saving: 'Saving',
    saved: 'Saved',
    not_saved: 'Not saved.',
    no_answer: 'Home Assistant does not answer.',
    help_everybody: '"Everybody" shows the floors a user may read anyway. Changing something stays with admins.',
    help_sidebar: 'Without the sidebar the page stays at /silly_walks, for example for a link on a dashboard.',
    help_hide: 'Everybody can hide the page for themselves by editing their own sidebar.',
    humour: 'I have no sense of humour',
    humour_help: 'Plain words only, and no silly walks.',
    saved_plain_on: 'Saved. The funniest joke in the world is locked away. Nobody was hurt.',
    saved_plain_off: 'Saved. Careful, a deadly joke: read one word at a time.',
  },
  de: {
    areas: 'Bereiche',
    rooms: 'Räume',
    rooms_count: '{count} Räume',
    rooms_count_one: '{count} Raum',
    rooms_detectors: '{count} mit Meldern',
    floors: 'Stockwerke und Plan',
    floors_count: '{count} Stockwerke',
    floors_count_one: '{count} Stockwerk',
    floors_plan: '{count} mit Plan',
    connections: 'Verbindungen',
    presence_sensors: 'Präsenzsensoren',
    sensors_none: 'Keine eingerichtet',
    sensors_answer: '{count} melden sich',
    sensors_silent: '{count} still: {floors}',
    page: 'Diese Seite',
    sidebar: 'In der Seitenleiste zeigen',
    who: 'Wer sieht diese Seite',
    admins: 'Admins',
    everybody: 'Alle',
    saving: 'Speichert',
    saved: 'Gespeichert',
    not_saved: 'Nicht gespeichert.',
    no_answer: 'Home Assistant antwortet nicht.',
    help_everybody:
      '«Alle» zeigt die Stockwerke, die ein Benutzer ohnehin lesen darf. Etwas ändern bleibt den Admins vorbehalten.',
    help_sidebar: 'Ohne Seitenleiste bleibt die Seite unter /silly_walks, zum Beispiel für einen Link auf einem Dashboard.',
    help_hide: 'Alle können die Seite für sich ausblenden, indem sie ihre eigene Seitenleiste bearbeiten.',
    humour: 'Ich verstehe keinen Humor',
    humour_help: 'Nur klare Worte, und keine albernen Gänge.',
    saved_plain_on: 'Gespeichert. Der tödlichste Witz der Welt ist weggesperrt. Es gab keine Verletzten.',
    saved_plain_off: 'Gespeichert. Vorsicht, tödlicher Witz: nur Wort für Wort lesen.',
  },
};

const DETECTOR_CLASSES = ['motion', 'occupancy', 'presence', 'moving'];

/**
 * Whether a signal of the overview is a detector: the same rule as the engine's
 * `kind_of` (engine/signals.py), from its domain and device class.
 */
export function isDetector(signal) {
  return signal?.detector === true || (signal?.domain === 'binary_sensor' && DETECTOR_CLASSES.includes(signal?.device_class));
}

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));
const many = (texts, name, count) => fill(count === 1 ? (texts[`${name}_one`] ?? texts[name]) : texts[name], { count });

/** The line under Rooms: "4 rooms, 3 with detectors". Parts with 0 are left out; empty before the first message. */
export function roomsLine(overview, texts) {
  if (!overview) return '';
  const rooms = (overview.floors ?? []).flatMap((floor) => floor.rooms ?? []);
  const withDetectors = rooms.filter((room) => (room.sensors?.length ?? 0) > 0 || (room.signals ?? []).some(isDetector)).length;
  const parts = [];
  if (rooms.length > 0) parts.push(many(texts, 'rooms_count', rooms.length));
  if (withDetectors > 0) parts.push(fill(texts.rooms_detectors, { count: withDetectors }));
  return parts.join(', ');
}

/** The line under Floors and plan: "2 floors, 1 with a plan". */
export function floorsLine(overview, texts) {
  if (!overview) return '';
  const floors = (overview.floors ?? []).filter((floor) => !floor.group);
  const withPlan = floors.filter((floor) => floor.plan).length;
  const parts = [];
  if (floors.length > 0) parts.push(many(texts, 'floors_count', floors.length));
  if (withPlan > 0) parts.push(fill(texts.floors_plan, { count: withPlan }));
  return parts.join(', ');
}

/**
 * The rows of "Areas": `{ id, href | path, icon, title(texts), detail(texts, overview) }`.
 * A `path` is below `<prefix>/setup/`. Later slices add rows and change where they lead.
 */
export const AREAS = [
  {
    id: 'rooms',
    path: 'areas',
    icon: 'sofa',
    title: (texts) => texts.rooms,
    detail: (texts, overview) => roomsLine(overview, texts),
  },
  {
    id: 'floors',
    href: FORMS_PATH,
    icon: 'plan',
    title: (texts) => texts.floors,
    detail: (texts, overview) => floorsLine(overview, texts),
  },
  {
    id: 'people',
    path: 'people',
    icon: 'people',
    title: (texts, own) => own.people,
    detail: (texts, overview, own) => household.peopleLine(overview, own),
  },
  {
    id: 'house',
    path: 'house',
    icon: 'home',
    title: (texts, own) => own.house,
    detail: (texts, overview, own) => household.houseLine(overview, own),
  },
];

/**
 * What the presence sensors say, from the overview: `{ total, silent, floors }`,
 * each sensor id counted once; `floors` are the names of the floors of silent ones.
 */
export function sensorCounts(overview, hass) {
  const ids = new Set();
  const silent = new Set();
  const names = [];
  for (const floor of overview?.floors ?? []) {
    for (const sensor of floor.sensors ?? []) {
      ids.add(sensor.id);
      if (sensor.offline_since === null || sensor.offline_since === undefined) continue;
      silent.add(sensor.id);
      const name = floorName(floor, hass);
      if (!names.includes(name)) names.push(name);
    }
  }
  return { total: ids.size, silent: silent.size, floors: names };
}

/** When the last change was saved. It outlives the element: Home Assistant rebuilds the page after a save. */
let savedAt = null;

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/** What Home Assistant answered, as text: the `message` of its error, else nothing. */
function reasonOf(error) {
  const message = typeof error === 'string' ? error : error?.message;
  return typeof message === 'string' ? message.trim() : '';
}

function createAreas() {
  const node = element('section', 'box');
  const pictureRows = pictureSetup.createRows();
  const heading = element('h2');
  const rows = AREAS.map((area) => {
    const link = element('a', 'row');
    if (area.href) link.setAttribute('href', area.href);
    const round = element('span', 'round');
    round.appendChild(symbol(area.icon));
    const text = element('span', 'text');
    const title = element('strong');
    const detail = element('span', 'small');
    text.append(title, detail);
    const arrow = element('span', 'arrow');
    arrow.appendChild(symbol('arrow'));
    link.append(round, text, arrow);
    return { area, link, title, detail };
  });
  const place = () => setChildren(node, [heading, ...rows.map((row) => row.link), ...pictureRows.nodes]);
  place();
  return {
    node,
    /** The way back from a page behind a row: the focus returns to that row. */
    focusRow(id) {
      rows.find((row) => row.area.id === id)?.link.focus();
    },
    update(context) {
      const texts = textsOf(TEXTS, context.hass);
      setText(heading, texts.areas);
      pictureRows.update(context);
      place();
      for (const row of rows) {
        if (row.area.path) {
          const href = `${context.prefix || DEFAULT_PREFIX}/setup/${row.area.path}`;
          if (row.link.getAttribute('href') !== href) row.link.setAttribute('href', href);
        }
        const own = textsOf(household.TEXTS, context.hass);
        setText(row.title, row.area.title(texts, own));
        setText(row.detail, row.area.detail(texts, context.overview, own));
      }
    },
  };
}

function createConnections() {
  const node = element('section', 'box');
  const heading = element('h2');
  const row = element('div', 'row');
  const round = element('span', 'round');
  round.appendChild(symbol('presence'));
  const mark = element('span', 'mark little');
  round.appendChild(mark);
  const text = element('span', 'text');
  const title = element('strong');
  const detail = element('span', 'small');
  text.append(title, detail);
  row.append(round, text);
  node.append(heading, row);
  let markKind = null;
  return {
    node,
    update(context) {
      const texts = textsOf(TEXTS, context.hass);
      setText(heading, texts.connections);
      setText(title, texts.presence_sensors);
      const { total, silent, floors } = sensorCounts(context.overview, context.hass);
      let line = '';
      let kind = null;
      if (context.overview) {
        if (total === 0) {
          line = texts.sensors_none;
        } else {
          line = fill(texts.sensors_answer, { count: total - silent });
          kind = silent === 0 ? 'ok' : 'notice';
          if (silent > 0) line = `${line}, ${fill(texts.sensors_silent, { count: silent, floors: floors.join(', ') })}`;
        }
      }
      setText(detail, line);
      if (kind !== markKind) {
        markKind = kind;
        mark.className = kind ? `mark little ${kind}` : 'mark little';
        setChildren(mark, kind ? [symbol(kind === 'ok' ? 'check' : 'notice')] : []);
      }
      mark.hidden = kind === null;
    },
  };
}

function createPage(getContext) {
  const node = element('section', 'box third');
  const heading = element('h2');

  const sidebarRow = element('label', 'row toggle');
  const sidebarText = element('span', 'text');
  const sidebar = element('input', 'switch');
  sidebar.type = 'checkbox';
  sidebar.setAttribute('role', 'switch');
  sidebar.addEventListener('change', () => getContext().change('show_in_sidebar', sidebar.checked));
  sidebarRow.append(sidebarText, sidebar);

  const whoRow = element('fieldset', 'row wrapping');
  const legend = element('legend', 'sr-only');
  const whoText = element('span', 'text');
  whoText.setAttribute('aria-hidden', 'true');
  const group = element('div', 'choice');
  const choices = [
    { value: true, key: 'admins' },
    { value: false, key: 'everybody' },
  ].map((choice) => {
    const label = element('label');
    const input = element('input');
    input.type = 'radio';
    input.name = 'require_admin';
    input.addEventListener('change', () => {
      if (input.checked) getContext().change('require_admin', choice.value);
    });
    const span = element('span');
    label.append(input, span);
    return { ...choice, label, input, span };
  });
  group.append(...choices.map((choice) => choice.label));
  whoRow.append(legend, whoText, group);

  // "I have no sense of humour": on means plain words only, the joke locked away.
  const humourRow = element('label', 'row toggle');
  const joke = createJoke();
  const humourText = element('span', 'text');
  const humourTitle = element('strong');
  const humourHelp = element('span', 'small');
  humourText.append(humourTitle, humourHelp);
  const humour = element('input', 'switch');
  humour.type = 'checkbox';
  humour.setAttribute('role', 'switch');
  humour.addEventListener('change', () => getContext().change('plain', humour.checked));
  humourRow.append(joke, humourText, humour);

  // What came of a change. Without anything to say it has no children, so
  // that .answer:empty takes no room; it stays, as a live region must.
  const line = element('p', 'answer');
  line.setAttribute('role', 'status');
  const mark = element('span');
  const lineText = element('span');

  const help = [element('p', 'small'), element('p', 'small'), element('p', 'small')];
  const helps = element('div', 'stack');
  helps.append(...help);
  node.append(heading, sidebarRow, whoRow, humourRow, line, helps);

  let markKind = null;
  // What the sheet shows follows `plain`; a change made here laughs first.
  let sheetPlain = null;
  let laughTimer = null;
  function setSheet(state) {
    if (joke.getAttribute('data-state') !== state) joke.setAttribute('data-state', state);
  }
  function followSheet(plain) {
    if (plain === sheetPlain) return;
    const first = sheetPlain === null;
    sheetPlain = plain;
    if (laughTimer !== null) clearTimeout(laughTimer);
    laughTimer = null;
    if (!plain) {
      setSheet('open');
    } else if (first || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
      setSheet('locked');
    } else {
      setSheet('laughing');
      laughTimer = setTimeout(() => {
        laughTimer = null;
        setSheet('locked');
      }, LAUGH_MS);
    }
  }
  return {
    node,
    update(context, view) {
      const texts = textsOf(TEXTS, context.hass);
      setText(heading, texts.page);
      setText(sidebarText, texts.sidebar);
      setText(legend, texts.who);
      setText(whoText, texts.who);
      for (const choice of choices) setText(choice.span, texts[choice.key]);
      sidebar.checked = view.sidebar;
      for (const choice of choices) choice.input.checked = view.requireAdmin === choice.value;
      const busy = view.saving || !view.known;
      sidebar.disabled = busy;
      for (const choice of choices) choice.input.disabled = busy;
      // Not disabled while it saves: a disabled switch would lose the focus.
      setText(humourTitle, texts.humour);
      setText(humourHelp, texts.humour_help);
      humour.checked = view.plain;
      followSheet(view.plain);
      const status = view.status;
      const message = status
        ? status.kind === 'saving'
          ? texts.saving
          : status.kind === 'saved'
            ? (status.plain === undefined ? texts.saved : texts[status.plain ? 'saved_plain_on' : 'saved_plain_off'])
            : [texts.not_saved, status.reason || texts.no_answer].join(' ')
        : '';
      const icon = status?.kind === 'saved' ? 'check' : status?.kind === 'error' ? 'problem' : null;
      if (icon !== markKind) {
        markKind = icon;
        setChildren(mark, icon ? [symbol(icon)] : []);
      }
      setText(lineText, message);
      setChildren(line, message ? [mark, lineText] : []);
      const lineClass = status?.kind === 'error' ? 'answer problem' : 'answer';
      if (line.className !== lineClass) line.className = lineClass;
      setText(help[0], texts.help_everybody);
      setText(help[1], texts.help_sidebar);
      setText(help[2], texts.help_hide);
    },
  };
}

/** The tab: Areas and Connections in the wide column, This page beside it. Same interface as every tab. */
export function create() {
  const node = element('div', 'content');
  const areas = createAreas();
  const connections = createConnections();
  const column = element('div', 'two-thirds setup-col');
  column.append(areas.node, connections.node);
  let context = null;
  /** `{ kind: 'saving' | 'saved' | 'error', reason? }` or null. */
  let status = savedAt !== null && Date.now() - savedAt < SAVED_HOLD_MS ? { kind: 'saved' } : null;
  /** What was chosen and not yet seen in `hass.panels`, with the panels it was chosen against. */
  let chosen = {};
  let chosenPanels = null;
  /** What was chosen for `plain` until the overview says so too; null when nothing is pending. */
  let chosenPlain = null;
  let saving = false;
  let stopped = false;

  const page = createPage(() => ({ change }));
  let inAreas = false;
  let inPicture = false;
  // The boxes of the sub page stand directly in this .content, so the width
  // rules of the shared design reach them; the sub page says when they change.
  const sub = areaSetup.create(place);
  const picture = pictureSetup.create(place);
  const people = household.create(place);
  let inHousehold = null;
  function place() {
    setChildren(
      node,
      inAreas ? sub.nodes : inPicture ? picture.nodes : inHousehold ? people.nodes : [column, page.node],
    );
  }
  place();

  function render() {
    if (!context) return;
    inAreas = context.path?.[0] === 'areas';
    inPicture = context.path?.[0] === 'picture';
    const before = inHousehold;
    inHousehold = ['people', 'house'].includes(context.path?.[0]) ? context.path[0] : null;
    place();
    if (inHousehold) {
      people.update(context);
      return;
    }
    people.idle();
    if (before) areas.focusRow(before);
    if (inAreas) {
      sub.update(context);
      return;
    }
    if (inPicture) {
      picture.update(context);
      return;
    }
    const panel = context.hass?.panels?.[PANEL];
    // Home Assistant has sent new panels: what it stored counts again.
    if (context.hass?.panels !== chosenPanels && !saving) chosen = {};
    const pick = (key, fallback) => (key in chosen ? chosen[key] : (panel?.[key] ?? fallback));
    if (chosenPlain !== null && !saving && (context.overview?.plain === true) === chosenPlain) chosenPlain = null;
    areas.update(context);
    connections.update(context);
    page.update(context, {
      known: Boolean(panel),
      saving,
      status,
      sidebar: pick('show_in_sidebar', true) === true,
      requireAdmin: pick('require_admin', true) === true,
      plain: chosenPlain ?? context.overview?.plain === true,
    });
  }

  /** `plain` is stored by Silly Walks for everybody, not by Home Assistant's panel settings. */
  async function changePlain(value) {
    const hass = context?.hass;
    if (!hass || saving) {
      render();
      return;
    }
    saving = true;
    status = { kind: 'saving' };
    savedAt = null;
    chosenPlain = value;
    render();
    try {
      await hass.callWS({ type: COMMAND_PAGE_SAVE, plain: value });
      status = { kind: 'saved', plain: value };
      savedAt = Date.now();
    } catch (error) {
      chosenPlain = null;
      status = { kind: 'error', reason: reasonOf(error) };
    }
    saving = false;
    if (!stopped) render();
  }

  async function change(key, value) {
    if (key === 'plain') return changePlain(value);
    const hass = context?.hass;
    if (!hass || saving) return;
    saving = true;
    status = { kind: 'saving' };
    savedAt = null;
    chosen = { [key]: value };
    chosenPanels = hass.panels;
    render();
    try {
      await hass.callWS({ type: 'frontend/update_panel', url_path: PANEL, [key]: value });
      status = { kind: 'saved' };
      savedAt = Date.now();
    } catch (error) {
      chosen = {};
      status = { kind: 'error', reason: reasonOf(error) };
    }
    saving = false;
    if (!stopped) render();
  }

  return {
    node,
    update(next) {
      context = next;
      render();
    },
    stop() {
      // Home Assistant rebuilds the page after a save, which also ends this
      // tab, but then the node is no longer in the document. Only a tab that is
      // left while the page stays forgets the save.
      if (node.isConnected) savedAt = null;
      stopped = true;
      sub.stop();
      picture.stop();
      people.stop();
    },
  };
}
