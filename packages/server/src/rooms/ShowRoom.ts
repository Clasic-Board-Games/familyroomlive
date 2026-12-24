// One show table: up to eight seats with cameras, an audience that votes, and the show engine running Quip Clash,
// Fake Out or a full show. The server owns every answer and the clock; each person gets their own view.
import { Room, type AuthContext, type Client } from '@colyseus/core';
import {
  COLORS, MAX_SEATS, MODE_INFO, RANKED_MIN_HUMANS, act, audienceAct, blocked, createGame, effectiveLevel, rankable, sanitizeSettings, skip, tick, tidy, viewFor,
  type Action, type ChatLine, type GameState, type SeatInfo, type TableMeta, type TableSettings, type TableView,
} from '@llr/rules';
import { randomUUID } from 'node:crypto';
import { verifyPlayerToken, type Player } from '../auth.js';
import { config } from '../config.js';
import { outbox, type DeliveryReply } from '../outbox.js';
import { seatRegistry } from '../registry.js';
import { report } from '../report.js';
import { buildResult } from '../results.js';

const MAX_AUDIENCE = 30;
// A dropped player's seat waits 5 minutes (Cade, 2026-12-17; Game-Launcher docs/COUCH.md).
const RECONNECT_SECONDS = 300;
const BOT_NAMES = ['Pixel', 'Biscuit', 'Noodle', 'Waffles', 'Sprocket', 'Juniper', 'Pickles', 'Comet'];

interface Seat { id: string; name: string; fam: string | null; kid: boolean; bot: boolean; color: string; sessionId: string | null; connected: boolean; left: boolean }

export class ShowRoom extends Room {
  settings!: TableSettings;
  seats: Seat[] = [];
  audience = new Map<string, Player>();
  hostId = '';
  status: TableMeta['status'] = 'waiting';
  game: GameState | null = null;
  matchId = '';
  /** Questions and prompts this table has already had, so the next game brings new ones. */
  seen: string[] = [];
  chat: ChatLine[] = [];
  kicked = new Set<string>();
  private lastChat = new Map<string, number>();
  private loop: { clear(): void } | null = null;
  private lastMeta = '';
  private onDelivered = (r: DeliveryReply) => { if (r.matchId === this.matchId) this.broadcast('ratings', r); };

  onCreate(options: { settings?: Partial<TableSettings> }) {
    this.settings = sanitizeSettings(options?.settings);
    this.maxClients = MAX_SEATS + MAX_AUDIENCE;
    this.autoDispose = true;
    outbox.on('delivered', this.onDelivered);

    this.onMessage('settings', (c, m: Partial<TableSettings>) => this.hostOnly(c, () => {
      if (this.status !== 'waiting') return;
      this.settings = sanitizeSettings({ ...this.settings, ...m, name: m?.name ?? this.settings.name });
      this.changed();
    }));
    this.onMessage('start', c => this.hostOnly(c, () => this.start(c)));
    this.onMessage('addBot', c => this.hostOnly(c, () => this.addBot()));
    this.onMessage('removeSeat', (c, m: { seat: number }) => this.hostOnly(c, () => this.removeSeat(Number(m?.seat))));
    this.onMessage('kick', (c, m: { playerId: string }) => this.hostOnly(c, () => this.kick(String(m?.playerId ?? ''))));
    this.onMessage('skip', c => this.hostOnly(c, () => { if (this.game && skip(this.game, Date.now())) this.changed(); }));
    this.onMessage('rematch', c => this.hostOnly(c, () => this.rematch()));
    this.onMessage('sit', c => this.sit(c));
    this.onMessage('stand', c => this.stand(c));
    this.onMessage('act', (c, a: Action) => this.act(c, a));
    this.onMessage('chat', (c, m: { text: string }) => this.say(c, m?.text));
    this.onMessage('report', (c, m: { about?: string; reason?: string; text?: string }) => void this.report(c, m));
    this.onMessage('ping', c => c.send('pong', Date.now()));
    this.changed();
  }

  async onAuth(_c: Client, _o: unknown, ctx: AuthContext): Promise<Player> {
    const p = await verifyPlayerToken(ctx.token);
    if (this.kicked.has(p.id)) throw new Error('The host removed you from this table');
    return p;
  }

