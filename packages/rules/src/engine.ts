// The show engine: one pure state machine for every Living Room Live game. The server owns a GameState, feeds it
// player actions and the clock, and sends each person viewFor(). Nothing here touches the network or timers.
//
// A table plays a plan of segments: Quip Clash rounds, Fake Out rounds, or a mix (a "full show"). Every segment
// runs the same way: intro card, timed input on each controller, voting on the stage, a reveal, scores.
import { FACTS, QUIPS, levelAllows, loose, type FakeFact, type Level, type QuipPrompt } from './content.js';
import { CHARADES, DOODLES, PAIRS, POLLS, type CharadeWord, type DoodlePrompt, type PollQ, type WordPair } from './content2.js';
import { BUZZ, CODEWORDS, type BuzzQ, type CodeWord } from './content3.js';
import { blocked, tidy } from './filter.js';

export type GameKey = 'quip' | 'fake' | 'odd' | 'poll' | 'doodle' | 'charades' | 'codeword' | 'buzz' | 'piggy';
export type Mode = GameKey | 'show';
export const MODES: Mode[] = ['quip', 'fake', 'doodle', 'charades', 'odd', 'poll', 'codeword', 'buzz', 'piggy', 'show'];
export type Timers = 'normal' | 'relaxed';

export const MAX_SEATS = 20;
/** Tables bigger than this play the shorter big-group rounds (see "Big groups" in the README). */
export const BIG_OVER = 8;
export const isBig = (people: number) => people > BIG_OVER;
export const GAME_INFO: Record<GameKey, { name: string; ladder: string | null; min: number; max: number; blurb: string }> = {
  quip: { name: 'Quip Clash', ladder: 'quip-clash', min: 3, max: MAX_SEATS, blurb: 'Two players answer the same prompt. Everyone else votes for the funnier one.' },
  fake: { name: 'Fake Out', ladder: 'fake-out', min: 2, max: MAX_SEATS, blurb: 'Write a believable fake answer to a strange true fact, then find the truth.' },
  doodle: { name: 'Doodle Dupe', ladder: 'doodle-dupe', min: 3, max: MAX_SEATS, blurb: 'Draw a secret prompt. Everyone writes a fake title for it, then hunts for the real one.' },
  charades: { name: 'Camera Charades', ladder: null, min: 3, max: MAX_SEATS, blurb: 'Act out a word on your camera. Faster correct guesses score more. Always casual.' },
  odd: { name: 'Odd One Out', ladder: 'odd-one-out', min: 4, max: MAX_SEATS, blurb: 'Everyone shares a secret word but one. Give one-word clues and catch the odd one out.' },
  poll: { name: 'Family Poll', ladder: 'family-poll', min: 3, max: MAX_SEATS, blurb: 'Answer a yes-or-no question in secret, then guess how many said yes.' },
  codeword: { name: 'Codeword Crew', ladder: null, min: 4, max: MAX_SEATS, blurb: 'Two teams, 25 words. Your clue-giver hints with one word; find your team’s words and dodge the trap. Always casual.' },
  buzz: { name: 'Buzz Off!', ladder: null, min: 1, max: MAX_SEATS, blurb: 'Trivia on the big screen, your phone is the buzzer. Fastest right answer scores most. Always casual.' },
  piggy: { name: 'Piggy Panic', ladder: 'piggy-panic', min: 2, max: MAX_SEATS, blurb: 'Pass the dice and feed the pig. Bank the pot before somebody rolls a 7, or it smashes and you get nothing.' },
};
export const MODE_INFO: Record<Mode, { name: string; ladder: string | null; min: number }> = {
  quip: { name: 'Quip Clash', ladder: 'quip-clash', min: 3 },
  fake: { name: 'Fake Out', ladder: 'fake-out', min: 2 },
  doodle: { name: 'Doodle Dupe', ladder: 'doodle-dupe', min: 3 },
  charades: { name: 'Camera Charades', ladder: null, min: 3 },
  odd: { name: 'Odd One Out', ladder: 'odd-one-out', min: 4 },
  poll: { name: 'Family Poll', ladder: 'family-poll', min: 3 },
  codeword: { name: 'Codeword Crew', ladder: null, min: 4 },
  buzz: { name: 'Buzz Off!', ladder: null, min: 1 },
  piggy: { name: 'Piggy Panic', ladder: 'piggy-panic', min: 2 },
  show: { name: 'Full show', ladder: 'night', min: 3 },
};
/** Ranked tables need this many people (not bots), so one vote can't decide a result. */
export const RANKED_MIN_HUMANS = 4;
export const ANSWER_MAX = 60;
export const LIE_MAX = 40;
export const CLUE_MAX = 24;
/** Doodle Dupe drawings: coordinates are whole numbers 0..1000 across and 0..1000 down, whatever the pad's shape (SHAPE); colour is an index into PENS. */
export const PENS = ['#1F2340', '#FF6B57', '#FFB238', '#2DD4BF', '#60A5FA', '#F472B6', '#A78BFA', '#F7F1E3'];
export interface Stroke { c: number; w: number; p: number[] }
export const MAX_STROKES = 400, MAX_POINTS = 6000;
/** A drawing's height for a width of 1000: 750 is the usual 4:3. Phones held upright draw taller, sideways wider. */
export const SHAPE = 750, SHAPE_MIN = 450, SHAPE_MAX = 1400;

export interface TableSettings { name: string; mode: Mode; level: Level; ranked: boolean; timers: Timers; open: boolean; /** Piggy Panic: how many pigs. */ rounds: number }
export const DEFAULT_SETTINGS: TableSettings = { name: '', mode: 'show', level: 'family', ranked: true, timers: 'normal', open: true, rounds: 10 };
export const PIGGY_ROUNDS = [10, 15, 20];

export function sanitizeSettings(s: Partial<TableSettings> | undefined): TableSettings {
  const o = s ?? {};
  return {
    name: tidy(o.name, 32),
    mode: MODES.includes(o.mode as Mode) ? (o.mode as Mode) : DEFAULT_SETTINGS.mode,
    level: (['kids', 'family', 'teen'] as Level[]).includes(o.level as Level) ? (o.level as Level) : DEFAULT_SETTINGS.level,
    ranked: o.ranked !== false,
    timers: o.timers === 'relaxed' ? 'relaxed' : 'normal',
    open: o.open !== false,
    rounds: PIGGY_ROUNDS.includes(Number(o.rounds)) ? Number(o.rounds) : DEFAULT_SETTINGS.rounds,
  };
}

export interface Player { id: string; name: string; bot: boolean; kid: boolean; color: string }
export const COLORS = ['#2DD4BF', '#F472B6', '#FFB238', '#60A5FA', '#A78BFA', '#FB923C', '#4ADE80', '#F87171',
  '#FACC15', '#22D3EE', '#C084FC', '#A3E635', '#FB7185', '#818CF8', '#34D399', '#E879F9', '#D6A15E', '#94A3B8', '#38BDF8', '#F59E7A'];

export interface Segment { game: GameKey; round: number; final: boolean; mult: number; label: string }

export function planFor(mode: Mode, people = MAX_SEATS, rounds = DEFAULT_SETTINGS.rounds): Segment[] {
  const q = (round: number, mult: number): Segment => ({ game: 'quip', round, final: false, mult, label: `Quip Clash · Round ${round}` });
  const qf = (mult: number): Segment => ({ game: 'quip', round: 3, final: true, mult, label: 'Quip Clash · Finale' });
  const f = (round: number, mult: number, of: number): Segment => ({ game: 'fake', round, final: false, mult, label: `Fake Out · Round ${round} of ${of}` });
  if (mode === 'quip') return [q(1, 1), q(2, 2), qf(3)];
  if (mode === 'fake') return [f(1, 1, 3), f(2, 1, 3), f(3, 2, 3)];
  if (mode === 'odd') return [1, 1, 2].map((m, i) => ({ game: 'odd', round: i + 1, final: false, mult: m, label: `Odd One Out · Round ${i + 1} of 3` }));
  if (mode === 'poll') return [1, 1, 1, 1, 2, 2].map((m, i) => ({ game: 'poll', round: i + 1, final: false, mult: m, label: `Family Poll · Question ${i + 1} of 6` }));
  if (mode === 'codeword') return [{ game: 'codeword', round: 1, final: false, mult: 1, label: 'Codeword Crew' }];
  if (mode === 'buzz') return Array.from({ length: BUZZ_QUESTIONS }, (_, i) => ({ game: 'buzz' as const, round: i + 1, final: false, mult: i >= BUZZ_QUESTIONS - 2 ? 2 : 1, label: `Buzz Off! · Question ${i + 1} of ${BUZZ_QUESTIONS}` }));
  if (mode === 'piggy') return Array.from({ length: rounds }, (_, i) => ({ game: 'piggy' as const, round: i + 1, final: false, mult: 1, label: `Piggy Panic · Round ${i + 1} of ${rounds}` }));
  if (mode === 'charades') return [{ game: 'charades', round: 1, final: false, mult: 1, label: 'Camera Charades' }];
  if (mode === 'doodle') {
    // Everyone draws once a round: two rounds for small tables, one for big ones (each drawing takes about a minute).
    const rounds = people <= 4 ? 2 : 1;
    return Array.from({ length: rounds }, (_, i) => ({ game: 'doodle' as const, round: i + 1, final: false, mult: i + 1, label: `Doodle Dupe · Round ${i + 1} of ${rounds}` }));
  }
  return [q(1, 1), q(2, 2), f(1, 1, 2), f(2, 2, 2), qf(3)];
}

