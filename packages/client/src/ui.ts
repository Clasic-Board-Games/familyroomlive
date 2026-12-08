export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as T[];
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
export const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));

let toastT = 0;
export function toast(text: string, opts: { error?: boolean; ms?: number } = {}) {
  const t = $('#toast');
  t.textContent = text;
  t.className = opts.error ? 'err' : '';
  t.hidden = false;
  clearTimeout(toastT);
  toastT = window.setTimeout(() => { t.hidden = true; }, opts.ms ?? 2600);
}

export function modal(html: string, onClose?: () => void) {
  const m = $('#M');
  m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><button class="x" aria-label="Close">✕</button>${html}</div>`;
  m.hidden = false;
  const close = () => { m.hidden = true; m.innerHTML = ''; onClose?.(); };
  $('.x', m).addEventListener('click', close);
  m.onclick = e => { if (e.target === m) close(); };
  return { el: m, close };
}

/** Long press (touch) or right click (mouse) on an element. */
export function onLongPress(el: HTMLElement, fn: (e: Event) => void) {
  let t = 0;
  el.addEventListener('contextmenu', e => { e.preventDefault(); fn(e); });
  el.addEventListener('touchstart', e => { t = window.setTimeout(() => { t = 0; fn(e); }, 480); }, { passive: true });
  const cancel = () => { if (t) clearTimeout(t); t = 0; };
  el.addEventListener('touchend', cancel); el.addEventListener('touchmove', cancel); el.addEventListener('touchcancel', cancel);
}