  onJoin(client: Client, options: { watch?: boolean }, player: Player) {
    const mine = this.seats.find(s => !s.bot && s.id === player.id);
    if (mine) {
      mine.sessionId = client.sessionId; mine.connected = true; mine.left = false;
      this.system(`${mine.name} is back.`);
    } else if (options?.watch || this.status !== 'waiting' || this.humanSeats() >= MAX_SEATS) {
      if (this.audience.size >= MAX_AUDIENCE) throw new Error('The audience is full');
      this.audience.set(client.sessionId, player);
      this.system(`${player.name} joined the audience.`);
    } else {
      this.takeSeat(client, player);
    }
    client.send('chatHistory', this.chat.slice(-80));
    this.changed();
  }

  async onLeave(client: Client, consented: boolean) {
    if (this.audience.delete(client.sessionId)) return this.changed();
    const seat = this.seats.find(s => s.sessionId === client.sessionId);
    if (!seat) return;
    seat.connected = false;
    if (this.status !== 'playing') {
      this.seats.splice(this.seats.indexOf(seat), 1);
      this.system(`${seat.name} left.`);
      this.fixHost();
      return this.changed();
    }
    if (!consented) {
      this.system(`${seat.name} lost connection. Saving the seat for ${RECONNECT_SECONDS / 60} minutes.`);
      this.changed();
      try {
        const back = await this.allowReconnection(client, RECONNECT_SECONDS);
        seat.sessionId = back.sessionId; seat.connected = true;
        this.system(`${seat.name} is back.`);
        return this.changed();
      } catch { /* gone */ }
    }
    if (this.status === 'playing') { seat.left = true; this.system(`${seat.name} left the show. Their answers fill in automatically.`); }
    this.fixHost();
    this.changed();
  }

  onDispose() {
    outbox.off('delivered', this.onDelivered);
    seatRegistry.remove(this.roomId);
    this.loop?.clear();
  }

  /* ------------------------------------------------------------ seats */
  private humanSeats() { return this.seats.filter(s => !s.bot).length; }
  private freeColor() { return COLORS.find(c => !this.seats.some(s => s.color === c)) ?? COLORS[this.seats.length % COLORS.length]; }
  private uniqueName(n: string) { let name = n, k = 2; while (this.seats.some(s => s.name === name)) name = `${n} ${k++}`; return name; }

  private takeSeat(client: Client, p: Player) {
    if (this.seats.length >= MAX_SEATS) { const b = this.seats.findIndex(s => s.bot); if (b < 0) throw new Error('This table is full'); this.seats.splice(b, 1); }
    this.seats.push({ id: p.id, name: this.uniqueName(p.name), fam: p.fam, kid: p.kid, bot: false, color: this.freeColor(), sessionId: client.sessionId, connected: true, left: false });
    if (!this.hostId) this.hostId = p.id;
    this.system(`${p.name} sat down.`);
  }

  private sit(c: Client) {
    const p = this.audience.get(c.sessionId);
    if (!p || this.status === 'playing') return;
    if (this.humanSeats() >= MAX_SEATS) return c.send('error', 'Every seat is taken');
    this.audience.delete(c.sessionId);
    this.takeSeat(c, p);
    this.changed();
  }

  private stand(c: Client) {
    const seat = this.seats.find(s => s.sessionId === c.sessionId);
    if (!seat || this.status === 'playing') return;
    this.seats.splice(this.seats.indexOf(seat), 1);
    this.audience.set(c.sessionId, { id: seat.id, name: seat.name, fam: seat.fam, kid: seat.kid });
    this.fixHost();
    this.changed();
  }

  private fixHost() {
    const host = this.seats.find(s => s.id === this.hostId && !s.bot && s.connected && !s.left);
    if (!host) this.hostId = this.seats.find(s => !s.bot && s.connected && !s.left)?.id ?? '';
  }

  private hostOnly(c: Client, fn: () => void) {
    const seat = this.seats.find(s => s.sessionId === c.sessionId);
    if (!seat || seat.id !== this.hostId) return c.send('error', 'Only the host can do that');
    fn();
  }

  private addBot() {
    if (this.status !== 'waiting' || this.seats.length >= MAX_SEATS) return;
    const name = BOT_NAMES.find(n => !this.seats.some(s => s.name === n)) ?? 'Bot';
    this.seats.push({ id: `bot-${randomUUID().slice(0, 8)}`, name, fam: null, kid: false, bot: true, color: this.freeColor(), sessionId: null, connected: true, left: false });
    this.changed();
  }

