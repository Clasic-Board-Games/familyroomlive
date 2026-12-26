// What the hub and table rooms send each other (shared by server and client).
import type { Level } from './content.js';
import type { Mode, Stroke, TableSettings, View } from './engine.js';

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

/** Where a player is: in the room with the TV and the others (no mic or camera), or joining from somewhere else. */
export type Place = 'room' | 'remote';

/** place is null until they've been asked. Only big groups and tables on a TV ask (see asksPlace in the client). */
export interface SeatInfo {
  /** On a one-night pass: no rank. */
  guest: boolean; id: string; name: string; bot: boolean; kid: boolean; color: string; connected: boolean; host: boolean; fam: string | null; place: Place | null }

/** Everything a client needs for the table screen. `game` is null in the waiting room. */
export interface TableView {
  roomId: string;
  settings: TableSettings;
  status: TableMeta['status'];
  seats: SeatInfo[];
  you: number | null;
  audience: { id: string; name: string }[];
  /** A TV is showing this table. */
  tv: boolean;
  youAudience: boolean;
  /** You came in while a game was on: you can watch it, and you sit down when the next one is set up. */
  late: boolean;
  host: boolean;
  /** Between games: the host is choosing the next one, and everyone else waits. The status is 'waiting' meanwhile. */
  picking: boolean;
  /** Games finished at this table and who won them, most wins first. */
  tonight: { games: number; wins: { id: string; name: string; color: string; wins: number }[] };
  game: View | null;
  /** Kids prompts forced because a kid account is seated. */
  kidsLock: boolean;
  /** Why this table won't be ranked, if it won't. */
  rankedNote: string;
  now: number;
}

/** Doodle Dupe gallery: every drawing in it and its shape, sent once when the gallery opens (by seat number). */
export interface GalleryArt { drawings: Record<number, Stroke[]>; shapes: Record<number, number> }

export interface ChatLine { at: number; id: string; name: string; text: string; sys?: boolean }