/** Buzz Off! is this many questions; the last two count double. */
export const BUZZ_QUESTIONS = 8;
export interface Stat {
  points: number; votesWon: number; sweeps: number; fooled: number; truths: number; picksWon: number; timedOut: number; best: string; bestVotes: number;
  /** Odd One Out: votes on the odd one, rounds escaped as the odd one, steals. Family Poll: exact guesses. Charades: words guessed, guesses of your acting. Doodle: people who found your drawing. */
  caught: number; escapes: number; steals: number; exact: number; got: number; acted: number; artFound: number;
  /** Buzz Off!: right answers, and times you were the first right answer. Codeword Crew: your team's words you found, wins. */
  right: number; firsts: number; found: number; teamWins: number;
  /** Piggy Panic: pots banked, the biggest one, points your rolls added to the pot, times caught by a 7, and 7s you smashed the pig with. */
  banks: number; bestBank: number; fed: number; busts: number; sevens: number;
}
const newStat = (): Stat => ({ points: 0, votesWon: 0, sweeps: 0, fooled: 0, truths: 0, picksWon: 0, timedOut: 0, best: '', bestVotes: -1, caught: 0, escapes: 0, steals: 0, exact: 0, got: 0, acted: 0, artFound: 0, right: 0, firsts: 0, found: 0, teamWins: 0, banks: 0, bestBank: 0, fed: 0, busts: 0, sevens: 0 });

export interface Matchup {
  /** Two answers in small groups, three or four in big ones. votes and sweep hold an index into seats. */
  prompt: QuipPrompt; seats: number[]; ans: string[]; auto: boolean[];
  votes: (number | null)[]; aud: Record<string, number>; points: number[]; sweep: number | null;
}
export interface FinalRound { prompt: QuipPrompt; ans: (string | null)[]; auto: boolean[]; order: number[]; picks: number[][]; aud: Record<string, number[]>; points: number[] }
export interface FakeOption { text: string; truth: boolean; by: number[]; house: boolean }
export interface OddRound {
  /** odds: the seats with the odd word (one, or up to three in big groups). Everyone votes for that many suspects. */
  pair: WordPair; flip: boolean; odds: number[]; clueN: number; clues: (string | null)[][]; votes: number[][];
  /** The seats voted out, which odd ones were caught, their guesses at the table's word, and who stole. */
  accused: number[]; caught: number[]; steals: Record<number, string>; stole: number[]; points: number[];
}
export interface PollRound { q: PollQ; yes: (boolean | null)[]; guess: (number | null)[]; points: number[]; count: number; total: number }
export interface DoodleState {
  prompts: (DoodlePrompt | null)[]; drawings: (Stroke[] | null)[]; shapes: number[]; order: number[]; idx: number;
  fakes: (string | null)[]; options: FakeOption[]; picks: (number | null)[]; aud: Record<string, number>; points: number[];
  /** Big groups: the options each seat sees, and the drawings that go to the gallery vote. */
  shown: number[][] | null; gallery: number[]; favs: number[][];
}
export interface CharadesState {
  order: number[]; idx: number; word: CharadeWord; skips: number; startedAt: number;
  got: { seat: number; ms: number; pts: number }[]; tries: string[][]; botAt: (number | null)[]; actorPts: number;
  /** Big groups play in two crews; the acting crew shares a bonus. */
  team: (0 | 1)[] | null; crewPts: number;
}
/** Codeword Crew: owner 0 and 1 are the teams, 2 is a bystander word, 3 is the trap. */
export interface CodeCard { w: string; h: string; owner: 0 | 1 | 2 | 3; up: boolean; by: number | null }
export interface CodewordState {
  team: (0 | 1)[]; givers: [number, number]; grid: CodeCard[]; turn: 0 | 1; turns: number;
  clue: { text: string; n: number } | null; left: number; log: { team: 0 | 1; text: string; n: number; got: number }[];
  botAt: number; winner: 0 | 1 | null; reason: 'all' | 'trap' | 'time' | null;
  /** Big groups: the word each guesser is voting for (-1 = end the turn). A word turns over once more than half agree. */
  taps: (number | null)[];
}
export interface BuzzRound { q: BuzzQ; choices: string[]; right: number; picks: (number | null)[]; ms: (number | null)[]; startedAt: number; first: number | null; points: number[] }
/** Piggy Panic: what a roll did. safe7 is a 7 in the first three rolls, double doubled the pot, smash ended the round. */
export type RollKind = 'add' | 'safe7' | 'double' | 'smash';
export interface PiggyState {
  pot: number; rollN: number; roller: number | null; last: number;
  st: ('in' | 'bank' | 'lost')[]; got: number[]; hist: { kind: RollKind; sum: number }[];
  dice: [number, number] | null; end: 'smash' | 'safe' | null; lost: number;
  /** The pot each bot is happy with this round, when it plans to bank, and who let the clock roll for them last time. */
  goal: number[]; botAt: (number | null)[]; idle: boolean[];
}
export interface FakeRound { fact: FakeFact; lies: (string | null)[]; auto: boolean[]; options: FakeOption[]; picks: (number | null)[]; aud: Record<string, number>; points: number[]; shown: number[][] | null }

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
  | { k: 'gallery'; until: number }
  | { k: 'galleryReveal'; until: number }
  | { k: 'act'; until: number }
  | { k: 'actReveal'; until: number }
  | { k: 'cwClue'; until: number }
  | { k: 'cwGuess'; until: number }
  | { k: 'cwEnd'; until: number }
  | { k: 'buzz'; until: number }
  | { k: 'buzzReveal'; until: number }
  /** Piggy Panic: time to bank, the roller's turn (you can still bank), the dice in the air, and the end of the pig. */
  | { k: 'pgBank'; until: number }
  | { k: 'pgRoll'; until: number }
  | { k: 'pgDice'; until: number }
  | { k: 'pgEnd'; until: number }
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
  /** Lines used in this game, and lines this table saw in earlier games. */
  used: string[];
  seen: string[];
  /** Quip prompts each seat answers this segment: [matchup index, side]. */
  assign: [number, number][][];
  matchups: Matchup[];
  final: FinalRound | null;
  fake: FakeRound | null;
  odd: OddRound | null;
  poll: PollRound | null;
  doodle: DoodleState | null;
  charades: CharadesState | null;
  codeword: CodewordState | null;
  buzz: BuzzRound | null;
  piggy: PiggyState | null;
  /** Who is connected, as of the last tick. */
  here: boolean[];
  startedAt: number;
  endedAt: number | null;
}

export type Action =
  | { t: 'answer'; i: number; text: string }
  | { t: 'final'; text: string }
  | { t: 'vote'; side: number }
  | { t: 'picks'; keys: number[] }
  | { t: 'lie'; text: string }
  | { t: 'pick'; option: number }
  | { t: 'clue'; text: string }
  | { t: 'accuse'; seat: number }
  | { t: 'steal'; text: string }
  | { t: 'poll'; yes?: boolean; guess?: number }
  | { t: 'draw'; strokes: Stroke[]; shape?: number }
  | { t: 'title'; text: string }
  | { t: 'titlePick'; option: number }
  | { t: 'guess'; text: string }
  | { t: 'favs'; seats: number[] }
  | { t: 'skipWord' }
  | { t: 'allGot' }
  | { t: 'cwClue'; text: string; n: number }
  | { t: 'cwTap'; card: number }
  | { t: 'cwPass' }
  | { t: 'buzz'; choice: number }
  | { t: 'pgBank' }
  | { t: 'pgRoll' };

const SEC = 1000;
const TIME: Record<string, number> = { intro: 5, writeQuip: 80, writeFinal: 50, writeFake: 45, vote: 18, reveal: 7, finalVote: 30, finalReveal: 11, pick: 25, fakeReveal: 12, scores: 8,
  clue: 30, oddVote: 30, steal: 20, oddReveal: 10, poll: 25, pollReveal: 9, draw: 80, title: 40, titlePick: 25, titleReveal: 11, act: 60, actReveal: 7,
  cwClue: 75, cwGuess: 90, cwEnd: 12, buzz: 20, buzzReveal: 8, gallery: 30, galleryReveal: 10,
  pgStart: 1.5, pgSafe: 1.2, pgBank: 3, pgRoll: 10, pgIdle: 4, pgEnd: 4, pgScores: 6 };
/** Big groups: one prompt each and more drawings to get through, so these run shorter. cwGuess is per word there. */
const BIG_TIME: Record<string, number> = { writeQuip: 50, draw: 70, title: 30, titlePick: 20, titleReveal: 9, cwGuess: 40 };
/** Big groups: drawings guessed one by one (the rest go to the gallery), actors per crew, and fakes on each phone. */
export const BIG_DRAWINGS = 6, BIG_ACTORS = 3, BIG_FAKES = 5;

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

export function createGame(settings: TableSettings, players: Player[], seed: number, now: number, seen: string[] = []): GameState {
  if (players.length < MODE_INFO[settings.mode].min) throw new Error(`${MODE_INFO[settings.mode].name} needs at least ${MODE_INFO[settings.mode].min} players`);
  if (players.length > MAX_SEATS) throw new Error(`At most ${MAX_SEATS} players`);
  const s: GameState = {
    settings, level: effectiveLevel(settings, players), ladder: ladderFor(settings, players),
    players: players.map((p, i) => ({ ...p, color: p.color || COLORS[i % COLORS.length] })),
    scores: players.map(() => 0), before: players.map(() => 0), stats: players.map(newStat),
    plan: planFor(settings.mode, humans(players), settings.rounds), si: 0, phase: { k: 'intro', until: 0 }, rng: seed | 0, seed: seed | 0, used: [], seen: [...seen],
    assign: [], matchups: [], final: null, fake: null, odd: null, poll: null, doodle: null, charades: null, codeword: null, buzz: null, piggy: null, here: players.map(() => true), startedAt: now, endedAt: null,
  };
  enterSegment(s, now);
  return s;
}

