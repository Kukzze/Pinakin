// The preview of a new capture (D120): the picture opens it, and the
// buttons copy or delete it. The window closes by itself, unless the
// pointer is over it.

import { call, errorText, fileSrc, on } from './api.js';
import { icon } from './icons.js';
import { button, fill } from './ui.js';

const STAY = 6000;

const picture = document.getElementById('picture');
const openButton = document.getElementById('open');
const title = document.getElementById('title');
const detail = document.getElementById('detail');
const actions = document.getElementById('actions');

let timer = null;
let over = false;

const close = () => call('preview_close').catch(() => {});

/** Starts the time until it closes, unless the pointer is over it. */
function wait(ms = STAY) {
  clearTimeout(timer);
  if (!over) timer = setTimeout(close, ms);
}

function failed(e) {
  title.textContent = 'That didn’t work';
  detail.textContent = errorText(e);
  detail.title = detail.textContent;
}

function showActions(path) {
  const recording = /\.mp4$/.test(path);
  const copy = button({
    kind: 'secondary', small: true, icon: 'copy', label: 'Copy',
    onClick: async () => {
      try {
        await call('copy_image', { path });
        title.textContent = 'Copied';
        wait(1500);
      } catch (e) {
        failed(e);
      }
    },
  });
  const folder = button({
    kind: 'secondary', small: true, icon: 'folder', label: 'Folder',
    onClick: () => call('show_capture', { path }).then(close, failed),
  });
  // Deleting can't be undone, so it takes a second click.
  const remove = button({
    kind: 'ghost', small: true, icon: 'trash', label: 'Delete',
    onClick: () => fill(actions,
      button({
        kind: 'solid-danger', small: true, icon: 'trash', label: 'Delete it',
        onClick: () => call('delete_capture', { path }).then(close, failed),
      }),
      button({ kind: 'secondary', small: true, label: 'Keep', onClick: () => showActions(path) })),
  });
  const dismiss = button({ kind: 'ghost', small: true, iconOnly: true, icon: 'close', label: 'Close', onClick: close });
  dismiss.classList.add('end');
  fill(actions, recording ? folder : copy, remove, dismiss);
}

async function load() {
  let saved;
  try {
    saved = await call('preview_view');
  } catch {
    return; // Taken away meanwhile.
  }
  title.textContent = saved.title;
  detail.textContent = saved.detail;
  detail.title = saved.detail;
  openButton.setAttribute('aria-label', `Open ${saved.path.split('/').pop()}`);
  showActions(saved.path);
  openButton.querySelector('svg')?.remove();
  try {
    picture.src = fileSrc(await call('thumbnail', { path: saved.path }));
    picture.hidden = false;
    await picture.decode();
    if (/\.mp4$/.test(saved.path)) openButton.append(icon('play'));
  } catch {
    // No thumbnail: an icon stands in.
    picture.hidden = true;
    openButton.append(icon('gallery'));
  }
  await call('preview_ready').catch(() => {});
  wait();
}

openButton.addEventListener('click', () => call('preview_open').catch(failed));
document.documentElement.addEventListener('pointerenter', () => { over = true; clearTimeout(timer); });
document.documentElement.addEventListener('pointerleave', () => { over = false; wait(2500); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
document.addEventListener('contextmenu', (e) => e.preventDefault());

const theme = await call('theme').catch(() => null);
if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
await on('preview-show', load);
load();
