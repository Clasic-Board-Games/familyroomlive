// Cosmetics from the launcher Locker (Game-Launcher docs/PROGRESS.md and docs/LAUNCHER_SYNC.md "Levels and cosmetics").
// Players earn and pick looks in the launcher; this file asks the launcher what each player at the table has on
// (GET /v1/looks) and turns it into colours and pictures the game can draw. Same file in every game repo.
// Anything missing (old launcher, signed-out dev, unknown item) means "use the game's normal look".
import { getToken } from './auth.js';
import { LAUNCHER_API } from './config.js';

export interface Art { t: string; c?: string[]; r?: string; p?: string; k?: string; a?: unknown[]; lines?: unknown[] }
export interface Item { id: string; name: string; art: Art; free?: boolean }
export interface Look {
  id: string; displayName?: string; avatar?: string; level?: number; title?: string | null;
  cosmetics?: Partial<Record<'table-theme' | 'card-back' | 'dice' | 'pawn' | 'casino-felt' | 'casino-chips' | 'casino-dice' | 'casino-back' | 'game', Item | null>>;
  emotes?: { icon: string; text: string }[];
}

const looks = new Map<string, Look>();
const asked = new Set<string>();
const listeners = new Set<() => void>();
let queue = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

/** Ask the launcher about these players (batched, each id once). Calls onLooksChange listeners when answers land. */
export function wantLooks(ids: Iterable<string | number | null | undefined>) {
  for (const raw of ids) {
    const id = raw == null ? '' : String(raw);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || asked.has(id)) continue;
    asked.add(id); queue.add(id);
  }
  if (queue.size && !timer) timer = setTimeout(flush, 30);
}
async function flush() {
  timer = null;
  const ids = [...queue].slice(0, 20);
  ids.forEach(id => queue.delete(id));
  if (queue.size) timer = setTimeout(flush, 30);
  try {
    const token = getToken();
    if (!token) return;
    const r = await fetch(`${LAUNCHER_API}/v1/looks?ids=${ids.join(',')}`, { headers: { authorization: `Bearer ${token}` } });
    if (!r.ok) return;
    const d = await r.json() as { looks?: Record<string, Look> };
    for (const [id, l] of Object.entries(d.looks ?? {})) looks.set(id, l);
    listeners.forEach(fn => { try { fn(); } catch { /* listener's own problem */ } });
  } catch { /* launcher not reachable: normal looks */ }
}
/** Forget answers (for example after the player changes looks) and ask again. */
export function refreshLooks() { const ids = [...asked]; asked.clear(); looks.clear(); wantLooks(ids); }
export function onLooksChange(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); }
export const lookOf = (id: string | number | null | undefined): Look | undefined => (id == null ? undefined : looks.get(String(id)));

/** A player's item in a slot, or null for "normal look" (nothing picked, or the free default). */
export function item(id: string | number | null | undefined, slot: keyof NonNullable<Look['cosmetics']>): Item | null {
  const it = lookOf(id)?.cosmetics?.[slot];
  return it && !it.free ? it : null;
}
const keyOf = (it: Item | null) => (it ? it.id.slice(it.id.indexOf(':') + 1) : null);

// ---- Palettes (match the Locker art) ----
export const CARD_BACKS: Record<string, [string, string]> = {
  classic: ['#B91C1C', '#FFF8EE'], moon: ['#1F2340', '#F5C46B'], hex: ['#0F766E', '#5EEAD4'], stars: ['#4C1D95', '#FDE68A'], waves: ['#0C4A6E', '#7DD3FC'],
  plaid: ['#991B1B', '#FCA5A5'], leaf: ['#166534', '#BBF7D0'], snow: ['#1E3A8A', '#E0F2FE'], candy: ['#DB2777', '#FCE7F3'],
};
export const DICE: Record<string, [string, string, string]> = { // face, pips, edge
  classic: ['#FFFFFF', '#1F2340', '#D6CBB5'], goldpip: ['#1F2340', '#F5C46B', '#0B1024'], glass: ['#7DD3FC', '#FFFFFF', '#0284C7'], marble: ['#E5E7EB', '#334155', '#9CA3AF'],
  lava: ['#DC2626', '#FDE68A', '#7F1D1D'], candy: ['#F9A8D4', '#FFFFFF', '#DB2777'], frost: ['#DBEAFE', '#1E3A8A', '#93C5FD'], jade: ['#059669', '#ECFDF5', '#064E3B'],
};
export const PAWNS: Record<string, [string, string]> = { // body, trim
  wood: ['#B45309', '#78350F'], chrome: ['#CBD5E1', '#475569'], crystal: ['#A5F3FC', '#0891B2'], gold: ['#F5C46B', '#B45309'], ruby: ['#F43F5E', '#881337'],
  jade: ['#34D399', '#065F46'], snowman: ['#FFFFFF', '#93C5FD'], robot: ['#94A3B8', '#334155'],
};
export const CHIP_STYLES: Record<string, [string, string]> = { // main, edge stripes
  classic: ['#DC2626', '#FFFFFF'], goldrim: ['#1F2340', '#F5C46B'], glow: ['#7C3AED', '#C4B5FD'], neon: ['#0F172A', '#22D3EE'], moon: ['#FFF8EE', '#1F2340'], frost: ['#1E3A8A', '#E0F2FE'],
};

