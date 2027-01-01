// Tab Setup, admins only: who sees the page and the way to the forms (ADR-0011).
// Empty until a later slice fills it.
import { createEmpty } from './texts.js';

export const TEXTS = { en: {}, de: {} };

/** The tab: for now the empty tab. */
export function create() {
  return createEmpty();
}