const big = (s: GameState) => isBig(s.players.length);
const dur = (s: GameState, key: string) => ((big(s) && BIG_TIME[key]) || TIME[key]) * SEC * (s.settings.timers === 'relaxed' ? 1.6 : 1);
export const segment = (s: GameState) => s.plan[s.si];

/** A line nobody at this table has seen yet. When a pack runs out, the lines from earlier games come back first. */
function fresh<T extends { id: string; level: Level }>(s: GameState, pack: T[]): T {
  const allowed = pack.filter(x => levelAllows(s.level, x.level));
  let pool = allowed.filter(x => !s.used.includes(x.id) && !s.seen.includes(x.id));
  if (!pool.length) {
    s.seen = s.seen.filter(id => !allowed.some(x => x.id === id));
    pool = allowed.filter(x => !s.used.includes(x.id));
  }
  const pick = pickOne(s, pool.length ? pool : allowed);
  s.used.push(pick.id);
  return pick;
}
const freshQuip = (s: GameState): QuipPrompt => fresh(s, QUIPS);
const freshFact = (s: GameState): FakeFact => fresh(s, FACTS);
const freshCharade = (s: GameState): CharadeWord => fresh(s, CHARADES);
/** How many odd ones out a table this size has. */
export const oddCount = (people: number) => (people >= 15 ? 3 : people >= 10 ? 2 : 1);
/** Odd One Out words: what most of the table has, and what the odd one has. */
export const oddWords = (o: OddRound) => (o.flip ? { main: o.pair.b, odd: o.pair.a } : { main: o.pair.a, odd: o.pair.b });
const oddWordOf = (o: OddRound, seat: number) => (o.odds.includes(seat) ? oddWords(o).odd : oddWords(o).main);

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
/** A usable drawing shape, or 4:3 for anything else. */
export const cleanShape = (raw: unknown) => (typeof raw === 'number' && Number.isFinite(raw) ? Math.max(SHAPE_MIN, Math.min(SHAPE_MAX, Math.round(raw))) : SHAPE);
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
  s.matchups = []; s.final = null; s.fake = null; s.odd = null; s.poll = null; s.doodle = null; s.charades = null; s.codeword = null; s.buzz = null; s.assign = s.players.map(() => []);
  if (seg.game === 'piggy') {
    newPig(s);
    // The rules card shows once; every other pig starts right away.
    if (seg.round > 1) { startPig(s, now); return; }
  } else if (seg.game === 'codeword') {
    s.codeword = newCodeword(s);
  } else if (seg.game === 'buzz') {
    const q = fresh(s, BUZZ);
    const order = shuffle(s, [0, 1, 2, 3]);
    s.buzz = { q, choices: order.map(i => q.a[i]), right: order.indexOf(0), picks: s.players.map(() => null), ms: s.players.map(() => null), startedAt: 0, first: null, points: s.players.map(() => 0) };
    // After the first question, go straight to the next one: the intro card shows once.
    if (seg.round > 1) { startBuzz(s, now); botMoves(s); return; }
  } else if (seg.game === 'odd') {
    const pair = fresh(s, PAIRS);
    const odds = shuffle(s, s.players.map((_, i) => i)).slice(0, oddCount(n)).sort((a, b) => a - b);
    s.odd = { pair, flip: rand(s) < 0.5, odds, clueN: 0, clues: s.players.map(() => [null, null]), votes: s.players.map(() => []), accused: [], caught: [], steals: {}, stole: [], points: s.players.map(() => 0) };
  } else if (seg.game === 'poll') {
    const q = fresh(s, POLLS);
    s.poll = { q, yes: s.players.map(() => null), guess: s.players.map(() => null), points: s.players.map(() => 0), count: 0, total: 0 };
    if (seg.round > 1) { s.phase = { k: 'poll', until: now + dur(s, 'poll') }; botMoves(s); return; }
  } else if (seg.game === 'doodle') {
    const prompts = s.players.map(p => {
      if (p.bot) return null;
      const pr = fresh(s, DOODLES);
      return pr;
    });
    s.doodle = { prompts, drawings: s.players.map(() => null), shapes: s.players.map(() => SHAPE), order: [], idx: 0, fakes: s.players.map(() => null), options: [], picks: s.players.map(() => null), aud: {}, points: s.players.map(() => 0), shown: null, gallery: [], favs: s.players.map(() => []) };
  } else if (seg.game === 'charades') {
    let order = shuffle(s, s.players.map((p, i) => (p.bot ? -1 : i)).filter(i => i >= 0));
    let team: (0 | 1)[] | null = null;
    if (big(s)) {
      // Two crews, dealt evenly, people first so bots spread out too. Three actors each, taking turns.
      const all = [...order, ...s.players.map((p, i) => (p.bot ? i : -1)).filter(i => i >= 0)];
      team = s.players.map(() => 0);
      all.forEach((seat, k) => { team![seat] = (k % 2) as 0 | 1; });
      order = order.slice(0, BIG_ACTORS * 2);
    }
    s.charades = { team, crewPts: 0, order, idx: 0, word: freshCharade(s), skips: 1, startedAt: 0, got: [], tries: s.players.map(() => []), botAt: s.players.map(() => null), actorPts: 0 };
  } else if (seg.game === 'quip' && !seg.final && big(s)) {
    // Big group: everyone answers one prompt, shared by three or four people, and the rest vote for the funniest.
    const order = shuffle(s, s.players.map((_, i) => i));
    const groups: number[][] = Array.from({ length: Math.ceil(n / 4) }, () => []);
    order.forEach((seat, k) => groups[k % groups.length].push(seat));
    groups.forEach((seats, i) => {
      s.matchups.push({ prompt: freshQuip(s), seats, ans: seats.map(() => ''), auto: seats.map(() => false), votes: s.players.map(() => null), aud: {}, points: seats.map(() => 0), sweep: null });
      seats.forEach((seat, side) => s.assign[seat].push([i, side]));
    });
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
    s.fake = { fact: freshFact(s), lies: s.players.map(() => null), auto: s.players.map(() => false), options: [], picks: s.players.map(() => null), aud: {}, points: s.players.map(() => 0), shown: null };
  }
  s.phase = { k: 'intro', until: now + dur(s, 'intro') };
}

/* ------------------------------------------------------------------ actions */
export interface ActResult { ok: boolean; error?: string }
const fail = (error: string): ActResult => ({ ok: false, error });

const validSide = (m: Matchup, side: unknown) => Number.isInteger(side) && (side as number) >= 0 && (side as number) < m.seats.length;
const toggled = (list: number[], x: number) => (list.includes(x) ? list.filter(y => y !== x) : [...list, x]);

