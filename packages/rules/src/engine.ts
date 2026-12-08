// The show engine: one pure state machine for every Living Room Live game. The server owns a GameState, feeds it
// player actions and the clock, and sends each person viewFor(). Nothing here touches the network or timers.
//
// A table plays a plan of segments: Quip Clash rounds, Fake Out rounds, or a mix (a "full show"). Every segment
// runs the same way: intro card, timed input on each controller, voting on the stage, a reveal, scores.
import { FACTS, QUIPS, levelAllows, loose, type FakeFact, type Level, type QuipPrompt } from './content.js';
import { CHARADES, DOODLES, PAIRS, POLLS, type CharadeWord, type DoodlePrompt, type PollQ, type WordPair } from './content2.js';
import { blocked, tidy } from './filter.js';

export type GameKey = 'quip' | 'fake' | 'odd' | 'poll' | 'doodle' | 'charades';
export type Mode = GameKey | 'show';
export const MODES: Mode[] = ['quip', 'fake', 'doodle', 'charades', 'odd', 'poll', 'show'];
export type Timers = 'normal' | 'relaxed';

export const GAME_INFO: Record<GameKey, { name: string; ladder: string | null; min: number; max: number; blurb: string }> = {
  quip: { name: 'Quip Clash', ladder: 'quip-clash', min: 3, max: 8, blurb: 'Two players answer the same prompt. Everyone else votes for the funnier one.' },
  fake: { name: 'Fake Out', ladder: 'fake-out', min: 2, max: 8, blurb: 'Write a believable fake answer to a strange true fact, then find the truth.' },
  doodle: { name: 'Doodle Dupe', ladder: 'doodle-dupe', min: 3, max: 8, blurb: 'Draw a secret prompt. Everyone writes a fake title for it, then hunts for the real one.' },
  charades: { name: 'Camera Charades', ladder: null, min: 3, max: 8, blurb: 'Act out a word on your camera. Faster correct guesses score more. Always casual.' },
  odd: { name: 'Odd One Out', ladder: 'odd-one-out', min: 4, max: 8, blurb: 'Everyone shares a secret word but one. Give one-word clues and catch the odd one out.' },
  poll: { name: 'Family Poll', ladder: 'family-poll', min: 3, max: 8, blurb: 'Answer a yes-or-no question in secret, then guess how many said yes.' },
};
export const MODE_INFO: Record<Mode, { name: string; ladder: string | null; min: number }> = {
  quip: { name: 'Quip Clash', ladder: 'quip-clash', min: 3 },
  fake: { name: 'Fake Out', ladder: 'fake-out', min: 2 },
  doodle: { name: 'Doodle Dupe', ladder: 'doodle-dupe', min: 3 },
  charades: { name: 'Camera Charades', ladder: null, min: 3 },
  odd: { name: 'Odd One Out', ladder: 'odd-one-out', min: 4 },
  poll: { name: 'Family Poll', ladder: 'family-poll', min: 3 },
  show: { name: 'Full show', ladder: 'night', min: 3 },
};
/** Ranked tables need this many people (not bots), so one vote can't decide a result. */
export const RANKED_MIN_HUMANS = 4;
export const MAX_SEATS = 8;
export const ANSWER_MAX = 60;
export const LIE_MAX = 40;
export const CLUE_MAX = 24;
/** Doodle Dupe drawings: coordinates are whole numbers 0..1000 on a 4:3 pad; colour is an index into PENS. */
export const PENS = ['#1F2340', '#FF6B57', '#FFB238', '#2DD4BF', '#60A5FA', '#F472B6', '#A78BFA', '#F7F1E3'];
export interface Stroke { c: number; w: number; p: number[] }
export const MAX_STROKES = 400, MAX_POINTS = 6000;

export interface TableSettings { name: string; mode: Mode; level: Level; ranked: boolean; timers: Timers; open: boolean }
export const DEFAULT_SETTINGS: TableSettings = { name: '', mode: 'show', level: 'family', ranked: true, timers: 'normal', open: true };

export function sanitizeSettings(s: Partial<TableSettings> | undefined): TableSettings {
  const o = s ?? {};
  return {
    name: tidy(o.name, 32),
    mode: MODES.includes(o.mode as Mode) ? (o.mode as Mode) : DEFAULT_SETTINGS.mode,
    level: (['kids', 'family', 'teen'] as Level[]).includes(o.level as Level) ? (o.level as Level) : DEFAULT_SETTINGS.level,
    ranked: o.ranked !== false,
    timers: o.timers === 'relaxed' ? 'relaxed' : 'normal',
    open: o.open !== false,
  };
}

export interface Player { id: string; name: string; bot: boolean; kid: boolean; color: string }
export const COLORS = ['#2DD4BF', '#F472B6', '#FFB238', '#60A5FA', '#A78BFA', '#FB923C', '#4ADE80', '#F87171'];

export interface Segment { game: GameKey; round: number; final: boolean; mult: number; label: string }

