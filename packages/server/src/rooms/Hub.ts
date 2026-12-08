// The Living Room Live home screen's room: the live list of show tables (Colyseus' lobby), who is online,
// Quick show (a family or friend's open table first, else a new one) and Host a table.
import { LobbyRoom, matchMaker, type AuthContext, type Client } from '@colyseus/core';
import { sanitizeSettings, type Mode, type TableMeta, type TableSettings } from '@llr/rules';
import { verifyPlayerToken, type Player } from '../auth.js';

export class Hub extends LobbyRoom {
  online = new Map<string, Player>();

  async onCreate(options: any) {
    await super.onCreate(options);
    this.onMessage('quick', async (c, m: { mode?: Mode; friends?: string[] }) => {
      const p = this.online.get(c.sessionId); if (!p) return;
      try { c.send('seat', { roomId: await this.quick(p, m) }); } catch (e: any) { c.send('seat', { error: e.message }); }
    });
    this.onMessage('create', async (c, m: { settings?: Partial<TableSettings> }) => {
      if (!this.online.get(c.sessionId)) return;
      const room = await matchMaker.createRoom('show', { settings: sanitizeSettings(m?.settings) });
      c.send('seat', { roomId: room.roomId });
    });
  }

  async onAuth(_c: Client, _o: any, ctx: AuthContext) { return verifyPlayerToken(ctx.token); }

  async onJoin(client: Client, options: any, player?: Player) {
    super.onJoin(client, options);
    const p = (player ?? client.auth) as Player;
    this.online.set(client.sessionId, p);
    client.send('me', p);
    this.sendOnline();
  }

  onLeave(client: Client) {
    super.onLeave(client);
    this.online.delete(client.sessionId);
    this.sendOnline();
  }

  private sendOnline() {
    const seen = new Map<string, Player>();
    this.online.forEach(p => seen.set(p.id, p));
    this.broadcast('online', [...seen.values()].map(p => ({ id: p.id, name: p.name, fam: p.fam })));
  }

  /** An open waiting table where family or friends sit (the fullest first), else a fresh table you host. */
  async quick(p: Player, m: { mode?: Mode; friends?: string[] }): Promise<string> {
    const mode: Mode = (['quip', 'fake', 'show'] as Mode[]).includes(m?.mode as Mode) ? (m!.mode as Mode) : 'show';
    const friends = new Set((Array.isArray(m?.friends) ? m!.friends : []).map(String).slice(0, 500));
    let best: { id: string; score: number } | null = null;
    for (const r of await matchMaker.query({ name: 'show' })) {
      const md = r.metadata as TableMeta | undefined;
      if (!md || md.status !== 'waiting' || !md.open || md.mode !== mode || md.humans >= md.max || r.locked) continue;
      if (md.seats.some(s => s.id === p.id)) return r.roomId;
      const known = md.seats.some(s => !s.bot && ((p.fam && s.fam === p.fam) || friends.has(s.id)));
      const score = (known ? 1000 : 0) + md.humans;
      if (known && (!best || score > best.score)) best = { id: r.roomId, score };
    }
    if (best) return best.id;
    const room = await matchMaker.createRoom('show', { settings: sanitizeSettings({ mode, name: `${p.name}’s table` }) });
    return room.roomId;
  }
}
