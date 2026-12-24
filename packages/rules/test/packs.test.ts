import { describe, expect, it } from 'vitest';
import {
  BUZZ, CHARADES, CODEWORDS, DOODLES, FACTS, PAIRS, POLLS, QUIPS, blocked, createGame, loose, sanitizeSettings, tick,
  type GameState, type Player,
} from '../src/index.js';

const unique = (list: string[]) => list.filter((x, i) => list.indexOf(x) !== i);
const people = (n: number): Player[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, bot: false, kid: false, color: '' }));
/** Play a whole game with nobody pressing anything. */
function finish(s: GameState) {
  for (let i = 0, now = 0; i < 2000 && s.phase.k !== 'over'; i++) { now = Math.max(now, s.phase.until) + 1; tick(s, now); }
  expect(s.phase.k).toBe('over');
  return s;
}

describe('question packs', () => {
  it('never ask the same thing twice', () => {
    expect(unique(BUZZ.map(x => loose(x.q)))).toEqual([]);
    for (const pack of [QUIPS, FACTS, POLLS, DOODLES]) expect(unique(pack.map(x => loose(x.text)))).toEqual([]);
    expect(unique(CHARADES.map(x => loose(x.word)))).toEqual([]);
    expect(unique(PAIRS.map(x => loose(`${x.a} ${x.b}`)))).toEqual([]);
  });
  it('every trivia question has one right answer and three different wrong ones, all clean', () => {
    for (const q of BUZZ) {
      expect(q.a.length, q.q).toBe(4);
      expect(new Set(q.a.map(a => a.trim().toLowerCase())).size, q.q).toBe(4);
      for (const a of q.a) { expect(a, q.q).toBeTruthy(); expect(a.length, a).toBeLessThanOrEqual(32); expect(blocked(a), a).toBe(false); }
    }
  });
  it('every fact has one blank, and no fake matches the truth', () => {
    for (const f of FACTS) {
      expect(f.text.split('___').length, f.text).toBe(2);
      expect(new Set([f.truth, ...f.lies].map(loose)).size, f.text).toBe(f.lies.length + 1);
    }
  });
  it('odd-one-out clues are single words that never give the word away', () => {
    for (const p of PAIRS) {
      expect(p.ca.length).toBe(4); expect(p.cb.length).toBe(4);
      for (const c of p.ca) expect(loose(c), p.a).not.toBe(loose(p.a));
      for (const c of p.cb) expect(loose(c), p.b).not.toBe(loose(p.b));
    }
  });
  it('are big enough for many game nights', () => {
    const count = (list: { level: string }[], ...levels: string[]) => list.filter(x => levels.includes(x.level)).length;
    expect(count(BUZZ, 'kids')).toBeGreaterThanOrEqual(150);
    expect(count(BUZZ, 'kids', 'family')).toBeGreaterThanOrEqual(380);
    expect(count(FACTS, 'kids')).toBeGreaterThanOrEqual(75);
    for (const list of [QUIPS, POLLS, CHARADES]) expect(count(list, 'kids')).toBeGreaterThanOrEqual(60);
    expect(count(DOODLES, 'kids')).toBeGreaterThanOrEqual(40);
    expect(count(PAIRS, 'kids')).toBeGreaterThanOrEqual(35);
    expect(CODEWORDS.length).toBeGreaterThanOrEqual(240);
  });
});

describe('rematches', () => {
  const settings = sanitizeSettings({ mode: 'buzz', level: 'kids', ranked: false });
  it('bring new questions until the pack runs out, then keep going', () => {
    const pack = BUZZ.filter(q => q.level === 'kids').length;
    let seen: string[] = [];
    let fresh = 0;
    for (let game = 0; game < 30; game++) {
      const s = finish(createGame(settings, people(4), game + 1, 0, seen));
      expect(unique(s.used)).toEqual([]);
      if (seen.length + s.used.length <= pack && fresh === seen.length) { expect(s.used.filter(id => seen.includes(id))).toEqual([]); fresh += s.used.length; }
      seen = [...new Set([...s.seen, ...s.used])];
    }
    expect(fresh).toBeGreaterThanOrEqual(pack - 8);
  });
});
