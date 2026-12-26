import type { SeatInfo, View } from '@llr/rules';
import { bridge } from './launcher-bridge.js';
import { esc, fmt } from './ui.js';
import { voice } from './voice.js';
import { isPhone } from './phone.js';
import { gameLook, wantLooks } from './cosmetics.js';

/** A player's Living Room Live mic from the launcher Locker (Neon, Retro, Gold), shown on their camera tile. */
function micSvg(body: string, acc: string) {
  return `<svg viewBox="0 0 24 40" width="14" height="23" aria-hidden="true"><rect x="9.5" y="18" width="5" height="20" rx="2" fill="${body}" stroke="${acc}" stroke-width="1.2"/><circle cx="12" cy="10" r="8.5" fill="${acc}"/><path d="M5 8h14M4.6 11h14.8M6 14h12M7 5h10" stroke="${body}" stroke-width="1.1" opacity=".7"/><rect x="8.5" y="18" width="7" height="3" rx="1" fill="${acc}"/></svg>`;
}

/**
 * Camera tiles around the stage, one per seat. Each tile is made once and kept, so its <video> keeps playing
 * through re-renders; only the name, score and state classes change. Desktop: seats 1-4 on the left, 5-8 on
 * the right. Phones: all of them in the bar (phone.css).
 */
const tiles = new Map<string, HTMLElement>();

export function renderCams(left: HTMLElement, right: HTMLElement, seats: SeatInfo[], meId: string, game: View | null, onTap: (s: SeatInfo) => void, spot: { seat: number; el: HTMLElement } | null = null) {
  const keep = new Set<string>();
  const L: HTMLElement[] = [], R: HTMLElement[] = [];
  const phone = isPhone();
  wantLooks(seats.filter(s => !s.bot).map(s => s.id));
  // People on camera come first; players in the room are a small name row with no camera.
  const order = seats.map((s, i) => ({ s, i })).sort((a, b) => Number(a.s.place === 'room') - Number(b.s.place === 'room'));
  order.forEach(({ s, i }, n) => {
    keep.add(s.id);
    let t = tiles.get(s.id);
    if (!t) {
      t = document.createElement('div');
      t.className = 'cam';
      t.innerHTML = '<div class="vid"><div class="face"></div></div><div class="cap"><span class="mic"></span><span class="nm"></span><span class="sc"></span></div><span class="badge"></span>';
      t.addEventListener('click', () => { const seat = (t as any)._seat as SeatInfo; if (seat) onTap(seat); });
      tiles.set(s.id, t);
    }
    (t as any)._seat = s;
    if (spot && spot.seat === i) { if (t.parentElement !== spot.el) spot.el.appendChild(t); }
    else (n % 2 === 0 || phone ? L : R).push(t);
    t.classList.toggle('spotlit', !!spot && spot.seat === i);
    const p = game?.players[i];
    const self = s.id === meId;
    t.style.setProperty('--c', s.color);
    t.classList.toggle('me', self);
    t.classList.toggle('here', s.place === 'room');
    t.classList.toggle('away', !s.connected);
    t.classList.toggle('done', !!p?.done);
    // Piggy Panic: who banked, who got smashed, and who has the dice.
    const pg = game?.phase.startsWith('pg') ? game.piggy : undefined;
    t.dataset.seat = String(i);
    t.classList.toggle('pgin-bank', pg?.st[i] === 'bank');
    t.classList.toggle('pgin-lost', pg?.st[i] === 'lost');
    t.classList.toggle('pgin-roll', !!pg && !pg.end && pg.roller === i);
    t.classList.toggle('talk', !s.bot && voice.isTalking(s.id, self));
    const face = t.querySelector('.face') as HTMLElement;
    if (face.dataset.id !== s.id + s.name) {
      face.dataset.id = s.id + s.name;
      face.innerHTML = s.bot ? '<span class="botface">🤖</span>' : bridge.avatarImg(s.id, s.name, 56);
    }
    (t.querySelector('.nm') as HTMLElement).innerHTML = `${s.host ? '<i class="crown" title="Host">★</i>' : ''}${esc(s.name)}${self ? ' <em>(you)</em>' : ''}`;
    (t.querySelector('.sc') as HTMLElement).textContent = p ? fmt(p.score) : s.bot ? 'Bot' : s.kid ? 'Kid' : '';
    const mic = t.querySelector('.mic') as HTMLElement | null, ml = s.bot ? null : gameLook(s.id);
    const micKey = ml ? ml.a.join(',') : '';
    if (mic && mic.dataset.k !== micKey) { mic.dataset.k = micKey; mic.innerHTML = ml && ml.a.length >= 2 ? micSvg(String(ml.a[0]), String(ml.a[1])) : ''; mic.title = ml ? ml.name : ''; }
    const badge = t.querySelector('.badge') as HTMLElement;
    badge.textContent = !s.connected ? 'Away' : p?.done || pg?.st[i] === 'bank' ? '✓' : pg && !pg.end && pg.roller === i ? '🎲' : '';
    badge.hidden = !badge.textContent;
    // Video: the player's own camera or a remote one from the voice call.
    const v = s.place === 'room' ? null : self ? voice.localVideo : voice.videos.get(s.id) ?? null;
    const box = t.querySelector('.vid') as HTMLElement;
    const cur = box.querySelector('video');
    if (cur && cur !== v) cur.remove();
    if (v && v.parentElement !== box) box.appendChild(v);
    if (v?.paused) void v.play().catch(() => {});
    t.classList.toggle('live', !!v);
  });
  for (const [col, want] of [[left, L], [right, R]] as const) {
    const have = [...col.children];
    if (have.length !== want.length || want.some((t, k) => have[k] !== t)) want.forEach(t => col.appendChild(t));
  }
  for (const [id, t] of tiles) if (!keep.has(id)) { t.querySelector('video')?.remove(); t.remove(); tiles.delete(id); }
}

export function clearCams() { for (const t of tiles.values()) { t.querySelector('video')?.remove(); t.remove(); } tiles.clear(); }
