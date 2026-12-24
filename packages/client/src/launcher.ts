import { getToken } from './auth.js';
import { GAME_ID, LAUNCHER_API } from './config.js';

/** Ratings and leaderboards from the launcher (it rates every ranked show with OpenSkill). */
export interface LadderSummary { rating: number; games: number; wins: number; losses: number }
export interface Stats { ladders: Record<string, LadderSummary>; casual: { wins: number; losses: number } }
export interface BoardRow { playerId: string; displayName: string; color: string; rating: number; games: number; wins: number; /** Place on the whole ladder. */ position?: number }

/** Kid accounts always get Kids prompts at their table; the server checks this from the token too. */
export let isKid = false;

const get = async <T>(path: string): Promise<T | null> => {
  try {
    const r = await fetch(`${LAUNCHER_API}${path}`, { headers: { authorization: `Bearer ${getToken()}` } });
    return r.ok ? ((await r.json()) as T) : null;
  } catch { return null; }
};

/** Who you are on the launcher, plus the shared audio and video settings. */
export async function loadLauncher(): Promise<unknown> {
  const me = await get<{ role?: string }>('/v1/me');
  if (me) isKid = me.role === 'kid';
  const s = await get<{ shared?: unknown }>(`/v1/me/settings?game=${GAME_ID}`);
  return s?.shared ?? null;
}

export const myStats = () => get<Stats>(`/v1/me/stats?game=${GAME_ID}`);
export const familyBoard = (ladder: string) => get<BoardRow[]>(`/v1/leaderboards/${GAME_ID}/${ladder}?scope=family`);

/** These players' places on one of the game's ladders. */
export const ranksOf = (ladder: string, ids: string[]) => get<BoardRow[]>(`/v1/leaderboards/${GAME_ID}/${ladder}?ids=${ids.map(encodeURIComponent).join(',')}`);

/** Rank names shown next to a rating. */
export function rankName(r: number) {
  if (r >= 2000) return 'Headliner';
  if (r >= 1700) return 'Showstopper';
  if (r >= 1500) return 'Crowd Pleaser';
  if (r >= 1300) return 'Regular';
  if (r >= 1100) return 'Open Mic';
  return 'Rookie';
}
