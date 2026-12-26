// Piggy Panic: the stage (the pig, the dice, coins) and the Bank and Roll buttons. Unlike the other games these stay
// in the page and get updated, so an animation or a tap is never cut off by the next update from the server.
import { DICE_MS, SAFE_ROLLS, type View } from '@llr/rules';
import type { Dice3D, Hit } from './dice3d.js';
import { av } from './launcher-av.js';
import { isPhone, isSideways } from './phone.js';
import { $, $$, esc, fmt } from './ui.js';

type Pig = NonNullable<View['piggy']>;
export const isPiggyPhase = (g: View | null | undefined): g is View & { piggy: Pig } => !!g?.piggy && g.phase.startsWith('pg');
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const PIG = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<radialGradient id="pg-pink" cx="38%" cy="28%"><stop offset="0" stop-color="#FFD0E0"/><stop offset=".55" stop-color="#FB93B9"/><stop offset="1" stop-color="#DF5E92"/></radialGradient>
<symbol id="pg-pig" viewBox="0 0 560 520"><ellipse cx="280" cy="478" rx="190" ry="18" fill="#1F2340" opacity=".13"/>
<path d="M494 250c46-8 48-60 14-58-24 2-22 34 4 32" fill="none" stroke="#DF5E92" stroke-width="13" stroke-linecap="round"/>
<g fill="#D9558A"><rect x="140" y="400" width="66" height="78" rx="24"/><rect x="354" y="400" width="66" height="78" rx="24"/></g><g fill="#8E2453"><rect x="140" y="462" width="66" height="16" rx="8"/><rect x="354" y="462" width="66" height="16" rx="8"/></g>
<path d="M150 118C128 62 142 30 168 28c34 8 66 40 76 72zM410 118c22-56 8-88-18-90-34 8-66 40-76 72z" fill="#E8699B"/><path d="M168 108c-12-34-6-52 6-54 18 8 34 28 40 48zM392 108c12-34 6-52-6-54-18 8-34 28-40 48z" fill="#FFC1D6"/>
<ellipse cx="280" cy="270" rx="224" ry="186" fill="url(#pg-pink)"/><path d="M112 176c26-50 70-74 112-82" fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round" opacity=".65"/>
<rect x="226" y="88" width="108" height="17" rx="8.5" fill="#7B1D47"/><circle cx="176" cy="172" r="17" fill="#2A1330"/><circle cx="384" cy="172" r="17" fill="#2A1330"/><circle cx="182" cy="166" r="6" fill="#fff"/><circle cx="390" cy="166" r="6" fill="#fff"/>
<ellipse cx="130" cy="216" rx="25" ry="15" fill="#F0638F" opacity=".55"/><ellipse cx="430" cy="216" rx="25" ry="15" fill="#F0638F" opacity=".55"/>
<ellipse cx="280" cy="172" rx="54" ry="38" fill="#EE76A5"/><ellipse cx="262" cy="172" rx="8" ry="13" fill="#8E2453"/><ellipse cx="298" cy="172" rx="8" ry="13" fill="#8E2453"/></symbol></defs></svg>`;
/** The pig on its own, for the rules card. */
export const pigArt = (cls: string) => { if (!document.getElementById('pg-pig')) document.body.insertAdjacentHTML('beforeend', PIG); return `<svg class="${cls}" viewBox="0 0 560 520" aria-hidden="true"><use href="#pg-pig"/></svg>`; };

/* ------------------------------------------------------------------ dice */
// The 3D dice (three.js) load the first time the pig is on stage. Flat dice show until then, or where there's no 3D.
const PIPS: Record<number, number[]> = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
const flat = (v: number) => `<div class="pgflat${v === 1 ? ' one' : ''}">${PIPS[v].map(q => `<i style="grid-area:${Math.ceil(q / 3)}/${(q - 1) % 3 + 1}"></i>`).join('')}</div>`;
let dice: Dice3D | null = null;
let loading = false;
async function loadDice() {
  if (dice) return placeDice();
  if (loading) return;
  loading = true;
  try {
    const { Dice3D } = await import('./dice3d.js');
    dice = new Dice3D();
    dice.onLost = () => { dice?.canvas.remove(); dice = null; root?.classList.remove('has3d'); };
    placeDice();
  } catch { /* no 3D on this screen: the flat dice stay, and we don't try again */ }
}
function placeDice() {
  if (!dice || !root) return;
  $('.pgtray', root).append(dice.canvas);
  root.classList.add('has3d');
  dice.set(now);
  fit();
}
let now: [number, number] = [5, 2];

/* ------------------------------------------------------------------ sound (the launcher's game volume) */
let audio: AudioContext | null = null;
let knock: AudioBuffer | null = null;
function noise(ctx: AudioContext) {
  const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.07), ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
function sound(k: 'roll' | 'coin' | 'double' | 'smash', on: boolean, hits: Hit[] = []) {
  const vol = av.get().gameVolume / 100;
  if (!on || !vol) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume().catch(() => {});
    if (audio.state !== 'running') return;
    const ctx = audio, t = ctx.currentTime;
    const tone = (f: number, at: number, len: number, type: OscillatorType = 'sine', v = 0.12) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(v * vol, t + at); g.gain.exponentialRampToValueAtTime(0.0001, t + at + len);
      o.connect(g).connect(ctx.destination); o.start(t + at); o.stop(t + at + len);
    };
    // A short, dry knock each time a die really hits something.
    if (k === 'roll') for (const h of hits.slice(0, 24)) {
      const n = ctx.createBufferSource(), band = ctx.createBiquadFilter(), g = ctx.createGain(), at = t + h.at / 1000;
      n.buffer = knock ??= noise(ctx);
      band.type = 'bandpass'; band.frequency.value = 1500 + Math.random() * 900; band.Q.value = 1.4;
      g.gain.setValueAtTime(Math.min(0.9, 0.08 + h.force * 0.07) * vol, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
      n.connect(band).connect(g).connect(ctx.destination); n.start(at); n.stop(at + 0.07);
    }
    if (k === 'coin') { tone(988, 0, 0.1); tone(1319, 0.08, 0.25); }
    if (k === 'double') [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.07, 0.2));
    if (k === 'smash') { for (let i = 0; i < 14; i++) tone(900 + Math.random() * 2600, Math.random() * 0.35, 0.12, 'triangle', 0.08); tone(150, 0, 0.6, 'sawtooth', 0.12); }
  } catch { /* no sound here */ }
}

/* ------------------------------------------------------------------ stage */
const BOARD = { wide: [940, 600], small: [420, 346] } as const;
const SMALL_TRAY = 0.5; // the tray's scale on phones (style.css)
let root: HTMLElement | null = null;
let last: { key: string; p: Pig; phase: string; until: number } | null = null;
let banked = '';
const watcher = new ResizeObserver(fit);

function fit() {
  const box = root?.parentElement;
  if (!root || !box) return;
  const small = box.clientWidth < 600 || isPhone(), fixed = small && isSideways(); // sideways the height is what's scarce
  root.classList.toggle('small', small);
  const [w, h] = small ? BOARD.small : BOARD.wide;
  if (small && !fixed) box.style.height = `${Math.round((box.clientWidth * h) / w)}px`; else box.style.height = '';
  const k = Math.min(box.clientWidth / w, (small && !fixed ? Infinity : box.clientHeight) / h);
  root.style.transform = `translate(${(box.clientWidth - w * k) / 2}px, ${small && !fixed ? 0 : (box.clientHeight - h * k) / 2}px) scale(${k})`;
  // The dice are drawn at the size they're really shown at (at most 2x), so they stay sharp and cheap.
  dice?.size(k * (small ? SMALL_TRAY : 1) * Math.min(2, devicePixelRatio || 1));
}

function mount(stage: HTMLElement) {
  stage.innerHTML = `<div class="pg"><div class="pghd"><span class="pgzone"></span><span class="pgcount"></span></div>
    <div class="pgpig"><div class="pgbody">${pigArt('pgart')}<svg class="pgart pgcracks" viewBox="0 0 560 520" aria-hidden="true"><path d="M112 372l34-26-8-30 30-16"/><path d="M462 330l-36-8 4-32-28-12"/><path d="M330 446l-14-34 24-14-10-22"/><path d="M200 98l12 26-16 18"/></svg><div class="pgpot"><b></b><span>in the pot</span></div></div></div>
    <div class="pgtray"><div class="pgflats"></div></div>
    <div class="pgsay" aria-live="polite"><b></b><span></span></div>
    <div class="pgtrail"></div>
    <div class="pgfoot"><span></span><div class="pgbar"><i></i></div></div></div>`;
  stage.classList.add('pgstage');
  root = $('.pg', stage); last = null; banked = '';
  watcher.disconnect(); watcher.observe(stage);
  faces(now);
  fit();
  void loadDice();
}
/** Another screen takes the stage: undo what the pig changed on it. */
export function leavePiggy(stage: HTMLElement) {
  if (!stage.classList.contains('pgstage')) return;
  stage.classList.remove('pgstage', 'hot'); stage.style.height = '';
  watcher.disconnect(); root = null; last = null;
}

function faces(d: [number, number]) {
  now = d;
  $('.pgflats', root!).innerHTML = d.map(flat).join('');
  dice?.set(d);
}
/** Throw the dice so they land on `to`. Everyone at the table sees the same throw. Returns when they bounce. */
function spin(to: [number, number], left: number, seed: number): Hit[] {
  if (calm.matches || left < 300) { faces(to); return []; }
  now = to;
  $('.pgflats', root!).innerHTML = to.map(flat).join('');
  if (dice) return dice.roll(to, seed, DICE_MS, Math.max(0, DICE_MS - left));
  $$('.pgflat', root!).forEach((c, i) => c.animate([{ transform: `translate(${i ? 90 : 160}px,260px) rotate(${i ? 700 : -620}deg)` }, { transform: 'none' }], { duration: left * 0.8, easing: 'cubic-bezier(.15,.7,.25,1)' }));
  return [300, 520, 760, 900].map((at, i) => ({ at, force: 6 - i }));
}
/** Coins fly from the pig to a player's tile, or burst out of it. */
function coins(to: Element | null, n: number) {
  if (calm.matches || !root) return;
  const at = (e: Element) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const [x, y] = at($('.pgpot', root));
  const size = root.getBoundingClientRect().width / 26;
  for (let i = 0; i < n; i++) {
    const c = document.createElement('i');
    c.className = 'pgcoin'; c.style.width = c.style.height = `${size}px`;
    document.body.append(c);
    const [tx, ty] = to ? at(to) : [x + (Math.random() - 0.5) * size * 26, y + size * 14];
    const top = Math.min(y, ty) - size * (to ? 2 : 2 + Math.random() * 6);
    c.animate([{ transform: `translate(${x}px,${y}px)` }, { transform: `translate(${(x + tx) / 2}px,${top}px)`, offset: 0.45 }, { transform: `translate(${tx}px,${ty}px) rotate(300deg)`, opacity: to ? 1 : 0 }],
      { duration: to ? 600 : 900 + Math.random() * 500, delay: i * 50, fill: 'both' }).onfinish = () => c.remove();
  }
}
function smash() {
  const pig = $('.pgpig', root!);
  if (calm.matches) return;
  const n = 12;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2, mid = (a + b) / 2;
    const edge = (t: number) => `${50 + Math.cos(t) * 90}% ${52 + Math.sin(t) * 90}%`;
    const s = document.createElement('div');
    s.className = 'pgshard'; s.style.clipPath = `polygon(50% 52%,${edge(a)},${edge(b)})`; s.innerHTML = pigArt('pgart');
    pig.append(s);
    s.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${Math.cos(mid) * 170}px,${Math.sin(mid) * 150 - 60}px) rotate(${(Math.random() - 0.5) * 120}deg)`, opacity: 1, offset: 0.45 }, { transform: `translate(${Math.cos(mid) * 250}px,480px) rotate(${(Math.random() - 0.5) * 300}deg)`, opacity: 0 }],
      { duration: 1500, easing: 'ease-out', fill: 'both' }).onfinish = () => s.remove();
  }
  coins(null, 18);
}

