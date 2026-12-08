import { describe, expect, it } from 'vitest';
import {
  FACTS, QUIPS, act, audienceAct, blocked, createGame, ladderFor, sanitizeSettings, skip, standings, tick, viewFor,
  type GameState, type Player,
} from '../src/index.js';

const people = (n: number, bots = 0): Player[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, bot: i >= n - bots, kid: false, color: '' }));
const settings = (o: object = {}) => sanitizeSettings({ mode: 'quip', level: 'family', ranked: true, ...o });

/** Advance until the phase is k (or the game ends). */
function runTo(s: GameState, k: string, t: { now: number }) {
  for (let i = 0; i < 200 && s.phase.k !== k && s.phase.k !== 'over'; i++) { t.now = Math.max(t.now, s.phase.until) + 1; tick(s, t.now); }
  expect(s.phase.k).toBe(k);
}

describe('content', () => {
  it('has unique ids, a blank in every fact, and three house fakes', () => {
    const ids = [...QUIPS, ...FACTS].map(x => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const f of FACTS) { expect(f.text).toContain('___'); expect(f.lies.length).toBeGreaterThanOrEqual(3); }
    for (const q of QUIPS) expect(q.safe.length).toBeGreaterThanOrEqual(2);
    expect(QUIPS.filter(q => q.level === 'kids').length).toBeGreaterThanOrEqual(24);
    expect(FACTS.filter(q => q.level === 'kids').length).toBeGreaterThanOrEqual(15);
  });
  it('built-in content passes the family filter', () => {
    for (const q of QUIPS) { expect(blocked(q.text), q.text).toBe(false); q.safe.forEach(a => expect(blocked(a), a).toBe(false)); }
    for (const f of FACTS) [f.text, f.truth, ...f.lies].forEach(t => expect(blocked(t), t).toBe(false));
  });
});

describe('filter', () => {
  it('blocks swears with look-alikes and spacing, lets clean words through', () => {
    expect(blocked('what the sh1t')).toBe(true);
    expect(blocked('S H I T happens')).toBe(true);
    expect(blocked('hello class, assess the scene')).toBe(false);
    expect(blocked('a damn shame')).toBe(true);
    expect(blocked('a damn shame', { teen: true })).toBe(false);
  });
});

describe('ranked and level rules', () => {
  it('needs four people for a ranked table and picks the ladder by mode', () => {
    expect(ladderFor(settings(), people(3))).toBeNull();
    expect(ladderFor(settings(), people(4))).toBe('quip-clash');
    expect(ladderFor(settings({ mode: 'show' }), people(5))).toBe('night');
    expect(ladderFor(settings(), people(5, 2))).toBeNull();
    expect(ladderFor(settings({ ranked: false }), people(6))).toBeNull();
  });
  it('switches to Kids prompts when a kid is seated', () => {
    const p = people(4); p[2].kid = true;
    const s = createGame(settings({ level: 'teen' }), p, 7, 0);
    expect(s.level).toBe('kids');
    expect(s.matchups.every(m => m.prompt.level === 'kids')).toBe(true);
  });
});

