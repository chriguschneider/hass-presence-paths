// Section Needs you of Today: the left column, only when something needs
// somebody (ADR-0011). Empty until its own slice fills it.

export const TEXTS = { en: {}, de: {} };

function create() {
  return { node: document.createElement('section'), update() {}, stop() {} };
}

export const section = {
  id: 'needs',
  place: 'left',
  create,
  visible: () => false,
};
