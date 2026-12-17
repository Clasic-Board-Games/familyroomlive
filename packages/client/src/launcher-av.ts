// Audio & video settings come from the family launcher, not from each game.
//
// Players pick their microphone, speakers and camera, volumes, noise suppression, push-to-talk and
// "join muted" once, on the launcher's Audio & video page (or its pop-up, opened with av.open()).
// Every game reads the same settings:
//   - at start, from localStorage 'fgl-av' (the launcher keeps it up to date; games run on the
//     same site under /play/<id>/, so they share it),
//   - live, from the browser's storage event and from the launcher's message
//     { fgl: 1, type: 'av', settings } (sent when the game says hello and on every change).
// The game asks the launcher to open the settings pop-up with { fgl: 1, type: 'av-open' }.
// Same file in every game repo; the launcher side is public/av.js in Game-Launcher
// (docs/LAUNCHER_SYNC.md, "Audio & video").
//
// Party voice: a player can be in a launcher "party", a voice call that lives in the launcher and
// keeps going across pages and games (Game-Launcher public/party.js, docs/PARTY.md). The launcher
// tells the game with { fgl: 1, type: 'party', party: { active, name, tableVoice } }. While a party is
// on and tableVoice is false, the party has the mic: voice.ts keeps the game's own mic off and the
// player still hears the table. The game tells the launcher:
//   { type: 'party-voice', inTable }   joined / left this game's voice (table or lobby room)
//   { type: 'party-table-voice', on }  the player wants to talk in the game's voice instead (or back)
//   { type: 'party-ptt', down }        the talk key or a hold-to-talk button, for the party mic

export interface AvSettings {
  /** Device ids for this computer ('' = the system default). */
  micId: string; speakerId: string; camId: string;
  /** 0 to 100. speakerVolume is voice chat; gameVolume is the game's own sounds. */
  speakerVolume: number; gameVolume: number; micVolume: number;
  noiseSuppression: boolean; echoCancellation: boolean; autoGainControl: boolean;
  /** Mic stays off until the talk key (a KeyboardEvent.code, like 'Space' or 'KeyV') is held. */
  pushToTalk: boolean; pttKey: string;
  /** Join a table's voice with the mic off; turn the camera on when joining (games with cameras). */
  joinMuted: boolean; joinCamera: boolean;
}

export const AV_DEFAULTS: AvSettings = {
  micId: '', speakerId: '', camId: '',
  speakerVolume: 70, gameVolume: 80, micVolume: 80,
  noiseSuppression: true, echoCancellation: true, autoGainControl: true,
  pushToTalk: false, pttKey: 'Space', joinMuted: false, joinCamera: false,
};

const KEY = 'fgl-av';
const esc = (v: string) => v.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const framed = (() => { try { return window.parent !== window; } catch { return true; } })();
const listeners = new Set<(now: AvSettings, before: AvSettings) => void>();

/** The launcher party this player is in, if any (see the note above). */
export interface PartyState { active: boolean; name: string; tableVoice: boolean }
const NO_PARTY: PartyState = { active: false, name: '', tableVoice: false };
let party: PartyState = { ...NO_PARTY };
const partyListeners = new Set<(now: PartyState, before: PartyState) => void>();
function toLauncher(msg: Record<string, unknown>) {
  if (framed) { try { window.parent.postMessage({ fgl: 1, ...msg }, '*'); } catch { /* no launcher */ } }
}

function clean(o: unknown): AvSettings {
  const s: AvSettings = { ...AV_DEFAULTS };
  if (o && typeof o === 'object') {
    for (const k of Object.keys(AV_DEFAULTS) as (keyof AvSettings)[]) {
      const v = (o as Record<string, unknown>)[k];
      if (typeof v === typeof AV_DEFAULTS[k]) (s as unknown as Record<string, unknown>)[k] = v;
    }
  }
  return s;
}

function stored(): AvSettings | null {
  try { const raw = localStorage.getItem(KEY); return raw ? clean(JSON.parse(raw)) : null; } catch { return null; }
}

let current: AvSettings = stored() ?? { ...AV_DEFAULTS };

function update(next: AvSettings) {
  const before = current;
  if (JSON.stringify(before) === JSON.stringify(next)) return;
  current = next;
  listeners.forEach(fn => { try { fn(current, before); } catch { /* a listener's own problem */ } });
}

