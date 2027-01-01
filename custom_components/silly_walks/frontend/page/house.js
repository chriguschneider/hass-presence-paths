// Section The house of Today: the right column, the floors and their rooms
// (ADR-0011). Empty until its own slice fills it.

export const TEXTS = { en: {}, de: {} };

function create() {
  return { node: document.createElement('section'), update() {}, stop() {} };
}

export const section = {
  id: 'house',
  place: 'right',
  create,
  visible: () => false,
};