export interface CardBack { key: string; bg: string; fg: string; svg: string; url: string }
export interface Dice { key: string; face: string; pip: string; edge: string }
export interface Pawn { key: string; body: string; trim: string }
export interface Theme { key: string; room: string; table: string; rim: string; accent: string }
export interface Felt { key: string; felt: string; rail: string }

/** A player's card back (null = normal). casino: the casino card back slot instead of the table one. */
export function cardBack(id: string | number | null | undefined, casino = false): CardBack | null {
  const k = keyOf(item(id, casino ? 'casino-back' : 'card-back'));
  return k && CARD_BACKS[k] ? cardBackOf(k) : null;
}
export function cardBackOf(key: string): CardBack {
  const [bg, fg] = CARD_BACKS[key] ?? CARD_BACKS.classic;
  const svg = cardBackSvg(key, bg, fg);
  return { key, bg, fg, svg, url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` };
}
export function dice(id: string | number | null | undefined, casino = false): Dice | null {
  const k = keyOf(item(id, casino ? 'casino-dice' : 'dice'));
  return k && DICE[k] ? { key: k, face: DICE[k][0], pip: DICE[k][1], edge: DICE[k][2] } : null;
}
export function pawn(id: string | number | null | undefined): Pawn | null {
  const k = keyOf(item(id, 'pawn'));
  return k && PAWNS[k] ? { key: k, body: PAWNS[k][0], trim: PAWNS[k][1] } : null;
}
/** The table theme the host picked (call with the host's id). */
export function theme(hostId: string | number | null | undefined): Theme | null {
  const it = item(hostId, 'table-theme');
  const c = it?.art.c;
  return it && c ? { key: keyOf(it)!, room: c[0], table: c[1], rim: c[2], accent: c[3] } : null;
}
export function felt(id: string | number | null | undefined): Felt | null {
  const it = item(id, 'casino-felt');
  return it && it.art.c ? { key: keyOf(it)!, felt: String(it.art.c), rail: String(it.art.r) } : null;
}
export function chipStyle(id: string | number | null | undefined): { key: string; main: string; edge: string } | null {
  const k = keyOf(item(id, 'casino-chips'));
  return k && CHIP_STYLES[k] ? { key: k, main: CHIP_STYLES[k][0], edge: CHIP_STYLES[k][1] } : null;
}
/** This game's own look for a player: key (e.g. 'marble') and its colours/params from the Locker (art.a). */
export function gameLook(id: string | number | null | undefined): { key: string; name: string; a: unknown[] } | null {
  const it = item(id, 'game');
  return it ? { key: keyOf(it)!, name: it.name, a: it.art.a ?? [] } : null;
}

/** Card back picture (56 x 80 viewBox), same art as the Locker. */
export function cardBackSvg(kind: string, bg: string, fg: string): string {
  let pat = '';
  if (kind === 'moon') pat = `<path d="M34 26a16 16 0 1 0 10 28 13 13 0 0 1-10-28z" fill="${fg}"/><circle cx="16" cy="18" r="2" fill="${fg}"/><circle cx="46" cy="66" r="1.6" fill="${fg}"/>`;
  else if (kind === 'hex') for (const x of [16, 28, 40]) for (const y of [14, 34, 54]) pat += `<path d="M${x} ${y}l6 3.5v7l-6 3.5-6-3.5v-7z" fill="none" stroke="${fg}" stroke-width="1.6"/>`;
  else if (kind === 'stars') for (const [x, y] of [[18, 14], [38, 30], [20, 48], [40, 60]]) pat += `<path d="M${x} ${y}l2 4.5 4.8.6-3.6 3.2 1 4.7-4.2-2.4-4.2 2.4 1-4.7-3.6-3.2 4.8-.6z" fill="${fg}"/>`;
  else if (kind === 'waves') for (const y of [16, 30, 44, 58, 72]) pat += `<path d="M6 ${y}q6-6 12 0t12 0 12 0 12 0" stroke="${fg}" stroke-width="2.4" fill="none"/>`;
  else if (kind === 'plaid') { for (const x of [14, 28, 42]) pat += `<path d="M${x} 0v80" stroke="${fg}" stroke-width="3" opacity=".6"/>`; for (const y of [20, 40, 60]) pat += `<path d="M0 ${y}h56" stroke="${fg}" stroke-width="3" opacity=".6"/>`; }
  else if (kind === 'leaf') pat = `<path d="M28 14c14 10 14 34 0 52-14-18-14-42 0-52z" fill="${fg}"/><path d="M28 18v46" stroke="${bg}" stroke-width="2"/>`;
  else if (kind === 'snow') pat = `<g stroke="${fg}" stroke-width="2.4" stroke-linecap="round"><path d="M28 24v32M14 32l28 16M42 32L14 48"/></g>`;
  else if (kind === 'candy') for (const y of [30, 50, 70, 90, 110]) pat += `<path d="M-10 ${y}l76 -40" stroke="${fg}" stroke-width="6"/>`;
  else pat = `<path d="M28 18l12 22-12 22-12-22z" fill="${fg}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 80"><clipPath id="cb"><rect x="2" y="2" width="52" height="76" rx="7"/></clipPath><rect width="56" height="80" rx="8" fill="#fff"/><g clip-path="url(#cb)"><rect width="56" height="80" fill="${bg}"/>${pat}</g><rect x="5" y="5" width="46" height="70" rx="5" fill="none" stroke="${fg}" stroke-width="1.2" opacity=".6"/></svg>`;
}

/** Draws a card back on a 2D canvas (for canvas or three.js textures). Resolves when drawn. */
export function drawCardBack(ctx: CanvasRenderingContext2D, back: CardBack, x: number, y: number, w: number, h: number): Promise<void> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => { ctx.drawImage(img, x, y, w, h); resolve(); };
    img.onerror = () => resolve();
    img.src = back.url;
  });
}

/** Lighter (amt > 0) or darker (amt < 0) version of a #rrggbb colour, amt from -1 to 1. */
export function shade(hex: string, amt: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = (v: number) => Math.round(amt >= 0 ? v + (255 - v) * amt : v * (1 + amt));
  return '#' + [n >> 16, (n >> 8) & 255, n & 255].map(v => ch(v).toString(16).padStart(2, '0')).join('');
}
/** #rrggbb as a number for three.js colours. */
export const hexNum = (hex: string) => parseInt(hex.replace('#', ''), 16);

/** Put (or with null, take away) a <style> block with this id. Games use it to restyle for a look. */
export function styleTag(id: string, css: string | null) {
  let st = document.getElementById(id) as HTMLStyleElement | null;
  if (!css) { st?.remove(); return; }
  if (!st) { st = document.createElement('style'); st.id = id; document.head.appendChild(st); }
  if (st.textContent !== css) st.textContent = css;
}
/** 0 (black) to 1 (white). */
export function luma(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0.5;
  const n = parseInt(m[1], 16);
  return ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) / 255;
}
/** A theme's table colour made dark enough for the light text games put on their felt. */
export const feltOf = (t: Theme) => (luma(t.table) > 0.5 ? shade(t.table, -0.55) : luma(t.table) > 0.35 ? shade(t.table, -0.3) : t.table);

let themeHost: string | undefined;
let themeCss: ((t: Theme, felt: string) => string) | null = null;
function paintTheme() {
  const t = theme(themeHost);
  styleTag('tableTheme', t && themeCss ? themeCss(t, feltOf(t)) : null);
}
listeners.add(paintTheme);
/**
 * The host's table theme: call on every render with the host's id (or null when not at a table) and the CSS
 * for this game's table. felt is the table colour, darkened if the game writes light text on it.
 */
export function tableTheme(hostId: string | number | null | undefined, css: (t: Theme, felt: string) => string) {
  themeHost = hostId == null ? undefined : String(hostId);
  themeCss = css;
  wantLooks([themeHost]);
  paintTheme();
}
