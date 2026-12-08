import { AccessToken } from 'livekit-server-sdk';
import { config } from './config.js';
import type { Player } from './auth.js';
import { seatRegistry } from './registry.js';

export const voiceEnabled = () => !!(config.livekit.url && config.livekit.apiKey && config.livekit.apiSecret);

/** LiveKit token for a show table's voice room: seated players and the table's audience. */
export async function voiceToken(player: Player, room: string): Promise<{ url: string; token: string; room: string }> {
  if (!voiceEnabled()) throw Object.assign(new Error('Voice is not configured on this server'), { status: 503 });
  let lkRoom: string;
  if (room.startsWith('table:')) {
    const id = room.slice(6);
    if (!seatRegistry.isSeated(id, player.id)) throw Object.assign(new Error('Only people at this table can join its voice chat'), { status: 403 });
    lkRoom = `living-room-live-table-${id}`;
  } else throw Object.assign(new Error('Unknown voice room'), { status: 400 });
  const at = new AccessToken(config.livekit.apiKey, config.livekit.apiSecret, { identity: player.id, name: player.name, ttl: '4h' });
  at.addGrant({ room: lkRoom, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false });
  return { url: config.livekit.url, token: await at.toJwt(), room: lkRoom };
}
