// Launcher bridge: lets the family launcher show who's at your table.
//
// The launcher opens this game in a frame. This file talks to it with postMessage:
//   game -> launcher  { fgl: 1, type: 'hello' }                  once, at start
//                     { fgl: 1, type: 'table', table }           the table you sit at (null when you leave)
//                     { fgl: 1, type: 'invite' }                 open the launcher's invite picker
//                     { fgl: 1, type: 'kicked', playerId }       the host removed someone; a guest's pass ends too
//                     { fgl: 1, type: 'phone-menu', on }         the game shows its own bar and menu (or stopped), so on a
//                                                                phone the launcher can put its floating buttons away
//                     { fgl: 1, type: 'open', what }             open the launcher's 'friends' list or its 'menu' (top bar)
//   launcher -> game  { fgl: 1, type: 'phone-menu', ok }         it did; no answer from launchers that can't
//                     { fgl: 1, type: 'lobby', tableId, members, invites }
//                     members: everyone in the family, with their launcher avatar
//                     invites: friends invited to this table (status sent | later | joined | declined)
// A friend who accepts an invite opens the game with #join=<table id> in the address.
// Couch play (Game-Launcher docs/COUCH.md): #watch=<table id> means watch that table from a
// spectator seat (a friend's Watch button, or a TV); #tv=1 means this is a TV across the room,
// so the body gets the class tv-mode (big shared board, no controls). #quiet=1 means this phone
// scanned the TV's code, so it's likely in the same room: don't open the mic or camera until they say they're remote. Report status 'over' when
// the game ends with you still at the table (people can scan in again) and host: true for the host.
// Same file in every game repo; the launcher side is public/friends.js in Game-Launcher
// (docs/LAUNCHER_SYNC.md, "Who's at the table").

export interface LobbyPerson { id: string; name: string; color: string; initial: string; avatar: string }
export interface LobbyInvite extends LobbyPerson {
  inviteId: string; status: 'sent' | 'later' | 'joined' | 'declined'; invitedBy: { id: string; name: string }; expiresAt: number;
}
export interface TableReport { id: string; name?: string; /** Which of the game's modes is up, for the TV's lobby. */ mode?: string; /** The ladder that mode counts on, so the TV shows everyone's rank. */ ladder?: string; status: 'waiting' | 'playing' | 'over'; openSeats?: number; host?: boolean }

const framed = (() => { try { return window.parent !== window; } catch { return true; } })();
const listeners = new Set<() => void>();
let members = new Map<string, LobbyPerson>();
let invites: LobbyInvite[] = [];
let lobbyTable: string | null = null;
let current: TableReport | null = null;
let lastSent = '';
let connected = false;
let menuOn = false;
let menuOk = false;
let joinAsk: string | null = null;
let watchAsk: string | null = null;

const safeSrc = (u: unknown) => (typeof u === 'string' && /^(data:image\/|https?:\/\/|\/)/.test(u) ? esc(u) : '');
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const notify = () => listeners.forEach(fn => { try { fn(); } catch { /* a listener's own problem */ } });

function post(msg: Record<string, unknown>) {
  if (!framed) return;
  try { window.parent.postMessage({ fgl: 1, ...msg }, '*'); } catch { /* no launcher */ }
}

function initial(name: string) { return ([...String(name || '?').trim()][0] || '?').toUpperCase(); }

