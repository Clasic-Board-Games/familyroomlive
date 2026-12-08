import { Client, type Room } from 'colyseus.js';
import { getToken } from './auth.js';
import { SERVER_WS } from './config.js';

export const client = new Client(SERVER_WS);
export const authed = () => { client.auth.token = getToken(); return client; };

const RKEY = 'llr-reconnect';
export const remember = (room: Room) => sessionStorage.setItem(RKEY, room.reconnectionToken);
export const forget = () => sessionStorage.removeItem(RKEY);
export async function resume(): Promise<Room | null> {
  const t = sessionStorage.getItem(RKEY);
  if (!t) return null;
  try { return await authed().reconnect(t); } catch { forget(); return null; }
}
