// The main button of the header: "We are leaving" asks away or holidays and
// nothing else, never who stays; "We are here" says the home is not empty
// (ADR-0010, ADR-0011). Only while the overview says the user may press.
import { homeStatus, householdOf } from './household.js';
import { symbol } from './icons.js';
import { setText, textsOf } from './texts.js';

export const TEXTS = {
  en: {
    leave: 'We are leaving',
    here: 'We are here',
    away: 'Away',
    holidays: 'Holidays',
    cancel: 'Cancel',
    go: 'Leave',
    close: 'Close',
  },
  de: {
    leave: 'Wir gehen',
    here: 'Wir sind da',
    away: 'Weg',
    holidays: 'Ferien',
    cancel: 'Abbrechen',
    go: 'Gehen',
    close: 'Schliessen',
  },
};

export const COMMAND_LEAVE = 'silly_walks/household/leave';
export const COMMAND_HERE = 'silly_walks/household/here';
const MODES = ['away', 'holidays'];

/** Whether the button says "We are here": the home is away or on holidays. */
export function isGone(overview) {
  const status = homeStatus(overview);
  return status === 'away' || status === 'holidays';
}

/** Whether the user may press at all. */
export function mayPress(overview) {
  return householdOf(overview)?.can_press === true;
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/**
 * The button and its dialog. `press` is a `createPress`. `{ button, dialog,
 * update({ hass, overview }) }`: put the button in the frame and the dialog
 * anywhere in the shadow root; `update` says whether the button is shown.
 */
export function createLeave(press) {
  const button = element('button', 'button main action');
  button.type = 'button';
  button.hidden = true;
  const label = element('span');
  button.append(symbol('walk'), label);

  const dialog = element('dialog', 'dialog');
  const top = element('div', 'top');
  const title = element('h2');
  title.id = 'leave-title';
  const close = element('button', 'button round-only plain');
  close.type = 'button';
  close.appendChild(symbol('close'));
  top.append(title, close);
  const choice = element('div', 'choice');
  choice.setAttribute('role', 'radiogroup');
  choice.setAttribute('aria-labelledby', 'leave-title');
  const options = MODES.map((mode) => {
    const wrap = element('label');
    const input = element('input');
    input.type = 'radio';
    input.name = 'leave-mode';
    input.value = mode;
    const span = element('span');
    wrap.append(input, span);
    return { mode, input, span, wrap };
  });
  choice.append(...options.map((option) => option.wrap));
  const actions = element('div', 'actions');
  const cancel = element('button', 'button');
  cancel.type = 'button';
  const go = element('button', 'button main');
  go.type = 'button';
  actions.append(cancel, go);
  dialog.setAttribute('aria-labelledby', 'leave-title');
  dialog.append(top, choice, actions);

  let context = null;
  /** Whether the button asks "We are here" now. */
  let gone = false;

  function hide() {
    if (dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
    button.focus();
  }

  function choose(mode) {
    for (const option of options) option.input.checked = option.mode === mode;
  }

  /** While a press of this button is sent, it cannot be pressed again. */
  async function sendBusy(message) {
    button.setAttribute('data-busy', 'true');
    button.setAttribute('aria-disabled', 'true');
    try {
      await press.send(message);
    } finally {
      button.removeAttribute('data-busy');
      button.removeAttribute('aria-disabled');
    }
  }

  button.addEventListener('click', () => {
    if (context === null || button.getAttribute('data-busy') === 'true') return;
    if (gone) {
      sendBusy({ type: COMMAND_HERE });
      return;
    }
    choose('away');
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    options[0].input.focus();
  });
  close.addEventListener('click', hide);
  cancel.addEventListener('click', hide);
  // Escape closes a modal dialog by itself; the focus goes back to the button.
  dialog.addEventListener('close', () => button.focus());
  go.addEventListener('click', () => {
    const mode = options.find((option) => option.input.checked)?.mode ?? 'away';
    hide();
    sendBusy({ type: COMMAND_LEAVE, mode });
  });

  return {
    button,
    dialog,
    update(next) {
      context = next;
      const texts = textsOf(TEXTS, next.hass);
      const shown = mayPress(next.overview);
      if (button.hidden === shown) button.hidden = !shown;
      gone = isGone(next.overview);
      const text = gone ? texts.here : texts.leave;
      setText(label, text);
      // Narrow, only the symbol shows: the name stays for the screen reader.
      if (button.getAttribute('aria-label') !== text) button.setAttribute('aria-label', text);
      setText(title, texts.leave);
      if (close.getAttribute('aria-label') !== texts.close) close.setAttribute('aria-label', texts.close);
      for (const option of options) setText(option.span, texts[option.mode]);
      setText(cancel, texts.cancel);
      setText(go, texts.go);
      // A dialog that is open while the right goes away or the home is away is closed.
      if ((!shown || gone) && dialog.open) hide();
    },
  };
}
