// Setup > "Who sees the page", admins only (ADR-0015): the row in "This page"
// with who is switched off, and the sub page `setup/viewers` with one switch per
// user. A switch saves at once; the elements stay where they are, so the focus
// stays over a save. Names are written with textContent, never as markup.
import { DEFAULT_PREFIX } from './house.js';
import { symbol } from './icons.js';
import { setChildren, setText, textsOf } from './texts.js';

export const COMMAND_VIEWERS = 'silly_walks/viewers';
export const COMMAND_VIEWERS_SAVE = 'silly_walks/viewers/save';
/** The panel whose old setting "Admins" is cleared with the first change. */
export const PANEL = 'silly_walks';

// The panel record that the first change cleared of "Admins": `hass.panels` may lag behind it.
let clearedPanel = null;

/** Whether Home Assistant still holds the former choice "Admins" for the page. */
export function formerAdmins(hass) {
  const panel = hass?.panels?.[PANEL];
  return panel?.require_admin === true && panel !== clearedPanel;
}

export const TEXTS = {
  en: {
    row: 'Who sees the page',
    everybody: 'Everybody',
    admins_only: 'Admins only',
    everybody_but: 'Everybody but {names}',
    everybody_but_many: 'Everybody but {count} users',
    title: 'Who sees the page',
    back: 'Back',
    administrator: 'administrator',
    always: 'always',
    loading: 'Loading',
    error: 'The users could not be loaded.',
    error_why: 'Home Assistant does not answer.',
    retry: 'Try again',
    old_admins: 'At the moment only admins have the page in the sidebar. With your first change here, the list counts.',
    help_off: 'Who is switched off has no entry in the sidebar and cannot open the page by its address either.',
    help_card:
      'Silly Walks gives them nothing, not through the card either. A wall tablet that shows the page or the card stays switched on. The entities in Home Assistant stay readable.',
    saving: 'Saving',
    saved: 'Saved',
    not_saved: 'Not saved.',
    no_answer: 'Home Assistant does not answer.',
  },
  de: {
    row: 'Wer die Seite sieht',
    everybody: 'Alle',
    admins_only: 'Nur Admins',
    everybody_but: 'Alle ausser {names}',
    everybody_but_many: 'Alle ausser {count} Benutzern',
    title: 'Wer die Seite sieht',
    back: 'Zurück',
    administrator: 'Administrator',
    always: 'immer',
    loading: 'Lädt',
    error: 'Die Benutzer konnten nicht geladen werden.',
    error_why: 'Home Assistant antwortet nicht.',
    retry: 'Nochmals',
    old_admins: 'Im Moment haben nur Admins die Seite in der Seitenleiste. Mit deiner ersten Änderung hier gilt die Liste.',
    help_off: 'Wer ausgeschaltet ist, hat keinen Eintrag in der Seitenleiste und kann die Seite auch über die Adresse nicht öffnen.',
    help_card:
      'Silly Walks gibt ihnen auch über die Karte nichts. Ein Wandtablet, das Seite oder Karte zeigt, bleibt eingeschaltet. Die Entitäten in Home Assistant bleiben lesbar.',
    saving: 'Speichert',
    saved: 'Gespeichert',
    not_saved: 'Nicht gespeichert.',
    no_answer: 'Home Assistant antwortet nicht.',
  },
};

