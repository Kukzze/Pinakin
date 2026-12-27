// The window's two sizes (D122): a small bar to capture from, which is how
// Pinakin opens, and the full window with its pages. Rust resizes the window.

import { call } from './api.js';
import { emit } from './store.js';

let compact = true;

export const isCompact = () => compact;

/** Switches to the small window (`true`) or the full one (`false`). */
export function setCompact(on) {
  if (compact === on) return;
  compact = on;
  document.getElementById('compact').hidden = !on;
  document.querySelector('.app').hidden = on;
  document.body.classList.toggle('is-compact', on);
  call('set_compact', { compact: on }).catch((e) => console.warn('resizing failed', e));
  emit('layout', on);
}
