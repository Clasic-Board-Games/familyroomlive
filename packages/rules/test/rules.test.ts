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

/* ------------------------------------------------------------------ the newer games */
import { CHARADES, DOODLES, PAIRS, POLLS, guessMatches, cleanStrokes, SHAPE, SHAPE_MAX, oddWords, rankable } from '../src/index.js';

describe('new packs', () => {
  it('have unique ids, pass the filter, and cover Kids', () => {
    const ids = [...PAIRS, ...POLLS, ...DOODLES, ...CHARADES].map(x => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of PAIRS) [p.a, p.b, ...p.ca, ...p.cb].forEach(t => expect(blocked(t), t).toBe(false));
    for (const p of POLLS) expect(blocked(p.text), p.text).toBe(false);
    for (const d of DOODLES) { [d.text, ...d.lies].forEach(t => expect(blocked(t), t).toBe(false)); expect(d.lies.length).toBe(3); }
    for (const c of CHARADES) expect(blocked(c.word), c.word).toBe(false);
    for (const list of [PAIRS, POLLS, DOODLES, CHARADES]) expect(list.filter(x => x.level === 'kids').length).toBeGreaterThanOrEqual(15);
  });
});

describe('Odd One Out', () => {
  it('runs clues, a vote and a steal, and pays the voters', () => {
    const t = { now: 1000 };
    const s = createGame(settings({ mode: 'odd' }), people(5), 7, t.now);
    expect(s.plan.length).toBe(3);
    runTo(s, 'clue', t);
    const o = s.odd!;
    const w = oddWords(o);
    expect(o.odds.length).toBe(1);
    const odd = o.odds[0];
    // a clue that gives the word away is refused; one word only
    const mine = (seat: number) => (seat === odd ? w.odd : w.main);
    expect(act(s, 0, { t: 'clue', text: mine(0) }).ok).toBe(false);
    expect(act(s, 0, { t: 'clue', text: 'two words' }).ok).toBe(false);
    for (let i = 0; i < 5; i++) expect(act(s, i, { t: 'clue', text: `hint${i}` }).ok).toBe(true);
    expect(viewFor(s, 1).odd!.clues[0][0]).toBeNull(); // hidden until the clue round ends
    t.now += 1; tick(s, t.now);
    expect(s.phase.k).toBe('clue'); expect(o.clueN).toBe(1);
    expect(viewFor(s, 1).odd!.clues[0][0]).toBe('hint0');
    for (let i = 0; i < 5; i++) act(s, i, { t: 'clue', text: `more${i}` });
    t.now += 1; tick(s, t.now);
    expect(s.phase.k).toBe('oddVote');
    expect(act(s, odd, { t: 'accuse', seat: odd }).ok).toBe(false);
    for (let i = 0; i < 5; i++) act(s, i, { t: 'accuse', seat: i === odd ? (odd + 1) % 5 : odd });
    t.now += 1; tick(s, t.now);
    expect(s.phase.k).toBe('steal');
    expect(viewFor(s, odd).odd!.amOdd).toBe(true);
    expect(viewFor(s, (odd + 1) % 5).odd!.reveal!.main).toBe('');
    act(s, odd, { t: 'steal', text: w.main.toLowerCase() });
    t.now += 1; tick(s, t.now);
    expect(s.phase.k).toBe('oddReveal');
    expect(o.caught).toEqual([odd]); expect(o.stole).toEqual([odd]);
    expect(s.scores[odd]).toBe(600);
    expect(s.scores[(odd + 1) % 5]).toBe(400);
  });
});

describe('Family Poll', () => {
  it('scores guesses by how close they are to the yes count', () => {
    const t = { now: 1000 };
    const s = createGame(settings({ mode: 'poll' }), people(4), 3, t.now);
    runTo(s, 'poll', t);
    [true, true, false, true].forEach((y, i) => act(s, i, { t: 'poll', yes: y }));
    [3, 2, 0, 4].forEach((g, i) => act(s, i, { t: 'poll', guess: g }));
    expect(act(s, 0, { t: 'poll', guess: 9 }).ok).toBe(false);
    t.now += 1; tick(s, t.now);
    expect(s.phase.k).toBe('pollReveal');
    expect(s.poll!.count).toBe(3);
    expect(s.scores).toEqual([1000, 500, 0, 500]);
    t.now = s.phase.until + 1; tick(s, t.now);
    expect(s.phase.k).toBe('poll'); // later questions skip the intro card
  });
});

