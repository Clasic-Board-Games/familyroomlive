// Piggy Panic: the rules of the family dice game Bank.
import { describe, expect, it } from 'vitest';
import { DICE_MS, addRoll, act, createGame, planFor, sanitizeSettings, standings, tick, viewFor, type GameState, type Player } from '../src/index.js';

const people = (n: number, bots = 0): Player[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, bot: i >= n - bots, kid: false, color: '' }));
const start = (n: number, bots = 0, seed = 5, o = {}) => createGame(sanitizeSettings({ mode: 'piggy', ...o }), people(n, bots), seed, 1000);
/** Let the clock run out until the phase is k. */
function runTo(s: GameState, k: string) {
  for (let i = 0; i < 500 && s.phase.k !== k; i++) tick(s, s.phase.until);
  expect(s.phase.k).toBe(k);
}
/** The roller throws, and the dice land on a and b. */
function throwIt(s: GameState, a: number, b: number) {
  runTo(s, 'pgRoll');
  expect(act(s, s.piggy!.roller!, { t: 'pgRoll' }, s.phase.until - 1).ok).toBe(true);
  s.piggy!.dice = [a, b];
  tick(s, s.phase.until);
}

describe('Piggy Panic', () => {
  it('rolls 1 to 3: a 7 is worth 70 and doubles only count what they show', () => {
    for (const n of [1, 2, 3]) {
      expect(addRoll(8, n, 3, 4)).toEqual({ pot: 78, kind: 'safe7' });
      expect(addRoll(8, n, 5, 5)).toEqual({ pot: 18, kind: 'add' });
      expect(addRoll(8, n, 6, 2)).toEqual({ pot: 16, kind: 'add' });
    }
  });
  it('from roll 4: a 7 smashes the pig and doubles double the pot', () => {
    expect(addRoll(97, 4, 6, 1)).toEqual({ pot: 0, kind: 'smash' });
    expect(addRoll(97, 4, 2, 2)).toEqual({ pot: 194, kind: 'double' });
    expect(addRoll(97, 9, 6, 3)).toEqual({ pot: 106, kind: 'add' });
  });

  it('banking takes the whole pot and leaves it for the others; a 7 costs everyone still in', () => {
    const s = start(3);
    runTo(s, 'pgBank');
    expect(act(s, 0, { t: 'pgBank' }).ok).toBe(false); // nothing in it yet
    throwIt(s, 3, 4); throwIt(s, 6, 2); throwIt(s, 5, 5);
    expect(s.piggy!.pot).toBe(88);
    const [a, b, c] = [0, 1, 2];
    expect(act(s, a, { t: 'pgBank' }).ok).toBe(true);
    expect(act(s, a, { t: 'pgBank' }).ok).toBe(false);
    throwIt(s, 2, 2);
    expect(s.piggy!.pot).toBe(176);
    expect(act(s, b, { t: 'pgBank' }).ok).toBe(true);
    throwIt(s, 6, 1);
    expect(s.phase.k).toBe('pgEnd');
    expect(s.piggy!.end).toBe('smash');
    expect(s.scores).toEqual([88, 176, 0]);
    expect(s.stats[c]).toMatchObject({ busts: 1, sevens: 1, banks: 0 });
    expect(s.stats[b]).toMatchObject({ banks: 1, bestBank: 176, busts: 0 });
    runTo(s, 'scores');
    expect(viewFor(s, 0).players.map(p => p.delta)).toEqual([88, 176, 0]);
  });

  it('nobody can bank or roll while the dice are in the air, and phones can’t see the new pot early', () => {
    const s = start(2);
    runTo(s, 'pgRoll'); // the first roll
    throwIt(s, 6, 2);
    runTo(s, 'pgRoll');
    const roller = s.piggy!.roller!, now = s.phase.until - 500;
    expect(act(s, 1 - roller, { t: 'pgRoll' }, now).ok).toBe(false);
    act(s, roller, { t: 'pgRoll' }, now);
    expect(s.phase).toEqual({ k: 'pgDice', until: now + DICE_MS });
    expect(act(s, 0, { t: 'pgBank' }, now + 1).error).toContain('Too late');
    expect(viewFor(s, 0).piggy!.pot).toBe(8);
  });

  it('after a risky roll there are 3 seconds to bank before anyone can throw', () => {
    const s = start(2);
    throwIt(s, 1, 1); throwIt(s, 1, 1); throwIt(s, 1, 1);
    expect(s.phase.k).toBe('pgBank');
    const opened = s.phase.until - 3000;
    expect(act(s, s.piggy!.roller!, { t: 'pgRoll' }, opened + 100).ok).toBe(false);
    tick(s, opened + 2900); expect(s.phase.k).toBe('pgBank');
    tick(s, opened + 3000); expect(s.phase.k).toBe('pgRoll');
  });

  it('the dice go around, skip whoever banked, and carry on into the next round', () => {
    const s = start(4);
    runTo(s, 'pgRoll');
    const first = s.piggy!.roller!;
    throwIt(s, 1, 2); expect(s.piggy!.roller).toBe((first + 1) % 4);
    act(s, (first + 1) % 4, { t: 'pgBank' }); // the next roller gets out
    expect(s.piggy!.roller).toBe((first + 2) % 4);
    throwIt(s, 1, 2); throwIt(s, 1, 2); throwIt(s, 1, 2);
    expect(s.piggy!.last).toBe(first); // 3, 4, then back to the first, skipping the one who banked
    throwIt(s, 3, 4);
    const last = s.piggy!.last;
    runTo(s, 'scores'); runTo(s, 'pgRoll');
    expect(s.si).toBe(1);
    expect(s.piggy!.roller).toBe((last + 1) % 4);
    expect(s.piggy!.st).toEqual(['in', 'in', 'in', 'in']);
  });

  it('the round ends safely once everyone has banked, and a roller who banks passes the dice on', () => {
    const s = start(3);
    throwIt(s, 6, 3);
    runTo(s, 'pgRoll');
    const r = s.piggy!.roller!;
    act(s, r, { t: 'pgBank' }, s.phase.until - 1);
    expect(s.phase.k).toBe('pgRoll');
    expect(s.piggy!.roller).not.toBe(r);
    [0, 1, 2].filter(i => i !== r).forEach(i => act(s, i, { t: 'pgBank' }));
    expect(s.phase.k).toBe('pgEnd');
    expect(s.piggy!.end).toBe('safe');
    expect(s.scores).toEqual([9, 9, 9]);
    expect(standings(s).map(x => x.place)).toEqual([1, 1, 1]);
  });

  it('someone who dropped doesn’t hold up the dice, and banks like a bot until they’re back', () => {
    const s = start(2);
    let now = 1000, run = 0, longest = 0;
    for (let i = 0; i < 20000 && s.phase.k !== 'over'; i++) {
      now += 250; tick(s, now, seat => seat === 0);
      run = s.phase.k === 'pgRoll' && s.piggy!.roller === 1 ? run + 1 : 0;
      longest = Math.max(longest, run);
      if (s.phase.k === 'pgRoll' && s.piggy!.roller === 0) act(s, 0, { t: 'pgRoll' }, now);
    }
    expect(s.phase.k).toBe('over');
    expect(longest).toBe(1); // one 250 ms step, not 10 seconds
    expect(s.stats[1].banks).toBeGreaterThan(0);
  });

  it('10, 15 or 20 rounds, ranked on its own ladder with 4 people', () => {
    expect(planFor('piggy', 4, 15).length).toBe(15);
    expect(sanitizeSettings({ rounds: 7 }).rounds).toBe(10);
    expect(start(4, 0, 5, { rounds: 20 }).plan.length).toBe(20);
    expect(start(4).ladder).toBe('piggy-panic');
    expect(start(4, 1).ladder).toBeNull();
    expect(start(4, 0, 5, { ranked: false }).ladder).toBeNull();
  });

  it('20 bots: every score is what they banked, and nobody banks the same way', () => {
    const s = start(20, 20);
    const sum = s.players.map(() => 0);
    let seen = -1;
    for (let now = 1000; s.phase.k !== 'over' && now < 1e7; now += 250) {
      tick(s, now);
      if (s.phase.k === 'pgEnd' && seen !== s.si) { seen = s.si; s.piggy!.got.forEach((x, i) => (sum[i] += x)); }
    }
    expect(s.phase.k).toBe('over');
    expect(s.scores).toEqual(sum);
    expect(s.stats.every(x => x.banks + x.busts === 10)).toBe(true);
    expect(new Set(s.scores).size).toBeGreaterThan(5);
  });
});