const names = (g: View, seats: number[]) => (seats.length === 1 ? esc(g.players[seats[0]].name) : `${seats.length} players`);
function words(g: View, p: Pig): [string, string] {
  const roller = p.roller != null ? esc(g.players[p.roller].name) : '';
  const mine = p.roller != null && p.roller === g.you;
  if (g.phase === 'pgDice') return [`${roller} is rolling…`, ''];
  if (g.phase === 'pgEnd') {
    if (p.end === 'safe') return ['Everyone banked!', 'The pig lives to see another round'];
    const n = p.st.filter(x => x === 'lost').length;
    return [`${esc(g.players[p.last].name)} rolled a 7!`, `${n} ${n === 1 ? 'player loses' : 'players lose'} ${fmt(p.lost)}`];
  }
  if (banked) return [banked, g.phase === 'pgRoll' ? (mine ? 'Your roll!' : `${roller} has the dice`) : ''];
  if (g.phase === 'pgRoll') return [mine ? 'Your roll!' : `${roller}’s roll`, g.players[p.roller!].bot ? '' : 'Tap Roll to throw the dice'];
  const h = p.hist[p.hist.length - 1];
  if (!h) return [`Round ${g.segment.round}`, `${SAFE_ROLLS} safe rolls to start`];
  const [a, b] = p.dice!, who = esc(g.players[p.last].name);
  if (h.kind === 'double') return [`Doubles! ${fmt(p.pot / 2)} becomes ${fmt(p.pot)}`, `${who} rolled ${a} and ${b}`];
  if (h.kind === 'safe7') return ['A safe 7: +70!', `${who} rolled ${a} and ${b}`];
  return [`${who} adds ${h.sum}`, a === b ? `${a} and ${b}. Doubles only double after roll ${SAFE_ROLLS}` : `${a} and ${b}`];
}