describe('Doodle Dupe', () => {
  it('draws, collects fake titles, and pays finders, the artist and good fakes', () => {
    const t = { now: 1000 };
    const s = createGame(settings({ mode: 'doodle' }), people(4, 1), 5, t.now);
    expect(s.plan.length).toBe(2);
    runTo(s, 'draw', t);
    expect(s.doodle!.prompts[3]).toBeNull(); // bots don't draw
    const line = [{ c: 0, w: 2, p: [0, 0, 500, 500, 1200, -4] }];
    expect(cleanStrokes(line)[0].p).toEqual([0, 0, 500, 500, 1000, 0]);
    for (let i = 0; i < 3; i++) expect(act(s, i, { t: 'draw', strokes: line, shape: [1300, 9000, undefined][i] }).ok).toBe(true);
    expect(s.doodle!.shapes).toEqual([1300, SHAPE_MAX, SHAPE, SHAPE]); // kept, capped, and 4:3 when it isn't sent
    t.now += 1; tick(s, t.now);
    expect(s.phase.k).toBe('title');
    const d = s.doodle!;
    const artist = d.order[0];
    expect(act(s, artist, { t: 'title', text: 'mine' }).ok).toBe(false);
    const others = [0, 1, 2].filter(i => i !== artist);
    expect(act(s, others[0], { t: 'title', text: d.prompts[artist]!.text }).ok).toBe(false);
    act(s, others[0], { t: 'title', text: 'Fake one' });
    act(s, others[1], { t: 'title', text: 'Fake two' });
    t.now += 1; tick(s, t.now);
    expect(s.phase.k).toBe('titlePick');
    const truth = d.options.findIndex(o => o.truth);
    const fake2 = d.options.findIndex(o => o.text === 'Fake two');
    act(s, others[0], { t: 'titlePick', option: truth });
    act(s, others[1], { t: 'titlePick', option: truth });
    d.picks[3] = fake2; // the bot fell for "Fake two"
    t.now += 1; tick(s, t.now);
    expect(s.phase.k).toBe('titleReveal');
    expect(s.scores[others[0]]).toBe(500);
    expect(s.scores[others[1]]).toBe(750);
    expect(s.scores[artist]).toBe(500);
    expect(viewFor(s, 0).doodle!.drawing!.length).toBe(1);
    expect(viewFor(s, 0).doodle!.shape).toBe(s.doodle!.shapes[artist]);
  });
});

describe('Camera Charades', () => {
  it('is always casual, matches loose guesses, and pays speed', () => {
    expect(rankable('charades')).toBe(false);
    expect(ladderFor(settings({ mode: 'charades', ranked: true }), people(6))).toBeNull();
    const w = { id: 'x', level: 'kids' as const, cat: 'Action', word: 'Brushing teeth', alt: ['toothbrush'] };
    expect(guessMatches('brushing teeth!', w)).toBe(true);
    expect(guessMatches('Brushin teeth', w)).toBe(true);
    expect(guessMatches('toothbrushes', w)).toBe(true);
    expect(guessMatches('teeth', w)).toBe(false);
    const t = { now: 1000 };
    const s = createGame(settings({ mode: 'charades' }), people(4, 1), 9, t.now);
    runTo(s, 'act', t);
    const c = s.charades!;
    expect(c.order.length).toBe(3); // bots never act
    const actor = c.order[0];
    expect(viewFor(s, actor).charades!.word).toBe(c.word.word);
    const guesser = [0, 1, 2].find(i => i !== actor)!;
    expect(viewFor(s, guesser).charades!.word).toBeNull();
    expect(act(s, actor, { t: 'skipWord' }).ok).toBe(true);
    expect(act(s, actor, { t: 'skipWord' }).ok).toBe(false);
    act(s, guesser, { t: 'guess', text: 'definitely not this' });
    expect(viewFor(s, guesser).charades!.tries).toEqual(['definitely not this']);
    act(s, guesser, { t: 'guess', text: c.word.word });
    expect(c.got.map(g => g.seat)).toEqual([guesser]);
    expect(s.scores[guesser]).toBeGreaterThanOrEqual(200);
    for (let i = 0; i < 400 && s.phase.k !== 'over'; i++) { t.now += 1000; tick(s, t.now); }
    expect(s.phase.k).toBe('over');
  });
});

