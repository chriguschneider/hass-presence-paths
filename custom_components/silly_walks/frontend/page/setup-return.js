// Setup: where the way back of a page leads when the page was opened from a
// step of "Step by step" (ADR-0015). Kept in the module, not in the address, so
// that no address carries state; a page opened by its address has no way back
// to a step, and the overview forgets it.
let target = null;

/** Remembers the step a page was opened from: `path` is below the prefix, `key` names the row to focus. */
export function setReturn(path, key) {
  target = { path, key };
}

/** `{ path, key }` or null. */
export const getReturn = () => target;

/** Takes what was remembered, once. */
export function takeReturn() {
  const found = target;
  target = null;
  return found;
}

export function clearReturn() {
  target = null;
}