/** A seated player's action. Bots act through botMoves(). */
export function act(s: GameState, seat: number, a: Action, now = Date.now()): ActResult {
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
      if (!validSide(m, a.side)) return fail('Pick one of the answers');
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
      // One suspect: a tap moves the vote. Two or three: taps add and remove suspects.
      if (o.odds.length === 1) o.votes[seat] = [target];
      else {
        const next = toggled(o.votes[seat], target);
        if (next.length > o.odds.length) return fail(`Pick ${o.odds.length}. Tap one to unpick it first.`);
        o.votes[seat] = next;
      }
      return { ok: true };
    }
    case 'steal': {
      const o = s.odd;
      if (ph.k !== 'steal' || !o || !o.caught.includes(seat)) return fail('Not now');
      const text = tidy(a.text, 30);
      if (!text) return fail('Type your guess');
      o.steals[seat] = text;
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
      d.shapes[seat] = cleanShape(a.shape);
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
      if (d.shown && !d.shown[seat].includes(Number(a.option))) return fail('Pick one of the titles on your screen');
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
    case 'allGot': {
      // Big groups: the actor ends the turn early when the room has it.
      const c = s.charades;
      if (ph.k !== 'act' || !c || !c.team || seat !== c.order[c.idx]) return fail('Not now');
      if (!c.got.length) return fail('Nobody has typed it yet');
      advance(s, now);
      return { ok: true };
    }
    case 'favs': {
      const d = s.doodle;
      if (ph.k !== 'gallery' || !d) return fail('Not now');
      const seats = [...new Set((Array.isArray(a.seats) ? a.seats : []).map(Number))].filter(x => d.gallery.includes(x) && x !== seat);
      if (seats.length > 3) return fail('You can pick 3');
      d.favs[seat] = seats;
      return { ok: true };
    }
    case 'cwClue': {
      const c = s.codeword;
      if (ph.k !== 'cwClue' || !c || c.givers[c.turn] !== seat) return fail('Not now');
      const text = tidy(a.text, CLUE_MAX).replace(/[.!?,]+$/, '');
      const n = Math.round(Number(a.n));
      if (!text) return fail('Type a clue first');
      if (/\s/.test(text)) return fail('Just one word');
      if (!(n >= 1 && n <= 4)) return fail('Pick how many words it fits: 1 to 4');
      const t = loose(text);
      if (c.grid.some(g => !g.up && (loose(g.w) === t || (t.length >= 3 && (loose(g.w).includes(t) || t.includes(loose(g.w))))))) return fail('That’s too close to a word on the board. Try another clue.');
      if (blocked(text, { teen })) return fail('The family filter blocked that clue. Try another.');
      giveClue(s, text, n, now);
      return { ok: true };
    }
    case 'cwTap': {
      const c = s.codeword;
      if (ph.k !== 'cwGuess' || !c) return fail('Not now');
      if (c.team[seat] !== c.turn) return fail('It’s the other team’s turn');
      if (c.givers[c.turn] === seat) return fail('Clue-givers don’t guess');
      const card = c.grid[Number(a.card)];
      if (!card || card.up) return fail('Pick a word that’s still face down');
      if (big(s)) crewTap(s, seat, Number(a.card), now);
      else tapCard(s, Number(a.card), [seat], now);
      return { ok: true };
    }
    case 'cwPass': {
      const c = s.codeword;
      if (ph.k !== 'cwGuess' || !c || c.team[seat] !== c.turn || c.givers[c.turn] === seat) return fail('Not now');
      if (big(s)) crewTap(s, seat, -1, now);
      else endTurn(s, now);
      return { ok: true };
    }
    case 'buzz': {
      const b = s.buzz;
      if (ph.k !== 'buzz' || !b) return fail('Not now');
      if (b.picks[seat] != null) return fail('You already buzzed in');
      const choice = Number(a.choice);
      if (!(choice >= 0 && choice < b.choices.length)) return fail('Pick an answer');
      b.picks[seat] = choice; b.ms[seat] = Math.max(0, now - b.startedAt);
      return { ok: true };
    }
    case 'pgBank': {
      const g = s.piggy;
      if (ph.k === 'pgDice') return fail('Too late! The dice are already rolling.');
      if ((ph.k !== 'pgBank' && ph.k !== 'pgRoll') || !g) return fail('Not now');
      if (g.st[seat] !== 'in') return fail('You already banked this round');
      if (!g.pot) return fail('There’s nothing in the pig yet');
      g.idle[seat] = false;
      bankPot(s, seat, now);
      return { ok: true };
    }
    case 'pgRoll': {
      const g = s.piggy;
      if (ph.k !== 'pgRoll' || !g || g.roller !== seat) return fail('Not your roll yet');
      g.idle[seat] = false;
      throwDice(s, now);
      return { ok: true };
    }
    case 'pick': {
      if (ph.k !== 'pick' || !s.fake) return fail('Not now');
      const o = s.fake.options[Number(a.option)];
      if (!o) return fail('Pick one of the answers');
      if (o.by.includes(seat)) return fail('That one is your own fake');
      if (s.fake.shown && !s.fake.shown[seat].includes(Number(a.option))) return fail('Pick one of the answers on your screen');
      s.fake.picks[seat] = Number(a.option);
      return { ok: true };
    }
  }
  return fail('Unknown action');
}

/** An audience member's vote. Audience votes add a small bonus (Quip Clash) or are shown only (Fake Out). */
export function audienceAct(s: GameState, who: string, a: Action): ActResult {
  const ph = s.phase;
  if (a?.t === 'vote' && ph.k === 'vote' && validSide(s.matchups[ph.idx], a.side)) { s.matchups[ph.idx].aud[who] = a.side; return { ok: true }; }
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
      // In a big group the house fakes can run out; that bot just sits this one out.
      s.fake.lies[seat] = s.fake.fact.lies.find(l => !used.has(loose(l))) ?? (big(s) ? null : 'a mystery');
    } else if (ph.k === 'write' && s.final && !s.final.ans[seat]) {
      s.final.ans[seat] = pickOne(s, s.final.prompt.safe);
    } else if (ph.k === 'write' && !s.final && !s.fake) {
      for (const [mi, side] of s.assign[seat]) if (!s.matchups[mi].ans[side]) s.matchups[mi].ans[side] = safeFor(s, s.matchups[mi]);
    } else if (ph.k === 'vote') {
      const m = s.matchups[ph.idx];
      if (!m.seats.includes(seat)) m.votes[seat] = Math.floor(rand(s) * m.seats.length);
    } else if (ph.k === 'finalVote' && s.final) {
      const others = s.final.order.filter(o => o !== seat && s.final!.ans[o]);
      s.final.picks[seat] = shuffle(s, others).slice(0, Math.min(3, others.length));
    } else if (ph.k === 'pick' && s.fake) {
      const ok = s.fake.options.map((o, i) => ({ o, i })).filter(x => !x.o.by.includes(seat) && (!s.fake!.shown || s.fake!.shown[seat].includes(x.i)));
      const truth = ok.find(x => x.o.truth);
      s.fake.picks[seat] = truth && rand(s) < 0.4 ? truth.i : pickOne(s, ok).i;
    } else if (ph.k === 'clue' && s.odd && !s.odd.clues[seat][s.odd.clueN]) {
      const o = s.odd;
      const list = o.odds.includes(seat) ? (o.flip ? o.pair.ca : o.pair.cb) : (o.flip ? o.pair.cb : o.pair.ca);
      const usedNow = new Set(o.clues.flat().filter(Boolean).map(x => loose(x!)));
      o.clues[seat][o.clueN] = list.find(x => !usedNow.has(loose(x))) ?? pickOne(s, list);
    } else if (ph.k === 'oddVote' && s.odd) {
      const o = s.odd;
      const others = shuffle(s, s.players.map((_, i) => i).filter(i => i !== seat));
      const guess = o.odds.filter(x => x !== seat && !o.odds.includes(seat) && rand(s) < 0.45);
      o.votes[seat] = [...new Set([...guess, ...others])].slice(0, o.odds.length);
    } else if (ph.k === 'steal' && s.odd?.caught.includes(seat)) {
      s.odd.steals[seat] = rand(s) < 0.5 ? oddWords(s.odd).main : (s.odd.flip ? s.odd.pair.b : s.odd.pair.a) + '?';
    } else if (ph.k === 'poll' && s.poll) {
      s.poll.yes[seat] = rand(s) < 0.5;
      s.poll.guess[seat] = Math.floor(rand(s) * (s.players.length + 1));
    } else if (ph.k === 'buzz' && s.buzz && s.buzz.picks[seat] == null) {
      // Bots get it right about 60% of the time, 4 to 16 seconds in (a pretend time, so they never hold the table up).
      const b = s.buzz;
      b.picks[seat] = rand(s) < 0.6 ? b.right : Math.floor(rand(s) * b.choices.length);
      b.ms[seat] = Math.round(4000 + rand(s) * 12000);
    } else if (ph.k === 'title' && s.doodle && s.doodle.order[s.doodle.idx] !== seat && !s.doodle.fakes[seat]) {
      const d = s.doodle;
      const used = new Set(d.fakes.filter(Boolean).map(l => loose(l!)));
      d.fakes[seat] = d.prompts[d.order[d.idx]]!.lies.find(l => !used.has(loose(l))) ?? 'A mystery doodle';
    } else if (ph.k === 'gallery' && s.doodle) {
      s.doodle.favs[seat] = shuffle(s, [...s.doodle.gallery]).slice(0, 3);
    } else if (ph.k === 'titlePick' && s.doodle && s.doodle.order[s.doodle.idx] !== seat) {
      const d = s.doodle;
      const ok = d.options.map((o, i) => ({ o, i })).filter(x => !x.o.by.includes(seat) && (!d.shown || d.shown[seat].includes(x.i)));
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
    else if (ph.k === 'oddVote' && s.odd) done = s.odd.votes[seat].length === s.odd.odds.length;
    else if (ph.k === 'steal' && s.odd) done = !s.odd.caught.includes(seat) || s.odd.steals[seat] != null;
    else if (ph.k === 'poll' && s.poll) done = s.poll.yes[seat] != null && s.poll.guess[seat] != null;
    else if (ph.k === 'buzz' && s.buzz) done = s.buzz.picks[seat] != null;
    else if (ph.k === 'cwClue' && s.codeword) done = s.codeword.givers[s.codeword.turn] !== seat;
    else if (ph.k === 'draw' && s.doodle) done = !!s.doodle.drawings[seat];
    else if (ph.k === 'title' && s.doodle) done = s.doodle.order[s.doodle.idx] === seat || !!s.doodle.fakes[seat];
    else if (ph.k === 'titlePick' && s.doodle) done = s.doodle.order[s.doodle.idx] === seat || s.doodle.picks[seat] != null || s.doodle.options.every(o => o.by.includes(seat));
    else if (ph.k === 'gallery' && s.doodle) done = s.doodle.favs[seat].length > 0 || s.doodle.gallery.every(x => x === seat);
    if (!done) out.push(seat);
  });
  return out;
}
/** Seats (people) the current phase still waits for. */
export const pending = waitingOn;
const INPUT = new Set<Phase['k']>(['write', 'vote', 'finalVote', 'pick', 'clue', 'oddVote', 'steal', 'poll', 'draw', 'title', 'titlePick', 'gallery', 'act', 'buzz']);
const inputPhase = (k: Phase['k']) => INPUT.has(k);

/**
 * Move the show on when the phase's time is up, or early when everyone has answered.
 * `connected(seat)`: a person who dropped doesn't hold up the table. Returns true when the phase changed.
 */
