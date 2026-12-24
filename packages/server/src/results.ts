import { GAME_INFO, MODE_INFO, standings, type GameState } from '@llr/rules';

/** One finished show, as sent to the launcher's POST /v1/matches (schema 1, see Game-Launcher docs/LAUNCHER_SYNC.md). */
export interface MatchResult {
  schema: 1;
  matchId: string;
  game: string;
  ranked: boolean;
  ladder: string | null;
  tableName: string;
  rules: Record<string, unknown>;
  startedAt: string;
  endedAt: string;
  endReason: string;
  rounds: number;
  seed: number;
  seats: {
    seat: number; playerId: string | null; displayName: string; bot: boolean; botLevel: number | null; place: number;
    /** The show's points. Named finalCash because that is the launcher's shared score field. */
    finalCash: number; timedOutTurns: number; leftEarly: boolean;
    stats: Record<string, number>;
  }[];
}

export function buildResult(o: { matchId: string; game: string; tableName: string; state: GameState; left: boolean[] }): MatchResult {
  const s = o.state;
  const places = new Map(standings(s).map(x => [x.seat, x.place]));
  const games = [...new Set(s.plan.map(p => GAME_INFO[p.game].name))].join(' + ');
  return {
    schema: 1, matchId: o.matchId, game: o.game, ranked: s.ladder !== null, ladder: s.ladder, tableName: o.tableName,
    rules: { mode: s.settings.mode, level: s.level, timers: s.settings.timers },
    startedAt: new Date(s.startedAt).toISOString(), endedAt: new Date(s.endedAt ?? Date.now()).toISOString(),
    endReason: `${MODE_INFO[s.settings.mode].name}: ${games}`, rounds: s.plan.length, seed: s.seed,
    seats: s.players.map((p, seat) => {
      const st = s.stats[seat];
      return {
        seat, playerId: p.bot ? null : p.id, displayName: p.name, bot: p.bot, botLevel: p.bot ? 1 : null, place: places.get(seat) ?? s.players.length,
        finalCash: s.scores[seat], timedOutTurns: st.timedOut, leftEarly: o.left[seat] ?? false,
        stats: {
          points: s.scores[seat], votesWon: st.votesWon, sweeps: st.sweeps, picksWon: st.picksWon, fooled: st.fooled, truths: st.truths,
          caught: st.caught, escapes: st.escapes, steals: st.steals, exact: st.exact, got: st.got, acted: st.acted, artFound: st.artFound, right: st.right, firsts: st.firsts, found: st.found, teamWins: st.teamWins,
          banks: st.banks, bestBank: st.bestBank, fed: st.fed, busts: st.busts, sevens: st.sevens,
          won: places.get(seat) === 1 ? 1 : 0,
        },
      };
    }),
  };
}