export function planFor(mode: Mode, people = MAX_SEATS): Segment[] {
  const q = (round: number, mult: number): Segment => ({ game: 'quip', round, final: false, mult, label: `Quip Clash · Round ${round}` });
  const qf = (mult: number): Segment => ({ game: 'quip', round: 3, final: true, mult, label: 'Quip Clash · Finale' });
  const f = (round: number, mult: number, of: number): Segment => ({ game: 'fake', round, final: false, mult, label: `Fake Out · Round ${round} of ${of}` });
  if (mode === 'quip') return [q(1, 1), q(2, 2), qf(3)];
  if (mode === 'fake') return [f(1, 1, 3), f(2, 1, 3), f(3, 2, 3)];
  if (mode === 'odd') return [1, 1, 2].map((m, i) => ({ game: 'odd', round: i + 1, final: false, mult: m, label: `Odd One Out · Round ${i + 1} of 3` }));
  if (mode === 'poll') return [1, 1, 1, 1, 2, 2].map((m, i) => ({ game: 'poll', round: i + 1, final: false, mult: m, label: `Family Poll · Question ${i + 1} of 6` }));
  if (mode === 'charades') return [{ game: 'charades', round: 1, final: false, mult: 1, label: 'Camera Charades' }];
  if (mode === 'doodle') {
    // Everyone draws once a round: two rounds for small tables, one for big ones (each drawing takes about a minute).
    const rounds = people <= 4 ? 2 : 1;
    return Array.from({ length: rounds }, (_, i) => ({ game: 'doodle' as const, round: i + 1, final: false, mult: i + 1, label: `Doodle Dupe · Round ${i + 1} of ${rounds}` }));
  }
  return [q(1, 1), q(2, 2), f(1, 1, 2), f(2, 2, 2), qf(3)];
}

export interface Stat {
  points: number; votesWon: number; sweeps: number; fooled: number; truths: number; picksWon: number; timedOut: number; best: string; bestVotes: number;
  /** Odd One Out: votes on the odd one, rounds escaped as the odd one, steals. Family Poll: exact guesses. Charades: words guessed, guesses of your acting. Doodle: people who found your drawing. */
  caught: number; escapes: number; steals: number; exact: number; got: number; acted: number; artFound: number;
}
const newStat = (): Stat => ({ points: 0, votesWon: 0, sweeps: 0, fooled: 0, truths: 0, picksWon: 0, timedOut: 0, best: '', bestVotes: -1, caught: 0, escapes: 0, steals: 0, exact: 0, got: 0, acted: 0, artFound: 0 });

export interface Matchup {
  prompt: QuipPrompt; seats: [number, number]; ans: [string, string]; auto: [boolean, boolean];
  votes: (0 | 1 | null)[]; aud: Record<string, 0 | 1>; points: [number, number]; sweep: 0 | 1 | null;
}
export interface FinalRound { prompt: QuipPrompt; ans: (string | null)[]; auto: boolean[]; order: number[]; picks: number[][]; aud: Record<string, number[]>; points: number[] }
export interface FakeOption { text: string; truth: boolean; by: number[]; house: boolean }
export interface OddRound {
  pair: WordPair; flip: boolean; odd: number; clueN: number; clues: (string | null)[][]; votes: (number | null)[];
  accused: number | null; caught: boolean; steal: string | null; stole: boolean; points: number[];
}
export interface PollRound { q: PollQ; yes: (boolean | null)[]; guess: (number | null)[]; points: number[]; count: number; total: number }
export interface DoodleState {
  prompts: (DoodlePrompt | null)[]; drawings: (Stroke[] | null)[]; order: number[]; idx: number;
  fakes: (string | null)[]; options: FakeOption[]; picks: (number | null)[]; aud: Record<string, number>; points: number[];
}
export interface CharadesState {
  order: number[]; idx: number; word: CharadeWord; skips: number; startedAt: number;
  got: { seat: number; ms: number; pts: number }[]; tries: string[][]; botAt: (number | null)[]; actorPts: number;
}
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
  | { k: 'clue'; until: number }
  | { k: 'oddVote'; until: number }
  | { k: 'steal'; until: number }
  | { k: 'oddReveal'; until: number }
  | { k: 'poll'; until: number }
  | { k: 'pollReveal'; until: number }
  | { k: 'draw'; until: number }
  | { k: 'title'; until: number }
  | { k: 'titlePick'; until: number }
  | { k: 'titleReveal'; until: number }
  | { k: 'act'; until: number }
  | { k: 'actReveal'; until: number }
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
  odd: OddRound | null;
  poll: PollRound | null;
  doodle: DoodleState | null;
  charades: CharadesState | null;
  startedAt: number;
  endedAt: number | null;
}

export type Action =
  | { t: 'answer'; i: number; text: string }
  | { t: 'final'; text: string }
  | { t: 'vote'; side: 0 | 1 }
  | { t: 'picks'; keys: number[] }
  | { t: 'lie'; text: string }
  | { t: 'pick'; option: number }
  | { t: 'clue'; text: string }
  | { t: 'accuse'; seat: number }
  | { t: 'steal'; text: string }
  | { t: 'poll'; yes?: boolean; guess?: number }
  | { t: 'draw'; strokes: Stroke[] }
  | { t: 'title'; text: string }
  | { t: 'titlePick'; option: number }
  | { t: 'guess'; text: string }
  | { t: 'skipWord' };

