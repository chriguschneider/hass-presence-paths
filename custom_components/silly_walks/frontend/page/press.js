// What happens after a press on the page (ADR-0010, ADR-0011): the command is
// sent, and one line says what came of it, with *Undo* while the press can be
// taken back. Used by every press of the household. The line is one node that
// stays; a new message changes its texts and classes, so the focus stays too.
import { SYMBOLS, symbol } from './icons.js';
import { PRESS_ATTRIBUTE, setText, textsOf } from './texts.js';

export const TEXTS = {
  en: {
    saving: 'Saving',
    changed: 'Status changed',
    undo: 'Undo',
    undone: 'Taken back',
    outdated: 'Something has changed in between.',
    not_saved: 'Not saved.',
  },
  de: {
    saving: 'Speichere',
    changed: 'Status geändert',
    undo: 'Rückgängig',
    undone: 'Zurückgenommen',
    outdated: 'Inzwischen hat sich etwas geändert.',
    not_saved: 'Nicht gespeichert.',
  },
};

export const COMMAND_UNDO = 'silly_walks/household/undo';
/** What household_commands.py answers to an undo that is not the last press. */
export const ERR_OUTDATED = 'outdated';

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/** The sentence of a failed press: "Not saved." and, when there is one, the message. */
export function errorLine(error, texts) {
  const message = typeof error?.message === 'string' ? error.message : '';
  return message === '' ? texts.not_saved : `${texts.not_saved} ${message}`;
}

/**
 * The line and the way to send. `getHass()` gives the current `hass`;
 * `onShown()` is called when the line comes or goes, so that the page places it.
 * `{ node, send(message), clear(), update(hass) }`: `send` takes the message
 * of a command (`{ type, ... }`) and answers once the line says what came of it.
 */
export function createPress(getHass, onShown = () => {}) {
  const node = element('p', 'answer');
  node.setAttribute('role', 'status');
  node.setAttribute(PRESS_ATTRIBUTE, '');
  node.hidden = true;
  const mark = element('span');
  mark.setAttribute('aria-hidden', 'true');
  const check = symbol('check');
  const path = check.firstElementChild;
  mark.appendChild(check);
  const text = element('span');
  const undo = element('button', 'button plain');
  undo.type = 'button';
  undo.hidden = true;
  node.append(mark, text, undo);

  /** `{ kind, token?, reason? }` or null; kinds: saving, changed, undone, outdated, error. */
  let state = null;
  let busy = false;
  /** Counts the presses, so that the answer of an old one does not write over a new one. */
  let turn = 0;

  function draw() {
    if (state === null) {
      // Not in the page while it has nothing to say, so it changes no layout.
      const was = !node.hidden;
      node.hidden = true;
      node.remove();
      if (was) onShown();
      return;
    }
    const wasHidden = node.hidden;
    const texts = textsOf(TEXTS, getHass());
    const problem = state.kind === 'outdated' || state.kind === 'error';
    const line = {
      saving: texts.saving,
      changed: texts.changed,
      undone: texts.undone,
      outdated: texts.outdated,
      error: state.reason,
    }[state.kind];
    setText(text, line);
    const className = problem ? 'answer problem' : 'answer';
    if (node.className !== className) node.className = className;
    const sign = problem ? 'problem' : 'check';
    const wanted = SYMBOLS[sign];
    if (path.getAttribute('d') !== wanted) path.setAttribute('d', wanted);
    mark.hidden = state.kind === 'saving';
    const canUndo = state.kind === 'changed' && state.token !== undefined;
    undo.hidden = !canUndo;
    setText(undo, texts.undo);
    if (busy) {
      undo.setAttribute('data-busy', 'true');
      undo.setAttribute('aria-disabled', 'true');
    } else {
      undo.removeAttribute('data-busy');
      undo.removeAttribute('aria-disabled');
    }
    node.hidden = false;
    // The page puts the line in its place.
    if (wasHidden) onShown();
  }

  function failed(error) {
    if (error?.code === ERR_OUTDATED) return { kind: 'outdated' };
    return { kind: 'error', reason: errorLine(error, textsOf(TEXTS, getHass())) };
  }

  async function send(message) {
    turn += 1;
    const mine = turn;
    busy = false;
    state = { kind: 'saving' };
    draw();
    try {
      const answer = await getHass().callWS(message);
      if (mine !== turn) return true;
      state = { kind: 'changed', token: answer?.undo };
      draw();
      return true;
    } catch (error) {
      if (mine !== turn) return false;
      state = failed(error);
      // An undo that came too late is not a failure of this press.
      if (state.kind === 'outdated') state = { kind: 'error', reason: textsOf(TEXTS, getHass()).not_saved };
      draw();
      return false;
    }
  }

  undo.addEventListener('click', async () => {
    if (busy || state?.kind !== 'changed' || state.token === undefined) return;
    const token = state.token;
    turn += 1;
    const mine = turn;
    busy = true;
    draw();
    try {
      await getHass().callWS({ type: COMMAND_UNDO, undo: token });
      if (mine !== turn) return;
      busy = false;
      state = { kind: 'undone' };
    } catch (error) {
      if (mine !== turn) return;
      busy = false;
      state = failed(error);
    }
    draw();
  });

  return {
    node,
    send,
    /** Takes the line away, e.g. when another tab opens. */
    clear() {
      turn += 1;
      busy = false;
      state = null;
      draw();
    },
    /** A new language or `hass`: only the texts change. */
    update() {
      if (state !== null) draw();
    },
  };
}

