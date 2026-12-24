import { Client, type Room } from 'colyseus.js';
import { getToken } from './auth.js';
import { SERVER_WS } from './config.js';

export const client = new Client(SERVER_WS);
export const authed = () => { client.auth.token = getToken(); return client; };

const RKEY = 'llr-reconnect', TKEY = 'llr-table';
/** The table this tab is at, so a reload or a dropped connection finds its seat again. */
export const remember = (room: Room, watch: boolean) => { sessionStorage.setItem(RKEY, room.reconnectionToken); sessionStorage.setItem(TKEY, JSON.stringify({ id: room.roomId, watch })); };
export const forget = () => { sessionStorage.removeItem(RKEY); sessionStorage.removeItem(TKEY); };

/** One try at getting back to a table: on the old connection's pass, else as a new one (the server knows whose seat it is). */
export async function rejoin(token: string | null, id: string, watch: boolean): Promise<Room> {
  if (token) try { return await authed().reconnect(token); } catch { /* the server gave up on it, or thinks it's still connected */ }
  return authed().joinById(id, { watch });
}
export function lastTable(): { id: string; watch: boolean } | null {
  try { return JSON.parse(sessionStorage.getItem(TKEY) ?? 'null'); } catch { return null; }
}

export async function resume(): Promise<Room | null> {
  const t = lastTable();
  if (!t) return null;
  try { const { id, watch } = t; return await rejoin(sessionStorage.getItem(RKEY), id, watch); } catch { forget(); return null; }
}
