// Tables of 9 to 20 people: the shorter big-group rounds.
import { describe, expect, it } from 'vitest';
import {
  BIG_DRAWINGS, BIG_FAKES, MAX_SEATS, MODES, act, createGame, crewNeeds, oddCount, oddWords, pollPoints, sanitizeSettings, standings, tick, viewFor,
  type GameState, type Mode, type Player,
} from '../src/index.js';

const people = (n: number, bots = 0): Player[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, bot: i >= n - bots, kid: false, color: '' }));
const start = (mode: Mode, n: number, bots = 0, seed = 5) => createGame(sanitizeSettings({ mode, level: 'family' }), people(n, bots), seed, 1000);
const line = [{ c: 0, w: 2, p: [0, 0, 500, 500] }];

function runTo(s: GameState, k: string) {
  for (let i = 0; i < 300 && s.phase.k !== k && s.phase.k !== 'over'; i++) tick(s, s.phase.until + 1);
  expect(s.phase.k).toBe(k);
}
/** Answer whatever this seat's controller asks for, the way a phone would. */
function play(s: GameState, seat: number, now: number) {
  const v = viewFor(s, seat);
  const other = (seat + 1) % s.players.length;
  if (v.write?.kind === 'quip') v.write.prompts.forEach((_, i) => act(s, seat, { t: 'answer', i, text: `answer ${seat}` }, now));
  if (v.write?.kind === 'final') act(s, seat, { t: 'final', text: `finale ${seat}` }, now);
  if (v.write?.kind === 'fake') act(s, seat, { t: 'lie', text: `lie ${seat}` }, now);
  if (v.phase === 'vote' && v.matchup!.canVote) act(s, seat, { t: 'vote', side: seat % v.matchup!.answers.length }, now);
  if (v.phase === 'finalVote') act(s, seat, { t: 'picks', keys: v.final!.answers.filter(a => !a.mine).slice(0, 3).map(a => a.key) }, now);
  if (v.phase === 'pick') act(s, seat, { t: 'pick', option: v.fake!.options.find(o => !o.mine)!.key }, now);
  if (v.phase === 'clue') act(s, seat, { t: 'clue', text: `hint${seat}` }, now);
  if (v.phase === 'oddVote') for (let k = 1; k <= v.odd!.count; k++) act(s, seat, { t: 'accuse', seat: (seat + k) % s.players.length }, now);
  if (v.phase === 'steal' && v.odd!.amOdd) act(s, seat, { t: 'steal', text: 'dunno' }, now);
  if (v.phase === 'poll') act(s, seat, { t: 'poll', yes: seat % 2 === 0, guess: seat % 7 }, now);
  if (v.phase === 'draw') act(s, seat, { t: 'draw', strokes: line }, now);
  if (v.phase === 'title') act(s, seat, { t: 'title', text: `title ${seat}` }, now);
  if (v.phase === 'titlePick' && v.doodle!.artist !== seat) act(s, seat, { t: 'titlePick', option: v.doodle!.options.find(o => !o.mine)!.key }, now);
  if (v.phase === 'gallery') act(s, seat, { t: 'favs', seats: v.doodle!.gallery!.seats.filter(x => x !== seat).slice(0, 3) }, now);
  if (v.phase === 'act' && v.charades!.actor !== seat) act(s, seat, { t: 'guess', text: s.charades!.word.word }, now);
  if (v.phase === 'cwClue' && v.codeword!.givers[v.codeword!.turn] === seat) act(s, seat, { t: 'cwClue', text: 'Zzzq', n: 3 }, now);
  if (v.phase === 'cwGuess' && s.codeword!.taps[seat] == null) act(s, seat, { t: 'cwTap', card: s.codeword!.grid.findIndex(c => !c.up) }, now);
  if (v.phase === 'pgRoll' && v.piggy!.roller === seat) act(s, seat, { t: 'pgRoll' }, now);
  if (v.phase === 'pgBank' && v.piggy!.pot > 60 + seat * 12) act(s, seat, { t: 'pgBank' }, now);
  if (v.phase === 'buzz') act(s, seat, { t: 'buzz', choice: other % 4 }, now);
}

