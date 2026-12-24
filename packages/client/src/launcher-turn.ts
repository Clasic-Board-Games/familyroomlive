// Turn alerts: tells the launcher whose turn it is, so it can play the your-turn chime, show
// nothing or a soft cue for everyone else, blink the tab when it is hidden, buzz phones and replay
// the chime softly if you forget. The player's own Turn alerts settings (launcher Audio & video
// page) decide all of that; the game only reports the turn.
//
//   game -> launcher  { fgl: 1, type: 'turn', turn: { key, isMe, name, names? } }   on every new turn
//                     { fgl: 1, type: 'turn', turn: null }                           no turn (lobby, game over)
//
// key: anything that changes when a new turn starts (seat + turn counter is ideal), so the same
// player going twice in a row still gets a new chime. Calling report() with the same turn again does
// nothing, so it is safe to call from every render.
// Same file in every game repo; the launcher side is public/turn-alerts.js in Game-Launcher
// (docs/LAUNCHER_SYNC.md, "Turn alerts").

export interface TurnReport {
  /** Changes whenever a new turn starts. */
  key: string | number;
  /** True when it is this player's turn. */
  isMe: boolean;
  /** Whose turn it is, for "Grandpa's turn" when a player has names read out. */
  name?: string;
  /** This game reads names out loud by default (kids' games). */
  names?: boolean;
}

const framed = (() => { try { return window.parent !== window; } catch { return true; } })();
let last = '';

export const turnAlerts = {
  /** Report the current turn (or null when nobody is taking a turn). Repeats are ignored. */
  report(t: TurnReport | null) {
    if (!framed) return;
    const turn = t ? { key: String(t.key), isMe: !!t.isMe, name: String(t.name || '').slice(0, 40), names: !!t.names } : null;
    const sig = turn ? `${turn.key}|${turn.isMe}` : '';
    if (sig === last) return;
    last = sig;
    try { window.parent.postMessage({ fgl: 1, type: 'turn', turn }, '*'); } catch { /* no launcher */ }
  },
};
