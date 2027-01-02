// Setup: where the way back of a page leads when the page was opened from a
// step of "Step by step" (ADR-0015). Kept in the module, not in the address, so
// that no address carries state; a page opened by its address has no way back
// to a step, and the overview forgets it.
let target = null;
// Whether a page other than the step was drawn since the click. The panel may
// draw the step again between the click and the new address; that render must
// not take what the sub page still needs.
let away = false;

/** Remembers the step a page was opened from: `path` is below the prefix, `key` names the row to focus. */
export function setReturn(path, key) {
  target = { path, key };
  away = false;
}

/** `{ path, key }` or null. */
export const getReturn = () => target;

/** A page opened from the step is on screen: the next render of the step is the way back. */
export function markAway() {
  if (target) away = true;
}

/** Takes what was remembered, once; null while the page has not been left yet. */
export function takeReturn() {
  if (!away) return null;
  const found = target;
  target = null;
  away = false;
  return found;
}

export function clearReturn() {
  target = null;
  away = false;
}
