// Rank badges from the launcher (Game-Launcher docs/RANKS.md). Every ranked game shows the same badge beside a player's
// name: Iron 4 up to Challenger, one rank per player for the whole game. The launcher keeps the points and draws the
// pictures; this file only asks for them (GET /v1/ranks) and shows them. Same file in every game repo.
// Put a badge in any markup with rankTag(id). It stays empty when there is no rank to show (bots, an older launcher, dev).
import { getToken } from './auth.js';
import { LAUNCHER_API } from './config.js';

export interface Rank {
  placed: boolean; tier: string | null; level: number | null; label: string; points: number | null; total: number | null;
  color: string | null; textColor: string | null; icon: string | null; badge: string | null; still: string | null;
  placement?: { played: number; of: number }; overall?: Rank;
}
/** One player in the launcher's reply to a match result. `rank` is missing on an older launcher. */
export interface Rated { before: number; after: number; rank?: { delta: number | null } | null }

const ranks = new Map<string, Rank>();
const asked = new Set<string>();
const queue = new Set<string>();
const pics = new Map<string, HTMLImageElement>();
let timer: ReturnType<typeof setTimeout> | null = null;

const okId = (id: unknown) => /^[A-Za-z0-9_-]{1,64}$/.test(String(id ?? ''));
const url = (path: string) => new URL(path, new URL(LAUNCHER_API, location.href)).href;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const badges = () => document.querySelectorAll<RankBadge>('fgl-rank');

function want(id: string) {
  if (asked.has(id)) return;
  asked.add(id); queue.add(id);
  timer ??= setTimeout(flush, 40);
}
async function flush() {
  const ids = [...queue].slice(0, 50);
  ids.forEach(id => queue.delete(id));
  timer = queue.size ? setTimeout(flush, 40) : null;
  try {
    const token = getToken();
    const r = token ? await fetch(`${LAUNCHER_API}/v1/ranks?ids=${ids.join(',')}`, { headers: { authorization: `Bearer ${token}` } }) : null;
    if (!r) ids.forEach(id => asked.delete(id)); // not signed in yet: the next badge asks again
    if (!r?.ok) return;
    const d = await r.json() as { ranks?: Record<string, Rank> };
    for (const [id, rank] of Object.entries(d.ranks ?? {})) ranks.set(id, rank);
    badges().forEach(b => b.draw());
  } catch { /* launcher not reachable: no badges */ }
}

// The launcher page around the game says when someone's rank moved.
addEventListener('message', e => {
  if (e.source !== parent || e.data?.fgl !== 1 || e.data.type !== 'ranks') return;
  asked.clear();
  new Set([...ranks.keys(), ...[...badges()].map(b => b.pid)].filter(okId)).forEach(want);
});

/** Markup for a player's badge. Pass null for bots. `size` is any CSS length; it follows the text size without one. */
export const rankTag = (id: string | number | null | undefined, size = '') =>
  (okId(id) ? `<fgl-rank pid="${id}"${size ? ` size="${size}"` : ''}></fgl-rank>` : '');

/** The badge picture for drawing on a canvas, or null until it has loaded (or when there is no rank). */
export function rankPic(id: string | number | null | undefined): HTMLImageElement | null {
  if (!okId(id)) return null;
  want(String(id));
  const src = ranks.get(String(id))?.icon;
  if (!src) return null;
  let img = pics.get(src);
  if (!img) { img = new Image(); img.crossOrigin = 'anonymous'; img.src = url(src); pics.set(src, img); }
  return img.complete && img.naturalWidth ? img : null;
}

/** Rank points won or lost in a match. Null while the player is still in their placement games. */
export const rankDelta = (r: Rated | null | undefined): number | null => (!r ? null : r.rank ? r.rank.delta : r.after - r.before);

const el = (tag: string, css: string, text = '') => { const n = document.createElement(tag); n.style.cssText = css; n.textContent = text; return n; };
const pointsLine = (r: Rank) => (r.placed ? `${r.points} points` : `Placement ${r.placement?.played ?? 0} of ${r.placement?.of ?? 3}`);

function showBig(r: Rank) {
  const back = el('div', 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(8,10,20,.72);cursor:pointer');
  const card = el('div', 'width:min(300px,86vw);box-sizing:border-box;padding:18px 20px 22px;border-radius:22px;background:#141829;color:#f4f6ff;text-align:center;font:500 15px/1.4 system-ui,sans-serif;box-shadow:0 24px 60px rgba(0,0,0,.5)');
  card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', r.label); card.tabIndex = -1;
  const pic = document.createElement('img');
  pic.src = url((still() ? r.still : r.badge)!); pic.alt = ''; pic.style.cssText = 'display:block;width:200px;height:200px;margin:0 auto;object-fit:contain';
  card.append(pic, el('div', `font-size:26px;font-weight:800;color:${r.textColor ?? '#fff'}`, r.label), el('div', 'opacity:.85', `${pointsLine(r)} in this game`));
  if (r.overall?.placed) card.append(el('div', 'margin-top:10px;opacity:.85', `Overall rank: ${r.overall.label}`));
  back.append(card);
  const last = document.activeElement as HTMLElement | null;
  const close = () => { back.remove(); removeEventListener('keydown', key, true); last?.focus?.({ preventScroll: true }); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); close(); } };
  back.addEventListener('click', e => { e.stopPropagation(); close(); });
  addEventListener('keydown', key, true);
  document.body.append(back);
  card.focus({ preventScroll: true });
}

/** <fgl-rank pid="12">: the badge picture. It draws in its own shadow root, so a game's styles and re-renders leave it alone. */
class RankBadge extends HTMLElement {
  static observedAttributes = ['pid', 'size'];
  get pid() { return this.getAttribute('pid') ?? ''; }
  connectedCallback() {
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' });
      this.addEventListener('click', e => {
        const r = ranks.get(this.pid);
        // Inside something that already does a job when tapped, the tap belongs to that.
        if (!r?.badge || this.parentElement?.closest('button,a,[role=button],[data-seat],[data-peek],[data-target]')) return;
        e.stopPropagation();
        showBig(r);
      });
    }
    this.draw();
  }
  attributeChangedCallback() { if (this.shadowRoot) this.draw(); }
  draw() {
    const root = this.shadowRoot;
    if (!root) return;
    if (okId(this.pid)) want(this.pid);
    const r = ranks.get(this.pid), src = r && (still() ? r.still : r.icon);
    if (!r || !src) { root.innerHTML = '<style>:host{display:none!important}</style>'; return; }
    const size = /^[\d.]+(px|em|rem|vw)$/.test(this.getAttribute('size') ?? '') ? this.getAttribute('size') : 'max(1.5em,18px)';
    root.innerHTML = `<style>:host{display:inline-block!important;flex:none;width:${size};height:${size};margin:-.3em .3em -.3em 0;vertical-align:middle;cursor:pointer}img{display:block;width:100%;height:100%;object-fit:contain}</style><img alt="" draggable="false">`;
    const img = root.querySelector('img')!;
    img.src = url(src); img.alt = r.label; img.title = `${r.label} · ${pointsLine(r)}`;
  }
}
if (!customElements.get('fgl-rank')) customElements.define('fgl-rank', RankBadge);
