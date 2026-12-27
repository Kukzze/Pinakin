// The small window Pinakin opens as, like the Snipping Tool (D122): New,
// what to make, what of, and a delay. Home, Gallery and Settings open the
// full window.

import { selectArea, setPrivate, startRecording, stopRecording, takeScreenshot } from './actions.js';
import { recall, recordingElapsed, remember, state, subscribe } from './store.js';
import { busy, button, chipGroup, fill, formatDuration, h, keepFocus } from './ui.js';

const DELAYS = [0, 3, 5, 10];

/** Fills `host`; `openPage(name)` shows a page in the full window. */
export function mountCompact(host, openPage) {
  let countdown = null; // { left, timer }
  const mode = () => (recall('captureMode', 'shot') === 'record' ? 'record' : 'shot');
  const target = () => recall('captureTarget', 'area');
  const delay = () => (DELAYS.includes(recall('captureDelay', 0)) ? recall('captureDelay', 0) : 0);

  const buttonHost = h('span', { style: 'display: contents' });
  const choices = h('div', { class: 'row' });
  const modesHost = h('span', { style: 'display: contents' });
  const line = h('div', { class: 'status row', role: 'status' });

  const page = (name, label, glyph) => button({ kind: 'ghost', iconOnly: true, icon: glyph, label, onClick: () => openPage(name) });
  host.append(
    h('div', { class: 'row' }, buttonHost, modesHost, h('span', { class: 'grow' }),
      page('home', 'Home', 'home'), page('gallery', 'Gallery', 'gallery'), page('settings', 'Settings', 'settings')),
    choices, line);

  function segmented(props) {
    const group = chipGroup(props);
    group.classList.add('segmented');
    return group;
  }

  /** The choices, read again whenever the small window comes back. */
  function renderChoices() {
    fill(modesHost, segmented({
      label: 'What to make', value: mode(),
      options: [{ value: 'shot', label: 'Screenshot' }, { value: 'record', label: 'Record' }],
      onChange: (v) => { remember('captureMode', v); render(); },
    }));
    fill(choices,
      segmented({
        label: 'What of', value: target() === 'area' ? 'area' : '',
        options: [{ value: 'area', label: 'Area' }, { value: '', label: 'Full screen' }],
        onChange: (v) => { remember('captureTarget', v); render(); },
      }),
      h('span', { class: 'grow' }),
      h('span', { class: 'caption', text: 'Delay', 'aria-hidden': 'true' }),
      segmented({
        label: 'Delay', value: delay(),
        options: DELAYS.map((s) => ({ value: s, label: s ? `${s} s` : 'Off' })),
        onChange: (v) => remember('captureDelay', v),
      }));
  }

  function capture() {
    const t = target();
    if (t === 'area') return selectArea(mode());
    // One display, if Home's list picked one that is still there.
    const display = state.displays.some((d) => d.name === t) ? t : null;
    return mode() === 'record' ? startRecording({ display }) : takeScreenshot({ display });
  }

  function stopCountdown() {
    clearInterval(countdown?.timer);
    countdown = null;
    render();
  }

  /** New: captures now, or after the delay. A second click cancels it. */
  function start(btn) {
    const seconds = delay();
    if (!seconds) return busy(btn, capture);
    countdown = { left: seconds };
    countdown.timer = setInterval(() => {
      countdown.left -= 1;
      if (countdown.left > 0) return render();
      stopCountdown();
      const now = buttonHost.querySelector('button');
      if (now) busy(now, capture);
    }, 1000);
    return render();
  }

  let shown = null;
  function renderButton() {
    const rec = state.status.recordings[0];
    const key = countdown ? 'countdown' : rec ? `rec:${rec.id}` : 'new';
    const off = !countdown && !rec && state.status.private_mode;
    if (shown !== key) {
      shown = key;
      const props = { dataset: { key: 'new' } };
      keepFocus(buttonHost, () => fill(buttonHost, countdown
        ? button({ ...props, kind: 'secondary', icon: 'close', label: 'Cancel', onClick: stopCountdown })
        : rec
          ? button({ ...props, kind: 'danger', icon: 'stop', label: 'Stop', onClick: (e) => busy(e.currentTarget, () => stopRecording(rec.id)) })
          : button({ ...props, kind: 'primary', icon: 'plus', label: 'New', onClick: (e) => start(e.currentTarget) })));
    }
    const btn = buttonHost.querySelector('button');
    if (btn && btn.getAttribute('aria-busy') !== 'true') btn.disabled = off;
  }

  function renderLine() {
    const rec = state.status.recordings[0];
    if (countdown) {
      fill(line, h('span', { class: 'caption', text: `Capturing in ${countdown.left} s. Set the screen up as you want it.` }));
    } else if (rec) {
      fill(line, h('span', { class: 'dot rec' }), h('span', { class: 'caption', text: `Recording · ${formatDuration(recordingElapsed())}` }));
    } else if (state.status.private_mode) {
      keepFocus(line, () => fill(line, h('span', { class: 'dot private' }), h('span', { class: 'caption', text: 'Private mode is on, so nothing can be captured.' }),
        h('button', { class: 'link', type: 'button', text: 'Turn off', dataset: { key: 'private-off' }, onClick: () => setPrivate(false).catch(() => {}) })));
    } else {
      const area = target() === 'area';
      const text = mode() === 'record'
        ? area ? 'Drag a rectangle to record it.' : 'Records one screen.'
        : area ? 'The screen freezes. Drag a rectangle to save and copy it.' : 'Saves every screen, without this window.';
      fill(line, h('span', { class: 'caption', text }));
    }
  }

  function render() {
    renderButton();
    renderLine();
  }

  subscribe('status', render);
  subscribe('tick', renderLine);
  subscribe('layout', (compact) => {
    if (compact) renderChoices();
    else if (countdown) stopCountdown();
    render();
  });
  renderChoices();
  render();
}