/** Draw the pig's phases. `left` is the time left in this phase, `loud` is false on phones in the same room as a TV. */
export function renderPiggy(stage: HTMLElement, g: View, o: { left: number; loud: boolean }) {
  if (!root || root.parentElement !== stage) mount(stage);
  const el = root!, p = g.piggy!, was = last && last.key === `${g.si}` ? last : null;
  const newPhase = !was || was.phase !== g.phase || was.until !== g.until;
  const hot = p.rollN >= SAFE_ROLLS && !p.end;
  stage.classList.toggle('hot', hot);

  // Who banked since the last update? Coins go to them, and the stage says so until the next roll.
  const out = was ? p.st.map((x, i) => (x === 'bank' && was.p.st[i] === 'in' ? i : -1)).filter(i => i >= 0) : [];
  if (out.length) {
    banked = `${names(g, out)} banked ${fmt(p.got[out[0]])}!`;
    if (!el.classList.contains('small')) out.slice(0, 6).forEach(i => { const t = document.querySelector(`.cam[data-seat="${i}"]`); if (t?.getClientRects().length) coins(t, 3); });
    sound('coin', o.loud);
  }
  if (g.phase === 'pgDice' || g.phase === 'pgEnd' || !was) banked = out.length ? banked : '';

  const zone = $('.pgzone', el);
  const safe = SAFE_ROLLS - p.rollN;
  zone.textContent = p.end === 'smash' ? 'Smashed!' : p.end === 'safe' ? 'Safe!' : hot ? 'Danger! A 7 smashes the pig' : `${safe} safe ${safe === 1 ? 'roll' : 'rolls'} left: a 7 is worth 70`;
  zone.classList.toggle('bad', hot || p.end === 'smash');
  $('.pgcount', el).textContent = g.segment.label.split(' · ')[1] ?? '';

  // The pot, and a pig that grows with it and cracks once it's in danger.
  const pot = $('.pgpot', el), body = $('.pgbody', el);
  pot.className = `pgpot${p.pot > 99999 ? ' xs' : p.pot > 999 ? ' sm' : ''}`;
  $('b', pot).textContent = fmt(p.pot);
  const z = Math.min(1.08, 0.8 + Math.log10(1 + p.pot) * 0.09);
  body.style.transform = `scale(${z})`;
  body.style.visibility = p.end === 'smash' ? 'hidden' : '';
  $$('.pgcracks path', el).forEach((c, i) => (c.style.opacity = i < p.rollN - SAFE_ROLLS + 1 && p.rollN >= SAFE_ROLLS ? '1' : '0'));

  if (newPhase) {
    if (g.phase === 'pgDice') sound('roll', o.loud, spin(p.dice!, Math.min(o.left, DICE_MS), g.si * 1000 + p.rollN * 7 + p.pot));
    else if (p.dice) faces(p.dice);
    if (g.phase === 'pgEnd' && p.end === 'smash') { smash(); sound('smash', o.loud); }
    if (g.phase === 'pgBank' && was && p.rollN > was.p.rollN) {
      if (!calm.matches) body.animate([{ transform: `scale(${z * 1.1},${z * 0.9})` }, { transform: `scale(${z * 0.95},${z * 1.07})` }, { transform: `scale(${z})` }], { duration: 420 });
      sound(p.hist[p.hist.length - 1].kind === 'double' ? 'double' : 'coin', o.loud);
    }
    const bar = $('.pgbar i', el);
    bar.getAnimations().forEach(a => a.cancel());
    if ((g.phase === 'pgBank' && p.rollN) || (g.phase === 'pgRoll' && !g.players[p.roller!].bot)) bar.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: Math.max(1, o.left) });
  }
  const [head, sub] = words(g, p);
  const say = $('.pgsay', el);
  const html = `<b>${head}</b><span>${sub}</span>`;
  if (say.dataset.k !== html) { say.dataset.k = html; say.innerHTML = html; }
  $('.pgtrail', el).innerHTML = p.hist.length ? `<em>This round</em>${p.hist.slice(-9).map(h => `<i class="${h.kind}">${h.kind === 'smash' ? '7!' : h.kind === 'double' ? '×2' : `+${h.kind === 'safe7' ? 70 : h.sum}`}</i>`).join('')}` : '';
  $('.pgfoot span', el).textContent = `${p.st.filter(x => x === 'in').length} still in · ${p.st.filter(x => x === 'bank').length} banked`;
  last = { key: `${g.si}`, p, phase: g.phase, until: g.until };
}