  private removeSeat(i: number) {
    const s = this.seats[i];
    if (this.status !== 'waiting' || !s?.bot) return;
    this.seats.splice(i, 1);
    this.changed();
  }

  private kick(playerId: string) {
    if (playerId === this.hostId) return;
    const seat = this.seats.find(s => !s.bot && s.id === playerId);
    const aud = [...this.audience.entries()].find(([, p]) => p.id === playerId);
    if (!seat && !aud) return;
    this.kicked.add(playerId);
    const sid = seat?.sessionId ?? aud?.[0];
    if (seat) {
      if (this.status === 'playing') { seat.left = true; seat.connected = false; seat.sessionId = null; }
      else this.seats.splice(this.seats.indexOf(seat), 1);
    }
    if (aud) this.audience.delete(aud[0]);
    this.system(`The host removed ${seat?.name ?? aud?.[1].name}.`);
    this.clients.find(c => c.sessionId === sid)?.leave(4001);
    this.changed();
  }

  /* ------------------------------------------------------------ the show */
  private start(c: Client) {
    if (this.status === 'playing') return;
    const min = MODE_INFO[this.settings.mode].min;
    if (this.seats.length < min) return c.send('error', `${MODE_INFO[this.settings.mode].name} needs at least ${min} players. Invite someone or add a bot.`);
    const players = this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, kid: s.kid, color: s.color }));
    this.game = createGame(this.settings, players, Math.floor(Math.random() * 2 ** 31), Date.now(), this.seen);
    // Faster clocks in tests.
    if (config.pace !== 1) this.speed();
    this.matchId = `${this.roomId}-${randomUUID().slice(0, 8)}`;
    this.status = 'playing';
    this.system(`The show starts: ${MODE_INFO[this.settings.mode].name}${this.game.ladder ? ' (ranked)' : ''}.`);
    this.loop?.clear();
    this.loop = this.clock.setInterval(() => this.step(), 250);
    this.changed();
  }

  private speed() { if (this.game) this.game.phase.until = Date.now() + (this.game.phase.until - Date.now()) * config.pace; }

  private step() {
    const g = this.game;
    if (!g || this.status !== 'playing') return;
    const before = g.phase.k + g.si + ('idx' in g.phase ? g.phase.idx : '');
    if (!tick(g, Date.now(), seat => { const s = this.seats[seat]; return !!s && (s.bot || (s.connected && !s.left)); })) return;
    if (before !== g.phase.k + g.si + ('idx' in g.phase ? g.phase.idx : '') && config.pace !== 1) this.speed();
    if (g.phase.k === 'over') this.finish();
    else this.changed();
  }

  private finish() {
    const g = this.game!;
    this.loop?.clear(); this.loop = null;
    this.status = 'over';
    this.seen = [...new Set([...g.seen, ...g.used])];
    if (this.seats.some(s => !s.bot)) {
      const result = buildResult({ matchId: this.matchId, game: config.gameId, tableName: this.tableName(), state: g, left: this.seats.map(s => s.left) });
      void outbox.enqueue(result).catch(e => console.error('[show] result not saved', e));
    }
    this.system('That’s the show!');
    this.changed();
  }

  private rematch() {
    if (this.status !== 'over') return;
    this.seats = this.seats.filter(s => s.bot || (s.connected && !s.left));
    this.game = null; this.status = 'waiting'; this.matchId = '';
    this.fixHost();
    this.changed();
  }

  private act(c: Client, a: Action) {
    const g = this.game;
    if (!g || this.status !== 'playing') return;
    const seat = this.seats.findIndex(s => s.sessionId === c.sessionId);
    let r;
    if (seat >= 0) r = act(g, seat, a);
    else { const p = this.audience.get(c.sessionId); if (!p) return; r = audienceAct(g, p.id, a); }
    if (r.error) c.send('notice', { text: r.error, error: !r.ok });
    if (!r.ok) return;
    this.step();
    this.changed();
  }

  /* ------------------------------------------------------------ chat and reports */
  private say(c: Client, raw: string) {
    const p = this.who(c);
    const text = tidy(raw, 200);
    if (!p || !text || Date.now() - (this.lastChat.get(c.sessionId) ?? 0) < 700) return;
    this.lastChat.set(c.sessionId, Date.now());
    if (blocked(text, { teen: this.game?.level === 'teen' || (!this.game && this.settings.level === 'teen') })) return c.send('notice', { text: 'The family filter stopped that message.', error: true });
    this.push({ at: Date.now(), id: p.id, name: p.name, text });
  }
  private system(text: string) { this.push({ at: Date.now(), id: '', name: '', text, sys: true }); }
  private push(l: ChatLine) { this.chat.push(l); if (this.chat.length > 150) this.chat.shift(); this.broadcast('chat', l); }

  private async report(c: Client, m: { about?: string; reason?: string; text?: string }) {
    const p = this.who(c); if (!p) return;
    await report({ id: p.id, name: p.name, fam: p.fam, kid: p.kid } as Player, { about: m?.about, reason: [m?.reason, m?.text ? `Answer: "${tidy(m.text, 120)}"` : ''].filter(Boolean).join(' · '), room: this.roomId, recentChat: this.chat.slice(-20) }).catch(() => {});
    c.send('notice', { text: 'Thanks. The report went to the site admins.' });
  }

  private who(c: Client): { id: string; name: string; fam: string | null; kid: boolean } | null {
    const s = this.seats.find(x => x.sessionId === c.sessionId);
    if (s) return s;
    return this.audience.get(c.sessionId) ?? null;
  }

  /* ------------------------------------------------------------ views and listing */
  private tableName() { return this.settings.name || `${this.seats.find(s => s.id === this.hostId)?.name ?? 'A'}’s table`; }

  private rankedNote(): string {
    if (!rankable(this.settings.mode)) return `${MODE_INFO[this.settings.mode].name} is always casual`;
    if (!this.settings.ranked) return 'Casual table';
    const h = this.humanSeats();
    if (this.game) return this.game.ladder ? '' : `Casual: ranked needs ${RANKED_MIN_HUMANS} people`;
    return h >= RANKED_MIN_HUMANS ? '' : `Ranked needs ${RANKED_MIN_HUMANS} people (bots don’t count). ${RANKED_MIN_HUMANS - h} more to go.`;
  }

  private changed() {
    const seats: SeatInfo[] = this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, kid: s.kid, color: s.color, connected: s.bot || s.connected, host: s.id === this.hostId, fam: s.fam }));
    const audience = [...this.audience.values()].map(p => ({ id: p.id, name: p.name }));
    const kidsLock = this.game ? this.game.level === 'kids' && this.settings.level !== 'kids' : effectiveLevel(this.settings, this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, kid: s.kid, color: s.color }))) === 'kids' && this.settings.level !== 'kids';
    const base = { roomId: this.roomId, settings: this.settings, status: this.status, seats, audience, kidsLock, rankedNote: this.rankedNote(), now: Date.now() };
    for (const c of this.clients) {
      const seat = this.seats.findIndex(s => s.sessionId === c.sessionId);
      const aud = this.audience.get(c.sessionId);
      const v: TableView = {
        ...base, you: seat >= 0 ? seat : null, youAudience: !!aud, host: seat >= 0 && this.seats[seat].id === this.hostId,
        game: this.game ? viewFor(this.game, seat >= 0 ? seat : null, aud?.id) : null,
      };
      c.send('view', v);
    }
    seatRegistry.set(this.roomId, [...this.seats.filter(s => !s.bot).map(s => s.id), ...audience.map(a => a.id)]);
    void this.publishMeta();
  }

  private async publishMeta() {
    const g = this.game;
    const meta: TableMeta = {
      name: this.tableName(), host: this.seats.find(s => s.id === this.hostId)?.name ?? '', mode: this.settings.mode,
      level: g ? g.level : effectiveLevel(this.settings, this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, kid: s.kid, color: s.color }))),
      ranked: g ? !!g.ladder : this.settings.ranked && rankable(this.settings.mode),
      status: this.status, open: this.settings.open,
      seats: this.seats.map(s => ({ id: s.id, name: s.name, fam: s.fam, bot: s.bot })), humans: this.humanSeats(), audience: this.audience.size, max: MAX_SEATS,
      progress: g ? (g.phase.k === 'over' ? 'Results' : g.plan[g.si].label) : 'Waiting room',
    };
    const key = JSON.stringify(meta);
    if (key === this.lastMeta) return;
    this.lastMeta = key;
    await this.setMetadata(meta);
  }
}
