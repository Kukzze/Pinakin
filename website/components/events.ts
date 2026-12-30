// Messages any client component can send to the two parts of the layout
// that are mounted once: <Toaster/> and <SearchDialog/>. They are window
// events, so a caller needs no context or props, only these functions.

export const TOAST_EVENT = 'pk:toast';
export const SEARCH_EVENT = 'pk:search';

export type ToastDetail = { message: string };

declare global {
  interface WindowEventMap {
    'pk:toast': CustomEvent<ToastDetail>;
    'pk:search': CustomEvent<null>;
  }
}

/** Shows a short message at the bottom of the screen, and reads it out. */
export function toast(message: string): void {
  window.dispatchEvent(new CustomEvent<ToastDetail>(TOAST_EVENT, { detail: { message } }));
}

/** Opens the search dialog. */
export function openSearch(): void {
  window.dispatchEvent(new CustomEvent<null>(SEARCH_EVENT, { detail: null }));
}