/* ------------------------------------------------------------------ the Bank and Roll buttons */
export function renderPiggyCtrl(ctrl: HTMLElement, g: View, o: { host: boolean; send: (type: string, data?: unknown) => void }) {
  let el = ctrl.querySelector<HTMLElement>('.pgctl');
  if (!el) {
    ctrl.innerHTML = `<div class="pgctl"><div class="pgme"><div class="pgnote"></div><div class="pgbig"></div><span class="muted"></span></div>
      <button class="pgbank" type="button"><b></b><small></small></button><button class="pgroll" type="button"></button><button class="btn ghost small" type="button" data-pgskip>Skip</button></div>`;
    el = $('.pgctl', ctrl);
    $('.pgbank', el).onclick = () => o.send('act', { t: 'pgBank' });
    $('.pgroll', el).onclick = () => o.send('act', { t: 'pgRoll' });
    $('[data-pgskip]', el).onclick = () => o.send('skip');
  }
  const p = g.piggy!, me = g.you!, st = p.st[me], dice = g.phase === 'pgDice', mine = p.roller === me && st === 'in';
  const text = (sel: string, t: string) => { const e = $(sel, el!); if (e.textContent !== t) e.textContent = t; };
  const note = $('.pgnote', el), bank = $<HTMLButtonElement>('.pgbank', el), roll = $<HTMLButtonElement>('.pgroll', el);
  const hot = p.rollN >= SAFE_ROLLS, safe = SAFE_ROLLS - p.rollN;
  note.className = `pgnote ${st === 'bank' ? 'good' : st === 'lost' || hot ? 'bad' : 'good'}`;
  text('.pgnote', st === 'bank' ? 'Safe! You banked' : st === 'lost' ? 'The pig smashed before you banked' : hot ? 'The next roll could smash it' : `Safe rolls left: ${safe}`);
  text('.pgbig', fmt(st === 'bank' ? p.got[me] : st === 'lost' ? 0 : p.pot));
  text('.pgme .muted', st === 'bank' ? (p.end === 'smash' ? 'Just in time! The pig smashed.' : `The pot is now ${fmt(p.pot)}. You’re out until the next round.`)
    : st === 'lost' ? `You had ${fmt(p.lost)} in the pot. Nothing this round.`
      : mine || p.roller == null ? 'in the pot' : `in the pot · ${g.players[p.roller].name} ${dice ? 'is rolling' : 'rolls next'}`);
  bank.hidden = st !== 'in'; bank.disabled = dice || !p.pot;
  text('.pgbank b', dice ? 'Rolling…' : 'BANK');
  text('.pgbank small', dice ? 'Too late to bank this one' : p.pot ? `Keep ${fmt(p.pot)} points` : 'Nothing in the pot yet');
  roll.hidden = !mine || dice; roll.disabled = g.phase !== 'pgRoll';
  text('.pgroll', roll.disabled ? 'You roll next…' : 'Your turn: roll!');
  $('[data-pgskip]', el).hidden = !o.host || g.phase !== 'pgEnd';
}