/** The second line of the row: "Everybody", "Everybody but Robin", "Everybody but 2 users". */
export function viewersLine(users, texts, adminsOnly = false) {
  if (!Array.isArray(users)) return '';
  // The former choice "Admins" still holds until the first change; the list does not count yet.
  if (adminsOnly) return texts.admins_only;
  const off = users.filter((user) => user.on === false && user.admin !== true);
  if (off.length === 0) return texts.everybody;
  if (off.length === 1) return texts.everybody_but.replace('{names}', String(off[0].name));
  return texts.everybody_but_many.replace('{count}', String(off.length));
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

const usersOf = (answer) => (Array.isArray(answer?.users) ? answer.users : []);

/**
 * The row in "This page": `{ node, update(context), reload(), focus() }`. It asks
 * once, and again on `reload()` (after the sub page was left).
 */
export function createRow() {
  const node = element('a', 'row');
  const round = element('span', 'round');
  round.appendChild(symbol('people'));
  const text = element('span', 'text');
  const title = element('strong');
  const detail = element('span', 'small');
  text.append(title, detail);
  const arrow = element('span', 'arrow');
  arrow.appendChild(symbol('arrow'));
  node.append(round, text, arrow);

  let context = null;
  let users = null;
  let asked = false;
  let stopped = false;

  async function load() {
    const hass = context?.hass;
    if (!hass) return;
    try {
      users = usersOf(await hass.callWS({ type: COMMAND_VIEWERS }));
    } catch {
      // The line stays as it was; the sub page says what is wrong.
    }
    if (!stopped) draw();
  }

  function draw() {
    if (!context) return;
    const texts = textsOf(TEXTS, context.hass);
    const href = `${context.prefix || DEFAULT_PREFIX}/setup/viewers`;
    if (node.getAttribute('href') !== href) node.setAttribute('href', href);
    setText(title, texts.row);
    setText(detail, users ? viewersLine(users, texts, formerAdmins(context.hass)) : '');
  }

  return {
    node,
    update(next) {
      context = next;
      if (!asked && next.hass?.user?.is_admin !== false) {
        asked = true;
        load();
      }
      draw();
    },
    reload(next) {
      if (next) context = next;
      asked = true;
      load();
    },
    focus() {
      node.focus();
    },
    stop() {
      stopped = true;
    },
  };
}

/**
 * The sub page. Same interface as `setup-floors.js`: `nodes` are the boxes
 * directly in the tab's .content, `onNodes` tells when they change.
 */
export function create(onNodes = () => {}, { bare = false } = {}) {
  const head = element('div', 'wide way-back');
  const arrow = element('a', 'button round-only');
  arrow.appendChild(symbol('back'));
  const heading = element('h2');
  heading.tabIndex = -1;
  head.append(arrow, heading);

  const oldNote = element('p', 'small wide');
  // Bare, for a step of Step by step: no way back, and the list stands in the
  // step's own box, so `nodes` are the notes and the list, and `line` is the answer.
  const box = bare ? element('div') : element('section', 'box wide');
  const loadingText = element('p', 'small');
  const errorBox = element('div', 'box problem');
  const errorLine = element('strong');
  const errorWhy = element('p', 'small');
  const actions = element('div', 'actions');
  const retryButton = element('button', 'button');
  retryButton.type = 'button';
  actions.appendChild(retryButton);
  errorBox.append(errorLine, errorWhy, actions);
  const helpOff = element('p', 'small');
  const helpCard = element('p', 'small');
  const line = element('p', 'answer wide');
  line.setAttribute('role', 'status');
  const mark = element('span');
  const lineText = element('span');

  let hidden = false;
  const result = { nodes: [], line, leave, stop, update };
  function publish() {
    const notes = [...(showOld() ? [oldNote] : []), box, helpBlock];
    result.nodes = hidden ? [] : bare ? notes : [head, ...notes, line];
    onNodes();
  }
  const helpBlock = element('div', 'wide stack');
  helpBlock.append(helpOff, helpCard);

  let context = null;
  /** The users, each `{ id, name, admin, on }`; null before the first answer. */
  let users = null;
  let failed = false;
  let asked = false;
  let status = null;
  let saving = false;
  let stopped = false;
  let cleared = false;
  let focused = false;
  let markKind = null;
  /** The rows by user id, and what kind each one is. */
  const rows = new Map();

  const showOld = () => !cleared && context?.hass?.panels?.[PANEL]?.require_admin === true;

  async function load() {
    failed = false;
    try {
      users = usersOf(await context.hass.callWS({ type: COMMAND_VIEWERS }));
    } catch {
      if (stopped) return;
      failed = true;
    }
    if (!stopped) render();
  }
  retryButton.addEventListener('click', () => {
    load();
  });

  async function change(user, on, input) {
    if (saving || !context) {
      input.checked = user.on;
      return;
    }
    const before = user.on;
    saving = true;
    status = { kind: 'saving' };
    user.on = on;
    render();
    try {
      // The former choice "Admins" is cleared first, or the list would not count.
      if (showOld()) {
        await context.hass.callWS({ type: 'frontend/update_panel', url_path: PANEL, require_admin: false });
        cleared = true;
        clearedPanel = context.hass.panels?.[PANEL] ?? null;
      }
      await context.hass.callWS({ type: COMMAND_VIEWERS_SAVE, user: user.id, on });
      status = { kind: 'saved' };
    } catch (error) {
      user.on = before;
      status = { kind: 'error', reason: reasonOf(error) };
    }
    saving = false;
    if (!stopped) render();
  }

  function createRowOf(user) {
    const admin = user.admin === true;
    const row = element(admin ? 'div' : 'label', 'row setting');
    const person = element('span', 'person');
    person.style.setProperty('--person', 'var(--accent)');
    const text = element('span', 'text');
    const name = element('strong');
    const small = element('span', 'small');
    text.append(name, small);
    const control = element('span', 'control');
    const entry = { admin, row, person, name, small, control, input: null, value: null };
    if (admin) {
      entry.value = element('span', 'small');
      control.appendChild(entry.value);
    } else {
      const input = element('input', 'switch');
      input.type = 'checkbox';
      input.setAttribute('role', 'switch');
      input.addEventListener('change', () => change(entry.user, input.checked, input));
      entry.input = input;
      control.appendChild(input);
    }
    row.append(person, text, control);
    return entry;
  }

  function render() {
    if (!context || stopped) return;
    const texts = textsOf(TEXTS, context.hass);
    setText(heading, texts.title);
    arrow.setAttribute('href', `${context.prefix || DEFAULT_PREFIX}/setup`);
    arrow.setAttribute('aria-label', texts.back);
    setText(oldNote, texts.old_admins);
    setText(helpOff, texts.help_off);
    setText(helpCard, texts.help_card);
    setText(retryButton, texts.retry);
    setText(errorLine, texts.error);
    setText(errorWhy, texts.error_why);

    let shown;
    if (failed && !users) {
      shown = [errorBox];
    } else if (!users) {
      setText(loadingText, texts.loading);
      shown = [loadingText];
    } else {
      const seen = new Set();
      shown = users.map((user) => {
        seen.add(user.id);
        let entry = rows.get(user.id);
        if (!entry || entry.admin !== (user.admin === true)) {
          entry = createRowOf(user);
          rows.set(user.id, entry);
        }
        entry.user = user;
        setText(entry.person, String(user.name ?? '').trim().charAt(0).toUpperCase());
        setText(entry.name, user.name);
        setText(entry.small, user.admin === true ? texts.administrator : '');
        entry.small.hidden = user.admin !== true;
        if (entry.admin) setText(entry.value, texts.always);
        else entry.input.checked = user.on !== false;
        return entry.row;
      });
      for (const id of [...rows.keys()]) if (!seen.has(id)) rows.delete(id);
    }
    setChildren(box, shown);
    publish();

    const message = !status
      ? ''
      : status.kind === 'saving'
        ? texts.saving
        : status.kind === 'saved'
          ? texts.saved
          : [texts.not_saved, status.reason || texts.no_answer].join(' ');
    const icon = status?.kind === 'saved' ? 'check' : status?.kind === 'error' ? 'problem' : null;
    if (icon !== markKind) {
      markKind = icon;
      setChildren(mark, icon ? [symbol(icon)] : []);
    }
    setText(lineText, message);
    setChildren(line, message ? [mark, lineText] : []);
    const lineClass = status?.kind === 'error' ? 'answer problem wide' : 'answer wide';
    if (line.className !== lineClass) line.className = lineClass;
  }

  function update(next) {
    context = next;
    // Only an admin has these commands; anybody else gets no nodes at all.
    if (next.hass?.user?.is_admin === false) {
      hidden = true;
      publish();
      return;
    }
    hidden = false;
    if (!asked) {
      asked = true;
      load();
    }
    render();
    if (!focused && heading.isConnected) {
      focused = true;
      heading.focus();
    }
  }

  /** The page was left: the next visit asks again and moves the focus to the heading. */
  function leave() {
    asked = false;
    focused = false;
    status = null;
  }

  function stop() {
    stopped = true;
  }

  return result;
}