export function tick(s: GameState, now: number, connected: (seat: number) => boolean = () => true): boolean {
  const ph = s.phase;
  if (ph.k === 'over') return false;
  s.here = s.players.map((_, i) => connected(i));
  let changed = false;
  if (ph.k === 'act' && s.charades) {
    const c = s.charades;
    c.botAt.forEach((at, seat) => { if (at != null && now >= at) { c.botAt[seat] = null; charadeGot(s, seat, now); changed = true; } });
  }
  if (s.piggy && (ph.k === 'pgBank' || ph.k === 'pgRoll')) {
    const g = s.piggy;
    // Anyone whose bank is due (or whose window is closing) banks first. The last one out ends the round.
    for (let seat = 0; seat < g.botAt.length; seat++) {
      const at = g.botAt[seat];
      if (at == null || (now < at && now < ph.until)) continue;
      g.botAt[seat] = null;
      if (g.st[seat] === 'in' && (s.players[seat].bot || !s.here[seat])) { bankPot(s, seat, now); changed = true; }
      if (s.phase !== ph) return true;
    }
    // Nobody waits for a roller who dropped.
    if (ph.k === 'pgRoll' && !s.here[g.roller!]) { throwDice(s, now); return true; }
  }
  if (s.codeword && (ph.k === 'cwClue' || ph.k === 'cwGuess') && s.codeword.botAt && now >= s.codeword.botAt) {
    s.codeword.botAt = 0;
    codewordBot(s, now);
    return true;
  }
  if (s.codeword && ph.k === 'cwClue' && !connected(s.codeword.givers[s.codeword.turn]) && now < ph.until) {
    // The clue-giver dropped: a bot-style clue keeps the game going.
    codewordBot(s, now, true);
    return true;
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
      if (s.codeword) { startClue(s, now); break; }
      if (s.buzz) { startBuzz(s, now); break; }
      if (s.piggy) { startPig(s, now); break; }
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
      o.votes.forEach(v => v.forEach(x => count[x]++));
      // The most-voted seats are out, as many as there are odd ones. A tie for the last place saves everyone in it.
      const ranked = count.map((c, i) => ({ c, i })).filter(x => x.c > 0).sort((x, y) => y.c - x.c);
      const k = o.odds.length, next = ranked[k]?.c ?? 0;
      o.accused = ranked.slice(0, k).filter(x => x.c > next).map(x => x.i);
      o.caught = o.accused.filter(x => o.odds.includes(x));
      if (o.caught.length) s.phase = { k: 'steal', until: now + dur(s, 'steal') };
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
      if (big(s)) d.gallery = d.order.splice(BIG_DRAWINGS).sort((x, y) => x - y);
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
      else if (d.gallery.length) { d.points = s.players.map(() => 0); s.phase = { k: 'gallery', until: now + dur(s, 'gallery') }; }
      else s.phase = { k: 'scores', until: now + dur(s, 'scores') };
      break;
    }
    case 'gallery':
      scoreGallery(s, seg.mult);
      s.phase = { k: 'galleryReveal', until: now + dur(s, 'galleryReveal') };
      break;
    case 'act': {
      const c = s.charades!;
      const actor = c.order[c.idx];
      if (c.team) scoreCrew(s, actor);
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
    case 'cwClue':
      // Time ran out on the clue: the turn passes.
      if (!s.players[s.codeword!.givers[s.codeword!.turn]].bot) s.stats[s.codeword!.givers[s.codeword!.turn]].timedOut++;
      endTurn(s, now);
      break;
    case 'cwGuess': {
      // Big groups: when time is up on a word, the crew's favourite stands. No votes ends the turn.
      const lead = big(s) ? crewLead(s) : -1;
      if (lead >= 0) flipForCrew(s, lead, now);
      else endTurn(s, now);
      break;
    }
    case 'cwEnd':
      s.phase = { k: 'scores', until: now + dur(s, 'scores') };
      break;
    case 'buzz':
      scoreBuzz(s, seg.mult);
      s.phase = { k: 'buzzReveal', until: now + dur(s, 'buzzReveal') };
      break;
    case 'buzzReveal':
      // Straight on to the next question, with a score card halfway and at the end.
      if (s.si + 1 < s.plan.length && seg.round !== BUZZ_QUESTIONS / 2) { s.si++; enterSegment(s, now); return; }
      s.phase = { k: 'scores', until: now + dur(s, 'scores') };
      break;
    case 'pgBank':
      openRoll(s, now);
      break;
    case 'pgRoll': {
      const g = s.piggy!, seat = g.roller!;
      if (!s.players[seat].bot) { g.idle[seat] = true; s.stats[seat].timedOut++; }
      throwDice(s, now);
      break;
    }
    case 'pgDice':
      landDice(s, now);
      break;
    case 'pgEnd':
      s.phase = { k: 'scores', until: now + dur(s, 'pgScores') };
      break;
    case 'pollReveal':
      // Family Poll moves straight to the next question, with a score card after question 3 and at the end.
      if (s.si + 1 < s.plan.length && seg.round !== 3) { s.si++; enterSegment(s, now); return; }
      s.phase = { k: 'scores', until: now + dur(s, 'scores') };
      break;
    case 'oddReveal':
    case 'finalReveal':
    case 'fakeReveal':
    case 'galleryReveal':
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
  if (!['intro', 'reveal', 'finalReveal', 'fakeReveal', 'scores', 'oddReveal', 'pollReveal', 'titleReveal', 'galleryReveal', 'actReveal', 'cwEnd', 'buzzReveal', 'pgEnd'].includes(s.phase.k)) return false;
  advance(s, now);
  return true;
}

/* ------------------------------------------------------------------ filling gaps and scoring */
/** A safe answer nobody else in this matchup has, if the prompt has one left. */
function safeFor(s: GameState, m: Matchup): string {
  const free = m.prompt.safe.filter(x => !m.ans.includes(x));
  return pickOne(s, free.length ? free : m.prompt.safe);
}
function fillQuip(s: GameState) {
  for (const m of s.matchups) for (let side = 0; side < m.seats.length; side++) {
    if (!m.ans[side]) { m.ans[side] = safeFor(s, m); m.auto[side] = true; if (!s.players[m.seats[side]].bot) s.stats[m.seats[side]].timedOut++; }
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
  const want = Math.max(4, big(s) ? BIG_FAKES + 1 : s.players.length + 1);
  for (const h of f.fact.lies) {
    if (opts.length >= want) break;
    if (!opts.some(o => loose(o.text) === loose(h))) opts.push({ text: h, truth: false, by: [], house: true });
  }
  f.options = shuffle(s, opts);
  f.shown = big(s) ? dealOptions(s, f.options) : null;
}
/** Big groups: each phone gets the truth and a few fakes, dealt so every fake lands on about the same number of phones. */
function dealOptions(s: GameState, options: FakeOption[]): number[][] {
  const truth = options.findIndex(o => o.truth);
  const dealt = options.map(() => 0);
  const out: number[][] = s.players.map(() => []);
  for (const seat of shuffle(s, s.players.map((_, i) => i))) {
    const fakes = shuffle(s, options.map((_, i) => i).filter(i => i !== truth && !options[i].by.includes(seat)));
    const mine = fakes.sort((a, b) => dealt[a] - dealt[b]).slice(0, BIG_FAKES);
    mine.forEach(i => dealt[i]++);
    out[seat] = shuffle(s, [truth, ...mine]);
  }
  return out;
}

const award = (s: GameState, seat: number, pts: number) => { s.scores[seat] += pts; s.stats[seat].points += pts; };

/** Quip Clash: the pot (1000, or 2000 between the three or four answers of a big group) is split by share of player votes (90%) and audience votes (10%). Timed-out or filtered answers score nothing. */
function scoreMatchup(s: GameState, idx: number, mult: number) {
  const m = s.matchups[idx];
  const pot = (m.seats.length > 2 ? 2000 : 1000) * mult;
  const v = m.seats.map(() => 0); m.votes.forEach(x => { if (x != null) v[x]++; });
  const a = m.seats.map(() => 0); Object.values(m.aud).forEach(x => a[x]++);
  const V = v.reduce((x, y) => x + y, 0), A = a.reduce((x, y) => x + y, 0);
  for (let side = 0; side < m.seats.length; side++) {
    const ps = V ? v[side] / V : 0, as = A ? a[side] / A : 0;
    const share = V && A ? 0.9 * ps + 0.1 * as : V ? ps : A ? as : 1 / m.seats.length;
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
/**
 * Odd One Out: catch the odd one and each voter for them gets 400 (300 each with two odd ones, 200 each with three);
 * a caught odd one can steal 600 by naming the table's word; an escape is worth 1000.
 */
function scoreOdd(s: GameState, mult: number) {
  const o = s.odd!;
  const each = [400, 300, 200][o.odds.length - 1] ?? 200;
  const word = loose(oddWords(o).main).replace(/s$/, '');
  for (const odd of o.odds) {
    if (!o.caught.includes(odd)) { o.points[odd] += 1000 * mult; s.stats[odd].escapes++; continue; }
    o.votes.forEach((v, seat) => { if (v.includes(odd)) { o.points[seat] += each * mult; s.stats[seat].caught++; } });
    if (o.steals[odd] != null && loose(o.steals[odd]).replace(/s$/, '') === word) { o.stole.push(odd); o.points[odd] += 600 * mult; s.stats[odd].steals++; }
  }
  o.points.forEach((pts, seat) => award(s, seat, pts));
}
/** Family Poll points for a guess that is `off` by some: 1000, 500, 100, or in a big group fading out over a quarter of the table. */
export function pollPoints(off: number, people: number): number {
  if (!isBig(people)) return [1000, 500, 100][off] ?? 0;
  const span = Math.ceil(people / 4);
  return off === 0 ? 1000 : Math.max(0, Math.round((900 * (1 - off / span)) / 10) * 10);
}
/** Family Poll: closest guesses score most. Only answers that came in count. */
function scorePoll(s: GameState, mult: number) {
  const q = s.poll!;
  q.yes.forEach((y, seat) => { if (y == null && !s.players[seat].bot) s.stats[seat].timedOut++; });
  q.count = q.yes.filter(y => y === true).length;
  q.total = q.yes.filter(y => y != null).length;
  q.guess.forEach((g, seat) => {
    if (g == null) return;
    const off = Math.abs(g - q.count);
    const pts = pollPoints(off, s.players.length) * mult;
    if (off === 0) s.stats[seat].exact++;
    q.points[seat] = pts;
    award(s, seat, pts);
  });
}
function startTitle(s: GameState, now: number) {
  const d = s.doodle!;
  d.fakes = s.players.map(() => null); d.options = []; d.picks = s.players.map(() => null); d.aud = {}; d.points = s.players.map(() => 0); d.shown = null;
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
    if (opts.length >= (big(s) ? BIG_FAKES + 1 : 4)) break;
    if (!opts.some(o => loose(o.text) === loose(h))) opts.push({ text: h, truth: false, by: [], house: true });
  }
  d.options = shuffle(s, opts);
  d.shown = big(s) ? dealOptions(s, d.options) : null;
}
/** Doodle Dupe: 500 for finding the real title and 250 to the artist for each finder (big groups: up to 1000, by the share who found it); 250 per person your fake title fooled. */
function scoreTitles(s: GameState, mult: number) {
  const d = s.doodle!;
  const artist = d.order[d.idx];
  d.picks.forEach((p, seat) => {
    if (p == null) return;
    const o = d.options[p];
    if (o.truth) { d.points[seat] += 500 * mult; s.stats[seat].truths++; if (!big(s)) d.points[artist] += 250 * mult; s.stats[artist].artFound++; }
    else for (const author of o.by) { d.points[author] += 250 * mult; s.stats[author].fooled++; }
  });
  // With 20 people, 250 a finder would bury everyone whose drawing wasn't one of the six.
  const picked = d.picks.filter(p => p != null).length;
  if (big(s) && picked) d.points[artist] += Math.round((1000 * d.picks.filter(p => p != null && d.options[p].truth).length) / picked / 10) * 10 * mult;
  d.points.forEach((pts, seat) => award(s, seat, pts));
}
/** Doodle Dupe gallery (big groups): each favourite is worth 100. */
function scoreGallery(s: GameState, mult: number) {
  const d = s.doodle!;
  d.favs.forEach(f => f.forEach(t => { d.points[t] += 100 * mult; }));
  d.points.forEach((pts, seat) => award(s, seat, pts));
}
function startAct(s: GameState, now: number) {
  const c = s.charades!;
  const actor = c.order[c.idx];
  const len = dur(s, 'act');
  c.startedAt = now; c.got = []; c.tries = s.players.map(() => []); c.actorPts = 0; c.crewPts = 0;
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
  if (!c.team) c.actorPts += 200;
  award(s, seat, pts);
  s.stats[seat].got++;
  s.stats[c.order[c.idx]].acted++;
}

/** Charades in crews: the actor earns up to 1000 by the share of the room that got it, their crewmates up to 500 by the share of the crew. */
function scoreCrew(s: GameState, actor: number) {
  const c = s.charades!, team = c.team!;
  const share = (seats: number[]) => (seats.length ? seats.filter(x => c.got.some(g => g.seat === x)).length / seats.length : 0);
  const others = s.players.map((_, i) => i).filter(i => i !== actor);
  const crew = others.filter(i => team[i] === team[actor]);
  c.actorPts = Math.round(100 * share(others)) * 10;
  c.crewPts = Math.round(50 * share(crew)) * 10;
  crew.forEach(seat => award(s, seat, c.crewPts));
}

/* ------------------------------------------------------------------ Codeword Crew */
const CW_MAX_TURNS = 16;
function newCodeword(s: GameState): CodewordState {
  // Teams: alternate seats in a shuffled order, so each team gets people and bots evenly.
  const order = shuffle(s, s.players.map((_, i) => i));
  const team: (0 | 1)[] = s.players.map(() => 0);
  order.forEach((seat, k) => { team[seat] = (k % 2) as 0 | 1; });
  // Clue-giver: a person on each team if there is one (bots give simple clues).
  const giver = (t: 0 | 1) => order.find(i => team[i] === t && !s.players[i].bot) ?? order.find(i => team[i] === t)!;
  const words = shuffle(s, [...CODEWORDS]).slice(0, 25);
  const first: 0 | 1 = rand(s) < 0.5 ? 0 : 1;
  const owners: (0 | 1 | 2 | 3)[] = [...Array(9).fill(first), ...Array(8).fill(1 - first), ...Array(7).fill(2), 3];
  shuffle(s, owners);
  return {
    team, givers: [giver(0), giver(1)], grid: words.map((w, i) => ({ w: w.w, h: w.h, owner: owners[i], up: false, by: null })),
    turn: first, turns: 0, clue: null, left: 0, log: [], botAt: 0, winner: null, reason: null, taps: s.players.map(() => null),
  };
}
const teamHumans = (s: GameState, t: 0 | 1, guessersOnly: boolean) => s.players.filter((p, i) => !p.bot && s.codeword!.team[i] === t && (!guessersOnly || s.codeword!.givers[t] !== i)).length;
function startClue(s: GameState, now: number) {
  const c = s.codeword!;
  c.clue = null; c.left = 0;
  c.botAt = s.players[c.givers[c.turn]].bot ? now + 2500 : 0;
  s.phase = { k: 'cwClue', until: now + dur(s, 'cwClue') };
}
function giveClue(s: GameState, text: string, n: number, now: number) {
  const c = s.codeword!;
  c.clue = { text, n }; c.left = n + 1; c.taps = s.players.map(() => null);
  c.log.push({ team: c.turn, text, n, got: 0 });
  // Bots guess for a team with no people guessing.
  c.botAt = teamHumans(s, c.turn, true) ? 0 : now + 3000;
  s.phase = { k: 'cwGuess', until: now + dur(s, 'cwGuess') };
}
/** The people guessing for the crew whose turn it is, not counting anyone who dropped. */
const guessers = (s: GameState) => s.players.map((_, i) => i).filter(i => !s.players[i].bot && s.here[i] && s.codeword!.team[i] === s.codeword!.turn && s.codeword!.givers[s.codeword!.turn] !== i);
export const crewNeeds = (s: GameState) => Math.floor(guessers(s).length / 2) + 1;
function crewTap(s: GameState, seat: number, card: number, now: number) {
  const c = s.codeword!;
  c.taps[seat] = c.taps[seat] === card ? null : card;
  if (c.taps.filter(t => t === card).length < crewNeeds(s)) return;
  if (card < 0) endTurn(s, now);
  else flipForCrew(s, card, now);
}
/** The word most of the crew wants, -1 if they want to stop or haven't voted. */
function crewLead(s: GameState): number {
  const count = new Map<number, number>();
  s.codeword!.taps.forEach(t => { if (t != null) count.set(t, (count.get(t) ?? 0) + 1); });
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
}
function flipForCrew(s: GameState, card: number, now: number) {
  const c = s.codeword!;
  const by = c.taps.map((t, i) => (t === card ? i : -1)).filter(i => i >= 0);
  c.taps = s.players.map(() => null);
  tapCard(s, card, by, now);
  if (s.phase.k === 'cwGuess') s.phase = { k: 'cwGuess', until: now + dur(s, 'cwGuess') };
}
function tapCard(s: GameState, i: number, seats: number[], now: number) {
  const c = s.codeword!;
  const card = c.grid[i];
  card.up = true; card.by = seats.length === 1 ? seats[0] : null;
  const mult = segment(s).mult;
  if (card.owner === c.turn) {
    c.log[c.log.length - 1].got++;
    seats.forEach(seat => s.stats[seat].found++);
    s.players.forEach((_, p) => { if (c.team[p] === c.turn) award(s, p, 100 * mult); });
    if (c.grid.every(g => g.owner !== c.turn || g.up)) return winCodeword(s, c.turn, 'all', now);
    c.left--;
    if (c.left <= 0) return endTurn(s, now);
    if (c.botAt) c.botAt = now + 2500;
    return;
  }
  if (card.owner === 3) return winCodeword(s, (1 - c.turn) as 0 | 1, 'trap', now);
  if (card.owner !== 2) {
    // The other team's word: it counts for them.
    s.players.forEach((_, p) => { if (c.team[p] === card.owner) award(s, p, 100 * mult); });
    if (c.grid.every(g => g.owner !== card.owner || g.up)) return winCodeword(s, card.owner as 0 | 1, 'all', now);
  }
  endTurn(s, now);
}
function endTurn(s: GameState, now: number) {
  const c = s.codeword!;
  c.turns++;
  if (c.turns >= CW_MAX_TURNS) {
    // Out of turns: the team with fewer words left wins (the starting team on a tie, since it had one more to find).
    const left = (t: number) => c.grid.filter(g => g.owner === t && !g.up).length;
    const start = c.grid.filter(g => g.owner === 0).length === 9 ? 0 : 1;
    return winCodeword(s, left(0) < left(1) ? 0 : left(1) < left(0) ? 1 : (1 - start) as 0 | 1, 'time', now);
  }
  c.turn = (1 - c.turn) as 0 | 1;
  startClue(s, now);
}
function winCodeword(s: GameState, team: 0 | 1, reason: 'all' | 'trap' | 'time', now: number) {
  const c = s.codeword!;
  c.winner = team; c.reason = reason; c.botAt = 0; c.clue = null;
  const mult = segment(s).mult;
  s.players.forEach((_, p) => { if (c.team[p] === team) { award(s, p, 1000 * mult); s.stats[p].teamWins++; } });
  s.phase = { k: 'cwEnd', until: now + dur(s, 'cwEnd') };
}
/** A bot (or a dropped clue-giver's stand-in) gives a one-word clue from the pack's hint, or makes one guess. */
function codewordBot(s: GameState, now: number, forGiver = false) {
  const c = s.codeword!;
  const ph = s.phase.k;
  const onBoard = (t: string) => c.grid.some(g => !g.up && loose(g.w) === loose(t));
  if (ph === 'cwClue' || forGiver) {
    const mine = shuffle(s, c.grid.filter(g => g.owner === c.turn && !g.up));
    const pick = mine.find(g => !onBoard(g.h)) ?? mine[0];
    const fits = mine.filter(g => g.h === pick.h).length;
    giveClue(s, onBoard(pick.h) ? 'Hmm' : pick.h, Math.max(1, Math.min(4, fits)), now);
    return;
  }
  if (ph !== 'cwGuess' || !c.clue) return;
  const down = c.grid.map((g, i) => ({ g, i })).filter(x => !x.g.up);
  const match = down.filter(x => loose(x.g.h) === loose(c.clue!.text));
  const guesser = s.players.findIndex((_, i) => c.team[i] === c.turn && c.givers[c.turn] !== i) ;
  const who = guesser >= 0 ? guesser : c.givers[c.turn];
  // Bots trust a matching hint; with no match they take one careful guess and stop.
  if (match.length) tapCard(s, pickOne(s, match).i, [who], now);
  else if (c.log[c.log.length - 1].got === 0 && rand(s) < 0.7) tapCard(s, pickOne(s, down).i, [who], now);
  else endTurn(s, now);
}

/* ------------------------------------------------------------------ Buzz Off! */
function startBuzz(s: GameState, now: number) {
  s.buzz!.startedAt = now;
  s.phase = { k: 'buzz', until: now + dur(s, 'buzz') };
}
/** Buzz Off!: a right answer earns 300 plus up to 700 for speed; the fastest right answer gets 250 more. */
function scoreBuzz(s: GameState, mult: number) {
  const b = s.buzz!;
  const len = dur(s, 'buzz');
  let best: number | null = null;
  b.picks.forEach((p, seat) => {
    if (p == null) { if (!s.players[seat].bot) s.stats[seat].timedOut++; return; }
    if (p !== b.right) return;
    const ms = b.ms[seat] ?? len;
    b.points[seat] = Math.round((300 + 700 * Math.max(0, 1 - ms / len)) / 10) * 10 * mult;
    s.stats[seat].right++;
    if (best == null || ms < (b.ms[best] ?? len)) best = seat;
  });
  if (best != null) { b.first = best; b.points[best] += 250 * mult; s.stats[best].firsts++; }
  b.points.forEach((pts, seat) => award(s, seat, pts));
}

/* ------------------------------------------------------------------ Piggy Panic */
/** The first rolls of a round are safe: a 7 is worth 70 and doubles don't double. */
export const SAFE_ROLLS = 3;
/** How long the dice take to land on the stage. Relaxed timers don't slow them down. */
export const DICE_MS = 2100;
/** The whole rule book: what a roll does to the pot. rollN counts from 1. */
export function addRoll(pot: number, rollN: number, a: number, b: number): { pot: number; kind: RollKind } {
  if (a + b === 7) return rollN <= SAFE_ROLLS ? { pot: pot + 70, kind: 'safe7' } : { pot: 0, kind: 'smash' };
  if (a === b && rollN > SAFE_ROLLS) return { pot: pot * 2, kind: 'double' };
  return { pot: pot + a + b, kind: 'add' };
}
function newPig(s: GameState) {
  const was = s.piggy;
  s.piggy = {
    pot: 0, rollN: 0, roller: null, dice: null, end: null, lost: 0, hist: [],
    // The dice carry on around the table from pig to pig. The first roller is drawn at random.
    last: was ? was.last : Math.floor(rand(s) * s.players.length),
    st: s.players.map(() => 'in'), got: s.players.map(() => 0), botAt: s.players.map(() => null),
    goal: s.players.map(() => 70 + rand(s) * 450), idle: was ? was.idle : s.players.map(() => false),
  };
  s.piggy.roller = nextRoller(s);
}
function nextRoller(s: GameState): number | null {
  const g = s.piggy!, n = s.players.length;
  for (let k = 1; k <= n; k++) if (g.st[(g.last + k) % n] === 'in') return (g.last + k) % n;
  return null;
}
function startPig(s: GameState, now: number) { s.phase = { k: 'pgBank', until: now + dur(s, 'pgStart') }; }
function openRoll(s: GameState, now: number) {
  const g = s.piggy!, seat = g.roller!;
  const ms = s.players[seat].bot ? 900 : dur(s, g.idle[seat] ? 'pgIdle' : 'pgRoll');
  s.phase = { k: 'pgRoll', until: now + ms };
}
function throwDice(s: GameState, now: number) {
  const g = s.piggy!;
  g.botAt = s.players.map(() => null);
  g.dice = [1 + Math.floor(rand(s) * 6), 1 + Math.floor(rand(s) * 6)];
  s.phase = { k: 'pgDice', until: now + DICE_MS };
}
function landDice(s: GameState, now: number) {
  const g = s.piggy!, seat = g.roller!, [a, b] = g.dice!;
  const r = addRoll(g.pot, ++g.rollN, a, b);
  g.last = seat;
  g.hist.push({ kind: r.kind, sum: a + b });
  if (r.kind === 'smash') {
    g.lost = g.pot; g.end = 'smash';
    s.stats[seat].sevens++;
    g.st.forEach((x, i) => { if (x === 'in') { g.st[i] = 'lost'; s.stats[i].busts++; } });
    s.phase = { k: 'pgEnd', until: now + dur(s, 'pgEnd') };
    return;
  }
  s.stats[seat].fed += r.pot - g.pot;
  g.pot = r.pot;
  g.roller = nextRoller(s);
  const ms = dur(s, g.rollN >= SAFE_ROLLS ? 'pgBank' : 'pgSafe');
  s.phase = { k: 'pgBank', until: now + ms };
  // Bots pick a moment in the window to bank. Someone who dropped plays the same way until they're back.
  if (g.rollN >= SAFE_ROLLS) s.players.forEach((p, i) => {
    if (g.st[i] !== 'in' || (!p.bot && s.here[i])) return;
    if (g.pot >= g.goal[i] ? rand(s) < 0.6 : g.pot > 60 && rand(s) < 0.05) g.botAt[i] = now + ms * (0.15 + rand(s) * 0.75);
  });
}
function bankPot(s: GameState, seat: number, now: number) {
  const g = s.piggy!, st = s.stats[seat];
  g.st[seat] = 'bank'; g.got[seat] = g.pot;
  award(s, seat, g.pot);
  st.banks++; st.bestBank = Math.max(st.bestBank, g.pot);
  if (g.roller !== seat) return;
  // The roller got out: the dice go to the next person still in. With nobody left, the pig is safe.
  g.roller = nextRoller(s);
  if (g.roller == null) { g.end = 'safe'; s.phase = { k: 'pgEnd', until: now + dur(s, 'pgEnd') * 0.7 }; }
  else if (s.phase.k === 'pgRoll') openRoll(s, now);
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
  matchup?: { n: number; of: number; prompt: string; answers: string[]; canVote: boolean; vote: number | null; reveal?: { seats: number[]; votes: number[][]; aud: number[]; points: number[]; sweep: number | null; auto: boolean[] } };
  final?: { prompt: string; answers: { key: number; text: string; mine: boolean }[]; picks: number[]; reveal?: { key: number; seat: number; text: string; picks: number; aud: number; points: number; auto: boolean }[] };
  /** options carry the key to send back. `dealt`: big group, so every phone has its own six and the stage shows none. */
  fake?: { fact: string; options: { key: number; text: string; mine: boolean }[]; dealt: boolean; pick: number | null; more?: number; reveal?: { text: string; truth: boolean; house: boolean; by: number[]; pickers: number[]; aud: number }[]; points?: number[] };
  odd?: {
    cat: string; word: string | null; clueN: number; clues: (string | null)[][]; myClue: string | null; myVotes: number[]; count: number; amOdd?: boolean; mySteal?: string | null;
    reveal?: { votes: number[][]; accused: number[]; odds: number[]; main: string; oddWord: string; caught: number[]; steals: Record<number, string>; stole: number[]; points: number[] };
  };
  poll?: { question: string; yes: boolean | null; guess: number | null; n: number; reveal?: { count: number; total: number; guesses: (number | null)[]; points: number[] } };
  doodle?: {
    prompt: string | null; drawn: boolean; drawing: Stroke[] | null; shape: number; artist: number | null; n: number; of: number;
    myFake: string | null; options: { key: number; text: string; mine: boolean }[]; dealt: boolean; pick: number | null; more?: number;
    reveal?: { text: string; truth: boolean; house: boolean; by: number[]; pickers: number[]; aud: number }[]; points?: number[];
    /** Gallery vote: whose drawings are up. The drawings come once in a `gallery` message, since there can be 14 of them. */
    gallery?: { seats: number[]; favs: number[]; votes?: number[] };
  };
  charades?: {
    actor: number; n: number; of: number; cat: string; words: number; word: string | null; skips: number;
    got: { seat: number; ms: number; pts: number }[]; tries: string[]; iGot: boolean; team: (0 | 1)[] | null; reveal?: { word: string; actorPts: number; crewPts: number };
  };
  codeword?: {
    team: (0 | 1)[]; givers: [number, number]; turn: 0 | 1; myTeam: 0 | 1 | null; amGiver: boolean;
    /** owner is only shown to clue-givers, for turned-over cards, and at the end. */
    grid: { w: string; owner: 0 | 1 | 2 | 3 | null; up: boolean; by: number | null }[];
    clue: { text: string; n: number } | null; left: number; log: { team: 0 | 1; text: string; n: number; got: number }[];
    found: [number, number]; need: [number, number];
    /** Big groups: votes for each word and for ending the turn, how many it takes, and your own (-1 = end the turn). */
    crew: { votes: number[]; pass: number; needs: number; mine: number | null } | null; winner: 0 | 1 | null; reason: 'all' | 'trap' | 'time' | null;
  };
  buzz?: { q: string; choices: string[]; n: number; of: number; pick: number | null; answered: number; reveal?: { right: number; picks: (number | null)[]; ms: (number | null)[]; first: number | null; points: number[] } };
  /** While the dice roll, `dice` is already the new roll but pot, st and hist are still the old ones. */
  piggy?: { pot: number; rollN: number; roller: number | null; last: number; dice: [number, number] | null; st: ('in' | 'bank' | 'lost')[]; got: number[]; hist: { kind: RollKind; sum: number }[]; end: 'smash' | 'safe' | null; lost: number };
  standings?: Standing[];
  stats?: Stat[];
}

type Shown = { text: string; truth: boolean; house: boolean; by: number[]; pickers: number[]; aud: number };
/** Big groups: the reveal shows the truth and the fakes that fooled the most people, not all twenty. */
const topFakes = (all: Shown[]) => [...all.filter(o => o.truth), ...all.filter(o => !o.truth && o.pickers.length).sort((a, b) => b.pickers.length - a.pickers.length).slice(0, 5)];
/** The answers this person picks from: all of them, or their own handful in a big group. */
function optionsFor(options: FakeOption[], shown: number[][] | null, seat: number | null, audId?: string) {
  let keys = options.map((_, i) => i);
  if (shown) {
    let h = 0; for (const ch of audId ?? '') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    keys = seat != null ? shown[seat] : audId ? shown[h % shown.length] : [];
  }
  return keys.map(key => ({ key, text: options[key].text, mine: seat != null && options[key].by.includes(seat) }));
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
  if (ph.k === 'write' && s.fake) v.fake = { fact: s.fake.fact.text, options: [], dealt: big(s), pick: null };
  if (ph.k === 'write' && s.final) v.final = { prompt: s.final.prompt.text, answers: [], picks: [] };
  if (ph.k === 'vote' || ph.k === 'reveal') {
    const m = s.matchups[ph.idx];
    v.matchup = {
      n: ph.idx + 1, of: s.matchups.length, prompt: m.prompt.text, answers: [...m.ans],
      canVote: ph.k === 'vote' && (seat == null ? !!audId : !m.seats.includes(seat)),
      vote: seat != null ? m.votes[seat] : audId ? m.aud[audId] ?? null : null,
    };
    if (ph.k === 'reveal') {
      const votes: number[][] = m.seats.map(() => []); m.votes.forEach((x, i) => { if (x != null) votes[x].push(i); });
      const aud = m.seats.map(() => 0); Object.values(m.aud).forEach(x => aud[x]++);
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
      options: optionsFor(f.options, f.shown, seat, audId), dealt: !!f.shown,
      pick: seat != null ? f.picks[seat] : audId ? f.aud[audId] ?? null : null,
    };
    if (ph.k === 'fakeReveal') {
      const all = f.options.map((o, i) => ({ text: o.text, truth: o.truth, house: o.house, by: o.by, pickers: f.picks.map((p, seatI) => (p === i ? seatI : -1)).filter(x => x >= 0), aud: Object.values(f.aud).filter(x => x === i).length }));
      v.fake.reveal = f.shown ? topFakes(all) : all;
      v.fake.more = all.filter(o => o.pickers.length).length - v.fake.reveal.filter(o => o.pickers.length).length;
      v.fake.points = f.points;
    }
  }
  if (s.odd) {
    const o = s.odd;
    const shown = ph.k === 'clue' ? o.clueN : 2; // this round's clues stay hidden until the clue timer ends
    v.odd = {
      cat: o.pair.cat, word: seat != null ? oddWordOf(o, seat) : null, clueN: o.clueN,
      clues: o.clues.map((c, i) => c.map((x, k) => (k < shown || i === seat ? x : null))),
      myClue: seat != null ? o.clues[seat][o.clueN] : null, myVotes: seat != null ? o.votes[seat] : [], count: o.odds.length,
    };
    if (ph.k === 'steal') { v.odd.amOdd = seat != null && o.caught.includes(seat); v.odd.mySteal = seat != null ? o.steals[seat] ?? null : null; }
    if (ph.k === 'steal' || ph.k === 'oddReveal' || ph.k === 'scores') {
      const w = oddWords(o);
      v.odd.reveal = { votes: o.votes, accused: o.accused, odds: ph.k === 'steal' ? o.caught : o.odds, main: ph.k === 'steal' ? '' : w.main, oddWord: w.odd, caught: o.caught, steals: ph.k === 'steal' ? {} : o.steals, stole: o.stole, points: o.points };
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
      drawing: artist != null ? d.drawings[artist] : null, shape: artist != null ? d.shapes[artist] : SHAPE, artist, n: d.idx + 1, of: d.order.length,
      myFake: seat != null ? d.fakes[seat] : null,
      options: ph.k === 'titlePick' || ph.k === 'titleReveal' ? optionsFor(d.options, d.shown, seat, audId) : [], dealt: big(s),
      pick: seat != null ? d.picks[seat] : audId ? d.aud[audId] ?? null : null,
    };
    if (ph.k === 'titleReveal') {
      const all = d.options.map((o, i) => ({ text: o.text, truth: o.truth, house: o.house, by: o.by, pickers: d.picks.map((p, si) => (p === i ? si : -1)).filter(x => x >= 0), aud: Object.values(d.aud).filter(x => x === i).length }));
      v.doodle.reveal = d.shown ? topFakes(all) : all;
      v.doodle.more = all.filter(o => o.pickers.length).length - v.doodle.reveal.filter(o => o.pickers.length).length;
      v.doodle.points = d.points;
    }
    if (ph.k === 'gallery' || ph.k === 'galleryReveal') {
      v.doodle.drawing = null; v.doodle.artist = null;
      v.doodle.gallery = { seats: d.gallery, favs: seat != null ? d.favs[seat] : [] };
      if (ph.k === 'galleryReveal') { v.doodle.gallery.votes = d.gallery.map(x => d.favs.filter(f => f.includes(x)).length); v.doodle.points = d.points; }
    }
  }
  if (s.charades && s.charades.order.length) {
    const c = s.charades;
    const actor = c.order[c.idx];
    const showWord = ph.k === 'actReveal' || ph.k === 'scores' || (seat === actor && ph.k === 'act');
    v.charades = {
      actor, n: c.idx + 1, of: c.order.length, cat: c.word.cat, words: c.word.word.split(' ').length, word: showWord ? c.word.word : null,
      skips: c.skips, got: c.got, tries: seat != null ? c.tries[seat] : [], iGot: seat != null && c.got.some(g => g.seat === seat), team: c.team,
    };
    if (ph.k === 'actReveal') v.charades.reveal = { word: c.word.word, actorPts: c.actorPts, crewPts: c.crewPts };
  }
  if (s.codeword) {
    const c = s.codeword;
    const amGiver = seat != null && c.givers.includes(seat);
    const showAll = amGiver || c.winner != null;
    const count = (t: number, up: boolean) => c.grid.filter(g => g.owner === t && (!up || g.up)).length;
    v.codeword = {
      team: c.team, givers: c.givers, turn: c.turn, myTeam: seat != null ? c.team[seat] : null, amGiver,
      grid: c.grid.map(g => ({ w: g.w, owner: showAll || g.up ? g.owner : null, up: g.up, by: g.by })),
      clue: c.clue, left: c.left, log: c.log.slice(-8), found: [count(0, true), count(1, true)], need: [count(0, false), count(1, false)],
      winner: c.winner, reason: c.reason,
      crew: big(s) ? { votes: c.grid.map((_, i) => c.taps.filter(t => t === i).length), pass: c.taps.filter(t => t === -1).length, needs: crewNeeds(s), mine: seat != null ? c.taps[seat] : null } : null,
    };
  }
  if (s.buzz) {
    const b = s.buzz;
    const seg = segment(s);
    v.buzz = { q: b.q.q, choices: b.choices, n: seg.round, of: BUZZ_QUESTIONS, pick: seat != null ? b.picks[seat] : null, answered: b.picks.filter(x => x != null).length };
    if (ph.k === 'buzzReveal' || ph.k === 'scores') v.buzz.reveal = { right: b.right, picks: b.picks, ms: b.ms, first: b.first, points: b.points };
  }
  if (s.piggy) {
    const { pot, rollN, roller, last, dice, st, got, hist, end, lost } = s.piggy;
    v.piggy = { pot, rollN, roller, last, dice, st, got, hist, end, lost };
  }
  if (ph.k === 'scores' || ph.k === 'over') v.standings = standings(s);
  if (ph.k === 'over') v.stats = s.stats;
  return v;
}
