import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, type Room } from 'colyseus.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from '../src/config.js';
import type { TableView } from '@llr/rules';

let port = 0;
let dir = '';
let shutdown: () => Promise<void>;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'llr-'));
  Object.assign(config, { devAuth: true, dataDir: dir, pace: 0.02 });
  Object.assign(config.launcher, { apiUrl: '' });
  const { outbox } = await import('../src/outbox.js');
  (outbox as any).opts.dataDir = dir; (outbox as any).dir = path.join(dir, 'outbox'); (outbox as any).opts.apiUrl = '';
  await outbox.start(100);
  const { createApp } = await import('../src/app.js');
  const { gameServer } = createApp();
  port = 30000 + Math.floor(Math.random() * 20000);
  await gameServer.listen(port);
  shutdown = async () => { outbox.stop(); await gameServer.gracefullyShutdown(false); };
});
afterAll(async () => { await shutdown?.(); });

function client(name: string) {
  const c = new Client(`ws://127.0.0.1:${port}`);
  c.auth.token = `dev:${name}`;
  return c;
}
const next = <T = any>(room: Room, type: string, pred: (m: T) => boolean = () => true, ms = 20000) => new Promise<T>((res, rej) => {
  const t = setTimeout(() => rej(new Error(`timeout waiting for ${type}`)), ms);
  const off = room.onMessage(type, (m: T) => { if (pred(m)) { clearTimeout(t); off(); res(m); } });
});
const ignore = (room: Room, ...types: string[]) => types.forEach(t => room.onMessage(t, () => {}));

/** A player that answers and votes as soon as its controller asks. */
function autoplay(room: Room, tag: string) {
  let last: TableView | null = null;
  room.onMessage('view', (v: TableView) => {
    last = v;
    const g = v.game; if (!g || v.you == null) return;
    if (g.phase === 'write' && g.write?.kind === 'quip') g.write.prompts.forEach((p, i) => { if (!p.answer) room.send('act', { t: 'answer', i, text: `${tag} answer ${i}` }); });
    if (g.phase === 'write' && g.write?.kind === 'final' && !g.write.answer) room.send('act', { t: 'final', text: `${tag} finale` });
    if (g.phase === 'write' && g.write?.kind === 'fake' && !g.write.lie) room.send('act', { t: 'lie', text: `${tag} fake` });
    if (g.phase === 'vote' && g.matchup?.canVote && g.matchup.vote == null) room.send('act', { t: 'vote', side: 0 });
    if (g.phase === 'finalVote' && g.final && !g.final.picks.length) { const k = g.final.answers.find(a => !a.mine)?.key; if (k != null) room.send('act', { t: 'picks', keys: [k] }); }
    if (g.phase === 'pick' && g.fake && g.fake.pick == null) { room.send('act', { t: 'pick', option: g.fake.options.find(o => !o.mine)!.key }); }
  });
  ignore(room, 'chat', 'chatHistory', 'notice', 'pong', 'ratings');
  return () => last;
}

