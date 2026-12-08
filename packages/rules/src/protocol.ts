// What the hub and table rooms send each other (shared by server and client).
import type { Level } from './content.js';
import type { Mode, TableSettings, View } from './engine.js';

/** Colyseus room metadata for a show table, shown in the hub's Live now list. */
export interface TableMeta {
  name: string;
  host: string;
  mode: Mode;
  level: Level;
  ranked: boolean;
  status: 'waiting' | 'playing' | 'over';
  open: boolean;
  seats: { id: string; name: string; fam: string | null; bot: boolean }[];
  humans: number;
  audience: number;
  max: number;
  progress: string;
}

export interface SeatInfo { id: string; name: string; bot: boolean; kid: boolean; color: string; connected: boolean; host: boolean; fam: string | null }

/** Everything a client needs for the table screen. `game` is null in the waiting room. */
export interface TableView {
  roomId: string;
  settings: TableSettings;
  status: TableMeta['status'];
  seats: SeatInfo[];
  you: number | null;
  audience: { id: string; name: string }[];
  youAudience: boolean;
  host: boolean;
  game: View | null;
  /** Kids prompts forced because a kid account is seated. */
  kidsLock: boolean;
  /** Why this table won't be ranked, if it won't. */
  rankedNote: string;
  now: number;
}

export interface ChatLine { at: number; id: string; name: string; text: string; sys?: boolean }
