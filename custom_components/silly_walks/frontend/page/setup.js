// Tab Setup, admins only: who sees the page, whether it is in the sidebar, and
// the way to the forms where floors are set up (ADR-0011). Home Assistant stores
// the two settings; this tab sends a change at once and keeps nothing itself
// except when it was saved.
import { DEFAULT_PREFIX } from './house.js';
import { symbol } from './icons.js';
import { LAUGH_MS, createJoke } from './quips.js';
import * as areaSetup from './setup-areas.js';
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
    floors: 'Floors, rooms and sensors',
    areas_row: 'Floors and rooms on the page',
    floor_one: '{count} floor',
    floor_many: '{count} floors',
    room_one: '{count} room',
    room_many: '{count} rooms',
    sensor_one: '{count} sensor',
    sensor_many: '{count} sensors',
    no_floor: 'No floor yet',
    areas_help: 'They are set up in the forms of the integration.',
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
    floors: 'Stockwerke, Räume und Sensoren',
    areas_row: 'Stockwerke und Räume auf der Seite',
    floor_one: '{count} Stockwerk',
    floor_many: '{count} Stockwerke',
    room_one: '{count} Raum',
    room_many: '{count} Räume',
    sensor_one: '{count} Sensor',
    sensor_many: '{count} Sensoren',
    no_floor: 'Noch kein Stockwerk',
    areas_help: 'Du richtest sie in den Formularen der Integration ein.',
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

/** The line under a number of things: "2 floors, 8 rooms". Parts with 0 are left out. */
function plural(texts, name, count) {
  return texts[`${name}_${count === 1 ? 'one' : 'many'}`].replace('{count}', String(count));
}

/**
 * What is set, from the overview: floors, rooms and sensors of all floors.
 * Empty before the first message.
 */
export function counts(overview, texts) {
  if (!overview) return '';
  // Only an element with a plan is a floor; the others are groups of rooms.
  const floors = (overview.floors ?? []).filter((floor) => floor.plan !== false);
  if (floors.length === 0) return texts.no_floor;
  const sum = (key) => floors.reduce((total, floor) => total + (floor[key]?.length ?? 0), 0);
  return [
    ['floor', floors.length],
    ['room', sum('rooms')],
    ['sensor', sum('sensors')],
  ]
    .filter(([, count]) => count > 0)
    .map(([name, count]) => plural(texts, name, count))
    .join(', ');
}

/**
 * The rows of "Areas": `{ id, href, icon, title(texts), detail(texts, overview) }`.
 * Later stages add areas here.
 */
export const AREAS = [
  {
    id: 'floors',
    href: FORMS_PATH,
    icon: 'floor',
    title: (texts) => texts.floors,
    detail: (texts, overview) => counts(overview, texts),
    help: (texts) => texts.areas_help,
  },
  {
    id: 'areas',
    path: 'areas',
    icon: 'plan',
    title: (texts) => texts.areas_row,
    detail: () => '',
    help: () => '',
  },
];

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
    const note = element('span', 'small');
    text.append(title, detail, note);
    const arrow = element('span', 'arrow');
    arrow.appendChild(symbol('arrow'));
    link.append(round, text, arrow);
    return { area, link, title, detail, note };
  });
  const place = () => setChildren(node, [heading, ...rows.map((row) => row.link), ...pictureRows.nodes]);
  place();
  return {
    node,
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
        setText(row.title, row.area.title(texts));
        setText(row.detail, row.area.detail(texts, context.overview));
        const help = row.area.help?.(texts) ?? '';
        setText(row.note, help);
        row.note.hidden = help === '';
      }
    },
  };
}

function createPage(getContext) {
  const node = element('section', 'box');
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

/** The tab: two boxes, Areas and This page. Same interface as every tab. */
export function create() {
  const node = element('div', 'content');
  const areas = createAreas();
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
  function place() {
    setChildren(node, inAreas ? sub.nodes : inPicture ? picture.nodes : [areas.node, page.node]);
  }
  place();

  function render() {
    if (!context) return;
    inAreas = context.path?.[0] === 'areas';
    inPicture = context.path?.[0] === 'picture';
    place();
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
    },
  };
}