describe('every mode', () => {
  it.each(['quip', 'fake', 'doodle', 'charades', 'odd', 'poll', 'codeword', 'buzz', 'show'])('%s plays to the end even if nobody does anything', mode => {
    const t = { now: 1000 };
    const s = createGame(settings({ mode }), people(5, 2), 11, t.now);
    for (let i = 0; i < 2000 && s.phase.k !== 'over'; i++) { t.now = Math.max(t.now + 500, s.phase.until + 1); tick(s, t.now); viewFor(s, 0); viewFor(s, null, 'aud'); }
    expect(s.phase.k).toBe('over');
    expect(standings(s).length).toBe(5);
  });
});

import { BUZZ, BUZZ_QUESTIONS, CODEWORDS } from '../src/index.js';
describe('Codeword Crew and Buzz Off! packs', () => {
  it('have unique ids and words, pass the filter, and cover Kids', () => {
    expect(new Set(BUZZ.map(q => q.id)).size).toBe(BUZZ.length);
    expect(BUZZ.filter(q => q.level === 'kids').length).toBeGreaterThanOrEqual(BUZZ_QUESTIONS * 2);
    for (const q of BUZZ) { expect(new Set(q.a).size).toBe(4); expect(blocked(q.q)).toBe(false); }
    expect(new Set(CODEWORDS.map(w => w.w.toLowerCase())).size).toBe(CODEWORDS.length);
    expect(CODEWORDS.length).toBeGreaterThanOrEqual(60);
    for (const w of CODEWORDS) { expect(w.h).toBeTruthy(); expect(blocked(w.w)).toBe(false); }
  });
});

describe('Codeword Crew', () => {
  it('splits two teams, hides owners from guessers, and wins on the last word', () => {
    const t = { now: 1000 };
    const s = createGame(settings({ mode: 'codeword' }), people(4), 5, t.now);
    expect(s.ladder).toBe(null);
    runTo(s, 'cwClue', t);
    const c = s.codeword!;
    expect(c.team.filter(x => x === 0).length).toBe(2);
    expect(c.grid.filter(g => g.owner === c.turn).length).toBe(9);
    expect(c.grid.filter(g => g.owner === 3).length).toBe(1);
    const giver = c.givers[c.turn];
    const guesser = c.team.findIndex((tm, i) => tm === c.turn && i !== giver);
    const other = c.team.findIndex(tm => tm !== c.turn);
    // Guessers don't see owners; the clue-giver does.
    expect(viewFor(s, guesser).codeword!.grid.every(g => g.owner === null)).toBe(true);
    expect(viewFor(s, giver).codeword!.grid.every(g => g.owner !== null)).toBe(true);
    expect(viewFor(s, null, 'aud').codeword!.grid.every(g => g.owner === null)).toBe(true);
    // Clue rules: one word, not on the board, 1 to 4.
    expect(act(s, guesser, { t: 'cwClue', text: 'Fruit', n: 2 }, t.now).ok).toBe(false);
    expect(act(s, giver, { t: 'cwClue', text: 'two words', n: 2 }, t.now).ok).toBe(false);
    expect(act(s, giver, { t: 'cwClue', text: c.grid[0].w, n: 1 }, t.now).ok).toBe(false);
    expect(act(s, giver, { t: 'cwClue', text: 'Zzzq', n: 9 }, t.now).ok).toBe(false);
    expect(act(s, giver, { t: 'cwClue', text: 'Zzzq', n: 4 }, t.now).ok).toBe(true);
    expect(s.phase.k).toBe('cwGuess');
    expect(act(s, other, { t: 'cwTap', card: 0 }, t.now).ok).toBe(false);
    const team = c.turn;
    // Tap every own word: guesses per clue run out, so keep giving clues on this team's turns.
    let guard = 0;
    while (s.phase.k !== 'cwEnd' && guard++ < 60) {
      if (s.phase.k === 'cwClue') {
        const g = c.givers[c.turn];
        expect(act(s, g, { t: 'cwClue', text: 'Zzzq', n: 4 }, t.now).ok).toBe(true);
      } else if (c.turn === team) {
        const i = c.grid.findIndex(g => g.owner === team && !g.up);
        expect(act(s, guesser, { t: 'cwTap', card: i }, t.now).ok).toBe(true);
      } else {
        const og = c.team.findIndex((tm, i) => tm !== team && i !== c.givers[c.turn]);
        expect(act(s, og, { t: 'cwPass' }, t.now).ok).toBe(true);
      }
    }
    expect(c.winner).toBe(team);
    expect(c.reason).toBe('all');
    expect(viewFor(s, guesser).codeword!.grid.every(g => g.owner !== null)).toBe(true);
    expect(s.scores[guesser]).toBe(9 * 100 + 1000);
    expect(s.scores[other]).toBe(0);
    runTo(s, 'over', t);
  });

  it('the trap word hands the win to the other team', () => {
    const t = { now: 1000 };
    const s = createGame(settings({ mode: 'codeword' }), people(4), 9, t.now);
    runTo(s, 'cwClue', t);
    const c = s.codeword!;
    const giver = c.givers[c.turn];
    const guesser = c.team.findIndex((tm, i) => tm === c.turn && i !== giver);
    act(s, giver, { t: 'cwClue', text: 'Zzzq', n: 1 }, t.now);
    act(s, guesser, { t: 'cwTap', card: c.grid.findIndex(g => g.owner === 3) }, t.now);
    expect(c.winner).toBe(1 - c.team[guesser]);
    expect(c.reason).toBe('trap');
  });

  it('bots play a whole game on their own', () => {
    const t = { now: 1000 };
    const s = createGame(settings({ mode: 'codeword' }), people(4, 4), 3, t.now);
    for (let i = 0; i < 3000 && s.phase.k !== 'over'; i++) { t.now += 1000; tick(s, t.now); }
    expect(s.phase.k).toBe('over');
    expect(s.codeword!.winner).not.toBe(null);
  });
});

