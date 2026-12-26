// One show table: up to 20 seats with cameras, an audience that votes, and the show engine. Everyone sits down before
// the show starts; anyone who comes in while it's on watches, then gets a seat for the next one. The server owns every answer and the clock; each person gets their own view.
import { Room, type AuthContext, type Client } from '@colyseus/core';
import {
  COLORS, MAX_SEATS, MODE_INFO, RANKED_MIN_HUMANS, act, audienceAct, blocked, createGame, effectiveLevel, rankable, sanitizeSettings, skip, standings, tick, tidy, viewFor,
  type Action, type ChatLine, type GalleryArt, type GameState, type Place, type SeatInfo, type TableMeta, type TableSettings, type TableView,
} from '@llr/rules';
import { randomUUID } from 'node:crypto';
import { verifyPlayerToken, type Player } from '../auth.js';
import { config } from '../config.js';
import { outbox, type DeliveryReply } from '../outbox.js';
import { seatRegistry } from '../registry.js';
import { report } from '../report.js';
import { buildResult } from '../results.js';

const MAX_AUDIENCE = 30;
const MAX_TVS = 4;
/** Answers from a full table arrive in bursts, so views go out at most this often between phases. */
const BATCH_MS = 60;
// A dropped player's seat waits 5 minutes (Cade, 2026-12-17; Game-Launcher docs/COUCH.md).
const RECONNECT_SECONDS = 300;
// A host who drops has this long to come back before someone else becomes the host (Cade, 2026-12-24).
// Someone who has been gone this long when the host starts the next game isn't dealt in.
const AWAY_AT_START_MS = 90_000;
const HOST_GRACE_MS = 60_000;
const BOT_NAMES = ['Pixel', 'Biscuit', 'Noodle', 'Waffles', 'Sprocket', 'Juniper', 'Pickles', 'Comet',
  'Marble', 'Tofu', 'Rocket', 'Pretzel', 'Clover', 'Bubbles', 'Domino', 'Peanut', 'Ziggy', 'Mango', 'Turbo', 'Sundae'];

interface Seat { id: string; name: string; fam: string | null; kid: boolean; guest: boolean; bot: boolean; color: string; sessionId: string | null; connected: boolean; left: boolean; place: Place | null; /** When they dropped. */ away?: number }
/** wants: came to play, so they get a seat when one is free. late: came in mid-show, so they only watch this one. */
type Watcher = Player & { wants: boolean; late: boolean };

export class ShowRoom extends Room {
  settings!: TableSettings;
  seats: Seat[] = [];
  audience = new Map<string, Watcher>();
  hostId = '';
  status: TableMeta['status'] = 'waiting';
  game: GameState | null = null;
  matchId = '';
  /** The host is choosing the next game. */
  picking = false;
  private games = 0;
  private wins = new Map<string, { name: string; color: string; wins: number }>();
  private hostTimer: { clear(): void } | null = null;
  /** Questions and prompts this table has already had, so the next game brings new ones. */
  seen: string[] = [];
  chat: ChatLine[] = [];
  kicked = new Set<string>();
  /** Everyone here when the show started: they can drop and come back without counting as late. */
  private present = new Set<string>();
  private pending: { clear(): void } | null = null;
  private artSent = '';
  private lastChat = new Map<string, number>();
  private loop: { clear(): void } | null = null;
  private lastMeta = '';
  private sped = '';
  private onDelivered = (r: DeliveryReply) => { if (r.matchId === this.matchId) this.broadcast('ratings', r); };

