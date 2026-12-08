// The show engine: one pure state machine for every Living Room Live game. The server owns a GameState, feeds it
// player actions and the clock, and sends each person viewFor(). Nothing here touches the network or timers.
//
// A table plays a plan of segments: Quip Clash rounds, Fake Out rounds, or a mix (a "full show"). Every segment
// runs the same way: intro card, timed input on each controller, voting on the stage, a reveal, scores.
import { FACTS, QUIPS, levelAllows, loose, type FakeFact, type Level, type QuipPrompt } from './content.js';
import { blocked, tidy } from './filter.js';

export type GameKey = 'quip' | 'fake';
export type Mode = 'quip' | 'fake' | 'show';
export type Timers = 'normal' | 'relaxed';

export const GAME_INFO: Record<GameKey, { name: string; ladder: string; min: number; max: number; blurb: string }> = {
  quip: { name: 'Quip Clash', ladder: 'quip-clash', min: 3, max: 8, blurb: 'Two players answer the same prompt. Everyone else votes for the funnier one.' },
  fake: { name: 'Fake Out', ladder: 'fake-out', min: 2, max: 8, blurb: 'Write a believable fake answer to a strange true fact, then find the truth.' },
};
export const MODE_INFO: Record<Mode, { name: string; ladder: string; min: number }> = {
  quip: { name: 'Quip Clash', ladder: 'quip-clash', min: 3 },
  fake: { name: 'Fake Out', ladder: 'fake-out', min: 2 },
  show: { name: 'Full show', ladder: 'night', min: 3 },
};
/** Ranked tables need this many people (not bots), so one vote can't decide a result. */
export const RANKED_MIN_HUMANS = 4;
export const MAX_SEATS = 8;
export const ANSWER_MAX = 60;
export const LIE_MAX = 40;

export interface TableSettings { name: string; mode: Mode; level: Level; ranked: boolean; timers: Timers; open: boolean }
export const DEFAULT_SETTINGS: TableSettings = { name: '', mode: 'show', level: 'family', ranked: true, timers: 'normal', open: true };

export function sanitizeSettings(s: Partial<TableSettings> | undefined): TableSettings {
  const o = s ?? {};
  return {
    name: tidy(o.name, 32),
    mode: (['quip', 'fake', 'show'] as Mode[]).includes(o.mode as Mode) ? (o.mode as Mode) : DEFAULT_SETTINGS.mode,
    level: (['kids', 'family', 'teen'] as Level[]).includes(o.level as Level) ? (o.level as Level) : DEFAULT_SETTINGS.level,
    ranked: o.ranked !== false,
    timers: o.timers === 'relaxed' ? 'relaxed' : 'normal',
    open: o.open !== false,
  };
}

export interface Player { id: string; name: string; bot: boolean; kid: boolean; color: string }
export const COLORS = ['#2DD4BF', '#F472B6', '#FFB238', '#60A5FA', '#A78BFA', '#FB923C', '#4ADE80', '#F87171'];

export interface Segment { game: GameKey; round: number; final: boolean; mult: number; label: string }

export function planFor(mode: Mode): Segment[] {
  const q = (round: number, mult: number): Segment => ({ game: 'quip', round, final: false, mult, label: `Quip Clash · Round ${round}` });
  const qf = (mult: number): Segment => ({ game: 'quip', round: 3, final: true, mult, label: 'Quip Clash · Finale' });
  const f = (round: number, mult: number, of: number): Segment => ({ game: 'fake', round, final: false, mult, label: `Fake Out · Round ${round} of ${of}` });
  if (mode === 'quip') return [q(1, 1), q(2, 2), qf(3)];
  if (mode === 'fake') return [f(1, 1, 3), f(2, 1, 3), f(3, 2, 3)];
  return [q(1, 1), q(2, 2), f(1, 1, 2), f(2, 2, 2), qf(3)];
}

export interface Stat { points: number; votesWon: number; sweeps: number; fooled: number; truths: number; picksWon: number; timedOut: number; best: string; bestVotes: number }
const newStat = (): Stat => ({ points: 0, votesWon: 0, sweeps: 0, fooled: 0, truths: 0, picksWon: 0, timedOut: 0, best: '', bestVotes: -1 });