describe('big groups', () => {
  it('seats up to 20 and no more', () => {
    expect(MAX_SEATS).toBe(20);
    expect(() => start('quip', 21)).toThrow();
    const s = start('buzz', 20);
    expect(new Set(s.players.map(p => p.color)).size).toBe(20);
  });

  // The longest a game can run: every timer runs out. Real games are quicker, since a round ends once everyone answers.
  it.each(MODES.flatMap(m => [9, 13, 20].map(n => [m, n] as [Mode, number])))('%s with %i people ends inside 15 minutes even if nobody answers', (mode, n) => {
    const s = start(mode, n);
    let now = 1000;
    for (let i = 0; i < 3000 && s.phase.k !== 'over'; i++) { now = Math.max(now, s.phase.until) + 1; tick(s, now); viewFor(s, 0); viewFor(s, null, 'aud'); viewFor(s, null); }
    expect(s.phase.k).toBe('over');
    expect(standings(s).length).toBe(n);
    const cap = mode === 'codeword' ? 26 : mode === 'piggy' ? 20 : 15; // Codeword Crew: 16 turns at most, and a crew that never says a word uses every second. Piggy Panic: ten pigs, each rolled until a 7
    expect((now - 1000) / 60000).toBeLessThan(cap);
  });

  it.each(MODES.flatMap(m => [9, 10, 15, 20].map(n => [m, n] as [Mode, number])))('%s with %i people who all answer plays to the end', (mode, n) => {
    const s = start(mode, n, n === 15 ? 4 : 0);
    let now = 1000;
    for (let i = 0; i < 20000 && s.phase.k !== 'over'; i++) {
      for (let seat = 0; seat < n; seat++) if (!s.players[seat].bot) play(s, seat, now);
      now += 1000; tick(s, now);
    }
    expect(s.phase.k).toBe('over');
    expect(s.scores.every(x => Number.isFinite(x) && x >= 0)).toBe(true);
  });

  it('Quip Clash: one prompt each, three or four answers to vote on', () => {
    for (const n of [9, 10, 11, 17, 20]) {
      const s = start('quip', n);
      expect(s.assign.every(a => a.length === 1)).toBe(true);
      expect(s.matchups.every(m => m.seats.length === 3 || m.seats.length === 4)).toBe(true);
      expect(s.matchups.flatMap(m => m.seats).sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
    }
    const s = start('quip', 9);
    runTo(s, 'vote');
    const m = s.matchups[0];
    const voter = s.players.findIndex((_, i) => !m.seats.includes(i));
    expect(act(s, voter, { t: 'vote', side: 3 }).ok).toBe(false);
    expect(act(s, m.seats[2], { t: 'vote', side: 0 }).ok).toBe(false);
    expect(act(s, voter, { t: 'vote', side: 2 }).ok).toBe(true);
  });

  it('Fake Out: each phone gets the truth and five fakes, never its own, spread evenly', () => {
    const s = start('fake', 20);
    runTo(s, 'write');
    for (let i = 0; i < 20; i++) act(s, i, { t: 'lie', text: `lie number ${i}` });
    tick(s, s.phase.until - 1);
    expect(s.phase.k).toBe('pick');
    const f = s.fake!, truth = f.options.findIndex(o => o.truth);
    const seen = f.options.map(() => 0);
    f.shown!.forEach((keys, seat) => {
      expect(keys.length).toBe(BIG_FAKES + 1);
      expect(keys).toContain(truth);
      expect(keys.some(k => f.options[k].by.includes(seat))).toBe(false);
      keys.forEach(k => seen[k]++);
    });
    const fakes = seen.filter((_, i) => i !== truth);
    expect(Math.max(...fakes) - Math.min(...fakes)).toBeLessThanOrEqual(2);
    // The stage and TV don't list answers, and a phone can't pick one it wasn't shown.
    expect(viewFor(s, null).fake!.options).toEqual([]);
    const hidden = f.options.findIndex((o, i) => !f.shown![0].includes(i) && !o.by.includes(0));
    expect(act(s, 0, { t: 'pick', option: hidden }).ok).toBe(false);
    for (let i = 0; i < 20; i++) act(s, i, { t: 'pick', option: f.shown![i].find(k => k !== truth)! });
    tick(s, s.phase.until - 1);
    const r = viewFor(s, 0).fake!;
    expect(r.reveal!.length).toBeLessThanOrEqual(6);
    expect(r.reveal!.every(o => o.truth || o.pickers.length > 0)).toBe(true);
  });

  it('Doodle Dupe: six drawings are guessed and the rest go to the gallery vote', () => {
    const s = start('doodle', 20);
    expect(s.plan.length).toBe(1);
    runTo(s, 'draw');
    for (let i = 0; i < 20; i++) act(s, i, { t: 'draw', strokes: line });
    tick(s, s.phase.until - 1);
    const d = s.doodle!;
    expect(d.order.length).toBe(BIG_DRAWINGS);
    expect(d.gallery.length).toBe(20 - BIG_DRAWINGS);
    runTo(s, 'gallery');
    const mine = d.gallery[0], before = s.scores[mine];
    expect(act(s, mine, { t: 'favs', seats: [mine] }).ok).toBe(true);
    expect(d.favs[mine]).toEqual([]); // not your own
    expect(act(s, d.order[0], { t: 'favs', seats: d.gallery.slice(0, 4) }).ok).toBe(false);
    act(s, d.order[0], { t: 'favs', seats: [mine] });
    act(s, d.order[1], { t: 'favs', seats: [mine] });
    tick(s, s.phase.until + 1);
    expect(s.phase.k).toBe('galleryReveal');
    expect(s.scores[mine] - before).toBe(200);
    expect(viewFor(s, 0).doodle!.gallery!.votes![0]).toBe(2);
  });

  it('Charades: two crews, three actors each, and the actor can end the turn once someone has it', () => {
    const s = start('charades', 20);
    const c = s.charades!;
    expect(c.team!.filter(t => t === 0).length).toBe(10);
    expect(c.order.length).toBe(6);
    expect(c.order.map(i => c.team![i])).toEqual([0, 1, 0, 1, 0, 1]);
    runTo(s, 'act');
    const actor = c.order[0], now = s.phase.until - 30000;
    expect(act(s, actor, { t: 'allGot' }, now).ok).toBe(false);
    s.players.forEach((_, i) => { if (i !== actor) act(s, i, { t: 'guess', text: c.word.word }, now); });
    expect(act(s, actor, { t: 'allGot' }, now).ok).toBe(true);
    expect(s.phase.k).toBe('actReveal');
    expect(c.actorPts).toBe(1000);
    expect(c.crewPts).toBe(500);
  });

  it('Odd One Out: two odd ones from 10 people, three from 15, and you vote for that many', () => {
    expect([4, 8, 9, 10, 14, 15, 20].map(oddCount)).toEqual([1, 1, 1, 2, 2, 3, 3]);
    const s = start('odd', 15);
    runTo(s, 'oddVote');
    const o = s.odd!;
    const voters = s.players.map((_, i) => i).filter(i => !o.odds.includes(i));
    for (const v of voters) for (const x of o.odds) act(s, v, { t: 'accuse', seat: x });
    const spare = voters.find(x => x !== voters[0])!;
    expect(act(s, voters[0], { t: 'accuse', seat: spare }).ok).toBe(false); // already picked three
    act(s, voters[0], { t: 'accuse', seat: o.odds[0] });
    expect(o.votes[voters[0]].length).toBe(2); // tapping again unpicks
    tick(s, s.phase.until + 1);
    expect(s.phase.k).toBe('steal');
    expect(o.caught).toEqual(expect.arrayContaining(o.odds));
    act(s, o.odds[0], { t: 'steal', text: oddWords(o).main });
    act(s, o.odds[1], { t: 'steal', text: 'nope' });
    tick(s, s.phase.until + 1);
    expect(o.stole).toEqual([o.odds[0]]);
    expect(s.scores[o.odds[0]]).toBe(600);
    expect(s.scores[spare]).toBe(600);
  });

  it('Odd One Out: a tie for the last place saves everyone in it, and a caught one does not give the others away', () => {
    const s = start('odd', 10);
    runTo(s, 'oddVote');
    const o = s.odd!;
    const [a, b] = o.odds, voters = s.players.map((_, i) => i).filter(i => !o.odds.includes(i));
    o.votes = s.players.map(() => []);
    voters.slice(0, 4).forEach(v => { o.votes[v] = [a]; });
    o.votes[voters[4]] = [b]; o.votes[voters[5]] = [voters[0]];
    tick(s, s.phase.until + 1);
    expect(o.accused).toEqual([a]);
    expect(s.phase.k).toBe('steal');
    expect(viewFor(s, voters[0]).odd!.reveal!.odds).toEqual([a]);
  });

  it('Family Poll: closeness fades out over a quarter of the table', () => {
    expect([0, 1, 2, 3].map(x => pollPoints(x, 8))).toEqual([1000, 500, 100, 0]);
    expect([0, 1, 2, 5, 9].map(x => pollPoints(x, 20))).toEqual([1000, 720, 540, 0, 0]);
  });

  it('Codeword Crew: a word turns over once more than half the crew wants it, not counting people who dropped', () => {
    const s = start('codeword', 20);
    runTo(s, 'cwClue');
    const c = s.codeword!;
    act(s, c.givers[c.turn], { t: 'cwClue', text: 'Zzzq', n: 4 });
    const crew = s.players.map((_, i) => i).filter(i => c.team[i] === c.turn && c.givers[c.turn] !== i);
    expect(crew.length).toBe(9);
    expect(crewNeeds(s)).toBe(5);
    const own = c.grid.findIndex(g => g.owner === c.turn);
    crew.slice(0, 4).forEach(i => act(s, i, { t: 'cwTap', card: own }));
    expect(c.grid[own].up).toBe(false);
    expect(viewFor(s, crew[0]).codeword!.crew).toMatchObject({ needs: 5, mine: own });
    act(s, crew[4], { t: 'cwTap', card: own });
    expect(c.grid[own].up).toBe(true);
    expect(s.phase.k).toBe('cwGuess');
    expect(c.taps.every(t => t == null)).toBe(true);
    // Six of the nine drop: two of the three left are enough.
    tick(s, s.phase.until - 100, seat => !crew.slice(3).includes(seat));
    expect(crewNeeds(s)).toBe(2);
    const turn = c.turn;
    act(s, crew[0], { t: 'cwPass' }); act(s, crew[1], { t: 'cwPass' });
    expect(c.turn).not.toBe(turn);
  });
});