/** A stand-in avatar (initial on a colour picked from the name) for anyone the launcher hasn't told us about. */
function fallbackAvatar(name: string, color?: string) {
  const palette = ['#E4572E', '#1D4ED8', '#15803D', '#B45309', '#7C3AED', '#DB2777', '#0E7490', '#4D7C0F'];
  let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const bg = color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : palette[h % palette.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="${bg}"/><text x="32" y="33" text-anchor="middle" dominant-baseline="central" font-family="system-ui,sans-serif" font-size="30" font-weight="700" fill="#fff">${esc(initial(name))}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

window.addEventListener('message', e => {
  if (!framed || e.source !== window.parent) return;
  const m = e.data;
  if (!m || m.fgl !== 1) return;
  if (m.type === 'welcome') { connected = true; lastSent = ''; if (current) bridge.setTable(current); notify(); }
  if (m.type === 'phone-menu') { menuOk = m.ok === true; notify(); }
  if (m.type === 'lobby') {
    connected = true;
    members = new Map((Array.isArray(m.members) ? m.members : []).map((p: LobbyPerson) => [String(p.id), p]));
    invites = Array.isArray(m.invites) ? m.invites : [];
    lobbyTable = typeof m.tableId === 'string' ? m.tableId : null;
    notify();
  }
});

/** Read and remove #<key>=<value> (or &<key>=) from the address. */
function readHash(key: string): string | null {
  const m = new RegExp(`(?:^#|&)${key}=([^&]+)`).exec(location.hash);
  if (!m) return null;
  history.replaceState(null, '', location.pathname + location.search + (location.hash.replace(new RegExp(`(^#|&)${key}=[^&]+`), '').replace(/^#&/, '#').replace(/^#$/, '')));
  try { return decodeURIComponent(m[1]); } catch { return null; }
}
joinAsk = readHash('join');
watchAsk = readHash('watch');
const tvMode = readHash('tv') === '1';
const quiet = readHash('quiet') === '1';
if (tvMode) document.documentElement.classList.add('tv-mode');
if (tvMode && document.body) document.body.classList.add('tv-mode');
else if (tvMode) document.addEventListener('DOMContentLoaded', () => document.body.classList.add('tv-mode'));
post({ type: 'hello' });

export const bridge = {
  /** True when the game runs inside the launcher (so inviting friends is possible). */
  get inLauncher() { return framed; },
  get connected() { return connected; },

  /** The table id from a friend's invite, once: join it right after the lobby connects. */
  takeJoin(): string | null { const j = joinAsk; joinAsk = null; return j; },
  /** The table id to watch from a spectator seat (Watch button or a TV), once. */
  takeWatch(): string | null { const w = watchAsk; watchAsk = null; return w; },
  /** True on a paired TV: show the shared board big, no hand, no controls. */
  get isTv() { return tvMode; },
  /** True on a phone that scanned the TV's code: it's in the room, so stay out of voice until its owner turns something on. */
  get quiet() { return quiet; },

  /** Tell the launcher which table you sit at (null when you leave it). Safe to call on every render. */
  setTable(t: TableReport | null) {
    current = t ? { id: String(t.id), name: t.name, ...(t.mode ? { mode: t.mode } : {}), ...(t.ladder ? { ladder: t.ladder } : {}), status: t.status, openSeats: t.openSeats, ...(t.host ? { host: true } : {}) } : null;
    const key = JSON.stringify(current);
    if (key === lastSent) return;
    lastSent = key;
    if (!current) { invites = []; lobbyTable = null; }
    post({ type: 'table', table: current });
  },

  /** The game is showing its own bar and menu, so the launcher needn't float its buttons over it. */
  setMenu(on: boolean) { if (on === menuOn) return; menuOn = on; if (!on) menuOk = false; post({ type: 'phone-menu', on }); },
  /** True once the launcher has put its floating buttons away. Until then, keep clear of the corners. */
  get ownMenu() { return menuOn && menuOk; },
  /** Open the launcher's friends list or its top bar (only while ownMenu). */
  openLauncher(what: 'friends' | 'menu') { post({ type: 'open', what }); },

  /** Ask the launcher to open its invite picker for your table. */
  openInvite() { post({ type: 'invite' }); },
  /** The host removed someone from the table. The launcher ends their pass if they were a guest. */
  kicked(playerId: string) { post({ type: 'kicked', playerId }); },

  /** Avatar picture (an <img> src) for a player id from the launcher token. */
  avatar(id: string, name: string, color?: string): string {
    return safeSrc(members.get(String(id))?.avatar) || esc(fallbackAvatar(name, color));
  },
  /** <img> tag for a player's launcher avatar. */
  avatarImg(id: string, name: string, size = 28, extraClass = ''): string {
    return `<img class="lb-av${extraClass ? ' ' + extraClass : ''}" src="${bridge.avatar(id, name)}" width="${size}" height="${size}" alt="" aria-hidden="true">`;
  },

  /** Friends invited to this table who are not sitting at it yet. */
  invited(tableId: string, seatedIds: string[]): LobbyInvite[] {
    if (lobbyTable !== tableId) return [];
    const seated = new Set(seatedIds.map(String));
    return invites.filter(i => !seated.has(String(i.id)));
  },

  /** Ready-made rows for invited friends ("Invited", "On the way", "Can't make it"). */
  invitedHtml(tableId: string, seatedIds: string[], rowClass = 'seatrow'): string {
    const word: Record<string, string> = { sent: 'Invited', later: 'Joining after their game', joined: 'On the way', declined: "Can't make it" };
    return bridge.invited(tableId, seatedIds).map(i =>
      `<div class="${rowClass} lb-invited lb-${i.status}"><span class="lb-who"><img class="lb-av" src="${safeSrc(i.avatar) || esc(fallbackAvatar(i.name))}" width="28" height="28" alt="" aria-hidden="true">${esc(String(i.name))}</span><span class="lb-state">${word[i.status] ?? 'Invited'}${i.status === 'sent' ? '<i class="lb-dots"></i>' : ''}</span></div>`).join('');
  },

  /** "Invite friends" button (only inside the launcher). Wire clicks with data-lb-invite. */
  inviteButtonHtml(label = 'Invite friends', cls = ''): string {
    return framed ? `<button type="button" class="lb-invite-btn ${cls}" data-lb-invite>${esc(label)}</button>` : '';
  },

  /** Re-render when the launcher sends new avatars or invites. */
  onChange(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); },
};

// Any element with data-lb-invite opens the launcher's invite picker.
document.addEventListener('click', e => {
  const b = (e.target as HTMLElement | null)?.closest?.('[data-lb-invite]');
  if (b) { e.preventDefault(); bridge.openInvite(); }
});

// Shared look for avatars and invited rows. Games can override these classes.
const css = `
.lb-av{width:28px;height:28px;border-radius:50%;flex:none;vertical-align:middle;margin-right:8px;box-shadow:0 0 0 2px rgba(255,255,255,.85)}
.lb-who{display:inline-flex;align-items:center;min-width:0}
.lb-invited{opacity:.92}
.lb-invited .lb-av{opacity:.75;filter:saturate(.8)}
.lb-state{font-size:.85em;opacity:.8;font-style:italic;margin-left:auto;white-space:nowrap}
.lb-joined .lb-state{color:#16a34a;opacity:1;font-style:normal;font-weight:700}
.lb-declined{opacity:.55}
.lb-dots::after{content:'';animation:lb-dots 1.4s steps(4,end) infinite}
@keyframes lb-dots{0%{content:''}25%{content:'.'}50%{content:'..'}75%{content:'...'}}
.lb-invite-btn{cursor:pointer}
.tv-mode .lb-invite-btn{display:none}
`;
const style = document.createElement('style');
style.textContent = css;
document.head.appendChild(style);