describe('Living Room Live server', () => {
  it('hub: quick show makes a table and lists it', async () => {
    const c = client('Ana');
    const hub = await c.joinOrCreate('hub');
    ignore(hub, 'me', 'online', '+', '-');
    await next(hub, 'rooms');
    hub.send('quick', { mode: 'quip' });
    const seat = await next<any>(hub, 'seat');
    expect(seat.roomId).toBeTruthy();
    await hub.leave();
  });

  it('a ranked Quip Clash with four people plays to the end and files a result', async () => {
    const names = ['Dad', 'Mom', 'Ava', 'Leo'];
    const host = await client(names[0]).create('show', { settings: { mode: 'quip', level: 'family', ranked: true } });
    const rooms: Room[] = [host];
    for (const n of names.slice(1)) rooms.push(await client(n).joinById(host.roomId));
    const peek = rooms.map((r, i) => autoplay(r, names[i]));
    const watcher = await client('Grandpa').joinById(host.roomId, { watch: true });
    ignore(watcher, 'chat', 'chatHistory', 'notice', 'ratings');
    const wv = await next<TableView>(watcher, 'view');
    expect(wv.youAudience).toBe(true);
    await new Promise(r => setTimeout(r, 200));
    expect(peek[0]()?.host).toBe(true);
    expect(peek[0]()?.rankedNote).toBe('');
    host.send('start');
    // The audience votes in a matchup.
    const vote = await next<TableView>(watcher, 'view', v => v.game?.phase === 'vote' && !!v.game.matchup?.canVote);
    expect(vote.game?.matchup?.answers.every(a => a.length > 0)).toBe(true);
    watcher.send('act', { t: 'vote', side: 1 });
    const over = await next<TableView>(watcher, 'view', v => v.status === 'over', 40000);
    expect(over.game?.standings?.length).toBe(4);
    await new Promise(r => setTimeout(r, 500));
    const sent = await fs.readdir(path.join(dir, 'sent'));
    const result = JSON.parse(await fs.readFile(path.join(dir, 'sent', sent.find(f => f.startsWith(host.roomId))!), 'utf8')).result;
    expect(result.ranked).toBe(true);
    expect(result.ladder).toBe('quip-clash');
    expect(result.seats.map((s: any) => s.displayName).sort()).toEqual([...names].sort());
    expect(result.seats.every((s: any) => typeof s.stats.votesWon === 'number')).toBe(true);
    for (const r of [...rooms, watcher]) await r.leave();
  }, 60000);

  it('three people plus a bot play Fake Out casually; a kid forces Kids prompts', async () => {
    const host = await client('Uncle').create('show', { settings: { mode: 'fake', level: 'teen', ranked: true } });
    const kid = await client('Kid Sam').joinById(host.roomId);
    const p3 = await client('Aunt').joinById(host.roomId);
    autoplay(host, 'u'); autoplay(kid, 'k'); autoplay(p3, 'a');
    host.send('addBot');
    const v = await next<TableView>(host, 'view', x => x.seats.length === 4);
    expect(v.kidsLock).toBe(true);
    expect(v.rankedNote).toContain('Ranked needs 4');
    host.send('start');
    const over = await next<TableView>(host, 'view', x => x.status === 'over', 40000);
    expect(over.game?.level).toBe('kids');
    expect(over.game?.ladder).toBeNull();
    for (const r of [host, kid, p3]) await r.leave();
  }, 60000);

  it('the family filter stops a rude chat line, and only the host can start', async () => {
    const host = await client('Hosty').create('show', { settings: { mode: 'quip' } });
    const guest = await client('Guesty').joinById(host.roomId);
    ignore(host, 'view', 'chatHistory', 'notice');
    ignore(guest, 'view', 'chatHistory');
    guest.send('start');
    const err = await next<string>(guest, 'error');
    expect(err).toContain('host');
    guest.send('chat', { text: 'what the sh1t' });
    const n = await next<any>(guest, 'notice');
    expect(n.error).toBe(true);
    await host.leave(); await guest.leave();
  });

  it('someone who arrives mid-show only watches, then sits down for the next one; a TV never counts as anyone', async () => {
    const host = await client('Host Hal').create('show', { settings: { mode: 'poll', ranked: false } });
    const two = await client('Bea').joinById(host.roomId);
    const three = await client('Cy').joinById(host.roomId);
    [host, two, three].forEach((r, i) => autoplay(r, `m${i}`));
    const tv = await client('TV den').joinById(host.roomId, { watch: true });
    ignore(tv, 'chat', 'chatHistory', 'notice', 'ratings', 'gallery');
    let v = await next<TableView>(tv, 'view');
    expect(v.audience).toEqual([]);
    expect(v.seats.length).toBe(3);
    host.send('start');
    await next<TableView>(host, 'view', x => x.status === 'playing');
    const late = await client('Late Lou').joinById(host.roomId);
    ignore(late, 'chat', 'chatHistory', 'notice', 'ratings', 'gallery', 'error');
    v = await next<TableView>(late, 'view');
    expect([v.you, v.youAudience, v.late]).toEqual([null, true, true]);
    late.send('sit');
    v = await next<TableView>(late, 'view', x => x.status === 'over', 60000);
    expect(v.seats.map(s => s.name)).not.toContain('Late Lou');
    host.send('rematch');
    v = await next<TableView>(late, 'view', x => x.status === 'waiting');
    expect(v.you).toBe(3);
    expect(v.late).toBe(false);
    for (const r of [host, two, three, tv, late]) await r.leave();
  }, 90000);

  it('each player says if they are in the room or remote, and can change it', async () => {
    const host = await client('Room Rae').create('show', { settings: { mode: 'poll', ranked: false } });
    const far = await client('Far Fay').joinById(host.roomId);
    [host, far].forEach(r => ignore(r, 'chat', 'chatHistory', 'notice', 'ratings', 'gallery', 'pong', 'error'));
    let v = await next<TableView>(host, 'view', x => x.seats.length === 2);
    expect([v.seats.map(s => s.place), v.tv]).toEqual([[null, null], false]);
    host.send('place', { place: 'room' });
    far.send('place', { place: 'remote' });
    far.send('place', { place: 'the moon' });
    v = await next<TableView>(host, 'view', x => x.seats.every(s => s.place));
    expect(v.seats.map(s => s.place)).toEqual(['room', 'remote']);
    const tv = await client('TV den').joinById(host.roomId, { watch: true });
    ignore(tv, 'chat', 'chatHistory', 'notice', 'ratings', 'gallery');
    far.send('place', { place: 'room' });
    v = await next<TableView>(host, 'view', x => x.tv && x.seats[1].place === 'room');
    expect(v.audience).toEqual([]);
    for (const r of [host, far, tv]) await r.leave();
  }, 30000);

  it('after a game the host replays it, or sends everyone to the lobby and picks another', async () => {
    const host = await client('Pick Pam').create('show', { settings: { mode: 'poll', ranked: false } });
    const two = await client('Pick Bo').joinById(host.roomId);
    const three = await client('Pick Cy').joinById(host.roomId);
    const all = [host, two, three];
    all.forEach(r => ignore(r, 'chat', 'chatHistory', 'notice', 'ratings', 'gallery', 'pong', 'error'));
    all.forEach((r, i) => r.onMessage('view', (v: TableView) => {
      if (v.game?.phase === 'poll') r.send('act', { t: 'poll', yes: i > 0, guess: i ? 2 : 0 });
      else if (v.status === 'playing' && r === host) host.send('skip');
    }));
    host.send('start');
    let v = await next<TableView>(two, 'view', x => x.status === 'over');
    expect(v.tonight).toMatchObject({ games: 1, wins: [{ wins: 1 }, { wins: 1 }] });

    // Same game again: straight into it.
    host.send('again');
    await next<TableView>(two, 'view', x => x.status === 'playing' && !x.picking);
    v = await next<TableView>(two, 'view', x => x.status === 'over');
    expect(v.tonight.games).toBe(2);
    expect(v.tonight.wins.map(w => w.wins)).toEqual([2, 2]);

    // A new game: everyone waits, only the host picks, then the lobby shows it.
    host.send('rematch');
    v = await next<TableView>(two, 'view', x => x.picking);
    expect([v.status, v.seats.length, v.you]).toEqual(['waiting', 3, 1]);
    two.send('pick', { mode: 'buzz' });
    host.send('pick', { mode: 'nonsense' });
    host.send('pick', { mode: 'fake' });
    v = await next<TableView>(two, 'view', x => !x.picking);
    expect([v.status, v.settings.mode]).toEqual(['waiting', 'fake']);
    for (const r of all) await r.leave();
  }, 60000);

  it('a dropped player keeps the seat in the lobby and in a game, and can come back on another phone', async () => {
    const host = await client('Drop Dan').create('show', { settings: { mode: 'poll', ranked: false } });
    const kid = await client('Kid Kai').joinById(host.roomId);
    const guest = await client('Guest Gus').joinById(host.roomId);
    const mum = await client('Drop Mum').joinById(host.roomId);
    const types = ['chat', 'chatHistory', 'notice', 'ratings', 'gallery', 'pong', 'error'];
    [host, kid, guest, mum].forEach(r => ignore(r, ...types));
    await next<TableView>(mum, 'view', x => x.seats.length === 4);
    guest.connection.close();
    let v = await next<TableView>(mum, 'view', x => x.seats.some(s => !s.connected));
    expect(v.seats.find(s => !s.connected)!.name).toBe('Guest Gus');
    const guest2 = await client('Guest Gus').joinById(host.roomId);
    ignore(guest2, ...types);
    v = await next<TableView>(guest2, 'view', x => x.seats.every(s => s.connected));
    expect([v.you, v.seats.length]).toEqual([2, 4]);

    // Joining twice: the new phone takes the seat, the old one is told.
    const told = new Promise<number>(r => guest2.onLeave(r));
    const guest3 = await client('Guest Gus').joinById(host.roomId);
    ignore(guest3, ...types);
    expect(await told).toBe(4002);

    // The host drops mid-game: still the host for a moment, then a grown-up with an account takes over.
    host.send('start');
    await next<TableView>(mum, 'view', x => x.status === 'playing');
    host.connection.close();
    v = await next<TableView>(mum, 'view', x => !x.seats[0].connected);
    expect(v.seats[0].host).toBe(true);
    v = await next<TableView>(mum, 'view', x => !x.seats[0].host, 8000);
    expect(v.host).toBe(true);
    const host2 = await client('Drop Dan').joinById(host.roomId);
    ignore(host2, ...types);
    v = await next<TableView>(host2, 'view');
    expect([v.you, v.late, v.host]).toEqual([0, false, false]);
    for (const r of [kid, guest3, mum, host2]) await r.leave();
  }, 60000);

  it('the host can skip all the way to the end, and the show still finishes', async () => {
    const host = await client('Skip Sam').create('show', { settings: { mode: 'poll', ranked: false } });
    const two = await client('Skip Bea').joinById(host.roomId);
    const three = await client('Skip Cy').joinById(host.roomId);
    [host, two, three].forEach(r => ignore(r, 'chat', 'chatHistory', 'notice', 'ratings', 'gallery', 'pong'));
    [host, two, three].forEach(r => r.onMessage('view', (v: TableView) => {
      if (v.game?.phase === 'poll') r.send('act', { t: 'poll', yes: true, guess: 2 });
      else if (v.status === 'playing' && r === host) host.send('skip');
    }));
    host.send('start');
    const over = await next<TableView>(two, 'view', x => x.game?.phase === 'over', 20000);
    expect(over.status).toBe('over');
    host.send('rematch');
    await next<TableView>(two, 'view', x => x.status === 'waiting');
    for (const r of [host, two, three]) await r.leave();
  }, 30000);

  it('20 people play a ranked Piggy Panic: everyone sees the same pot, and the pig stats reach the launcher', async () => {
    const host = await client('Pig 1').create('show', { settings: { mode: 'piggy', ranked: true } });
    const rooms: Room[] = [host];
    for (let i = 2; i <= 20; i++) rooms.push(await client(`Pig ${i}`).joinById(host.roomId));
    const pots = new Map<string, Set<number>>();
    rooms.forEach((r, i) => {
      ignore(r, 'chat', 'chatHistory', 'notice', 'pong', 'ratings');
      r.onMessage('view', (v: TableView) => {
        const g = v.game, p = g?.piggy; if (!g || !p || v.you == null) return;
        const k = `${g.si}:${p.rollN}`;
        if (!p.end) pots.set(k, (pots.get(k) ?? new Set()).add(p.pot));
        if (p.st[v.you] !== 'in') return;
        if (p.pot > 40 + i * 10 && g.phase !== 'pgDice' && !p.end) r.send('act', { t: 'pgBank' });
        else if (g.phase === 'pgRoll' && p.roller === v.you) r.send('act', { t: 'pgRoll' });
      });
    });
    await next<TableView>(host, 'view', x => x.seats.length === 20);
    host.send('start');
    const over = await next<TableView>(host, 'view', x => x.status === 'over', 80000);
    expect(over.game?.standings?.length).toBe(20);
    expect([...pots.values()].every(x => x.size === 1)).toBe(true);
    await new Promise(r => setTimeout(r, 500));
    const sent = await fs.readdir(path.join(dir, 'sent'));
    const result = JSON.parse(await fs.readFile(path.join(dir, 'sent', sent.find(f => f.startsWith(host.roomId))!), 'utf8')).result;
    expect([result.ranked, result.ladder, result.rounds]).toEqual([true, 'piggy-panic', 10]);
    expect(result.seats.every((s: any) => s.stats.banks + s.stats.busts === 10)).toBe(true);
    for (const r of rooms) await r.leave();
  }, 100000);

  it('seats 20 people, puts the 21st in the audience, and plays a doodle show with a gallery to the end', async () => {
    const host = await client('P 1').create('show', { settings: { mode: 'doodle', ranked: false } });
    const rooms: Room[] = [host];
    for (let i = 2; i <= 21; i++) rooms.push(await client(`P ${i}`).joinById(host.roomId));
    let art = 0;
    rooms.forEach((r, i) => {
      ignore(r, 'chat', 'chatHistory', 'notice', 'pong', 'ratings');
      r.onMessage('gallery', (g: any) => { if (Object.keys(g.drawings).length === 14) art++; });
      if (i) r.onMessage('view', (v: TableView) => {
        const d = v.game?.doodle; if (!d || v.you == null) return;
        if (v.game!.phase === 'draw' && !d.drawn) r.send('act', { t: 'draw', strokes: [{ c: 0, w: 2, p: [0, 0, 9, 9] }] });
        if (v.game!.phase === 'title' && !d.myFake && d.artist !== v.you) r.send('act', { t: 'title', text: `fake ${i}` });
        if (v.game!.phase === 'titlePick' && d.pick == null && d.artist !== v.you) r.send('act', { t: 'titlePick', option: d.options.find(o => !o.mine)!.key });
        if (v.game!.phase === 'gallery' && !d.gallery!.favs.length) r.send('act', { t: 'favs', seats: [d.gallery!.seats.find(x => x !== v.you)!] });
      });
    });
    host.onMessage('view', (v: TableView) => { if (v.game?.phase === 'draw' && !v.game.doodle!.drawn) host.send('act', { t: 'draw', strokes: [{ c: 0, w: 2, p: [0, 0, 9, 9] }] }); });
    const v = await next<TableView>(host, 'view', x => x.audience.length === 1);
    expect(v.seats.length).toBe(20);
    expect(v.audience[0].name).toBe('P 21');
    host.send('start');
    const over = await next<TableView>(host, 'view', x => x.status === 'over', 60000);
    expect(over.game?.standings?.length).toBe(20);
    expect(art).toBe(21);
    for (const r of rooms) await r.leave();
  }, 90000);
});
