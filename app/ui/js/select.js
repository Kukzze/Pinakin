// The drag-to-select overlay (D98): shows the frozen screenshot of this
// monitor, lets the user drag a rectangle on it, and hands the rectangle to
// Rust on release. The bar on top switches between a screenshot and a
// recording (D119). Esc or a right click cancels; Enter takes the whole
// monitor.

import { call, errorCode, errorText, fileSrc, on } from './api.js';
import { icon } from './icons.js';

const MIN_RECORDING = 32; // pinakin_app::select::MIN_RECORDING
const MIN_SHOT = 4; // pinakin_daemon::select::MIN_SELECTION
const CLICK = 4; // a drag shorter than this both ways, in CSS pixels, is a click

const frozen = document.getElementById('frozen');
const box = document.getElementById('box');
const size = document.getElementById('size');
const hint = document.getElementById('hint');
const buttons = [...document.querySelectorAll('.bar button')];
const modes = [...document.querySelectorAll('#modes button')];
for (const b of buttons) b.prepend(icon(b.dataset.icon));

let view = null; // what select_view returned
let mode = 'shot'; // or 'record': what the bar says
let drag = null; // { x0, y0, x1, y1 } in CSS pixels
let busy = false;

/** Logical pixels of the display per CSS pixel of this window. */
function unit() {
  return view ? view.display.logical.width / window.innerWidth : 1;
}

/** Places the frozen image so this monitor's part of it fills the window. */
function layout() {
  if (!view) return;
  const s = window.innerWidth / view.view.width;
  Object.assign(frozen.style, {
    width: `${view.image_width * s}px`,
    height: `${view.image_height * s}px`,
    left: `${-view.view.x * s}px`,
    top: `${-view.view.y * s}px`,
  });
}

const invite = () => (mode === 'record' ? 'Drag to select an area to record' : 'Drag to select an area');

function setMode(next) {
  mode = next;
  document.body.classList.toggle('record', mode === 'record');
  for (const b of modes) {
    const on = b.dataset.mode === mode;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  say(invite());
}

async function load() {
  try {
    view = await call('select_view');
  } catch (e) {
    // This page waits, hidden, for the next selection (D116).
    if (errorCode(e) !== 'not_selecting') await call('select_cancel').catch(() => {});
    return;
  }
  layout();
  if (!frozen.src) {
    // Only once: a later resize keeps what the bar was switched to.
    setMode(view.mode);
    frozen.src = fileSrc(view.path);
    // Show the overlay only with the picture in it.
    await frozen.decode().catch(() => {});
    await call('select_ready').catch(() => {});
  }
}

/** Forgets the last selection, and its picture of the screen. */
function reset() {
  view = null;
  drag = null;
  frozen.removeAttribute('src');
  hint.classList.remove('error');
  setBusy(false);
  paint();
}

/** The drawn rectangle in CSS pixels, with a positive size. */
function rect(d) {
  return {
    x: Math.min(d.x0, d.x1),
    y: Math.min(d.y0, d.y1),
    width: Math.abs(d.x1 - d.x0),
    height: Math.abs(d.y1 - d.y0),
  };
}

/** The rectangle in the display's logical pixels, as Rust wants it. */
function drawn(r) {
  const u = unit();
  return { x: r.x * u, y: r.y * u, width: r.width * u, height: r.height * u };
}

/** The smallest side the mode accepts, in logical pixels. */
function minimum() {
  return mode === 'record' ? MIN_RECORDING : MIN_SHOT;
}

function tooSmall(r) {
  const u = unit();
  return r.width * u < minimum() || r.height * u < minimum();
}

function paint() {
  if (!drag) {
    box.hidden = true;
    document.body.classList.remove('drawing', 'too-small');
    return;
  }
  const r = rect(drag);
  const u = unit();
  Object.assign(box.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
  size.textContent = `${Math.round(r.width * u)} × ${Math.round(r.height * u)}`;
  box.classList.toggle('low', r.y + r.height + 32 > window.innerHeight);
  box.hidden = false;
  document.body.classList.add('drawing');
  document.body.classList.toggle('too-small', tooSmall(r));
}

function say(text, error = false) {
  hint.textContent = text;
  hint.classList.toggle('error', error);
}

function setBusy(on) {
  busy = on;
  document.body.classList.toggle('busy', on);
  for (const b of buttons) b.disabled = on;
}

/** Sends the selection; `null` means the whole monitor. */
async function finish(r) {
  if (busy || !view) return;
  setBusy(true);
  say(mode === 'record' ? 'Starting the recording…' : 'Saving…');
  try {
    await call('select_done', { mode, display: view.display.name, drawn: r ? drawn(r) : null });
    // Rust closes this window.
  } catch (e) {
    // An area too small leaves the overlay open to draw again; other
    // errors close it from Rust, and are announced there.
    drag = null;
    paint();
    setBusy(false);
    say(errorText(e), true);
  }
}

function cancel() {
  if (busy) return;
  call('select_cancel').catch(() => window.close());
}

document.addEventListener('pointerdown', (e) => {
  if (busy || e.target.closest('.top')) return;
  if (e.button === 2) return cancel();
  if (e.button !== 0) return;
  try {
    document.documentElement.setPointerCapture(e.pointerId);
  } catch {
    // Not a live pointer (a synthetic event): the drag still works inside the window.
  }
  drag = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
  say(invite());
  paint();
});

document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  drag.x1 = Math.max(0, Math.min(window.innerWidth, e.clientX));
  drag.y1 = Math.max(0, Math.min(window.innerHeight, e.clientY));
  paint();
});

document.addEventListener('pointerup', (e) => {
  if (!drag || e.button !== 0) return;
  const r = rect(drag);
  if (r.width < CLICK && r.height < CLICK) {
    // A click, not a drag: keep waiting, like the Snipping Tool.
    drag = null;
    paint();
    return;
  }
  if (tooSmall(r)) {
    // Nothing is saved; the daemon would refuse it too.
    drag = null;
    paint();
    say(mode === 'record'
      ? `A recording needs an area of at least ${MIN_RECORDING} × ${MIN_RECORDING} pixels. Drag again.`
      : 'That area is too small to save. Drag a larger one, or press Enter for the whole screen.', true);
    return;
  }
  finish(r);
});

document.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    if (drag) {
      drag = null;
      paint();
    } else {
      cancel();
    }
  } else if (e.key === 'Enter' && !drag && e.target.id !== 'cancel') {
    // Also from the mode buttons: Space presses those.
    e.preventDefault();
    finish(null);
  } else if (/^Arrow(Left|Right|Up|Down)$/.test(e.key) && modes.includes(e.target)) {
    e.preventDefault();
    if (busy) return;
    setMode(mode === 'record' ? 'shot' : 'record');
    modes.find((b) => b.dataset.mode === mode).focus();
  }
});

for (const b of modes) b.addEventListener('click', () => setMode(b.dataset.mode));
document.getElementById('area').addEventListener('click', () => say(invite()));
document.getElementById('whole').addEventListener('click', () => finish(null));
document.getElementById('cancel').addEventListener('click', cancel);

// Going full screen, or moving to another monitor, resizes the window.
window.addEventListener('resize', () => load());
window.addEventListener('focus', () => load());

// The page outlives a selection: Rust hides its window in between.
await on('select-end', reset);
await on('select-begin', () => { reset(); load(); });
load();