const SEC = 1000;
const TIME: Record<string, number> = { intro: 5, writeQuip: 80, writeFinal: 50, writeFake: 45, vote: 18, reveal: 7, finalVote: 30, finalReveal: 11, pick: 25, fakeReveal: 12, scores: 8,
  clue: 30, oddVote: 30, steal: 20, oddReveal: 10, poll: 25, pollReveal: 9, draw: 80, title: 40, titlePick: 25, titleReveal: 11, act: 60, actReveal: 7 };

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
/** Camera Charades has no ladder: video lag shouldn't decide ratings. */
export const rankable = (mode: Mode) => MODE_INFO[mode].ladder !== null;

export function createGame(settings: TableSettings, players: Player[], seed: number, now: number): GameState {
  if (players.length < MODE_INFO[settings.mode].min) throw new Error(`${MODE_INFO[settings.mode].name} needs at least ${MODE_INFO[settings.mode].min} players`);
  if (players.length > MAX_SEATS) throw new Error(`At most ${MAX_SEATS} players`);
  const s: GameState = {
    settings, level: effectiveLevel(settings, players), ladder: ladderFor(settings, players),
    players: players.map((p, i) => ({ ...p, color: p.color || COLORS[i % COLORS.length] })),
    scores: players.map(() => 0), before: players.map(() => 0), stats: players.map(newStat),
    plan: planFor(settings.mode, humans(players)), si: 0, phase: { k: 'intro', until: 0 }, rng: seed | 0, seed: seed | 0, used: [],
    assign: [], matchups: [], final: null, fake: null, odd: null, poll: null, doodle: null, charades: null, startedAt: now, endedAt: null,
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

function freshCharade(s: GameState): CharadeWord {
  const pool = CHARADES.filter(p => levelAllows(s.level, p.level) && !s.used.includes(p.id));
  const w = pool.length ? pickOne(s, pool) : pickOne(s, CHARADES.filter(p => levelAllows(s.level, p.level)));
  s.used.push(w.id);
  return w;
}
/** Odd One Out words: what most of the table has, and what the odd one has. */
export const oddWords = (o: OddRound) => (o.flip ? { main: o.pair.b, odd: o.pair.a } : { main: o.pair.a, odd: o.pair.b });
const oddWordOf = (o: OddRound, seat: number) => (seat === o.odd ? oddWords(o).odd : oddWords(o).main);

/** A guess counts if it matches loosely, ignoring a plural "s" and one slip (two for long words). */
export function guessMatches(guess: string, w: CharadeWord): boolean {
  const g = loose(guess).replace(/s$/, '');
  if (!g) return false;
  return [w.word, ...w.alt].some(t => {
    const x = loose(t).replace(/s$/, '');
    if (g === x || g.replace(/ /g, '') === x.replace(/ /g, '')) return true;
    const slips = x.length >= 9 ? 2 : x.length >= 5 ? 1 : 0;
    return slips > 0 && edits(g, x) <= slips;
  });
}
function edits(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
/** Keep only well-formed strokes inside the limits. */
export function cleanStrokes(raw: unknown): Stroke[] {
  if (!Array.isArray(raw)) return [];
  const out: Stroke[] = [];
  let points = 0;
  for (const st of raw.slice(0, MAX_STROKES)) {
    if (!st || !Array.isArray((st as Stroke).p)) continue;
    const p = (st as Stroke).p.slice(0, 2000).map(v => Math.max(0, Math.min(1000, Math.round(Number(v) || 0))));
    if (p.length % 2) p.pop();
    if (p.length < 2 || points + p.length > MAX_POINTS) break;
    points += p.length;
    out.push({ c: Math.max(0, Math.min(PENS.length - 1, Math.floor(Number((st as Stroke).c) || 0))), w: Math.max(1, Math.min(3, Math.floor(Number((st as Stroke).w) || 2))), p });
  }
  return out;
}

function enterSegment(s: GameState, now: number) {
  const seg = segment(s);
  const n = s.players.length;
  s.before = [...s.scores];
  s.matchups = []; s.final = null; s.fake = null; s.odd = null; s.poll = null; s.doodle = null; s.charades = null; s.assign = s.players.map(() => []);
  if (seg.game === 'odd') {
    const pool = PAIRS.filter(p => levelAllows(s.level, p.level) && !s.used.includes(p.id));
    const pair = pool.length ? pickOne(s, pool) : pickOne(s, PAIRS.filter(p => levelAllows(s.level, p.level)));
    s.used.push(pair.id);
    s.odd = { pair, flip: rand(s) < 0.5, odd: Math.floor(rand(s) * n), clueN: 0, clues: s.players.map(() => [null, null]), votes: s.players.map(() => null), accused: null, caught: false, steal: null, stole: false, points: s.players.map(() => 0) };
  } else if (seg.game === 'poll') {
    const pool = POLLS.filter(p => levelAllows(s.level, p.level) && !s.used.includes(p.id));
    const q = pool.length ? pickOne(s, pool) : pickOne(s, POLLS.filter(p => levelAllows(s.level, p.level)));
    s.used.push(q.id);
    s.poll = { q, yes: s.players.map(() => null), guess: s.players.map(() => null), points: s.players.map(() => 0), count: 0, total: 0 };
    if (seg.round > 1) { s.phase = { k: 'poll', until: now + dur(s, 'poll') }; botMoves(s); return; }
  } else if (seg.game === 'doodle') {
    const prompts = s.players.map(p => {
      if (p.bot) return null;
      const pool = DOODLES.filter(x => levelAllows(s.level, x.level) && !s.used.includes(x.id));
      const pr = pool.length ? pickOne(s, pool) : pickOne(s, DOODLES.filter(x => levelAllows(s.level, x.level)));
      s.used.push(pr.id);
      return pr;
    });
    s.doodle = { prompts, drawings: s.players.map(() => null), order: [], idx: 0, fakes: s.players.map(() => null), options: [], picks: s.players.map(() => null), aud: {}, points: s.players.map(() => 0) };
  } else if (seg.game === 'charades') {
    const order = shuffle(s, s.players.map((p, i) => (p.bot ? -1 : i)).filter(i => i >= 0));
    s.charades = { order, idx: 0, word: freshCharade(s), skips: 1, startedAt: 0, got: [], tries: s.players.map(() => []), botAt: s.players.map(() => null), actorPts: 0 };
  } else if (seg.game === 'quip' && !seg.final) {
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
  } else if (seg.game === 'fake') {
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
    case 'clue': {
      const o = s.odd;
      if (ph.k !== 'clue' || !o) return fail('Not now');
      const text = tidy(a.text, CLUE_MAX).replace(/[.!?,]+$/, '');
      if (!text) return fail('Type a clue first');
      if (/\s/.test(text)) return fail('Just one word');
      const mine = loose(oddWordOf(o, seat));
      const t = loose(text);
      if (t.length >= 3 && (mine.includes(t) || mine.replace(/ /g, '').includes(t) || t.includes(mine.replace(/ /g, '')))) return fail('That gives your word away. Try another clue.');
      if (blocked(text, { teen })) return fail('The family filter blocked that clue. Try another.');
      o.clues[seat][o.clueN] = text;
      return { ok: true };
    }
    case 'accuse': {
      const o = s.odd;
      if (ph.k !== 'oddVote' || !o) return fail('Not now');
      const target = Number(a.seat);
      if (!s.players[target]) return fail('Pick a player');
      if (target === seat) return fail('You can’t vote for yourself');
      o.votes[seat] = target;
      return { ok: true };
    }
    case 'steal': {
      const o = s.odd;
      if (ph.k !== 'steal' || !o || seat !== o.odd) return fail('Not now');
      const text = tidy(a.text, 30);
      if (!text) return fail('Type your guess');
      o.steal = text;
      return { ok: true };
    }
    case 'poll': {
      const q = s.poll;
      if (ph.k !== 'poll' || !q) return fail('Not now');
      if (typeof a.yes === 'boolean') q.yes[seat] = a.yes;
      if (a.guess != null) {
        const g = Math.round(Number(a.guess));
        if (!(g >= 0 && g <= s.players.length)) return fail('Pick a number');
        q.guess[seat] = g;
      }
      return { ok: true };
    }
    case 'draw': {
      const d = s.doodle;
      if (ph.k !== 'draw' || !d || !d.prompts[seat]) return fail('Not now');
      const strokes = cleanStrokes(a.strokes);
      if (!strokes.length) return fail('Draw something first');
      d.drawings[seat] = strokes;
      return { ok: true };
    }
    case 'title': {
      const d = s.doodle;
      if (ph.k !== 'title' || !d) return fail('Not now');
      const artist = d.order[d.idx];
      if (seat === artist) return fail('This one is your drawing');
      const text = tidy(a.text, LIE_MAX);
      if (!text) return fail('Type a title first');
      if (blocked(text, { teen })) return fail('The family filter blocked that one. Try another title.');
      if (loose(text) === loose(d.prompts[artist]!.text)) return fail('That’s the real title! Write a fake one.');
      if (d.fakes.some((l, i) => i !== seat && l && loose(l) === loose(text))) return fail('Someone already wrote that one. Try another.');
      d.fakes[seat] = text;
      return { ok: true };
    }
    case 'titlePick': {
      const d = s.doodle;
      if (ph.k !== 'titlePick' || !d) return fail('Not now');
      if (seat === d.order[d.idx]) return fail('This one is your drawing');
      const o = d.options[Number(a.option)];
      if (!o) return fail('Pick one of the titles');
      if (o.by.includes(seat)) return fail('That one is your own fake');
      d.picks[seat] = Number(a.option);
      return { ok: true };
    }
    case 'guess': {
      const c = s.charades;
      if (ph.k !== 'act' || !c) return fail('Not now');
      if (seat === c.order[c.idx]) return fail('You’re acting!');
      if (c.got.some(g => g.seat === seat)) return fail('You already got it');
      const text = tidy(a.text, 40);
      if (!text) return fail('Type a guess');
      if (!guessMatches(text, c.word)) {
        if (!blocked(text, { teen })) c.tries[seat] = [...c.tries[seat], text].slice(-8);
        return { ok: true, error: 'Not it. Keep guessing!' };
      }
      charadeGot(s, seat, Date.now());
      return { ok: true };
    }
    case 'skipWord': {
      const c = s.charades;
      if (ph.k !== 'act' || !c || seat !== c.order[c.idx]) return fail('Not now');
      if (c.skips <= 0) return fail('No skips left');
      if (c.got.length) return fail('Someone already got this one');
      c.skips--; c.word = freshCharade(s); c.tries = s.players.map(() => []);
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
  if (a?.t === 'titlePick' && ph.k === 'titlePick' && s.doodle && s.doodle.options[Number(a.option)]) { s.doodle.aud[who] = Number(a.option); return { ok: true }; }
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
    } else if (ph.k === 'clue' && s.odd && !s.odd.clues[seat][s.odd.clueN]) {
      const o = s.odd;
      const list = seat === o.odd ? (o.flip ? o.pair.ca : o.pair.cb) : (o.flip ? o.pair.cb : o.pair.ca);
      const usedNow = new Set(o.clues.flat().filter(Boolean).map(x => loose(x!)));
      o.clues[seat][o.clueN] = list.find(x => !usedNow.has(loose(x))) ?? pickOne(s, list);
    } else if (ph.k === 'oddVote' && s.odd) {
      const o = s.odd;
      const others = s.players.map((_, i) => i).filter(i => i !== seat);
      o.votes[seat] = seat !== o.odd && rand(s) < 0.45 ? o.odd : pickOne(s, others);
    } else if (ph.k === 'steal' && s.odd && seat === s.odd.odd) {
      s.odd.steal = rand(s) < 0.5 ? oddWords(s.odd).main : (s.odd.flip ? s.odd.pair.b : s.odd.pair.a) + '?';
    } else if (ph.k === 'poll' && s.poll) {
      s.poll.yes[seat] = rand(s) < 0.5;
      s.poll.guess[seat] = Math.floor(rand(s) * (s.players.length + 1));
    } else if (ph.k === 'title' && s.doodle && s.doodle.order[s.doodle.idx] !== seat && !s.doodle.fakes[seat]) {
      const d = s.doodle;
      const used = new Set(d.fakes.filter(Boolean).map(l => loose(l!)));
      d.fakes[seat] = d.prompts[d.order[d.idx]]!.lies.find(l => !used.has(loose(l))) ?? 'A mystery doodle';
    } else if (ph.k === 'titlePick' && s.doodle && s.doodle.order[s.doodle.idx] !== seat) {
      const d = s.doodle;
      const ok = d.options.map((o, i) => ({ o, i })).filter(x => !x.o.by.includes(seat));
      const truth = ok.find(x => x.o.truth);
      if (ok.length) d.picks[seat] = truth && rand(s) < 0.45 ? truth.i : pickOne(s, ok).i;
    }
  });
}

/* ------------------------------------------------------------------ progress */
function waitingOn(s: GameState): number[] {
  const ph = s.phase;
  const out: number[] = [];
  if (ph.k === 'act' && s.charades) {
    // Charades: everyone but the actor who hasn't got it yet, bots included while they still plan to guess.
    const c = s.charades, actor = c.order[c.idx];
    s.players.forEach((p, seat) => {
      if (seat === actor || c.got.some(g => g.seat === seat)) return;
      if (!p.bot || c.botAt[seat] != null) out.push(seat);
    });
    return out;
  }
  s.players.forEach((p, seat) => {
    if (p.bot) return;
    let done = true;
    if (ph.k === 'write' && s.fake) done = !!s.fake.lies[seat];
    else if (ph.k === 'write' && s.final) done = !!s.final.ans[seat];
    else if (ph.k === 'write') done = s.assign[seat].every(([mi, side]) => !!s.matchups[mi].ans[side]);
    else if (ph.k === 'vote') { const m = s.matchups[ph.idx]; done = m.seats.includes(seat) || m.votes[seat] != null; }
    else if (ph.k === 'finalVote' && s.final) done = s.final.picks[seat].length > 0 || s.final.order.filter(o => o !== seat && s.final!.ans[o]).length === 0;
    else if (ph.k === 'pick' && s.fake) done = s.fake.picks[seat] != null || s.fake.options.every(o => o.by.includes(seat));
    else if (ph.k === 'clue' && s.odd) done = !!s.odd.clues[seat][s.odd.clueN];
    else if (ph.k === 'oddVote' && s.odd) done = s.odd.votes[seat] != null;
    else if (ph.k === 'steal' && s.odd) done = seat !== s.odd.odd || s.odd.steal != null;
    else if (ph.k === 'poll' && s.poll) done = s.poll.yes[seat] != null && s.poll.guess[seat] != null;
    else if (ph.k === 'draw' && s.doodle) done = !!s.doodle.drawings[seat];
    else if (ph.k === 'title' && s.doodle) done = s.doodle.order[s.doodle.idx] === seat || !!s.doodle.fakes[seat];
    else if (ph.k === 'titlePick' && s.doodle) done = s.doodle.order[s.doodle.idx] === seat || s.doodle.picks[seat] != null || s.doodle.options.every(o => o.by.includes(seat));
    if (!done) out.push(seat);
  });
  return out;
}
/** Seats (people) the current phase still waits for. */
export const pending = waitingOn;
const INPUT = new Set<Phase['k']>(['write', 'vote', 'finalVote', 'pick', 'clue', 'oddVote', 'steal', 'poll', 'draw', 'title', 'titlePick', 'act']);
const inputPhase = (k: Phase['k']) => INPUT.has(k);

/**
 * Move the show on when the phase's time is up, or early when everyone has answered.
 * `connected(seat)`: a person who dropped doesn't hold up the table. Returns true when the phase changed.
 */
export function tick(s: GameState, now: number, connected: (seat: number) => boolean = () => true): boolean {
  const ph = s.phase;
  if (ph.k === 'over') return false;
  let changed = false;
  if (ph.k === 'act' && s.charades) {
    const c = s.charades;
    c.botAt.forEach((at, seat) => { if (at != null && now >= at) { c.botAt[seat] = null; charadeGot(s, seat, now); changed = true; } });
  }
  const waiting = inputPhase(ph.k) ? waitingOn(s).filter(connected) : [];
  if (now < ph.until && !(inputPhase(ph.k) && waiting.length === 0)) return changed;
  advance(s, now);
  return true;
}

function advance(s: GameState, now: number) {
  const ph = s.phase;
  const seg = segment(s);
  switch (ph.k) {
    case 'intro':
      if (s.odd) s.phase = { k: 'clue', until: now + dur(s, 'clue') };
      else if (s.poll) s.phase = { k: 'poll', until: now + dur(s, 'poll') };
      else if (s.doodle) s.phase = { k: 'draw', until: now + dur(s, 'draw') };
      else if (s.charades) startAct(s, now);
      else s.phase = { k: 'write', until: now + dur(s, s.fake ? 'writeFake' : s.final ? 'writeFinal' : 'writeQuip') };
      break;
    case 'clue': {
      const o = s.odd!;
      o.clues.forEach((c, seat) => { if (!c[o.clueN]) { c[o.clueN] = '…'; if (!s.players[seat].bot) s.stats[seat].timedOut++; } });
      if (o.clueN === 0) { o.clueN = 1; s.phase = { k: 'clue', until: now + dur(s, 'clue') }; }
      else s.phase = { k: 'oddVote', until: now + dur(s, 'oddVote') };
      break;
    }
    case 'oddVote': {
      const o = s.odd!;
      const count = s.players.map(() => 0);
      o.votes.forEach(v => { if (v != null) count[v]++; });
      const top = Math.max(...count);
      const leaders = count.map((c, i) => (c === top ? i : -1)).filter(i => i >= 0);
      o.accused = top > 0 && leaders.length === 1 ? leaders[0] : null;
      o.caught = o.accused === o.odd;
      if (o.caught) s.phase = { k: 'steal', until: now + dur(s, 'steal') };
      else { scoreOdd(s, seg.mult); s.phase = { k: 'oddReveal', until: now + dur(s, 'oddReveal') }; }
      break;
    }
    case 'steal':
      scoreOdd(s, seg.mult);
      s.phase = { k: 'oddReveal', until: now + dur(s, 'oddReveal') };
      break;
    case 'poll':
      scorePoll(s, seg.mult);
      s.phase = { k: 'pollReveal', until: now + dur(s, 'pollReveal') };
      break;
    case 'draw': {
      const d = s.doodle!;
      d.prompts.forEach((pr, seat) => { if (pr && !d.drawings[seat] && !s.players[seat].bot) s.stats[seat].timedOut++; });
      d.order = shuffle(s, d.drawings.map((x, i) => (x ? i : -1)).filter(i => i >= 0));
      if (!d.order.length) s.phase = { k: 'scores', until: now + dur(s, 'scores') };
      else startTitle(s, now);
      break;
    }
    case 'title':
      buildTitles(s);
      s.phase = { k: 'titlePick', until: now + dur(s, 'titlePick') };
      break;
    case 'titlePick':
      scoreTitles(s, seg.mult);
      s.phase = { k: 'titleReveal', until: now + dur(s, 'titleReveal') };
      break;
    case 'titleReveal': {
      const d = s.doodle!;
      if (d.idx + 1 < d.order.length) { d.idx++; startTitle(s, now); }
      else s.phase = { k: 'scores', until: now + dur(s, 'scores') };
      break;
    }
    case 'act': {
      const c = s.charades!;
      const actor = c.order[c.idx];
      award(s, actor, c.actorPts);
      s.phase = { k: 'actReveal', until: now + dur(s, 'actReveal') };
      break;
    }
    case 'actReveal': {
      const c = s.charades!;
      if (c.idx + 1 < c.order.length) { c.idx++; c.word = freshCharade(s); c.skips = 1; startAct(s, now); }
      else s.phase = { k: 'scores', until: now + dur(s, 'scores') };
      break;
    }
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
    case 'pollReveal':
      // Family Poll moves straight to the next question, with a score card after question 3 and at the end.
      if (s.si + 1 < s.plan.length && seg.round !== 3) { s.si++; enterSegment(s, now); return; }
      s.phase = { k: 'scores', until: now + dur(s, 'scores') };
      break;
    case 'oddReveal':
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
  if (!['intro', 'reveal', 'finalReveal', 'fakeReveal', 'scores', 'oddReveal', 'pollReveal', 'titleReveal', 'actReveal'].includes(s.phase.k)) return false;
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

/* ------------------------------------------------------------------ the newer games */
/** Odd One Out: catch the odd one and each voter for them gets 400; the caught odd one can steal 600 by naming the table's word; an escape is worth 1000. */
function scoreOdd(s: GameState, mult: number) {
  const o = s.odd!;
  if (o.caught) {
    o.votes.forEach((v, seat) => { if (v === o.odd) { o.points[seat] += 400 * mult; s.stats[seat].caught++; } });
    o.stole = o.steal != null && loose(o.steal).replace(/s$/, '') === loose(oddWords(o).main).replace(/s$/, '');
    if (o.stole) { o.points[o.odd] += 600 * mult; s.stats[o.odd].steals++; }
  } else { o.points[o.odd] += 1000 * mult; s.stats[o.odd].escapes++; }
  o.points.forEach((pts, seat) => award(s, seat, pts));
}
/** Family Poll: exact guess 1000, off by one 500, off by two 100. Only answers that came in count. */
function scorePoll(s: GameState, mult: number) {
  const q = s.poll!;
  q.yes.forEach((y, seat) => { if (y == null && !s.players[seat].bot) s.stats[seat].timedOut++; });
  q.count = q.yes.filter(y => y === true).length;
  q.total = q.yes.filter(y => y != null).length;
  q.guess.forEach((g, seat) => {
    if (g == null) return;
    const off = Math.abs(g - q.count);
    const pts = (off === 0 ? 1000 : off === 1 ? 500 : off === 2 ? 100 : 0) * mult;
    if (off === 0) s.stats[seat].exact++;
    q.points[seat] = pts;
    award(s, seat, pts);
  });
}
function startTitle(s: GameState, now: number) {
  const d = s.doodle!;
  d.fakes = s.players.map(() => null); d.options = []; d.picks = s.players.map(() => null); d.aud = {}; d.points = s.players.map(() => 0);
  s.phase = { k: 'title', until: now + dur(s, 'title') };
}
function buildTitles(s: GameState) {
  const d = s.doodle!;
  const artist = d.order[d.idx];
  const pr = d.prompts[artist]!;
  const opts: FakeOption[] = [{ text: pr.text, truth: true, by: [], house: false }];
  d.fakes.forEach((l, seat) => {
    if (l) { const same = opts.find(o => loose(o.text) === loose(l)); if (same) same.by.push(seat); else opts.push({ text: l, truth: false, by: [seat], house: false }); }
    else if (seat !== artist && !s.players[seat].bot) s.stats[seat].timedOut++;
  });
  for (const h of pr.lies) {
    if (opts.length >= 4) break;
    if (!opts.some(o => loose(o.text) === loose(h))) opts.push({ text: h, truth: false, by: [], house: true });
  }
  d.options = shuffle(s, opts);
}
/** Doodle Dupe: 500 for finding the real title and 250 to the artist for each finder; 250 per person your fake title fooled. */
function scoreTitles(s: GameState, mult: number) {
  const d = s.doodle!;
  const artist = d.order[d.idx];
  d.picks.forEach((p, seat) => {
    if (p == null) return;
    const o = d.options[p];
    if (o.truth) { d.points[seat] += 500 * mult; s.stats[seat].truths++; d.points[artist] += 250 * mult; s.stats[artist].artFound++; }
    else for (const author of o.by) { d.points[author] += 250 * mult; s.stats[author].fooled++; }
  });
  d.points.forEach((pts, seat) => award(s, seat, pts));
}
function startAct(s: GameState, now: number) {
  const c = s.charades!;
  const actor = c.order[c.idx];
  const len = dur(s, 'act');
  c.startedAt = now; c.got = []; c.tries = s.players.map(() => []); c.actorPts = 0;
  // Bots guess right about two times in three, somewhere between 15% and 70% of the way through.
  c.botAt = s.players.map((p, seat) => (p.bot && seat !== actor && rand(s) < 0.65 ? now + Math.round(len * (0.15 + rand(s) * 0.55)) : null));
  s.phase = { k: 'act', until: now + len };
}
/** Charades: a correct guess earns 200 plus up to 600 for speed; the actor gets 200 for each person who got it. */
function charadeGot(s: GameState, seat: number, now: number) {
  const c = s.charades!;
  if (s.phase.k !== 'act' || c.got.some(g => g.seat === seat)) return;
  const len = s.phase.until - c.startedAt || 1;
  const left = Math.max(0, Math.min(1, (s.phase.until - now) / len));
  const pts = Math.round((200 + 600 * left) / 10) * 10;
  c.got.push({ seat, ms: Math.max(0, now - c.startedAt), pts });
  c.actorPts += 200;
  award(s, seat, pts);
  s.stats[seat].got++;
  s.stats[c.order[c.idx]].acted++;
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
  odd?: {
    cat: string; word: string | null; clueN: number; clues: (string | null)[][]; myClue: string | null; myVote: number | null; amOdd?: boolean;
    reveal?: { votes: (number | null)[]; accused: number | null; odd: number; main: string; oddWord: string; caught: boolean; steal: string | null; stole: boolean; points: number[] };
  };
  poll?: { question: string; yes: boolean | null; guess: number | null; n: number; reveal?: { count: number; total: number; guesses: (number | null)[]; points: number[] } };
  doodle?: {
    prompt: string | null; drawn: boolean; drawing: Stroke[] | null; artist: number | null; n: number; of: number;
    myFake: string | null; options: { text: string; mine: boolean }[]; pick: number | null;
    reveal?: { text: string; truth: boolean; house: boolean; by: number[]; pickers: number[]; aud: number }[]; points?: number[];
  };
  charades?: {
    actor: number; n: number; of: number; cat: string; words: number; word: string | null; skips: number;
    got: { seat: number; ms: number; pts: number }[]; tries: string[]; iGot: boolean; reveal?: { word: string; actorPts: number };
  };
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
  if (s.odd) {
    const o = s.odd;
    const shown = ph.k === 'clue' ? o.clueN : 2; // this round's clues stay hidden until the clue timer ends
    v.odd = {
      cat: o.pair.cat, word: seat != null ? oddWordOf(o, seat) : null, clueN: o.clueN,
      clues: o.clues.map((c, i) => c.map((x, k) => (k < shown || i === seat ? x : null))),
      myClue: seat != null ? o.clues[seat][o.clueN] : null, myVote: seat != null ? o.votes[seat] : null,
    };
    if (ph.k === 'steal') v.odd.amOdd = seat === o.odd;
    if (ph.k === 'steal' || ph.k === 'oddReveal' || ph.k === 'scores') {
      const w = oddWords(o);
      v.odd.reveal = { votes: o.votes, accused: o.accused, odd: o.odd, main: ph.k === 'steal' ? '' : w.main, oddWord: w.odd, caught: o.caught, steal: ph.k === 'steal' ? null : o.steal, stole: o.stole, points: o.points };
    }
  }
  if (s.poll) {
    const q = s.poll;
    v.poll = { question: q.q.text, yes: seat != null ? q.yes[seat] : null, guess: seat != null ? q.guess[seat] : null, n: s.players.length };
    if (ph.k === 'pollReveal' || ph.k === 'scores') v.poll.reveal = { count: q.count, total: q.total, guesses: q.guess, points: q.points };
  }
  if (s.doodle) {
    const d = s.doodle;
    const artist = ph.k === 'draw' || !d.order.length ? null : d.order[d.idx];
    v.doodle = {
      prompt: seat != null && ph.k === 'draw' ? d.prompts[seat]?.text ?? null : null, drawn: seat != null && !!d.drawings[seat],
      drawing: artist != null ? d.drawings[artist] : null, artist, n: d.idx + 1, of: d.order.length,
      myFake: seat != null ? d.fakes[seat] : null,
      options: ph.k === 'titlePick' || ph.k === 'titleReveal' ? d.options.map(o => ({ text: o.text, mine: seat != null && o.by.includes(seat) })) : [],
      pick: seat != null ? d.picks[seat] : audId ? d.aud[audId] ?? null : null,
    };
    if (ph.k === 'titleReveal') {
      v.doodle.reveal = d.options.map((o, i) => ({ text: o.text, truth: o.truth, house: o.house, by: o.by, pickers: d.picks.map((p, si) => (p === i ? si : -1)).filter(x => x >= 0), aud: Object.values(d.aud).filter(x => x === i).length }));
      v.doodle.points = d.points;
    }
  }
  if (s.charades && s.charades.order.length) {
    const c = s.charades;
    const actor = c.order[c.idx];
    const showWord = ph.k === 'actReveal' || ph.k === 'scores' || (seat === actor && ph.k === 'act');
    v.charades = {
      actor, n: c.idx + 1, of: c.order.length, cat: c.word.cat, words: c.word.word.split(' ').length, word: showWord ? c.word.word : null,
      skips: c.skips, got: c.got, tries: seat != null ? c.tries[seat] : [], iGot: seat != null && c.got.some(g => g.seat === seat),
    };
    if (ph.k === 'actReveal') v.charades.reveal = { word: c.word.word, actorPts: c.actorPts };
  }
  if (ph.k === 'scores' || ph.k === 'over') v.standings = standings(s);
  if (ph.k === 'over') v.stats = s.stats;
  return v;
}
