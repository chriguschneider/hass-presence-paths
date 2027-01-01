// Tab Plan: the card of one floor, large (ADR-0011). Empty until a later slice fills it.
import { createEmpty } from './texts.js';

export const TEXTS = { en: {}, de: {} };

/** The tab: for now the empty tab. */
export function create() {
  return createEmpty();
}