  onCreate(options: { settings?: Partial<TableSettings> }) {
    this.settings = sanitizeSettings(options?.settings);
    this.maxClients = MAX_SEATS + MAX_AUDIENCE + MAX_TVS;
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
    this.onMessage('skip', c => this.hostOnly(c, () => { if (this.status === 'playing' && this.game && skip(this.game, Date.now())) this.moved(); }));
    // After a game the host plays the same one again, or sends everyone to the lobby and picks another.
    this.onMessage('again', c => this.hostOnly(c, () => { if (this.rematch(false)) this.start(c); }));
    this.onMessage('rematch', c => this.hostOnly(c, () => this.rematch(true)));
    this.onMessage('pick', (c, m: { mode?: TableSettings['mode'] }) => this.hostOnly(c, () => this.pick(m?.mode)));
    this.onMessage('sit', c => this.sit(c));
    this.onMessage('stand', c => this.stand(c));
    this.onMessage('place', (c, m: { place?: string }) => this.setPlace(c, m?.place));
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
      // The same player on another phone or tab: this one takes the seat over.
      const old = mine.sessionId !== client.sessionId && this.clients.find(c => c.sessionId === mine.sessionId);
      mine.sessionId = client.sessionId; mine.connected = true; mine.left = false;
      if (old) old.leave(4002);
      this.system(`${mine.name} is back.`);
    } else if (player.tv) {
      if (this.audience.size - this.watchers().length >= MAX_TVS) throw new Error('This table is already on a few TVs');
      this.audience.set(client.sessionId, { ...player, wants: false, late: false });
    } else if (options?.watch || this.status !== 'waiting' || this.humanSeats() >= MAX_SEATS) {
      if (this.watchers().length >= MAX_AUDIENCE) throw new Error('The audience is full');
      const late = this.status === 'playing' && !this.present.has(player.id);
      this.audience.set(client.sessionId, { ...player, wants: !options?.watch, late });
      this.system(late && !options?.watch ? `${player.name} is here for the next show.` : `${player.name} joined the audience.`);
    } else {
      this.takeSeat(client, player);
    }
    this.fixHost();
    client.send('chatHistory', this.chat.slice(-80));
    if (this.inGallery()) client.send('gallery', this.galleryArt());
    this.changed();
  }

  async onLeave(client: Client, consented: boolean) {
    if (this.audience.delete(client.sessionId)) return this.changed();
    const seat = this.seats.find(s => s.sessionId === client.sessionId);
    if (!seat) return;
    seat.connected = false; seat.away = Date.now();
    // They dropped (locked phone, bad Wi-Fi): the seat waits, in the lobby too.
    if (!consented) {
      this.watchHost();
      this.system(`${seat.name} lost connection. Saving the seat for ${RECONNECT_SECONDS / 60} minutes.`);
      this.changed();
      try {
        const back = await this.allowReconnection(client, RECONNECT_SECONDS);
        if (seat.sessionId !== client.sessionId || !this.seats.includes(seat)) return void back.leave(4002);
        seat.sessionId = back.sessionId; seat.connected = true;
        this.system(`${seat.name} is back.`);
        this.fixHost();
        return this.changed();
      } catch { /* gone */ }
      // Back on another phone meanwhile, or removed: this old connection has nothing to say about the seat.
      if (seat.sessionId !== client.sessionId || seat.connected || !this.seats.includes(seat)) return;
    }
    if (this.status === 'playing') { seat.left = true; this.system(`${seat.name} left the show. Their answers fill in automatically.`); }
    else if (this.status === 'over') seat.left = true; // the final scores still list them
    else { this.seats.splice(this.seats.indexOf(seat), 1); this.system(`${seat.name} left.`); }
    this.fixHost();
    this.changed();
  }

  onDispose() {
    outbox.off('delivered', this.onDelivered);
    seatRegistry.remove(this.roomId);
    this.loop?.clear();
  }

  /* ------------------------------------------------------------ seats */
  /** The audience without the TVs. */
  private watchers() { return [...this.audience.values()].filter(p => !p.tv); }
  private humanSeats() { return this.seats.filter(s => !s.bot).length; }
  private freeColor() { return COLORS.find(c => !this.seats.some(s => s.color === c)) ?? COLORS[this.seats.length % COLORS.length]; }
  private uniqueName(n: string) { let name = n, k = 2; while (this.seats.some(s => s.name === name)) name = `${n} ${k++}`; return name; }

  private takeSeat(client: Client, p: Player) {
    if (this.seats.length >= MAX_SEATS) { const b = this.seats.findIndex(s => s.bot); if (b < 0) throw new Error('This table is full'); this.seats.splice(b, 1); }
    this.seats.push({ id: p.id, name: this.uniqueName(p.name), fam: p.fam, kid: p.kid, guest: p.guest, bot: false, color: this.freeColor(), sessionId: client.sessionId, connected: true, left: false, place: null });
    if (!this.hostId) this.hostId = p.id;
    this.system(`${p.name} sat down.`);
  }

  private sit(c: Client) {
    const p = this.audience.get(c.sessionId);
    if (!p || p.tv || this.status !== 'waiting') return;
    if (this.humanSeats() >= MAX_SEATS) return c.send('error', 'Every seat is taken');
    this.audience.delete(c.sessionId);
    this.takeSeat(c, p);
    this.changed();
  }

  /** In the room, or somewhere else? Can change at any time, also during a show. */
  private setPlace(c: Client, place?: string) {
    const seat = this.seats.find(s => s.sessionId === c.sessionId);
    if (!seat || (place !== 'room' && place !== 'remote') || seat.place === place) return;
    seat.place = place;
    this.changed();
  }

  private stand(c: Client) {
    const seat = this.seats.find(s => s.sessionId === c.sessionId);
    if (!seat || this.status !== 'waiting') return;
    this.seats.splice(this.seats.indexOf(seat), 1);
    this.audience.set(c.sessionId, { id: seat.id, name: seat.name, fam: seat.fam, kid: seat.kid, guest: seat.guest, tv: false, wants: false, late: false });
    this.fixHost();
    this.changed();
  }

  private fixHost() {
    const here = this.seats.filter(s => !s.bot && s.connected && !s.left);
    const host = this.seats.find(s => s.id === this.hostId && !s.bot && !s.left);
    // A host who dropped keeps the job for a minute (watchHost).
    if (host?.connected) { this.hostTimer?.clear(); this.hostTimer = null; return; }
    if (host && this.hostTimer) return;
    // Otherwise a grown-up with an account, then anyone.
    this.hostId = (here.find(s => !s.kid && !s.guest) ?? here[0])?.id ?? host?.id ?? '';
  }

  /** The host's connection dropped: pass the job on if they aren't back in a minute. */
  private watchHost() {
    const id = this.hostId;
    if (this.hostTimer || this.seats.find(s => s.id === id)?.connected !== false) return;
    this.hostTimer = this.clock.setTimeout(() => {
      this.hostTimer = null;
      this.fixHost();
      if (this.hostId !== id) this.system(`${this.seats.find(s => s.id === this.hostId)?.name} is the host now.`);
      this.changed();
    }, config.pace === 1 ? HOST_GRACE_MS : 1500);
  }

  private hostOnly(c: Client, fn: () => void) {
    const seat = this.seats.find(s => s.sessionId === c.sessionId);
    if (!seat || seat.id !== this.hostId) return c.send('error', 'Only the host can do that');
    fn();
  }

  private addBot() {
    if (this.status !== 'waiting' || this.seats.length >= MAX_SEATS) return;
    const name = BOT_NAMES.find(n => !this.seats.some(s => s.name === n)) ?? 'Bot';
    this.seats.push({ id: `bot-${randomUUID().slice(0, 8)}`, name, fam: null, kid: false, guest: false, bot: true, color: this.freeColor(), sessionId: null, connected: true, left: false, place: null });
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
    this.picking = false;
    this.seats = this.seats.filter(s => s.bot || s.connected || Date.now() - (s.away ?? 0) < AWAY_AT_START_MS);
    if (this.seats.length < min) return void (this.changed(), c.send('error', `${MODE_INFO[this.settings.mode].name} needs at least ${min} players. Invite someone or add a bot.`));
    const players = this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, kid: s.kid, color: s.color }));
    this.game = createGame(this.settings, players, Math.floor(Math.random() * 2 ** 31), Date.now(), this.seen);
    // Faster clocks in tests.
    this.speed();
    this.matchId = `${this.roomId}-${randomUUID().slice(0, 8)}`;
    this.status = 'playing';
    this.present = new Set([...this.seats, ...this.audience.values()].map(p => p.id));
    this.system(`The show starts: ${MODE_INFO[this.settings.mode].name}${this.game.ladder ? ' (ranked)' : ''}.`);
    this.loop?.clear();
    this.loop = this.clock.setInterval(() => this.step(), 250);
    this.changed();
  }

  /** Shorten a phase that just opened, once. */
  private speed() {
    if (config.pace === 1 || !this.game) return;
    const g = this.game, key = () => `${g.phase.k}:${g.si}:${g.phase.until}`;
    if (this.sped === key()) return;
    g.phase.until = Date.now() + (g.phase.until - Date.now()) * config.pace;
    this.sped = key();
  }

  private step() {
    const g = this.game;
    if (!g || this.status !== 'playing') return;
    if (!tick(g, Date.now(), seat => { const s = this.seats[seat]; return !!s && (s.bot || (s.connected && !s.left)); })) return;
    this.speed();
    this.moved();
  }

  /** The show moved on (a timer ran out, or the host skipped): save it if that was the end. */
  private moved() {
    if (this.game!.phase.k === 'over') this.finish();
    else this.changed();
  }

  private inGallery() { return !!this.game && ['gallery', 'galleryReveal'].includes(this.game.phase.k); }
  private galleryArt(): GalleryArt {
    const d = this.game!.doodle!;
    return {
      drawings: Object.fromEntries(d.gallery.map(seat => [seat, d.drawings[seat] ?? []])),
      shapes: Object.fromEntries(d.gallery.map(seat => [seat, d.shapes[seat]])),
    };
  }

  private finish() {
    const g = this.game!;
    this.loop?.clear(); this.loop = null;
    this.status = 'over';
    this.seen = [...new Set([...g.seen, ...g.used])];
    this.games++;
    for (const s of standings(g)) {
      const p = g.players[s.seat];
      if (s.place !== 1 || p.bot || s.score <= 0) continue;
      this.wins.set(p.id, { name: p.name, color: p.color, wins: (this.wins.get(p.id)?.wins ?? 0) + 1 });
    }
    if (this.seats.some(s => !s.bot)) {
      const result = buildResult({ matchId: this.matchId, game: config.gameId, tableName: this.tableName(), state: g, left: this.seats.map(s => s.left) });
      void outbox.enqueue(result).catch(e => console.error('[show] result not saved', e));
    }
    this.system('That’s the show!');
    this.changed();
  }

  /** Back to the lobby after a game. picking: the host chooses the next game while everyone waits. */
  private rematch(picking: boolean) {
    if (this.status !== 'over') return false;
    // Someone who only just dropped keeps their seat.
    this.seats = this.seats.filter(s => s.bot || !s.left);
    this.picking = picking;
    this.game = null; this.status = 'waiting'; this.matchId = '';
    // Whoever turned up during the show and wants to play sits down now, first come first seated.
    for (const [sessionId, p] of [...this.audience]) {
      p.late = false;
      const client = this.clients.find(c => c.sessionId === sessionId);
      if (!p.wants || !client || this.humanSeats() >= MAX_SEATS) continue;
      this.audience.delete(sessionId);
      this.takeSeat(client, p);
    }
    this.fixHost();
    this.changed();
    return true;
  }

  /** The host chose the next game: the lobby shows it, and they start it when everyone's ready. */
  private pick(mode?: TableSettings['mode']) {
    if (this.status !== 'waiting' || !this.picking || !mode || !MODE_INFO[mode]) return;
    this.settings = sanitizeSettings({ ...this.settings, mode });
    this.picking = false;
    this.system(`Next up: ${mode === 'show' ? 'the full show' : MODE_INFO[mode].name}.`);
    this.changed();
  }

  private act(c: Client, a: Action) {
    const g = this.game;
    if (!g || this.status !== 'playing') return;
    const seat = this.seats.findIndex(s => s.sessionId === c.sessionId);
    let r;
    if (seat >= 0) r = act(g, seat, a);
    else { const p = this.audience.get(c.sessionId); if (!p || p.tv || p.late) return; r = audienceAct(g, p.id, a); }
    if (r.error) c.send('notice', { text: r.error, error: !r.ok });
    if (!r.ok) return;
    this.speed();
    this.step();
    this.pending ??= this.clock.setTimeout(() => this.changed(), BATCH_MS);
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
    this.pending?.clear(); this.pending = null;
    // Up to 14 drawings: send them once, when the gallery opens, instead of in every view.
    if (this.inGallery() && this.artSent !== this.matchId) { this.artSent = this.matchId; this.broadcast('gallery', this.galleryArt()); }
    const seats: SeatInfo[] = this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, kid: s.kid, guest: s.guest, color: s.color, connected: s.bot || s.connected, host: s.id === this.hostId, fam: s.fam, place: s.place }));
    const audience = this.watchers().map(p => ({ id: p.id, name: p.name }));
    const kidsLock = this.game ? this.game.level === 'kids' && this.settings.level !== 'kids' : effectiveLevel(this.settings, this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, kid: s.kid, color: s.color }))) === 'kids' && this.settings.level !== 'kids';
    const base = { roomId: this.roomId, settings: this.settings, status: this.status, seats, audience, tv: this.audience.size > audience.length, kidsLock, rankedNote: this.rankedNote(), picking: this.picking, now: Date.now(),
      tonight: { games: this.games, wins: [...this.wins].map(([id, w]) => ({ id, ...w })).sort((a, b) => b.wins - a.wins).slice(0, 8) } };
    for (const c of this.clients) {
      const seat = this.seats.findIndex(s => s.sessionId === c.sessionId);
      const aud = this.audience.get(c.sessionId);
      const v: TableView = {
        ...base, you: seat >= 0 ? seat : null, youAudience: !!aud, late: !!aud?.late, host: seat >= 0 && this.seats[seat].id === this.hostId,
        game: this.game ? viewFor(this.game, seat >= 0 ? seat : null, aud && !aud.tv && !aud.late ? aud.id : undefined) : null,
      };
      c.send('view', v);
    }
    seatRegistry.set(this.roomId, [...this.seats.filter(s => !s.bot).map(s => s.id), ...[...this.audience.values()].map(a => a.id)]);
    void this.publishMeta();
  }

  private async publishMeta() {
    const g = this.game;
    const meta: TableMeta = {
      name: this.tableName(), host: this.seats.find(s => s.id === this.hostId)?.name ?? '', mode: this.settings.mode,
      level: g ? g.level : effectiveLevel(this.settings, this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, kid: s.kid, color: s.color }))),
      ranked: g ? !!g.ladder : this.settings.ranked && rankable(this.settings.mode),
      status: this.status, open: this.settings.open,
      seats: this.seats.map(s => ({ id: s.id, name: s.name, fam: s.fam, bot: s.bot })), humans: this.humanSeats(), audience: this.watchers().length, max: MAX_SEATS,
      progress: g ? (g.phase.k === 'over' ? 'Results' : g.plan[g.si].label) : this.picking ? 'Picking the next game' : 'Waiting room',
    };
    const key = JSON.stringify(meta);
    if (key === this.lastMeta) return;
    this.lastMeta = key;
    await this.setMetadata(meta);
  }
}
