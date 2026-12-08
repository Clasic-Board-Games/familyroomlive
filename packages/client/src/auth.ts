import { DEV_LOGIN, GAME_ID, LAUNCHER_API } from './config.js';

const KEY = 'llr-token';
let token = '';
let refreshT = 0;

export interface Me { id: string; name: string; fam: string | null }

function decode(t: string): { sub: string; name: string; exp: number; fam?: unknown } | null {
  try {
    const p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(decodeURIComponent(escape(atob(p))));
  } catch { return null; }
}

/** Read the launcher's token from #lt=..., keep it for this tab, and strip it from the address bar. */
export function readLaunchToken(): Me | null {
  const m = /(?:^#|&)lt=([^&]+)/.exec(location.hash);
  if (m) {
    sessionStorage.setItem(KEY, decodeURIComponent(m[1]));
    history.replaceState(null, '', location.pathname + location.search + (location.hash.replace(/(^#|&)lt=[^&]+/, '').replace(/^#&/, '#') || ''));
  }
  return use(sessionStorage.getItem(KEY));
}

function use(t: string | null): Me | null {
  const c = t ? decode(t) : null;
  if (!t || !c || c.exp * 1000 < Date.now()) return null;
  token = t;
  sessionStorage.setItem(KEY, t);
  clearTimeout(refreshT);
  refreshT = window.setTimeout(refresh, Math.max(10_000, c.exp * 1000 - Date.now() - 5 * 60_000));
  return { id: c.sub, name: c.name, fam: c.fam == null ? null : String(c.fam) };
}

async function refresh() {
  try {
    const r = await fetch(`${LAUNCHER_API}/v1/games/${GAME_ID}/token`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error(String(r.status));
    use((await r.json()).token);
  } catch {
    window.dispatchEvent(new CustomEvent('auth-expired'));
  }
}

export async function devLogin(name: string): Promise<Me> {
  if (!DEV_LOGIN) throw new Error('Dev sign-in is off');
  const r = await fetch(`${LAUNCHER_API}/dev/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  if (!r.ok) throw new Error('Could not reach the dev launcher');
  return use((await r.json()).token)!;
}

export const getToken = () => token;