/**
 * Where the line stands in a list of nodes: after the status field of Today,
 * else first. `nodes` are the nodes of the sections, in order.
 */
export function withAnswer(nodes, answer, after = null) {
  // A page that places the line itself keeps its place.
  if (!answer || answer.hidden || nodes.includes(answer)) return nodes;
  const index = after === null ? -1 : nodes.indexOf(after);
  return [...nodes.slice(0, index + 1), answer, ...nodes.slice(index + 1)];
}

/** What the user may do: the overview says so (`household.can_press`). */
export function canPress(household) {
  return household?.can_press === true;
}

/**
 * Sends `message` through `press` while `buttons` cannot be pressed again, so a
 * double tap is one command. Answers what `press.send` answers.
 */
export async function sendWhile(press, buttons, message) {
  for (const button of buttons) {
    button.setAttribute('data-busy', 'true');
    button.setAttribute('aria-disabled', 'true');
  }
  try {
    return await press.send(message);
  } finally {
    for (const button of buttons) {
      button.removeAttribute('data-busy');
      button.removeAttribute('aria-disabled');
    }
  }
}

/**
 * A `.choice` of buttons with `role="radio"`, one per value. The nodes stay;
 * `update` changes words and which one is chosen. What is chosen always follows
 * what holds (the overview), so a press that failed leaves the old one chosen.
 * `{ node, buttons, update({ words, current, label }) }`; `pick(value, button)`
 * is called when a button is pressed.
 */
export function createChoice(values, pick, extra = '') {
  const node = element('div', extra === '' ? 'choice' : `choice ${extra}`);
  node.setAttribute('role', 'radiogroup');
  const buttons = values.map((value) => {
    const button = element('button');
    button.type = 'button';
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', 'false');
    button.addEventListener('click', () => {
      if (button.getAttribute('data-busy') === 'true') return;
      pick(value, button);
    });
    return button;
  });
  node.append(...buttons);
  return {
    node,
    buttons,
    update({ words, current, label }) {
      if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label);
      values.forEach((value, index) => {
        setText(buttons[index], words[value]);
        const checked = value === current ? 'true' : 'false';
        if (buttons[index].getAttribute('aria-checked') !== checked) buttons[index].setAttribute('aria-checked', checked);
      });
    },
  };
}