describe('Buzz Off!', () => {
  it('pays right answers by speed, the fastest gets a bonus, and plays eight questions', () => {
    const t = { now: 1000 };
    const s = createGame(settings({ mode: 'buzz' }), people(3), 4, t.now);
    expect(s.ladder).toBe(null);
    runTo(s, 'buzz', t);
    const b = s.buzz!;
    const wrong = (b.right + 1) % 4;
    expect(act(s, 0, { t: 'buzz', choice: b.right }, t.now + 2000).ok).toBe(true);
    expect(act(s, 0, { t: 'buzz', choice: wrong }, t.now + 2500).ok).toBe(false);
    expect(viewFor(s, 1).buzz!.reveal).toBeUndefined();
    act(s, 1, { t: 'buzz', choice: b.right }, t.now + 10000);
    act(s, 2, { t: 'buzz', choice: wrong }, t.now + 3000);
    tick(s, t.now + 10001); // everyone answered: reveal now
    expect(s.phase.k).toBe('buzzReveal');
    expect(b.first).toBe(0);
    expect(b.points[0]).toBe(Math.round((300 + 700 * 0.9) / 10) * 10 + 250);
    expect(b.points[1]).toBe(Math.round((300 + 700 * 0.5) / 10) * 10);
    expect(b.points[2]).toBe(0);
    expect(viewFor(s, 2).buzz!.reveal!.right).toBe(b.right);
    let questions = 1;
    for (let i = 0; i < 500 && s.phase.k !== 'over'; i++) { const before = s.si; t.now = Math.max(t.now + 500, s.phase.until + 1); tick(s, t.now); if (s.si !== before) questions++; }
    expect(questions).toBe(BUZZ_QUESTIONS);
    expect(s.stats[0].firsts).toBe(1);
  });
  it('uses Kids questions when a kid is seated', () => {
    const p = people(2); p[1].kid = true;
    const s = createGame(settings({ mode: 'buzz', level: 'teen' }), p, 2, 1000);
    expect(s.buzz!.q.level).toBe('kids');
  });
});