describe('Quip Clash', () => {
  it('runs rounds, scores votes, gives the sweep bonus and zero for timed-out answers', () => {
    const t = { now: 0 };
    const s = createGame(settings(), people(4), 42, t.now);
    runTo(s, 'write', t);
    // Everyone answers both prompts except seat 3's second answer.
    s.players.forEach((_, seat) => s.assign[seat].forEach((_, i) => { if (!(seat === 3 && i === 1)) expect(act(s, seat, { t: 'answer', i, text: `answer ${seat}-${i}` }).ok).toBe(true); }));
    t.now = s.phase.until + 1; tick(s, t.now);
    expect(s.phase.k).toBe('vote');
    const m = s.matchups[0];
    const voters = [0, 1, 2, 3].filter(x => !m.seats.includes(x));
    expect(act(s, m.seats[0], { t: 'vote', side: 0 }).ok).toBe(false);
    voters.forEach(v => act(s, v, { t: 'vote', side: 0 }));
    audienceAct(s, 'aud1', { t: 'vote', side: 1 });
    expect(tick(s, t.now)).toBe(true); // everyone voted: moves on early
    expect(s.phase.k).toBe('reveal');
    if (!m.auto[0]) { expect(m.sweep).toBe(0); expect(m.points[0]).toBe(900 + 250); expect(m.points[1]).toBe(m.auto[1] ? 0 : 100); }
    const timed = s.matchups.find(x => x.auto.includes(true))!;
    expect(timed.ans[timed.auto.indexOf(true)]).toBeTruthy();
    // Finish the game.
    runTo(s, 'over', t);
    expect(s.endedAt).not.toBeNull();
    const st = standings(s);
    expect(st[0].place).toBe(1);
    expect(st.map(x => x.score)).toEqual([...st.map(x => x.score)].sort((a, b) => b - a));
  });

  it('keeps answers anonymous during the vote and hides other prompts', () => {
    const t = { now: 0 };
    const s = createGame(settings(), people(3), 1, 0);
    runTo(s, 'write', t);
    const v = viewFor(s, 0);
    expect(v.write?.kind).toBe('quip');
    if (v.write?.kind === 'quip') expect(v.write.prompts.length).toBe(2);
    expect(viewFor(s, null).write).toBeUndefined();
    runTo(s, 'vote', t);
    const vv = viewFor(s, 0);
    expect(vv.matchup?.reveal).toBeUndefined();
  });

  it('finale: picks up to three others, not your own', () => {
    const t = { now: 0 };
    const s = createGame(settings(), people(4), 3, 0);
    for (let i = 0; i < 400 && !(s.final && s.phase.k === 'write'); i++) { t.now = Math.max(t.now, s.phase.until) + 1; tick(s, t.now); }
    [0, 1, 2, 3].forEach(seat => act(s, seat, { t: 'final', text: `final ${seat}` }));
    tick(s, t.now);
    expect(s.phase.k).toBe('finalVote');
    const mine = s.final!.order.indexOf(0);
    act(s, 0, { t: 'picks', keys: [0, 1, 2, 3] });
    expect(s.final!.picks[0]).not.toContain(0);
    expect(s.final!.picks[0].length).toBeLessThanOrEqual(3);
    expect(mine).toBeGreaterThanOrEqual(0);
    const before = [...s.scores];
    [1, 2, 3].forEach(seat => act(s, seat, { t: 'picks', keys: [s.final!.order.indexOf(0)] }));
    tick(s, t.now);
    expect(s.phase.k).toBe('finalReveal');
    expect(s.scores[0] - before[0]).toBe(3 * 100 * 3);
  });
});

describe('Fake Out', () => {
  it('rejects the truth and duplicates, scores truths and fooled players', () => {
    const t = { now: 0 };
    const s = createGame(settings({ mode: 'fake' }), people(3), 9, 0);
    runTo(s, 'write', t);
    const truth = s.fake!.fact.truth;
    expect(act(s, 0, { t: 'lie', text: truth.toUpperCase() }).ok).toBe(false);
    expect(act(s, 0, { t: 'lie', text: 'zebra crossings' }).ok).toBe(true);
    expect(act(s, 1, { t: 'lie', text: 'Zebra crossings!' }).ok).toBe(false);
    act(s, 1, { t: 'lie', text: 'tiny umbrellas' });
    act(s, 2, { t: 'lie', text: 'marching bands' });
    tick(s, t.now);
    expect(s.phase.k).toBe('pick');
    const opts = s.fake!.options;
    expect(opts.length).toBeGreaterThanOrEqual(4);
    const iTruth = opts.findIndex(o => o.truth), iZebra = opts.findIndex(o => o.text === 'zebra crossings');
    expect(act(s, 0, { t: 'pick', option: iZebra }).ok).toBe(false);
    act(s, 0, { t: 'pick', option: iTruth });
    act(s, 1, { t: 'pick', option: iZebra });
    act(s, 2, { t: 'pick', option: iZebra });
    tick(s, t.now);
    expect(s.phase.k).toBe('fakeReveal');
    expect(s.scores[0]).toBe(500 + 2 * 250);
    expect(s.stats[0].fooled).toBe(2);
    expect(s.stats[0].truths).toBe(1);
  });
});

describe('show and bots', () => {
  it('a full show with bots plays to the end on its own', () => {
    const t = { now: 0 };
    const s = createGame(settings({ mode: 'show' }), people(5, 3), 11, 0);
    for (let i = 0; i < 500 && s.phase.k !== 'over'; i++) { t.now = Math.max(t.now, s.phase.until) + 1; tick(s, t.now); }
    expect(s.phase.k).toBe('over');
    expect(s.plan.map(p => p.game)).toEqual(['quip', 'quip', 'fake', 'fake', 'quip']);
    expect(s.scores.some(x => x > 0)).toBe(true);
    expect(skip(s, t.now)).toBe(false);
  });
});