export interface Matchup {
  prompt: QuipPrompt; seats: [number, number]; ans: [string, string]; auto: [boolean, boolean];
  votes: (0 | 1 | null)[]; aud: Record<string, 0 | 1>; points: [number, number]; sweep: 0 | 1 | null;
}
export interface FinalRound { prompt: QuipPrompt; ans: (string | null)[]; auto: boolean[]; order: number[]; picks: number[][]; aud: Record<string, number[]>; points: number[] }
export interface FakeOption { text: string; truth: boolean; by: number[]; house: boolean }
export interface FakeRound { fact: FakeFact; lies: (string | null)[]; auto: boolean[]; options: FakeOption[]; picks: (number | null)[]; aud: Record<string, number>; points: number[] }

export type Phase =
  | { k: 'intro'; until: number }
  | { k: 'write'; until: number }
  | { k: 'vote'; idx: number; until: number }
  | { k: 'reveal'; idx: number; until: number }
  | { k: 'finalVote'; until: number }
  | { k: 'finalReveal'; until: number }
  | { k: 'pick'; until: number }
  | { k: 'fakeReveal'; until: number }
  | { k: 'scores'; until: number }
  | { k: 'over'; until: 0 };

export interface GameState {
  settings: TableSettings;
  level: Level;
  ladder: string | null;
  players: Player[];
  scores: number[];
  before: number[];
  stats: Stat[];
  plan: Segment[];
  si: number;
  phase: Phase;
  rng: number;
  seed: number;
  used: string[];
  /** Quip prompts each seat answers this segment: [matchup index, side]. */
  assign: [number, 0 | 1][][];
  matchups: Matchup[];
  final: FinalRound | null;
  fake: FakeRound | null;
  startedAt: number;
  endedAt: number | null;
}

export type Action =
  | { t: 'answer'; i: number; text: string }
  | { t: 'final'; text: string }
  | { t: 'vote'; side: 0 | 1 }
  | { t: 'picks'; keys: number[] }
  | { t: 'lie'; text: string }
  | { t: 'pick'; option: number };

const SEC = 1000;
const TIME: Record<string, number> = { intro: 5, writeQuip: 80, writeFinal: 50, writeFake: 45, vote: 18, reveal: 7, finalVote: 30, finalReveal: 11, pick: 25, fakeReveal: 12, scores: 8 };

