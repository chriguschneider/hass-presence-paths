// The tabs of the page, in their order (ADR-0011). Later slices add to this
// list; nothing else knows the names of the tabs. Setup with the gear stays
// the last one.
import { symbol } from './icons.js';
import * as plan from './plan.js';
import * as setup from './setup.js';
import { textsOf } from './texts.js';
import * as today from './today.js';

export const TEXTS = {
  en: { today: 'Today', plan: 'Plan', setup: 'Setup' },
  de: { today: 'Heute', plan: 'Plan', setup: 'Einrichten' },
};

const always = () => true;

/**
 * `{ id, label(hass), icon(), create(), visible(context) }`. The first one is
 * shown when the address names no tab, or one this user may not see.
 */
export const TABS = [
  {
    id: 'today',
    label: (hass) => textsOf(TEXTS, hass).today,
    icon: () => symbol('today'),
    create: () => today.create(),
    visible: always,
  },
  {
    id: 'plan',
    label: (hass) => textsOf(TEXTS, hass).plan,
    icon: () => symbol('plan'),
    create: () => plan.create(),
    visible: always,
  },
  {
    id: 'setup',
    label: (hass) => textsOf(TEXTS, hass).setup,
    icon: () => symbol('setup'),
    create: () => setup.create(),
    visible: (context) => context.hass?.user?.is_admin === true,
  },
];
