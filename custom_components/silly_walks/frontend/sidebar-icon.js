// The symbol of the page in the sidebar, `silly-walks:walk` (ADR-0011,
// amendment). No import: Home Assistant loads it as an extra module on every
// page, before the panel is registered.
//
// PATH is the `d` of docs/images/sidebar.svg, unchanged.
export const PATH =
  'M7.28 3.17L10.22 2.95Q10.27 3 10.32 3.05Q10.36 3.1 10.38 3.12Q10.4 3.14 10.41 3.16Q10.58 3.45 10.29 3.65Q10.28 3.65 10.27 3.66Q10.31 3.85 10.2 4.03Q10.22 4.35 9.97 4.53Q9.93 4.55 9.9 4.57Q10.66 5.7 10.89 7.63L12.41 6.48Q12.48 6.41 12.57 6.36Q12.79 6.19 13.06 6.13Q13.39 6.06 13.7 6.16Q14.02 6.26 14.24 6.51Q14.45 6.75 14.52 7.06L17.43 11.23Q17.46 11.27 17.47 11.31Q17.48 11.36 17.47 11.4Q17.47 11.42 17.47 11.43L17.84 11.51Q17.88 11.52 17.91 11.54Q17.95 11.56 17.97 11.59Q18 11.62 18.02 11.66Q18.03 11.7 18.03 11.74Q18.04 12.05 18.27 12.24Q18.45 12.38 19.01 12.61Q19.18 12.68 19.27 12.72Q20.44 13.24 20.1 14.03Q20.08 14.07 20.05 14.1Q20.02 14.14 19.99 14.16Q19.95 14.18 19.91 14.18Q19.86 14.19 19.82 14.18L15.94 13.35Q15.88 13.34 15.84 13.3Q15.79 13.26 15.77 13.21Q15.6 12.84 15.73 12.41Q15.76 12.32 15.81 12.19L13.23 9.24L10.82 11.81L10.57 16.68Q10.58 16.89 10.52 17.08L9.78 22.27Q9.87 22.4 10.03 22.48Q10.23 22.58 10.82 22.7Q11.01 22.74 11.11 22.76Q11.67 22.87 11.96 23.16Q12.27 23.46 12.18 23.87Q12.18 23.91 12.15 23.95Q12.14 23.98 12.11 24L7.81 24Q7.79 23.98 7.78 23.96Q7.54 23.62 7.58 23.18Q7.6 22.93 7.75 22.42Q7.82 22.18 7.85 22.05Q7.86 22.01 7.88 21.98Q7.9 21.94 7.94 21.92L8.1 16.73L7.99 15.88L5.14 15.88Q5.09 15.88 5.04 15.86Q5 15.84 4.96 15.8Q4.93 15.77 4.91 15.72Q4.89 15.68 4.89 15.63L4.89 12.86Q4.89 12.81 4.91 12.77Q4.93 12.72 4.96 12.69Q5 12.65 5.04 12.63Q5.09 12.62 5.14 12.62L6.26 12.62L6.26 12.11Q6.26 12.05 6.29 11.99Q6.31 11.93 6.35 11.89Q6.4 11.85 6.45 11.82Q6.49 11.81 6.53 11.8L6.47 8.83Q6.45 8.61 6.54 8.41Q6.58 8.31 6.63 8.24L6.78 7.89Q6.68 7.19 6.68 6.66Q6.68 5.23 7.65 4.53Q7.61 4.34 7.53 4.13Q7.36 3.62 7.28 3.17ZM6.4 2.61Q6.37 2.57 6.34 2.51Q6.18 2.16 6.45 1.89Q6.48 1.86 6.53 1.84Q6.57 1.82 6.62 1.82Q6.67 1.82 6.71 1.84Q6.76 1.86 6.79 1.89Q6.8 1.9 6.81 1.91Q6.88 1.99 6.98 2.04Q6.93 1.35 7.23 0.88Q7.63 0.25 8.54 0.18Q9.45 0.11 9.95 0.69Q10.31 1.12 10.36 1.83Q10.53 1.76 10.6 1.69Q10.62 1.65 10.66 1.63Q10.7 1.61 10.74 1.6Q10.78 1.6 10.82 1.6Q10.86 1.61 10.9 1.63Q11.27 1.83 11.09 2.25Q11.09 2.26 11.08 2.27Q11.08 2.27 11.07 2.27L6.4 2.61ZM6.88 12.62Q6.88 12.61 6.88 12.61L6.88 12.62L6.88 12.62Z';

export const ICON_SET = 'silly-walks';
export const ICON_NAME = 'walk';

window.customIcons = window.customIcons ?? {};
window.customIcons[ICON_SET] = {
  getIcon: async () => ({ path: PATH }),
  getIconList: async () => [{ name: ICON_NAME }],
};

/**
 * When the sidebar drew the entry before this module was there, its place
 * stays empty: Home Assistant does not ask again. Setting the same value or
 * only asking for an update leaves it empty, so the icon is changed and set
 * back. Every step is optional; when Home Assistant is built differently one
 * day, nothing happens.
 */
export async function redrawSidebarIcon(root = document) {
  try {
    const icon = root
      ?.querySelector?.('home-assistant')
      ?.shadowRoot?.querySelector?.('home-assistant-main')
      ?.shadowRoot?.querySelector?.('ha-sidebar')
      ?.shadowRoot?.querySelector?.('#sidebar-panel-silly_walks ha-icon');
    if (!icon) return;
    const own = icon.icon;
    icon.icon = 'mdi:walk';
    await icon.updateComplete;
    icon.icon = own;
  } catch {
    // Nothing of the sidebar is ours; a failure here must not break it.
  }
}

/** The pages this browser hides, as *Edit sidebar* stores them; `[]` when the
 * list is missing or not an array of strings. */
export function ownHiddenPanels(storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage.getItem('sidebarHiddenPanels'));
    return Array.isArray(list) && list.every((item) => typeof item === 'string') ? list : [];
  } catch {
    return [];
  }
}

/**
 * Tell the server, once per load, which pages this browser hides: while it has
 * no list for the user, it waits for this one (ADR-0015). The connection is
 * not there before Home Assistant has started, so it is waited for a few times
 * and then given up, silently. The server answers `{}` whatever happens.
 */
export async function sendHiddenPanels({
  root = document,
  storage,
  tries = 20,
  delay = 500,
} = {}) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    try {
      const connection = root?.querySelector?.('home-assistant')?.hass?.connection;
      if (connection?.sendMessagePromise) {
        await connection.sendMessagePromise({
          type: 'silly_walks/sidebar',
          known: ownHiddenPanels(storage),
        });
        return true;
      }
    } catch {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  return false;
}

redrawSidebarIcon();
sendHiddenPanels();