window.addEventListener('storage', e => { if (e.key === KEY) { const s = stored(); if (s) update(s); } });
window.addEventListener('message', e => {
  if (!framed || e.source !== window.parent) return;
  const m = e.data;
  if (m && m.fgl === 1 && m.type === 'av') update(clean(m.settings));
  if (m && m.fgl === 1 && m.type === 'party') {
    const p = m.party && typeof m.party === 'object' ? m.party : {};
    const next: PartyState = { active: p.active === true, name: typeof p.name === 'string' ? p.name.slice(0, 60) : '', tableVoice: p.active === true && p.tableVoice === true };
    const before = party;
    if (JSON.stringify(before) === JSON.stringify(next)) return;
    party = next;
    partyListeners.forEach(fn => { try { fn(party, before); } catch { /* a listener's own problem */ } });
  }
});

export const av = {
  /** The settings right now. */
  get(): AvSettings { return current; },

  /** Called with (now, before) whenever the player changes a setting, even mid-game. */
  onChange(fn: (now: AvSettings, before: AvSettings) => void) { listeners.add(fn); return () => listeners.delete(fn); },

  /**
   * Account settings from the sync API (GET /v1/me/settings → shared). Used only when this
   * browser has no launcher copy yet, so the launcher's live copy always wins.
   */
  useAccount(shared: unknown) {
    if (stored()) return;
    const s = clean({ ...current, ...(shared && typeof shared === 'object' ? shared : {}) });
    update({ ...s, micId: current.micId, speakerId: current.speakerId, camId: current.camId });
  },

  /** Open the launcher's Audio & video settings (a pop-up over the game, or a new tab outside it). */
  open() {
    if (framed) { try { window.parent.postMessage({ fgl: 1, type: 'av-open' }, '*'); } catch { /* no launcher */ } }
    else window.open('/settings/audio-video', '_blank', 'noopener');
  },

  /** The launcher party: { active, name, tableVoice }. */
  party(): PartyState { return party; },

  /** True while a launcher party has this player's mic (the game's own mic then stays off). */
  get partyHasMic(): boolean { return party.active && !party.tableVoice; },

  /** Called with (now, before) when the player joins or leaves a party, or switches voices. */
  onParty(fn: (now: PartyState, before: PartyState) => void) { partyListeners.add(fn); return () => partyListeners.delete(fn); },

  /** Talk in this game's voice (true) or hand the mic back to the party (false). */
  useTableVoice(on: boolean) { toLauncher({ type: 'party-table-voice', on }); },

  /** voice.ts: the game joined (true) or left (false) its own voice room. */
  inGameVoice(inTable: boolean) { toLauncher({ type: 'party-voice', inTable }); },

  /** voice.ts: the talk key or a hold-to-talk button while the party has the mic. */
  partyTalk(down: boolean) { toLauncher({ type: 'party-ptt', down }); },

  /** True when the game runs inside the launcher. */
  get inLauncher() { return framed; },

  /** "Space bar", "V", "Left Shift"… for a KeyboardEvent.code. */
  keyLabel(code = current.pttKey): string {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit\d$/.test(code)) return code.slice(5);
    return ({ Space: 'Space bar', Backquote: '`', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl', AltLeft: 'Left Alt', AltRight: 'Right Alt', CapsLock: 'Caps Lock' } as Record<string, string>)[code] ?? code;
  },

  /** Fill a game's profile card with a short summary, now and after every change. */
  showSummary(el: HTMLElement) {
    const render = async () => {
      let devs: MediaDeviceInfo[] = [];
      try { devs = await navigator.mediaDevices.enumerateDevices(); } catch { /* not allowed */ }
      const s = current;
      const dev = (id: string, kind: MediaDeviceKind, def: string) => (!id ? def : devs.find(d => d.kind === kind && d.deviceId === id)?.label || 'Picked in the launcher');
      const rows: [string, string][] = [
        ['Microphone', dev(s.micId, 'audioinput', 'Default microphone')],
        ['Speakers', dev(s.speakerId, 'audiooutput', 'Default speakers')],
        ['Camera', dev(s.camId, 'videoinput', 'Default camera')],
        ['Voice chat volume', `${s.speakerVolume}%`],
        ['Talking', s.pushToTalk ? `Push-to-talk: hold ${av.keyLabel(s.pttKey)}` : s.joinMuted ? 'Open mic, join muted' : 'Open mic'],
        ['Noise reduction', s.noiseSuppression ? 'On' : 'Off'],
      ];
      el.innerHTML = `<dl class="fgl-av-sum">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
    };
    void render();
    av.onChange(() => void render());
  },

  /** True while typing in a text box, so a talk key typed there doesn't open the mic. */
  typing(): boolean {
    const el = document.activeElement as HTMLElement | null;
    return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
  },
};

const style = document.createElement('style');
style.textContent = '.fgl-av-sum{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;margin:0}.fgl-av-sum dt{opacity:.75}.fgl-av-sum dd{margin:0;font-weight:700;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}';
document.head.appendChild(style);
