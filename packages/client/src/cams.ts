import type { SeatInfo, View } from '@llr/rules';
import { bridge } from './launcher-bridge.js';
import { esc, fmt } from './ui.js';
import { voice } from './voice.js';

/**
 * Camera tiles around the stage, one per seat. Each tile is made once and kept, so its <video> keeps playing
 * through re-renders; only the name, score and state classes change. Desktop: seats 1-4 on the left, 5-8 on
 * the right. Phones: one strip across the top (CSS).
 */
const tiles = new Map<string, HTMLElement>();

export function renderCams(left: HTMLElement, right: HTMLElement, seats: SeatInfo[], meId: string, game: View | null, onTap: (s: SeatInfo) => void, spot: { seat: number; el: HTMLElement } | null = null) {
  const keep = new Set<string>();
  const L: HTMLElement[] = [], R: HTMLElement[] = [];
  const phone = matchMedia('(max-width: 760px)').matches;
  seats.forEach((s, i) => {
    keep.add(s.id);
    let t = tiles.get(s.id);
    if (!t) {
      t = document.createElement('div');
      t.className = 'cam';
      t.innerHTML = '<div class="vid"><div class="face"></div></div><div class="cap"><span class="nm"></span><span class="sc"></span></div><span class="badge"></span>';
      t.addEventListener('click', () => { const seat = (t as any)._seat as SeatInfo; if (seat) onTap(seat); });
      tiles.set(s.id, t);
    }
    (t as any)._seat = s;
    if (spot && spot.seat === i) { if (t.parentElement !== spot.el) spot.el.appendChild(t); }
    else (i % 2 === 0 || phone ? L : R).push(t);
    t.classList.toggle('spotlit', !!spot && spot.seat === i);
    const p = game?.players[i];
    const self = s.id === meId;
    t.style.setProperty('--c', s.color);
    t.classList.toggle('me', self);
    t.classList.toggle('away', !s.connected);
    t.classList.toggle('done', !!p?.done);
    t.classList.toggle('talk', !s.bot && voice.isTalking(s.id, self));
    const face = t.querySelector('.face') as HTMLElement;
    if (face.dataset.id !== s.id + s.name) {
      face.dataset.id = s.id + s.name;
      face.innerHTML = s.bot ? '<span class="botface">🤖</span>' : bridge.avatarImg(s.id, s.name, 56);
    }
    (t.querySelector('.nm') as HTMLElement).innerHTML = `${s.host ? '<i class="crown" title="Host">★</i>' : ''}${esc(s.name)}${self ? ' <em>(you)</em>' : ''}`;
    (t.querySelector('.sc') as HTMLElement).textContent = p ? fmt(p.score) : s.bot ? 'Bot' : s.kid ? 'Kid' : '';
    const badge = t.querySelector('.badge') as HTMLElement;
    badge.textContent = !s.connected ? 'Away' : p?.done ? '✓' : '';
    badge.hidden = !badge.textContent;
    // Video: the player's own camera or a remote one from the voice call.
    const v = self ? voice.localVideo : voice.videos.get(s.id) ?? null;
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