/* ------------------------------------------------------------------ random (seeded, kept in state) */
function rand(s: GameState): number {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function shuffle<T>(s: GameState, a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand(s) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const pickOne = <T>(s: GameState, a: T[]): T => a[Math.floor(rand(s) * a.length)];

/* ------------------------------------------------------------------ setup */
/** The prompt level actually used: Kids whenever a kid account is seated. */
export const effectiveLevel = (settings: TableSettings, players: Player[]): Level => (players.some(p => p.kid && !p.bot) ? 'kids' : settings.level);
export const humans = (players: Player[]) => players.filter(p => !p.bot).length;
export const ladderFor = (settings: TableSettings, players: Player[]) => (settings.ranked && humans(players) >= RANKED_MIN_HUMANS ? MODE_INFO[settings.mode].ladder : null);

export function createGame(settings: TableSettings, players: Player[], seed: number, now: number): GameState {
  if (players.length < MODE_INFO[settings.mode].min) throw new Error(`${MODE_INFO[settings.mode].name} needs at least ${MODE_INFO[settings.mode].min} players`);
  if (players.length > MAX_SEATS) throw new Error(`At most ${MAX_SEATS} players`);
  const s: GameState = {
    settings, level: effectiveLevel(settings, players), ladder: ladderFor(settings, players),
    players: players.map((p, i) => ({ ...p, color: p.color || COLORS[i % COLORS.length] })),
    scores: players.map(() => 0), before: players.map(() => 0), stats: players.map(newStat),
    plan: planFor(settings.mode), si: 0, phase: { k: 'intro', until: 0 }, rng: seed | 0, seed: seed | 0, used: [],
    assign: [], matchups: [], final: null, fake: null, startedAt: now, endedAt: null,
  };
  enterSegment(s, now);
  return s;
}

const dur = (s: GameState, key: string) => TIME[key] * SEC * (s.settings.timers === 'relaxed' ? 1.6 : 1);
export const segment = (s: GameState) => s.plan[s.si];

function freshQuip(s: GameState): QuipPrompt {
  const pool = QUIPS.filter(p => levelAllows(s.level, p.level) && !s.used.includes(p.id));
  const p = pool.length ? pickOne(s, pool) : pickOne(s, QUIPS.filter(x => levelAllows(s.level, x.level)));
  s.used.push(p.id);
  return p;
}
function freshFact(s: GameState): FakeFact {
  const pool = FACTS.filter(p => levelAllows(s.level, p.level) && !s.used.includes(p.id));
  const p = pool.length ? pickOne(s, pool) : pickOne(s, FACTS.filter(x => levelAllows(s.level, x.level)));
  s.used.push(p.id);
  return p;
}

function enterSegment(s: GameState, now: number) {
  const seg = segment(s);
  const n = s.players.length;
  s.before = [...s.scores];
  s.matchups = []; s.final = null; s.fake = null; s.assign = s.players.map(() => []);
  if (seg.game === 'quip' && !seg.final) {
    // n prompts in a ring: prompt i goes to seats i and i+1, so everyone answers two and faces two people.
    const order = shuffle(s, s.players.map((_, i) => i));
    for (let i = 0; i < n; i++) {
      const a = order[i], b = order[(i + 1) % n];
      s.matchups.push({ prompt: freshQuip(s), seats: [a, b], ans: ['', ''], auto: [false, false], votes: s.players.map(() => null), aud: {}, points: [0, 0], sweep: null });
      s.assign[a].push([i, 0]); s.assign[b].push([i, 1]);
    }
    shuffle(s, s.matchups.map((_, i) => i)); // keep rng moving the same way whatever n is
  } else if (seg.game === 'quip') {
    s.final = { prompt: freshQuip(s), ans: s.players.map(() => null), auto: s.players.map(() => false), order: shuffle(s, s.players.map((_, i) => i)), picks: s.players.map(() => []), aud: {}, points: s.players.map(() => 0) };
  } else {
    s.fake = { fact: freshFact(s), lies: s.players.map(() => null), auto: s.players.map(() => false), options: [], picks: s.players.map(() => null), aud: {}, points: s.players.map(() => 0) };
  }
  s.phase = { k: 'intro', until: now + dur(s, 'intro') };
}

/* ------------------------------------------------------------------ actions */
export interface ActResult { ok: boolean; error?: string }
const fail = (error: string): ActResult => ({ ok: false, error });

/** A seated player's action. Bots act through botMoves(). */
export function act(s: GameState, seat: number, a: Action): ActResult {
  const p = s.players[seat];
  if (!p) return fail('You are not playing at this table');
  const ph = s.phase;
  const teen = s.level === 'teen';
  switch (a?.t) {
    case 'answer': {
      if (ph.k !== 'write' || s.final || s.fake) return fail('Not now');
      const slot = s.assign[seat]?.[Number(a.i)];
      if (!slot) return fail('No such prompt');
      const text = tidy(a.text, ANSWER_MAX);
      if (!text) return fail('Type an answer first');
      const m = s.matchups[slot[0]];
      if (blocked(text, { teen })) { m.ans[slot[1]] = pickOne(s, m.prompt.safe); m.auto[slot[1]] = true; return { ok: true, error: 'The family filter swapped that answer for a safe one.' }; }
      m.ans[slot[1]] = text; m.auto[slot[1]] = false;
      return { ok: true };
    }
    case 'final': {
      if (ph.k !== 'write' || !s.final) return fail('Not now');
      const text = tidy(a.text, ANSWER_MAX);
      if (!text) return fail('Type an answer first');
      if (blocked(text, { teen })) { s.final.ans[seat] = pickOne(s, s.final.prompt.safe); s.final.auto[seat] = true; return { ok: true, error: 'The family filter swapped that answer for a safe one.' }; }
      s.final.ans[seat] = text; s.final.auto[seat] = false;
      return { ok: true };
    }
    case 'vote': {
      if (ph.k !== 'vote') return fail('Not now');
      const m = s.matchups[ph.idx];
      if (m.seats.includes(seat)) return fail('You wrote one of these, so you sit this vote out');
      if (a.side !== 0 && a.side !== 1) return fail('Pick A or B');
      m.votes[seat] = a.side;
      return { ok: true };
    }
    case 'picks': {
      if (ph.k !== 'finalVote' || !s.final) return fail('Not now');
      const keys = [...new Set((Array.isArray(a.keys) ? a.keys : []).map(Number))].filter(k => s.final!.order[k] != null && s.final!.order[k] !== seat && s.final!.ans[s.final!.order[k]]).slice(0, 3);
      s.final.picks[seat] = keys.map(k => s.final!.order[k]);
      return { ok: true };
    }
    case 'lie': {
      if (ph.k !== 'write' || !s.fake) return fail('Not now');
      const text = tidy(a.text, LIE_MAX);
      if (!text) return fail('Type a fake answer first');
      if (blocked(text, { teen })) return fail('The family filter blocked that one. Try another fake.');
      if (loose(text) === loose(s.fake.fact.truth)) return fail('That’s actually the truth! Write a fake one.');
      if (s.fake.lies.some((l, i) => i !== seat && l && loose(l) === loose(text))) return fail('Someone already wrote that one. Try another.');
      s.fake.lies[seat] = text; s.fake.auto[seat] = false;
      return { ok: true };
    }
    case 'pick': {
      if (ph.k !== 'pick' || !s.fake) return fail('Not now');
      const o = s.fake.options[Number(a.option)];
      if (!o) return fail('Pick one of the answers');
      if (o.by.includes(seat)) return fail('That one is your own fake');
      s.fake.picks[seat] = Number(a.option);
      return { ok: true };
    }
  }
  return fail('Unknown action');
}

/** An audience member's vote. Audience votes add a small bonus (Quip Clash) or are shown only (Fake Out). */
export function audienceAct(s: GameState, who: string, a: Action): ActResult {
  const ph = s.phase;
  if (a?.t === 'vote' && ph.k === 'vote' && (a.side === 0 || a.side === 1)) { s.matchups[ph.idx].aud[who] = a.side; return { ok: true }; }
  if (a?.t === 'picks' && ph.k === 'finalVote' && s.final) {
    const keys = [...new Set((Array.isArray(a.keys) ? a.keys : []).map(Number))].filter(k => s.final!.order[k] != null && s.final!.ans[s.final!.order[k]]).slice(0, 3);
    s.final.aud[who] = keys.map(k => s.final!.order[k]); return { ok: true };
  }
  if (a?.t === 'pick' && ph.k === 'pick' && s.fake && s.fake.options[Number(a.option)]) { s.fake.aud[who] = Number(a.option); return { ok: true }; }
  return fail('Not now');
}

/* ------------------------------------------------------------------ bots */
/** Bots answer with the pack's safe answers and vote at random. Called when a phase opens. */
export function botMoves(s: GameState) {
  const ph = s.phase;
  s.players.forEach((p, seat) => {
    if (!p.bot) return;
    if (ph.k === 'write' && s.fake && !s.fake.lies[seat]) {
      const used = new Set(s.fake.lies.filter(Boolean).map(l => loose(l!)));
      const lie = s.fake.fact.lies.find(l => !used.has(loose(l))) ?? 'a mystery';
      s.fake.lies[seat] = lie;
    } else if (ph.k === 'write' && s.final && !s.final.ans[seat]) {
      s.final.ans[seat] = pickOne(s, s.final.prompt.safe);
    } else if (ph.k === 'write' && !s.final && !s.fake) {
      for (const [mi, side] of s.assign[seat]) if (!s.matchups[mi].ans[side]) s.matchups[mi].ans[side] = pickOne(s, s.matchups[mi].prompt.safe);
    } else if (ph.k === 'vote') {
      const m = s.matchups[ph.idx];
      if (!m.seats.includes(seat)) m.votes[seat] = rand(s) < 0.5 ? 0 : 1;
    } else if (ph.k === 'finalVote' && s.final) {
      const others = s.final.order.filter(o => o !== seat && s.final!.ans[o]);
      s.final.picks[seat] = shuffle(s, others).slice(0, Math.min(3, others.length));
    } else if (ph.k === 'pick' && s.fake) {
      const ok = s.fake.options.map((o, i) => ({ o, i })).filter(x => !x.o.by.includes(seat));
      const truth = ok.find(x => x.o.truth);
      s.fake.picks[seat] = truth && rand(s) < 0.4 ? truth.i : pickOne(s, ok).i;
    }
  });
}

/* ------------------------------------------------------------------ progress */
function waitingOn(s: GameState): number[] {
  const ph = s.phase;
  const out: number[] = [];
  s.players.forEach((p, seat) => {
    if (p.bot) return;
    let done = true;
    if (ph.k === 'write' && s.fake) done = !!s.fake.lies[seat];
    else if (ph.k === 'write' && s.final) done = !!s.final.ans[seat];
    else if (ph.k === 'write') done = s.assign[seat].every(([mi, side]) => !!s.matchups[mi].ans[side]);
    else if (ph.k === 'vote') { const m = s.matchups[ph.idx]; done = m.seats.includes(seat) || m.votes[seat] != null; }
    else if (ph.k === 'finalVote' && s.final) done = s.final.picks[seat].length > 0 || s.final.order.filter(o => o !== seat && s.final!.ans[o]).length === 0;
    else if (ph.k === 'pick' && s.fake) done = s.fake.picks[seat] != null || s.fake.options.every(o => o.by.includes(seat));
    if (!done) out.push(seat);
  });
  return out;
}
/** Seats (people) the current phase still waits for. */
export const pending = waitingOn;
const inputPhase = (k: Phase['k']) => k === 'write' || k === 'vote' || k === 'finalVote' || k === 'pick';

/**
 * Move the show on when the phase's time is up, or early when everyone has answered.
 * `connected(seat)`: a person who dropped doesn't hold up the table. Returns true when the phase changed.
 */
export function tick(s: GameState, now: number, connected: (seat: number) => boolean = () => true): boolean {
  const ph = s.phase;
  if (ph.k === 'over') return false;
  const waiting = inputPhase(ph.k) ? waitingOn(s).filter(connected) : [];
  if (now < ph.until && !(inputPhase(ph.k) && waiting.length === 0)) return false;
  advance(s, now);
  return true;
}

function advance(s: GameState, now: number) {
  const ph = s.phase;
  const seg = segment(s);
  switch (ph.k) {
    case 'intro':
      s.phase = { k: 'write', until: now + dur(s, s.fake ? 'writeFake' : s.final ? 'writeFinal' : 'writeQuip') };
      break;
    case 'write':
      if (s.fake) { fillFake(s); buildOptions(s); s.phase = { k: 'pick', until: now + dur(s, 'pick') }; }
      else if (s.final) { fillFinal(s); s.phase = { k: 'finalVote', until: now + dur(s, 'finalVote') }; }
      else { fillQuip(s); s.phase = { k: 'vote', idx: 0, until: now + dur(s, 'vote') }; }
      break;
    case 'vote':
      scoreMatchup(s, ph.idx, seg.mult);
      s.phase = { k: 'reveal', idx: ph.idx, until: now + dur(s, 'reveal') };
      break;
    case 'reveal':
      if (ph.idx + 1 < s.matchups.length) s.phase = { k: 'vote', idx: ph.idx + 1, until: now + dur(s, 'vote') };
      else s.phase = { k: 'scores', until: now + dur(s, 'scores') };
      break;
    case 'finalVote':
      scoreFinal(s, seg.mult);
      s.phase = { k: 'finalReveal', until: now + dur(s, 'finalReveal') };
      break;
    case 'finalReveal':
    case 'fakeReveal':
      s.phase = { k: 'scores', until: now + dur(s, 'scores') };
      break;
    case 'pick':
      scoreFake(s, seg.mult);
      s.phase = { k: 'fakeReveal', until: now + dur(s, 'fakeReveal') };
      break;
    case 'scores':
      if (s.si + 1 < s.plan.length) { s.si++; enterSegment(s, now); }
      else { s.phase = { k: 'over', until: 0 }; s.endedAt = now; }
      break;
  }
  botMoves(s);
}

/** Skip the rest of a reveal or score card (host button). Input phases can't be skipped. */
export function skip(s: GameState, now: number): boolean {
  if (!['intro', 'reveal', 'finalReveal', 'fakeReveal', 'scores'].includes(s.phase.k)) return false;
  advance(s, now);
  return true;
}

/* ------------------------------------------------------------------ filling gaps and scoring */
function fillQuip(s: GameState) {
  for (const m of s.matchups) for (const side of [0, 1] as const) {
    if (!m.ans[side]) { m.ans[side] = pickOne(s, m.prompt.safe); m.auto[side] = true; if (!s.players[m.seats[side]].bot) s.stats[m.seats[side]].timedOut++; }
  }
}
function fillFinal(s: GameState) {
  const f = s.final!;
  f.ans.forEach((a, seat) => { if (!a) { f.ans[seat] = pickOne(s, f.prompt.safe); f.auto[seat] = true; if (!s.players[seat].bot) s.stats[seat].timedOut++; } });
}
function fillFake(s: GameState) {
  const f = s.fake!;
  const used = new Set(f.lies.filter(Boolean).map(l => loose(l!)));
  f.lies.forEach((l, seat) => {
    if (l) return;
    const house = f.fact.lies.find(x => !used.has(loose(x)));
    f.lies[seat] = null; f.auto[seat] = true;
    if (house) used.add(loose(house));
    if (!s.players[seat].bot) s.stats[seat].timedOut++;
  });
}
function buildOptions(s: GameState) {
  const f = s.fake!;
  const opts: FakeOption[] = [{ text: f.fact.truth, truth: true, by: [], house: false }];
  f.lies.forEach((l, seat) => { if (l) opts.push({ text: l, truth: false, by: [seat], house: false }); });
  // House fakes fill the board up to at least four answers (and stand in for anyone who ran out of time).
  const want = Math.max(4, s.players.length + 1);
  for (const h of f.fact.lies) {
    if (opts.length >= want) break;
    if (!opts.some(o => loose(o.text) === loose(h))) opts.push({ text: h, truth: false, by: [], house: true });
  }
  f.options = shuffle(s, opts);
}

const award = (s: GameState, seat: number, pts: number) => { s.scores[seat] += pts; s.stats[seat].points += pts; };

/** Quip Clash: the pot is split by share of player votes (90%) and audience votes (10%). Timed-out or filtered answers score nothing. */
function scoreMatchup(s: GameState, idx: number, mult: number) {
  const m = s.matchups[idx];
  const pot = 1000 * mult;
  const v = [0, 0]; m.votes.forEach(x => { if (x != null) v[x]++; });
  const a = [0, 0]; Object.values(m.aud).forEach(x => a[x]++);
  const V = v[0] + v[1], A = a[0] + a[1];
  for (const side of [0, 1] as const) {
    const ps = V ? v[side] / V : 0, as = A ? a[side] / A : 0;
    const share = V && A ? 0.9 * ps + 0.1 * as : V ? ps : A ? as : 0.5;
    const seat = m.seats[side];
    let pts = m.auto[side] ? 0 : Math.round((pot * share) / 10) * 10;
    if (!m.auto[side] && V > 0 && v[side] === V) { pts += 250 * mult; m.sweep = side; s.stats[seat].sweeps++; }
    m.points[side] = pts;
    award(s, seat, pts);
    s.stats[seat].votesWon += v[side];
    if (!m.auto[side] && v[side] > s.stats[seat].bestVotes) { s.stats[seat].bestVotes = v[side]; s.stats[seat].best = m.ans[side]; }
  }
}

/** Quip Clash finale: 100 points per pick from a player (times the round), plus up to 20% from the audience. */
function scoreFinal(s: GameState, mult: number) {
  const f = s.final!;
  const got = s.players.map(() => 0);
  f.picks.forEach(ps => ps.forEach(t => got[t]++));
  const aud = s.players.map(() => 0); let audTotal = 0;
  Object.values(f.aud).forEach(ps => ps.forEach(t => { aud[t]++; audTotal++; }));
  s.players.forEach((_, seat) => {
    if (f.auto[seat]) { f.points[seat] = 0; return; }
    const pts = got[seat] * 100 * mult + (audTotal ? Math.round((aud[seat] / audTotal) * 200 * mult / 10) * 10 : 0);
    f.points[seat] = pts;
    award(s, seat, pts);
    s.stats[seat].picksWon += got[seat];
    if (got[seat] > s.stats[seat].bestVotes) { s.stats[seat].bestVotes = got[seat]; s.stats[seat].best = f.ans[seat] ?? ''; }
  });
}

/** Fake Out: 500 for finding the truth, 250 for each player your fake fooled (times the round). */
function scoreFake(s: GameState, mult: number) {
  const f = s.fake!;
  f.picks.forEach((p, seat) => {
    if (p == null) return;
    const o = f.options[p];
    if (o.truth) { f.points[seat] += 500 * mult; s.stats[seat].truths++; }
    else for (const author of o.by) { f.points[author] += 250 * mult; s.stats[author].fooled++; }
  });
  f.points.forEach((pts, seat) => award(s, seat, pts));
}

/* ------------------------------------------------------------------ results */
export interface Standing { seat: number; place: number; score: number }
/** Places by score; equal scores share a place. */
export function standings(s: GameState): Standing[] {
  const order = s.players.map((_, seat) => ({ seat, score: s.scores[seat] })).sort((a, b) => b.score - a.score || a.seat - b.seat);
  let place = 0, last = NaN;
  return order.map((o, i) => { if (o.score !== last) { place = i + 1; last = o.score; } return { ...o, place }; });
}

/* ------------------------------------------------------------------ views */
export interface PlayerView { name: string; color: string; bot: boolean; id: string | null; score: number; delta: number; done: boolean; kid: boolean }
export interface View {
  phase: Phase['k']; until: number; segment: Segment; si: number; segments: number; level: Level; ladder: string | null; mode: Mode;
  you: number | null; players: PlayerView[];
  waiting: number;
  write?: { kind: 'quip'; prompts: { text: string; answer: string; auto: boolean }[] } | { kind: 'final'; prompt: string; answer: string; auto: boolean } | { kind: 'fake'; fact: string; lie: string };
  matchup?: { n: number; of: number; prompt: string; answers: [string, string]; canVote: boolean; vote: 0 | 1 | null; reveal?: { seats: [number, number]; votes: [number[], number[]]; aud: [number, number]; points: [number, number]; sweep: 0 | 1 | null; auto: [boolean, boolean] } };
  final?: { prompt: string; answers: { key: number; text: string; mine: boolean }[]; picks: number[]; reveal?: { key: number; seat: number; text: string; picks: number; aud: number; points: number; auto: boolean }[] };
  fake?: { fact: string; options: { text: string; mine: boolean }[]; pick: number | null; reveal?: { text: string; truth: boolean; house: boolean; by: number[]; pickers: number[]; aud: number }[]; points?: number[] };
  standings?: Standing[];
  stats?: Stat[];
}

export function viewFor(s: GameState, seat: number | null, audId?: string): View {
  const ph = s.phase;
  const wait = inputPhase(ph.k) ? waitingOn(s) : [];
  const v: View = {
    phase: ph.k, until: ph.until, segment: segment(s), si: s.si, segments: s.plan.length, level: s.level, ladder: s.ladder, mode: s.settings.mode,
    you: seat, waiting: wait.length,
    players: s.players.map((p, i) => ({ name: p.name, color: p.color, bot: p.bot, kid: p.kid, id: p.bot ? null : p.id, score: s.scores[i], delta: s.scores[i] - s.before[i], done: inputPhase(ph.k) ? !wait.includes(i) : false })),
  };
  if (ph.k === 'write' && seat != null) {
    if (s.fake) v.write = { kind: 'fake', fact: s.fake.fact.text, lie: s.fake.lies[seat] ?? '' };
    else if (s.final) v.write = { kind: 'final', prompt: s.final.prompt.text, answer: s.final.ans[seat] ?? '', auto: s.final.auto[seat] };
    else v.write = { kind: 'quip', prompts: s.assign[seat].map(([mi, side]) => ({ text: s.matchups[mi].prompt.text, answer: s.matchups[mi].ans[side], auto: s.matchups[mi].auto[side] })) };
  }
  if (ph.k === 'write' && s.fake) v.fake = { fact: s.fake.fact.text, options: [], pick: null };
  if (ph.k === 'write' && s.final) v.final = { prompt: s.final.prompt.text, answers: [], picks: [] };
  if (ph.k === 'vote' || ph.k === 'reveal') {
    const m = s.matchups[ph.idx];
    v.matchup = {
      n: ph.idx + 1, of: s.matchups.length, prompt: m.prompt.text, answers: [...m.ans],
      canVote: ph.k === 'vote' && (seat == null ? !!audId : !m.seats.includes(seat)),
      vote: seat != null ? m.votes[seat] : audId ? m.aud[audId] ?? null : null,
    };
    if (ph.k === 'reveal') {
      const votes: [number[], number[]] = [[], []]; m.votes.forEach((x, i) => { if (x != null) votes[x].push(i); });
      const aud: [number, number] = [0, 0]; Object.values(m.aud).forEach(x => aud[x]++);
      v.matchup.reveal = { seats: m.seats, votes, aud, points: m.points, sweep: m.sweep, auto: m.auto };
    }
  }
  if ((ph.k === 'finalVote' || ph.k === 'finalReveal') && s.final) {
    const f = s.final;
    v.final = {
      prompt: f.prompt.text,
      answers: f.order.map((o, key) => ({ key, text: f.ans[o] ?? '', mine: o === seat })).filter(a => a.text),
      picks: seat != null ? f.picks[seat].map(t => f.order.indexOf(t)) : audId ? (f.aud[audId] ?? []).map(t => f.order.indexOf(t)) : [],
    };
    if (ph.k === 'finalReveal') {
      const got = s.players.map(() => 0); f.picks.forEach(ps => ps.forEach(t => got[t]++));
      const aud = s.players.map(() => 0); Object.values(f.aud).forEach(ps => ps.forEach(t => aud[t]++));
      v.final.reveal = f.order.map((o, key) => ({ key, seat: o, text: f.ans[o] ?? '', picks: got[o], aud: aud[o], points: f.points[o], auto: f.auto[o] })).sort((a, b) => b.points - a.points || b.picks - a.picks);
    }
  }
  if ((ph.k === 'pick' || ph.k === 'fakeReveal') && s.fake) {
    const f = s.fake;
    v.fake = {
      fact: f.fact.text,
      options: f.options.map(o => ({ text: o.text, mine: seat != null && o.by.includes(seat) })),
      pick: seat != null ? f.picks[seat] : audId ? f.aud[audId] ?? null : null,
    };
    if (ph.k === 'fakeReveal') {
      v.fake.reveal = f.options.map((o, i) => ({ text: o.text, truth: o.truth, house: o.house, by: o.by, pickers: f.picks.map((p, seatI) => (p === i ? seatI : -1)).filter(x => x >= 0), aud: Object.values(f.aud).filter(x => x === i).length }));
      v.fake.points = f.points;
    }
  }
  if (ph.k === 'scores' || ph.k === 'over') v.standings = standings(s);
  if (ph.k === 'over') v.stats = s.stats;
  return v;
}
