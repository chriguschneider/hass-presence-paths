// The tabs of the page, in their order (ADR-0011). Later slices add to this
// list; nothing else knows the names of the tabs. Setup with the gear stays
// the last one.
import { hasPlan } from './house.js';
import { symbol } from './icons.js';
import * as people from './people.js';
import * as plan from './plan.js';
import * as setup from './setup.js';
import { needs } from './status.js';
import { textsOf } from './texts.js';
import * as today from './today.js';

export const TEXTS = {
  en: {
    today: 'Today',
    plan: 'Plan',
    people: 'People',
    setup: 'Setup',
    count_one: '{label}, {count} thing needs you',
    count_many: '{label}, {count} things need you',
  },
  de: {
    today: 'Heute',
    plan: 'Plan',
    people: 'Personen',
    setup: 'Einrichten',
    count_one: '{label}, {count} Punkt braucht dich',
    count_many: '{label}, {count} Punkte brauchen dich',
  },
};

const always = () => true;
/** A user who is switched off (ADR-0015) sees Today with a sentence, and no other tab. */
const allowed = (context) => context.overview?.denied !== true;

/** The name of a tab with its number, for screen readers: the mark itself is hidden. */
export function countLabel(label, count, hass) {
  const texts = textsOf(TEXTS, hass);
  return (count === 1 ? texts.count_one : texts.count_many)
    .replace('{label}', label)
    .replace('{count}', String(count));
}

/**
 * `{ id, label(hass), icon(), create(), visible(context), count?(context) }`.
 * The first one is shown when the address names no tab, or one this user may
 * not see. `count` is the number on the tab; 0 shows none.
 */
export const TABS = [
  {
    id: 'today',
    label: (hass) => textsOf(TEXTS, hass).today,
    icon: () => symbol('today'),
    create: () => today.create(),
    visible: always,
    count: (context) => needs(context.overview).count,
  },
  {
    id: 'plan',
    label: (hass) => textsOf(TEXTS, hass).plan,
    icon: () => symbol('plan'),
    create: () => plan.create(),
    visible: (context) => allowed(context) && (context.overview?.floors ?? []).some(hasPlan),
  },
  {
    id: 'people',
    label: (hass) => textsOf(TEXTS, hass).people,
    icon: () => symbol('people'),
    create: () => people.create(),
    visible: (context) => allowed(context) && people.visible(context),
  },
  {
    id: 'setup',
    label: (hass) => textsOf(TEXTS, hass).setup,
    icon: () => symbol('setup'),
    create: () => setup.create(),
    visible: (context) => allowed(context) && context.hass?.user?.is_admin === true,
  },
];
