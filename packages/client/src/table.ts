import type { Room } from 'colyseus.js';
import { onLooksChange } from './cosmetics.js';
import {
  ANSWER_MAX, BIG_OVER, GAME_INFO, LEVEL_LABEL, LIE_MAX, MAX_SEATS, MODE_INFO, MODES, PIGGY_ROUNDS, isBig, rankable,
  type ChatLine, type GalleryArt, type Level, type Mode, type Place, type SeatInfo, type TableSettings, type TableView, type View,
} from '@llr/rules';
import { clearCams, renderCams } from './cams.js';
import { chips, gains, introHow, newCtrl, newStage, phoneQ, setGalleryArt, who, whoList } from './games.js';
import { wireDraw } from './draw.js';
import { isPiggyPhase, leavePiggy, pigArt, renderPiggy, renderPiggyCtrl } from './piggy.js';
import { turnAlerts } from './launcher-turn.js';
import { av } from './launcher-av.js';
import { bridge } from './launcher-bridge.js';
import { isKid, myStats, ranksOf, type BoardRow, type Stats } from './launcher.js';
import { getMe, goHub } from './main.js';
import { isPhone, watchPhone } from './phone.js';
import { authed, forget, rejoin, remember } from './net.js';
import { $, $$, esc, fmt, modal, signed, toast } from './ui.js';
import { voice } from './voice.js';
import { rankTag } from './rank-badge.js';

let room: Room | null = null;
let T: TableView | null = null;
let offset = 0;
let chat: ChatLine[] = [];
let ratings: { playerId: string; ladder: string; before: number; after: number }[] | null = null;
let voiceErr = '';
let voiceKey = '';
let stageKey = '';
let ctrlKey = '';
const editing = new Set<string>();
/** In the room with the TV, or somewhere else? Null until they answer. Kept for this table through a reload. */
let place: Place | null = null;
let placeAsked = false;
let placeSent = '';
let wired = false;
let tickT = 0;

const MIC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
const CAM = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 7h12v10H3zM15 10l6-3v10l-6-3"/></svg>';
const SLASH = '<svg class="slash" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 4l16 16"/></svg>';

const now = () => Date.now() + offset;
/** Piggy Panic is all dice: no prompts to pick a level for. */
const hasPrompts = (m: Mode) => m !== 'piggy';
const modeName = (m: Mode) => (m === 'show' ? 'Full show' : MODE_INFO[m].name);

/* ------------------------------------------------------------------ joining and leaving */
export async function enter(roomId: string, watch: boolean) {
  const r = await authed().joinById(roomId, { watch });
  adopt(r, watch);
}

/** Phones sleep and Wi-Fi drops: keep trying for as long as the server holds the seat. */
const RETRY_MS = 5 * 60_000;
let lastPong = 0;
let retryNow: (() => void) | null = null;

async function reconnect(r: Room, watch: boolean) {
  $('#backing').hidden = false;
  const until = Date.now() + RETRY_MS;
  let token: string | null = r.reconnectionToken, gone = 0;
  while (room === r && Date.now() < until) {
    try {
      const back = await rejoin(token, r.roomId, watch);
      if (room !== r) return void back.leave(true); // they left while we were knocking
      return adopt(back, watch);
    } catch (e: any) {
      const m = String(e?.message ?? '');
      if (/removed you/.test(m)) break;
      if (/not found/i.test(m) && ++gone >= 3) break; // the table closed (or the server restarted)
    }
    await new Promise<void>(ok => { retryNow = ok; setTimeout(ok, 2000); });
  }
  if (room !== r) return;
  dropTable();
  toast('Lost the connection to the table.', { error: true });
  goHub();
}

/** Forget the table on this screen. */
function dropTable() {
  room = null; forget();
  $('#backing').hidden = true;
  void voice.leave(); voiceKey = '';
  bridge.setTable(null);
  clearCams();
}

/** A phone that slept can hold a connection that's already dead: ask, and hang up if nobody answers. */
function checkLine() {
  const r = room;
  if (!r || !$('#backing').hidden) return retryNow?.();
  const asked = Date.now();
  try { r.send('ping'); } catch { /* closed */ }
  setTimeout(() => { if (room === r && $('#backing').hidden && lastPong < asked) r.connection.close(); }, 4000);
}

let awake: { released: boolean } | null = null;
/** Keep the screen on at a table, so a phone doesn't lock while its owner waits. */
async function stayAwake() {
  if (!room || document.visibilityState !== 'visible' || (awake && !awake.released)) return;
  try { awake = await (navigator as any).wakeLock.request('screen'); } catch { awake = null; /* not on this browser */ }
}

export function adopt(r: Room, watch = false) {
  wire();
  $('#backing').hidden = true;
  lastPong = Date.now();
  room = r; T = null; chat = []; ratings = null; ranksKey = mineKey = ''; stageKey = ''; ctrlKey = ''; editing.clear();
  remember(r, watch);
  void stayAwake();
  const was = sessionStorage.getItem(placeKey(r.roomId));
  place = was === 'room' || was === 'remote' ? was : null; placeAsked = false; placeSent = '';
  $('#chatLog').innerHTML = '';
  r.onMessage('view', (v: TableView) => { offset = v.now - Date.now(); T = v; render(); });
  r.onMessage('chatHistory', (lines: ChatLine[]) => { chat = lines; renderChat(); });
  r.onMessage('chat', (l: ChatLine) => { chat.push(l); if (chat.length > 150) chat.shift(); renderChat(); if (!l.sys && l.name !== getMe().name) chatSeen(true); });
  r.onMessage('notice', (n: { text: string; error?: boolean }) => toast(n.text, { error: n.error }));
  r.onMessage('error', (t: string) => toast(String(t), { error: true }));
  r.onMessage('ratings', (d: { ratings?: typeof ratings }) => { ratings = d.ratings ?? []; stageKey = ''; render(); });
  r.onMessage('gallery', (g: GalleryArt) => { setGalleryArt(g); stageKey = ''; ctrlKey = ''; if (T) render(); });
  r.onMessage('pong', () => { lastPong = Date.now(); });
  r.onLeave(code => {
    if (room !== r) return;
    if (![1000, 4000, 4001, 4002].includes(code)) return void reconnect(r, watch);
    dropTable();
    if (code === 4001) toast('The host removed you from the table.', { error: true });
    if (code === 4002) toast('You’re playing on another screen now.');
    goHub();
  });
  clearInterval(tickT);
  tickT = window.setInterval(tickClock, 250);
}

function leaveTable() {
  const r = room;
  const go = () => { dropTable(); void r?.leave(true); goHub(); };
  if (T?.status === 'playing' && T.you != null) {
    const m = modal(`<h2>Leave the show?</h2><p>Your answers will fill in automatically, and a ranked show counts you as leaving early.</p><div class="row2"><button class="btn ghost wide" id="lvNo">Stay</button><button class="btn coral wide" id="lvYes">Leave</button></div>`);
    $('#lvNo', m.el).onclick = () => m.close();
    $('#lvYes', m.el).onclick = () => { m.close(); go(); };
  } else go();
}

function wire() {
  if (wired) return;
  wired = true;
  $('#leaveBtn').onclick = leaveTable;
  $('#backQuit').onclick = () => { dropTable(); goHub(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkLine(); void stayAwake(); } });
  addEventListener('online', checkLine);
  addEventListener('pointerdown', () => void stayAwake()); // some browsers only allow it after a tap
  setInterval(() => { if (room && document.visibilityState === 'visible') checkLine(); }, 15_000);
  $('#tableAv').onclick = () => av.open();
  $('#placeBtn').onclick = askPlace;
  $('#micBtn').onclick = () => void toggle('mic');
  $('#camBtn').onclick = () => void toggle('cam');
  $('#chatBtn').onclick = () => { document.body.classList.toggle('chatopen'); chatSeen(); };
  $('#menuBtn').onclick = openMenu;
  $('#chatForm').addEventListener('submit', e => {
    e.preventDefault();
    const i = $('#chatIn') as HTMLInputElement;
    if (!i.value.trim() || !room) return;
    room.send('chat', { text: i.value });
    i.value = '';
  });
  $('#stage').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rm]');
    if (!b || !T) return;
    const s = T.seats[Number(b.dataset.rm)];
    if (s?.bot) return room?.send('removeSeat', { seat: Number(b.dataset.rm) });
    if (!s) return;
    const m = modal(`<h2>Remove ${esc(s.name)}?</h2><p class="muted">They leave this table and can't come back to it tonight.</p><div class="row2"><button class="btn ghost wide" id="rmNo">Keep them</button><button class="btn coral wide" id="rmYes">Remove</button></div>`);
    $('#rmNo', m.el).onclick = () => m.close();
    $('#rmYes', m.el).onclick = () => { removePlayer(s); m.close(); };
  });
  voice.onChange(() => { renderAv(); if (T) cams(); });
  watchPhone(() => { if (T) { cams(); renderAv(); layout(); } });
  addEventListener('resize', () => { fitStage(); fitCams(); });
  bridge.onChange(() => { if (T && !T.game) { stageKey = ''; render(); } });
  // Typing in the controller: Enter sends.
  $('#ctrl').addEventListener('keydown', e => {
    const el = e.target as HTMLElement;
    if (e.key === 'Enter' && el.matches('input[data-in]')) { e.preventDefault(); (el.parentElement?.querySelector('[data-send]') as HTMLElement | null)?.click(); }
  });
}

/* ------------------------------------------------------------------ in the room, or somewhere else? */
const placeKey = (roomId: string) => `llr-place:${roomId}`;

/** Asked at big tables, tables on a TV, and on phones that scanned the TV's code. Small tables on camera work as always. */
const asksPlace = () => !!T && !bridge.isTv && (place !== null || bridge.quiet || T.tv || T.seats.length > BIG_OVER);

function syncPlace() {
  if (!T || !room) return;
  // The server keeps it with the seat, so a new seat (next show, or back after a drop) needs it again.
  const seat = T.you == null ? null : T.seats[T.you];
  if (place && seat && seat.place !== place) {
    const sent = `${room.sessionId}:${T.you}:${place}`;
    if (placeSent !== sent) { placeSent = sent; room.send('place', { place }); }
  } else placeSent = '';
  // Never pop up over someone's answer: people already playing get asked when the show ends.
  if (!place && !placeAsked && asksPlace() && (T.status !== 'playing' || bridge.quiet || T.youAudience) && $('#M').hidden) askPlace();
}

function askPlace() {
  placeAsked = true;
  const m = modal(`<h2>Where are you playing from?</h2>
    <div class="col places">
      <button class="placebtn${place === 'room' ? ' on' : ''}" data-place="room"><b>In the room</b><span>I'm with the TV or the other players. No mic or camera.</span></button>
      <button class="placebtn${place === 'remote' ? ' on' : ''}" data-place="remote"><b>Somewhere else</b><span>I'm joining from another place. Use my mic and camera.</span></button>
    </div>`);
  $$('[data-place]', m.el).forEach(b => (b.onclick = () => { m.close(); void setPlace(b.dataset.place as Place); }));
}

async function setPlace(p: Place) {
  if (!room) return;
  place = p;
  sessionStorage.setItem(placeKey(room.roomId), p);
  voiceKey = ''; voiceErr = '';
  if (p === 'room') await voice.leave();
  ctrlKey = '';
  render();
}

/* ------------------------------------------------------------------ voice and cameras */
async function ensureVoice() {
  if (!T || !room) return;
  // In the room: no voice call at all, or everyone would echo. Not answered yet: wait, unless they're already talking.
  if (!bridge.isTv && (place === 'room' || (!place && asksPlace() && !voice.room))) return;
  const seated = T.you != null;
  const key = `table:${T.roomId}`;
  if (voiceKey === key + seated) return;
  voiceKey = key + seated;
  try {
    voiceErr = '';
    if (voice.key === key) await voice.leave();
    await voice.join(key, { mic: seated, cam: seated });
  } catch (e: any) {
    voiceErr = e?.message || 'Voice is unavailable';
  }
  // They said "In the room" while the call was still connecting.
  if (place === 'room') await voice.leave();
  renderAv();
}

async function toggle(kind: 'mic' | 'cam') {
  if (!voice.room) {
    voiceKey = '';
    await ensureVoice();
    if (!voice.room) return toast(voiceErr || 'Voice is unavailable', { error: true });
  }
  if (kind === 'mic') await voice.setMic(!voice.micOn);
  else await voice.setCamera(!voice.camOn);
}

function renderAv() {
  const down = !voice.room;
  const off = asksPlace() && place !== 'remote' && !voice.room; // in the room, or not answered yet
  for (const id of ['#micBtn', '#camBtn', '#tableAv']) $(id).hidden = off;
  const pb = $('#placeBtn');
  pb.hidden = !asksPlace();
  pb.textContent = place === 'room' ? 'In the room' : place === 'remote' ? 'Remote' : 'Where are you?';
  for (const [id, on, label, icon] of [['#micBtn', voice.micOn, 'Mic', MIC], ['#camBtn', voice.camOn, 'Camera', CAM]] as const) {
    const b = $(id);
    b.className = `avbtn ${down ? 'down' : on ? 'on' : 'off'}`;
    b.innerHTML = `<span class="ic">${icon}${!on || down ? SLASH : ''}</span><span class="lb">${label} ${down ? 'off' : on ? 'on' : 'off'}</span>`;
    b.title = down ? `${label}: ${voiceErr || 'not connected'} (tap to try again)` : `${label} is ${on ? 'on' : 'off'}`;
  }
}

function cams() {
  if (!T) return;
  const g = T.game;
  const slot = g?.phase === 'act' && g.charades ? document.getElementById('spotSlot') : null;
  const left = isPhone() ? $('#seatBar') : $('#camsL');
  const actor = slot && g ? T.seats[g.charades!.actor] : null;
  if (slot && actor?.place === 'room') {
    // Nothing to show on camera: everyone in the room looks up from their screen.
    if (!slot.querySelector('.inroom')) slot.innerHTML = `<div class="inroom" style="--c:${actor.color}">${bridge.avatarImg(actor.id, actor.name, 110)}<b>Look at ${esc(actor.id === getMe().id ? 'you' : actor.name)}!</b><span>Acting in the room, not on camera</span></div>`;
    return renderCams(left, $('#camsR'), T.seats, getMe().id, g, tapSeat);
  }
  slot?.querySelector('.inroom')?.remove();
  renderCams(left, $('#camsR'), T.seats, getMe().id, g, tapSeat, slot && g ? { seat: g.charades!.actor, el: slot } : null);
}

function tapSeat(s: SeatInfo) {
  if (!T || !room) return;
  const self = s.id === getMe().id;
  if (self) return;
  if (s.bot) {
    if (T.host && T.status === 'waiting') room.send('removeSeat', { seat: T.seats.indexOf(s) });
    return;
  }
  const muted = voice.mutedByMe.has(s.id);
  const m = modal(`<h2>${bridge.avatarImg(s.id, s.name, 32)}${esc(s.name)}</h2>
    <div class="col">
      <button class="btn ghost wide" id="sMute">${muted ? 'Unmute' : 'Mute'} their voice for me</button>
      <button class="btn ghost wide" id="sReport">Report to the site admins</button>
      ${T.host ? '<button class="btn coral wide" id="sKick">Remove from this table</button>' : ''}
    </div>`);
  $('#sMute', m.el).onclick = () => { voice.setMuted(s.id, !muted); m.close(); };
  $('#sReport', m.el).onclick = () => { m.close(); report(s.id, s.name); };
  const k = $('#sKick', m.el); if (k) k.onclick = () => { removePlayer(s); m.close(); };
}

function removePlayer(s: SeatInfo) {
  room?.send('kick', { playerId: s.id });
  bridge.kicked(s.id);
}

function report(id: string, name: string) {
  const reasons = ['Mean or rude', 'Not okay for kids', 'Camera', 'Something else'];
  const m = modal(`<h2>Report ${esc(name)}</h2><p class="muted">The site admins see this with the table's recent chat and answers.</p>
    <div class="seg wrap" id="rsn">${reasons.map((r, i) => `<button type="button" class="${i === 0 ? 'on' : ''}">${r}</button>`).join('')}</div>
    <label class="fl">More detail (optional)<input id="rTxt" maxlength="300"></label>
    <button class="btn coral wide" id="rGo">Send report</button>`);
  let reason = reasons[0];
  $$('#rsn button', m.el).forEach(b => (b.onclick = () => { reason = b.textContent!; $$('#rsn button', m.el).forEach(x => x.classList.toggle('on', x === b)); }));
  $('#rGo', m.el).onclick = () => { room?.send('report', { about: id, reason, text: ($('#rTxt', m.el) as HTMLInputElement).value }); m.close(); };
}

/* ------------------------------------------------------------------ chat */
function renderChat() {
  const log = $('#chatLog');
  log.innerHTML = chat.slice(-60).map(l => l.sys ? `<div class="cl sys">${esc(l.text)}</div>` : `<div class="cl"><b>${esc(l.name)}</b> ${esc(l.text)}</div>`).join('');
  log.scrollTop = log.scrollHeight;
}

/** Phones keep the chat behind a button: a dot says there's something new in it. */
function chatSeen(fresh = false) { $('#chatDot').hidden = !fresh || document.body.classList.contains('chatopen'); }

/* ------------------------------------------------------------------ the phone's menu: what the bar has no room for */
function openMenu() {
  if (!T) return;
  const t = T, playing = t.status === 'playing' && !!t.game && t.game.phase !== 'over';
  const invite = t.status === 'waiting' && !t.youAudience ? bridge.inviteButtonHtml('Invite friends', 'btn ghost wide') : '';
  const m = modal(`<h2>${esc(t.settings.name || 'Show table')}</h2><p class="muted small">${$('#tSub').innerHTML}</p>
    <div class="menu">
      ${invite}
      ${playing && t.host ? '<button class="btn ghost wide" data-m="skip">Skip the timer</button>' : ''}
      ${asksPlace() ? `<button class="btn ghost wide" data-m="place">${place === 'room' ? 'You’re in the room' : place === 'remote' ? 'You’re somewhere else' : 'Where are you?'}</button>` : ''}
      <button class="btn ghost wide" data-m="av">Sound and video</button>
      ${bridge.ownMenu ? '<button class="btn ghost wide" data-m="friends">Friends</button><button class="btn ghost wide" data-m="launcher">Launcher menu</button>' : ''}
    </div>
    <div class="row2"><button class="btn coral wide" data-m="leave">Leave table</button><button class="btn teal wide" data-m="back">Back to the game</button></div>`);
  const run: Record<string, () => void> = {
    skip: () => room?.send('skip'), place: askPlace, av: () => av.open(), friends: () => bridge.openLauncher('friends'), launcher: () => bridge.openLauncher('menu'), leave: leaveTable, back: () => {},
  };
  $$('[data-m]', m.el).forEach(b => (b.onclick = () => { m.close(); run[b.dataset.m!](); }));
}

/* ------------------------------------------------------------------ main render */
function tickClock() {
  const g = T?.game;
  const c = $('#clock');
  if (!g || !g.until || g.phase === 'over' || g.phase === 'pgDice' || g.phase === 'pgEnd') { c.hidden = true; return; }
  const left = Math.max(0, Math.ceil((g.until - now()) / 1000));
  c.hidden = false;
  c.textContent = String(left);
  c.classList.toggle('hurry', left <= 5 && ['write', 'vote', 'finalVote', 'pick', 'clue', 'oddVote', 'steal', 'poll', 'draw', 'title', 'titlePick', 'act', 'pgRoll'].includes(g.phase));
}

function render() {
  if (!T) return;
  const g = T.game;
  $('#tName').textContent = T.settings.name || 'Show table';
  const lvl: Level = g ? g.level : T.kidsLock ? 'kids' : T.settings.level;
  $('#tSub').textContent = [modeName(T.settings.mode), hasPrompts(T.settings.mode) ? `${LEVEL_LABEL[lvl]} prompts` : '', g ? (g.ladder ? 'Ranked' : 'Casual') : T.settings.ranked ? 'Ranked' : 'Casual', g && g.phase !== 'over' ? (g.mode === 'piggy' ? g.segment.label.split(' · ')[1] : g.segment.label) : ''].filter(Boolean).join(' · ');
  if (T.youAudience) bridge.setTable(null);
  else bridge.setTable({ id: T.roomId, name: T.settings.name, mode: modeName(T.settings.mode), ladder: MODE_INFO[T.settings.mode].ladder ?? undefined, status: T.picking ? 'over' : T.status === 'waiting' ? 'waiting' : T.status === 'over' ? 'over' : 'playing', host: !!T.host, openSeats: T.status === 'waiting' ? Math.max(0, MAX_SEATS - T.seats.length) : 0 });
  document.body.classList.toggle('audience', T.youAudience);
  document.body.classList.toggle('crowd', T.seats.length > BIG_OVER);
  syncPlace();
  void ensureVoice();
  renderAv();
  tickClock();

  const pig = isPiggyPhase(g);
  turnAlerts.report(pig && g.phase === 'pgRoll' && T.status === 'playing' ? { key: `${g.si}:${g.piggy!.rollN}:${g.piggy!.roller}`, isMe: g.piggy!.roller === g.you, name: g.players[g.piggy!.roller!].name } : null);
  loadRanks();
  const sk = JSON.stringify([T.status, T.picking, T.picking && T.tonight, T.seats.map(s => [s.id, s.host, s.connected, s.place]), T.settings, T.kidsLock, T.rankedNote, T.audience.length, stageData(g), !!ratings]);
  if (pig) {
    stageKey = '';
    $('#stage').dataset.phase = g.phase;
    renderPiggy($('#stage'), g, { left: Math.max(0, g.until - now()), loud: bridge.isTv || place !== 'room' });
  } else if (sk !== stageKey) {
    stageKey = sk;
    // A camera tile shown in the charades spotlight goes back to its column before the stage is replaced, so its video survives.
    $$('#stage .cam').forEach(t => $('#camsL').appendChild(t));
    leavePiggy($('#stage'));
    $('#stage').innerHTML = !g ? waitingStage() : stage(g);
    $('#stage').dataset.phase = g?.phase ?? 'waiting';
    fitStage();
  }
  cams();
  fitCams();
  const ck = JSON.stringify([T.status, T.picking, T.you, T.host, T.youAudience, T.late, T.settings, T.seats.length, ctrlData(g), [...editing]]);
  if (pig && g.you != null && !T.late) {
    ctrlKey = '';
    renderPiggyCtrl($('#ctrl'), g, { host: T.host, send: (type, data) => room?.send(type, data) });
  } else if (ck !== ctrlKey) { ctrlKey = ck; paintCtrl(!g ? waitingCtrl() : ctrl(g)); }
  layout();
}

/** Screens where the controller has everything on it, so on a phone it takes the whole screen. */
const SOLO = ['write', 'vote', 'finalVote', 'pick', 'poll', 'draw', 'cwClue', 'cwGuess', 'buzz', 'gallery', 'oddVote'];
/** Which parts of the table a phone shows, and how (phone.css). */
function layout() {
  const c = $('.centre').classList, g = T?.game ?? null, el = $('#ctrl');
  const input = isPiggyPhase(g) || !!$('#ctrl [data-in], #ctrl [data-vote], #ctrl [data-pick], #ctrl [data-fav], #ctrl [data-guessr], #ctrl [data-fpick], #ctrl [data-accuse], #ctrl [data-yes], #ctrl [data-tpick], #ctrl #drawPad, #ctrl [data-buzz], #ctrl [data-cwtap], #ctrl [data-cwclue], #ctrl [data-next], #ctrl .actbox');
  const solo = !!g && SOLO.includes(g.phase) && (input || !!$('.cwgrid', el));
  c.toggle('input', input);
  c.toggle('solo', solo);
  c.toggle('typing', !!$('[data-in]', el));
  c.toggle('msgonly', !!g && !input && !solo);
  // Hands free: everyone's faces get more room in the bar.
  document.body.classList.toggle('handsfree', !input && !solo && T?.status === 'playing');
}

/** On a TV the launcher keeps the join code in the bottom right corner (Game-Launcher public/tv.html): shrink the players' columns to stay clear of it. */
const QR_CARD = 0.3; // of the screen's height
function fitCams() {
  if (!bridge.isTv) return;
  const cols = [$('#camsL'), $('#camsR')];
  for (const c of cols) c.style.zoom = c.style.width = '';
  const last = $('#camsR').lastElementChild, first = $('#camsR').firstElementChild;
  if (!first || !last) return;
  const top = first.getBoundingClientRect().top;
  const need = Math.max(...[...$('#camsR').children].map(c => c.getBoundingClientRect().bottom)) - top;
  const z = Math.min(1, (innerHeight * (1 - QR_CARD) - top) / need);
  if (z >= 1) return;
  // A fixed width, or the tiles would grow back to fill the column.
  for (const c of cols) { c.style.width = `${c.clientWidth}px`; c.style.zoom = String(Math.max(0.45, z)); }
}

/** On a TV, make the stage as big as it can be without scrolling: nobody can scroll a TV, and it's read from the couch. */
function fitStage() {
  if (!bridge.isTv) return;
  const el = $('#stage');
  // Bigger text would squeeze the drawing, and that's what everyone is looking at.
  const most = el.querySelector('.dpaper') ? 1.15 : 1.9;
  for (const z of [1.9, 1.75, 1.6, 1.45, 1.3, 1.15, 1, 0.9, 0.8, 0.7]) {
    if (z > most) continue;
    el.style.setProperty('--fit', String(z));
    if (el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1) return;
  }
}

const stageData = (g: View | null) => g && { p: g.phase, si: g.si, m: g.matchup, f: g.final, k: g.fake, s: g.standings, w: g.waiting, d: g.players.map(p => [p.done, p.score]), o: g.odd, q: g.poll, dd: g.doodle && { ...g.doodle, drawing: g.doodle.drawing?.length ?? 0 }, c: g.charades, cw: g.codeword, bz: g.buzz };
const ctrlData = (g: View | null) => g && {
  p: g.phase, si: g.si, w: g.write, g: g.doodle?.gallery, cr: g.codeword?.crew, m: g.matchup && [g.matchup.n, g.matchup.vote, g.matchup.canVote, !!g.matchup.reveal], f: g.final && [g.final.picks, g.final.answers.length, !!g.final.reveal], k: g.fake && [g.fake.pick, g.fake.options.length, !!g.fake.reveal],
  o: g.odd && [g.odd.word, g.odd.clueN, g.odd.myClue, g.odd.myVotes, g.odd.mySteal, g.odd.amOdd, g.phase === 'oddVote' ? g.odd.clues : 0, !!g.odd.reveal],
  q: g.poll && [g.poll.yes, g.poll.guess, g.poll.n, !!g.poll.reveal],
  dd: g.doodle && [g.doodle.prompt, g.doodle.drawn, g.doodle.n, g.doodle.artist, g.doodle.myFake, g.doodle.pick, g.doodle.options.length, !!g.doodle.points],
  c: g.charades && [g.charades.n, g.charades.actor, g.charades.word, g.charades.skips, g.charades.iGot, g.charades.tries, g.charades.actor === g.you ? g.charades.got.length : 0],
  cw: g.codeword && [g.codeword.turn, g.codeword.clue, g.codeword.left, g.codeword.grid.map(c => [c.up, c.owner]), g.codeword.winner],
  bz: g.buzz && [g.buzz.n, g.buzz.pick, !!g.buzz.reveal],
};

/** Replace the controller, keeping whatever the player was typing. */
function paintCtrl(html: string) {
  const el = $('#ctrl');
  const typed = new Map<string, string>();
  $$<HTMLInputElement>('[data-in]', el).forEach(i => typed.set(i.dataset.in!, i.value));
  const focus = (document.activeElement as HTMLElement | null)?.dataset?.in;
  el.innerHTML = html;
  $$<HTMLInputElement>('[data-in]', el).forEach(i => { const v = typed.get(i.dataset.in!); if (v != null && !i.value) i.value = v; });
  if (focus) $<HTMLInputElement>(`[data-in="${focus}"]`, el)?.focus();
  else if (['write', 'clue', 'steal', 'title', 'act'].includes(T?.game?.phase ?? '')) ($<HTMLInputElement>('[data-in]', el))?.focus({ preventScroll: true });
  wireCtrl(el);
  const pad = $('#drawPad', el);
  if (pad) wireDraw(pad, (strokes, shape) => room?.send('act', { t: 'draw', strokes, shape }));
}

/* ------------------------------------------------------------------ waiting room */
/** Everyone's place on the ladder of the game that's up next. Fetched once per game, group and finished game. */
let ranks = new Map<string, BoardRow>();
let ranksKey = '';
/** My own ranks in every game, for while the host is picking. */
let mine: Stats | null = null;
let mineKey = '';

function loadRanks() {
  const t = T!;
  if (t.status !== 'waiting') return;
  const at = `${t.roomId}|${t.tonight.games}`;
  if (t.picking) {
    if (mineKey === at) return;
    mineKey = at;
    void myStats().then(s => { if (s && mineKey === at) { mine = s; stageKey = ctrlKey = ''; render(); } });
    return;
  }
  const ladder = MODE_INFO[t.settings.mode].ladder;
  const ids = t.seats.filter(s => !s.bot && !s.guest).map(s => s.id).sort();
  const key = `${at}|${ladder}|${ids.join()}`;
  if (key === ranksKey) return;
  if (!ranksKey.startsWith(`${at}|${ladder}|`)) ranks = new Map();
  ranksKey = key;
  if (!ladder || !ids.length) return;
  void ranksOf(ladder, ids).then(rows => {
    if (!rows || ranksKey !== key) return;
    ranks = new Map(rows.map((r, i) => [r.playerId, { ...r, position: r.position ?? i + 1 }]));
    stageKey = ''; render();
  });
}

function rankLine(s: SeatInfo): string {
  if (s.bot || !MODE_INFO[T!.settings.mode].ladder) return '';
  if (s.guest) return '<span class="rk none">Guest, not ranked</span>';
  const r = ranks.get(s.id);
  return r ? `<span class="rk"><b>#${r.position}</b> ${fmt(r.rating)}</span>` : '<span class="rk none">Not ranked yet</span>';
}

/** "1,540" for one of my games, or nothing before the first ranked one. */
function myRank(m: Mode): string {
  const s = mine?.ladders[MODE_INFO[m].ladder ?? ''];
  return s ? fmt(s.rating) : '';
}

/** Between games: everyone waits here while the host chooses. */
function pickingStage(): string {
  const t = T!;
  const host = t.seats.find(s => s.host);
  const w = t.tonight.wins;
  return `<div class="picking">
    <span class="kicker">Next game</span>
    <h1>${t.host ? 'Pick the next game' : `${esc(host?.name ?? 'The host')} is picking a new game`}</h1>
    <p>${t.host ? 'Everyone is waiting in the lobby.' : 'Please wait. You keep your seat.'}</p>
    ${w.length ? `<div class="wins"><h2>Tonight’s wins</h2><div class="winrows">${w.map((x, i) => `<div class="winrow" style="--c:${x.color}">${i === 0 || x.wins === w[0].wins ? '<span class="cup">🏆</span>' : '<span class="cup"></span>'}<b>${esc(x.name)}</b><em>${x.wins} ${x.wins === 1 ? 'win' : 'wins'}</em></div>`).join('')}</div><span class="muted small">${t.tonight.games} ${t.tonight.games === 1 ? 'game' : 'games'} played</span></div>` : ''}
  </div>`;
}

function pickingCtrl(): string {
  const t = T!;
  if (!t.host) {
    const host = t.seats.find(s => s.host);
    return `<div class="cmsg"><b>${esc(host?.name ?? 'The host')} is picking a new game.</b><span>Please wait. It shows up here when it’s ready.</span>
      ${MODES.some(myRank) ? `<div class="myranks"><h3>Your ranks</h3>${MODES.filter(myRank).map(m => `<div><b>${esc(modeName(m))}</b><span>${esc(myRank(m))}</span></div>`).join('')}</div>` : ''}</div>`;
  }
  return `<div class="nextgames">${MODES.map(m => {
    const min = MODE_INFO[m].min, few = t.seats.length < min;
    return `<button class="nextgame" data-next="${m}" ${few ? 'disabled' : ''}><b>${esc(modeName(m))}</b><span>${few ? `Needs ${min} players` : esc(m === 'show' ? 'Quip Clash and Fake Out, then a finale.' : GAME_INFO[m].blurb)}</span>${myRank(m) ? `<em>Your rank: ${esc(myRank(m))}</em>` : ''}</button>`;
  }).join('')}</div>`;
}

function waitingStage(): string {
  const t = T!;
  if (t.picking) return pickingStage();
  const seats = t.seats.map((s, i) => `<div class="wseat" style="--c:${s.color}">
      ${s.bot ? '<span class="botface sm">🤖</span>' : bridge.avatarImg(s.id, s.name, 40)}
      <b>${s.bot ? '' : rankTag(s.id)}${esc(s.name)}</b>
      ${rankLine(s)}
      <span class="tags">${s.host ? '<em class="pill amber">Host</em>' : ''}${s.kid ? '<em class="pill">Kid</em>' : ''}${s.place === 'remote' ? '<em class="pill">Remote</em>' : ''}${s.bot ? '<em class="pill">Bot</em>' : ''}${!s.connected ? '<em class="pill">Away</em>' : ''}</span>
      ${t.host && !s.host ? `<button class="x" data-rm="${i}" title="Remove ${esc(s.name)}" aria-label="Remove ${esc(s.name)}">✕</button>` : ''}
    </div>`).join('');
  // A few open seats, not all twenty: enough to show there's room.
  const open = Math.min(Math.max(0, MAX_SEATS - t.seats.length), Math.max(2, BIG_OVER - t.seats.length));
  const empties = Array.from({ length: open }, () => '<div class="wseat empty"><span class="plus">+</span><b>Open seat</b></div>').join('');
  const invited = bridge.invitedHtml(t.roomId, t.seats.map(s => s.id), 'wseat invited');
  const mi = t.settings.mode === 'show' ? null : GAME_INFO[t.settings.mode];
  return `<div class="wait">
    <div class="wtop"><span class="kicker">Up next</span><h1>${esc(modeName(t.settings.mode))}</h1>
    <p>${esc(mi ? mi.blurb : 'The full show: two rounds of Quip Clash, two of Fake Out, then the Quip Clash finale.')}</p></div>
    <div class="notes">${t.kidsLock && hasPrompts(t.settings.mode) ? '<span class="note kid">A kid is seated, so this show uses Kids prompts.</span>' : ''}${t.rankedNote ? `<span class="note">${esc(t.rankedNote)}</span>` : t.settings.ranked ? `<span class="note good">Ranked: ${esc(MODE_INFO[t.settings.mode].ladder === 'night' ? 'Full show' : modeName(t.settings.mode))} ladder</span>` : ''}</div>
    <div class="wseats">${seats}${invited}${empties}</div>
    ${t.audience.length ? `<p class="muted small">Watching: ${t.audience.map(a => esc(a.name)).join(', ')}</p>` : ''}
  </div>`;
}

function waitingCtrl(): string {
  const t = T!;
  if (t.status === 'over') return '';
  if (t.picking) return pickingCtrl();
  if (t.youAudience) {
    return `<div class="cmsg"><b>You're in the audience.</b><span>${t.seats.filter(s => !s.bot).length >= MAX_SEATS ? `All ${MAX_SEATS} seats are taken. ` : ''}You can vote once the show starts.</span>
      ${t.seats.filter(s => !s.bot).length < MAX_SEATS ? '<button class="btn amber" data-cmd="sit">Take a seat</button>' : ''}</div>`;
  }
  if (!t.host) {
    const host = t.seats.find(s => s.host);
    return `<div class="cmsg"><b>Waiting for ${esc(host?.name ?? 'the host')} to start the show.</b><span>${place === 'room' ? 'Your answers go on this screen. Watch the TV for the rest.' : 'Say hi on camera while you wait.'}</span>
      <div class="row">${bridge.inviteButtonHtml('Invite friends', 'btn ghost')}<button class="btn ghost" data-cmd="stand">Watch instead</button></div></div>`;
  }
  const s = t.settings;
  const seg = (k: keyof TableSettings, opts: [string, string][], val: string) =>
    `<div class="seg" data-set="${k}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${v === val ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
  const min = MODE_INFO[s.mode].min;
  const levels: [string, string][] = isKid ? [['kids', 'Kids']] : [['kids', 'Kids'], ['family', 'Family'], ['teen', 'Teen']];
  return `<div class="hostctl">
    <div class="hgrid">
      <div class="fl wide">Show${seg('mode', MODES.map(m => [m, modeName(m)] as [string, string]), s.mode).replace('class="seg"', 'class="seg wrap"')}</div>
      ${hasPrompts(s.mode) ? `<div class="fl">Prompts${seg('level', levels, s.level)}</div>` : `<div class="fl">Rounds${seg('rounds', PIGGY_ROUNDS.map(n => [String(n), String(n)] as [string, string]), String(s.rounds))}</div>`}
      ${rankable(s.mode) ? `<div class="fl">Play${seg('ranked', [['1', 'Ranked'], ['0', 'Casual']], s.ranked ? '1' : '0')}</div>` : ''}
      <div class="fl">Who can join${seg('open', [['1', 'Friends'], ['0', 'Invite only']], s.open ? '1' : '0')}</div>
      <div class="fl">Timers${seg('timers', [['normal', 'Normal'], ['relaxed', 'Relaxed']], s.timers)}</div>
    </div>
    <div class="row">
      ${bridge.inviteButtonHtml('Invite friends', 'btn ghost')}
      <button class="btn ghost" data-cmd="addBot" ${t.seats.length >= MAX_SEATS ? 'disabled' : ''}>Add a bot</button>
      <div class="grow"></div>
      <span class="muted small">${t.seats.length < min ? `Needs ${min} players` : `${t.seats.length} of ${MAX_SEATS} players`}</span>
      <button class="btn amber big" data-cmd="start" ${t.seats.length < min ? 'disabled' : ''}>Start the show</button>
    </div>
  </div>`;
}

/* ------------------------------------------------------------------ the show: stage */
const LT = ['A', 'B', 'C', 'D'];
const doneChips = (g: View) => `<div class="dones">${g.players.filter(p => !p.bot).map(p => `<span class="done${p.done ? ' y' : ''}" style="--c:${p.color}">${p.done ? '✓ ' : ''}${esc(p.name)}</span>`).join('')}</div>`;
const blankify = (t: string) => esc(t).replace(/_{3,}/g, '<span class="blank">_____</span>');

function stage(g: View): string {
  const seg = g.segment;
  const head = `<div class="shead"><span class="kicker">${esc(seg.label)}</span><span class="step">Part ${g.si + 1} of ${g.segments}</span></div>`;
  const extra = newStage(g, head, getMe().id);
  if (extra != null) return extra;
  switch (g.phase) {
    case 'intro': {
      const info = GAME_INFO[seg.game];
      const how = seg.game === 'quip'
        ? seg.final ? 'Everyone answers the same prompt. Then pick your three favorites.' : isBig(g.players.length) ? 'Answer one prompt. You share it with two or three other people, and everyone else votes for the funniest.' : 'Answer two prompts. Each one goes head to head with someone else’s answer, and the table votes.'
        : seg.game === 'fake' ? 'Here comes a true fact with a blank. Write a fake answer to fool everyone, then find the truth.' : introHow(seg.game, g.players.length);
      return `<div class="intro">${seg.game === 'piggy' ? pigArt('introart') : `<span class="kicker">${esc(seg.label)}</span>`}<h1>${esc(info.name)}</h1><p>${how}</p>${seg.mult > 1 ? `<span class="mult">Points ×${seg.mult}</span>` : ''}</div>`;
    }
    case 'write': {
      const prompt = g.fake ? `<div class="fact">${blankify(g.fake.fact)}</div>` : g.final ? `<div class="prompt big">${esc(g.final.prompt)}</div>` : '<h2>Everyone’s writing</h2>';
      return `${head}<div class="writing">${prompt}
        <p class="muted">${g.waiting ? `Waiting on ${whoList(g, g.waiting)}…` : 'All in!'}</p>
        ${doneChips(g)}</div>`;
    }
    case 'vote':
    case 'reveal': {
      const m = g.matchup!;
      const r = m.reveal;
      const many = m.answers.length > 2;
      const best = Math.max(0, ...(r?.points ?? []));
      const card = (side: number) => {
        const pts = r?.points[side] ?? 0;
        const sweep = r?.sweep === side;
        return `<div class="ans ${LT[side].toLowerCase()}${r && pts > 0 && pts === best ? ' win' : ''}" ${r ? `style="--c:${g.players[r.seats[side]]?.color}"` : ''}>
          <span class="lt">${LT[side]}</span>
          <div class="txt">${esc(m.answers[side] || '(no answer)')}</div>
          ${r ? `<div class="by">${who(g, r.seats[side])}${r.auto[side] ? ' <em class="pill">filled in</em>' : ''}</div>
            <div class="votes">${chips(g, r.votes[side])}${r.aud[side] ? `<span class="chip aud">+${r.aud[side]} audience</span>` : ''}</div>
            <div class="pts">${pts ? '+' + fmt(pts) : '0'}</div>${sweep ? '<div class="sweep">SWEEP!</div>' : ''}` : ''}
        </div>`;
      };
      return `${head}<div class="match"><div class="mn">Matchup ${m.n} of ${m.of}</div><div class="prompt">${esc(m.prompt)}</div>
        <div class="vs${many ? ' many' : ''}">${many ? m.answers.map((_, i) => card(i)).join('') : `${card(0)}<span class="vsx">VS</span>${card(1)}`}</div></div>`;
    }
    case 'finalVote':
    case 'finalReveal': {
      const f = g.final!;
      if (f.reveal) {
        return `${head}<div class="final"><div class="prompt">${esc(f.prompt)}</div><ol class="frev">${f.reveal.map(a => `<li style="--c:${g.players[a.seat]?.color}"><span class="txt">${esc(a.text)}</span>${who(g, a.seat)}${a.auto ? '<em class="pill">filled in</em>' : ''}<span class="pk">${a.picks} pick${a.picks === 1 ? '' : 's'}${a.aud ? ` · ${a.aud} audience` : ''}</span><b>+${fmt(a.points)}</b></li>`).join('')}</ol></div>`;
      }
      return `${head}<div class="final"><div class="prompt">${esc(f.prompt)}</div><div class="fgrid">${f.answers.map(a => `<div class="fa${f.picks.includes(a.key) ? ' on' : ''}"><span class="n">${a.key + 1}</span>${esc(a.text)}</div>`).join('')}</div></div>`;
    }
    case 'pick':
    case 'fakeReveal': {
      const f = g.fake!;
      if (f.reveal) {
        return `${head}<div class="fake"><div class="fact sm">${blankify(f.fact)}</div><div class="frev2">${f.reveal.map(o => `<div class="opt ${o.truth ? 'truth' : 'lie'}">
          <div class="txt">${esc(o.text)}</div>
          <div class="by">${o.truth ? '<b class="pill good">THE TRUTH</b>' : o.house ? '<em class="pill">House fake</em>' : `Fake by ${o.by.map(b => who(g, b)).join(' & ')}`}</div>
          <div class="votes">${o.pickers.length ? chips(g, o.pickers) : '<span class="muted small">Nobody fell for it</span>'}${o.aud ? `<span class="chip aud">+${o.aud} audience</span>` : ''}</div>
        </div>`).join('')}</div>
        ${f.more ? `<p class="muted small center">${f.more} more ${f.more === 1 ? 'fake' : 'fakes'} fooled someone too.</p>` : ''}${f.points ? gains(g, f.points) : ''}</div>`;
      }
      if (f.dealt) return `${head}<div class="fake center"><div class="fact">${blankify(f.fact)}</div><h2>Find the truth on your phone</h2><p class="muted">Everyone gets the truth and a few of the fakes. ${g.waiting ? `Waiting on ${whoList(g, g.waiting)}…` : 'All in!'}</p>${doneChips(g)}</div>`;
      return `${head}<div class="fake"><div class="fact">${blankify(f.fact)}</div><p class="muted">Which one is true?</p><div class="opts">${f.options.map(o => `<div class="opt${f.pick === o.key ? ' on' : ''}">${esc(o.text)}</div>`).join('')}</div></div>`;
    }
    case 'scores':
      return `${head}${standingsHtml(g, 'Scores so far')}`;
    case 'over':
      return results(g);
  }
  return head;
}

/** The launcher id of the person in a seat, or null for a bot. */
const seatPid = (i: number) => { const s = T?.seats[i]; return s && !s.bot ? s.id : null; };

function standingsHtml(g: View, title: string) {
  const st = g.standings ?? [];
  const top = Math.max(1, ...st.map(s => s.score));
  return `<div class="scores"><h2>${title}</h2><div class="srows" style="--rows:${Math.ceil(st.length / 2)}">${st.map(s => {
    const p = g.players[s.seat];
    return `<div class="srow" style="--c:${p.color}"><span class="pl">${s.place}</span><span class="nm">${rankTag(seatPid(s.seat))}${esc(p.name)}</span><div class="bar"><i style="width:${Math.max(3, (s.score / top) * 100)}%"></i></div><b>${fmt(s.score)}</b>${p.delta ? `<em>${signed(p.delta)}</em>` : '<em></em>'}</div>`;
  }).join('')}</div></div>`;
}

function results(g: View): string {
  const st = g.standings ?? [];
  const pod = st.slice(0, 3);
  const meId = getMe().id;
  const mine = ratings?.find(r => r.playerId === meId);
  const stats = g.stats ?? [];
  const best = stats.map((s, i) => ({ s, i })).filter(x => x.s.best && x.s.bestVotes > 0).sort((a, b) => b.s.bestVotes - a.s.bestVotes)[0];
  const awards: string[] = [];
  const top = (k: 'bestBank' | 'fed' | 'busts' | 'sevens' | 'fooled' | 'sweeps' | 'truths' | 'caught' | 'escapes' | 'exact' | 'got' | 'artFound', label: string) => {
    const w = stats.map((s, i) => ({ v: s[k], i })).sort((a, b) => b.v - a.v)[0];
    if (w && w.v > 0) awards.push(`<div class="award"><span>${label}</span>${who(g, w.i)}<b>${fmt(w.v)}</b></div>`);
  };
  top('bestBank', 'Biggest bank'); top('fed', 'Fed the pig most'); top('busts', 'Caught by a 7 most'); top('sevens', 'Rolled the bad 7s');
  top('fooled', 'Most people fooled'); top('sweeps', 'Most sweeps'); top('truths', 'Truths found');
  top('caught', 'Odd ones caught'); top('escapes', 'Great escapes'); top('exact', 'Exact guesses'); top('got', 'Charades guessed'); top('artFound', 'Drawings decoded');
  return `<div class="results">
    <span class="kicker">That's the show!</span>
    <div class="podium">${[1, 0, 2].map(k => pod[k]).filter(Boolean).map(s => `<div class="pod p${s.place}" style="--c:${g.players[s.seat].color}"><span class="pl">${s.place === 1 ? '🏆' : s.place}</span><b>${rankTag(seatPid(s.seat))}${esc(g.players[s.seat].name)}</b><em>${fmt(s.score)}</em></div>`).join('')}</div>
    ${standingsHtml(g, 'Final scores')}
    ${best ? `<div class="best"><span>Crowd favorite</span><q>${esc(best.s.best)}</q>${who(g, best.i)}</div>` : ''}
    ${awards.length ? `<div class="awards">${awards.join('')}</div>` : ''}
    ${g.ladder ? `<div class="rating">${mine ? `Your ${esc(g.ladder === 'night' ? 'Full show' : modeName(g.mode))} rating: <b>${fmt(mine.before)} → ${fmt(mine.after)}</b> <em class="${mine.after >= mine.before ? 'up' : 'down'}">${signed(mine.after - mine.before)}</em>` : ratings ? 'Ratings updated on the launcher.' : 'Updating ratings…'}</div>` : '<div class="rating muted">Casual show: no rating change.</div>'}
  </div>`;
}

/* ------------------------------------------------------------------ the show: controller */
function ctrl(g: View): string {
  const t = T!;
  const skip = t.host && g.phase !== 'over' ? '<button class="btn ghost small skip" data-cmd="skip" title="Move on now">Skip timer</button>' : '';
  const audience = t.youAudience;
  if (t.late && g.phase !== 'over') return '<div class="cbody"><div class="cmsg"><b>This game already started.</b><span>Watch along! You get a seat when the host sets up the next one.</span></div></div>';
  const wrap = (inner: string) => `<div class="cbody">${inner}</div>${skip}`;
  const extra = newCtrl(g, { audience, pad, wrap });
  if (extra != null) return g.phase === 'draw' && g.doodle?.prompt ? extra + skip : extra;
  switch (g.phase) {
    case 'intro':
      return wrap(`<div class="cmsg"><b>Get ready…</b><span>${audience ? 'You can vote from the audience.' : g.segment.game === 'doodle' ? 'Your drawing pad shows up here.' : g.segment.game === 'charades' ? (isBig(g.players.length) ? 'If you’re up, stand where the room can see you.' : 'Step back from your camera so the table can see you act.') : g.segment.game === 'piggy' ? 'Your Bank button shows up here.' : 'Your writing pad shows up here.'}</span></div>`);
    case 'write': {
      const w = g.write;
      if (!w) return wrap(`<div class="cmsg"><b>The players are writing.</b><span>You'll vote in a moment.</span></div>`);
      if (w.kind === 'quip') {
        return wrap(`<div class="pads">${w.prompts.map((p, i) => pad(`a${g.si}-${i}`, p.text, p.answer, p.auto, ANSWER_MAX, `answer:${i}`)).join('')}</div>`);
      }
      if (w.kind === 'final') return wrap(pad(`f${g.si}`, w.prompt, w.answer, w.auto, ANSWER_MAX, 'final'));
      return wrap(pad(`l${g.si}`, w.fact, w.lie, false, LIE_MAX, 'lie', 'Write a fake answer that sounds true'));
    }
    case 'vote': {
      const m = g.matchup!;
      if (!m.canVote) return wrap(`<div class="cmsg"><b>One of these is yours!</b><span>Sit tight while everyone votes.</span></div>`);
      return wrap(`${phoneQ(g.segment.label, esc(m.prompt))}<p class="ask">${m.answers.length > 2 ? 'Which answer is funniest?' : 'Which answer is funnier?'}</p><div class="vbtns">${m.answers.map((_, s) => `<button class="vbtn ${LT[s].toLowerCase()}${m.vote === s ? ' on' : ''}" data-vote="${s}"><span class="lt">${LT[s]}</span>${esc(m.answers[s] || '(no answer)')}</button>`).join('')}</div>`);
    }
    case 'finalVote': {
      const f = g.final!;
      const picks = new Set(f.picks);
      return wrap(`${phoneQ(g.segment.label, esc(f.prompt))}<p class="ask">Pick up to 3 favorites <span class="muted">(${picks.size} of 3)</span></p><div class="fbtns">${f.answers.map(a => `<button class="fbtn${picks.has(a.key) ? ' on' : ''}" data-fpick="${a.key}" ${a.mine ? 'disabled' : ''}><span class="n">${a.key + 1}</span>${esc(a.text)}${a.mine ? ' <em>(yours)</em>' : ''}</button>`).join('')}</div>`);
    }
    case 'pick': {
      const f = g.fake!;
      return wrap(`${phoneQ(g.segment.label, blankify(f.fact))}<p class="ask">Find the truth</p><div class="fbtns">${f.options.map(o => `<button class="fbtn${f.pick === o.key ? ' on' : ''}" data-pick="${o.key}" ${o.mine ? 'disabled' : ''}>${esc(o.text)}${o.mine ? ' <em>(your fake)</em>' : ''}</button>`).join('')}</div>`);
    }
    case 'over':
      return `<div class="cbody"><div class="row center">${t.host ? `<button class="btn amber big" data-cmd="again">Play ${esc(modeName(t.settings.mode))} again</button><button class="btn teal big" data-cmd="rematch">Pick a new game</button>` : `<span class="muted">${esc(t.seats.find(s => s.host)?.name ?? 'The host')} picks what’s next. ${audience ? 'If you came to play, you get a seat then.' : 'Stay right here, you keep your seat.'}</span>`}</div></div>`;
    default: {
      const me = g.you != null ? g.players[g.you] : null;
      return wrap(`<div class="cmsg"><b>${me ? `You have ${fmt(me.score)} points` : 'Watching the show'}</b><span>${g.phase === 'scores' ? 'Next round coming up.' : 'Eyes on the stage!'}</span></div>`);
    }
  }
}

function pad(key: string, prompt: string, answer: string, auto: boolean, max: number, action: string, placeholder = 'Your answer') {
  const sent = !!answer && !editing.has(key);
  return `<div class="pad${sent ? ' sent' : ''}">
    <div class="pq">${blankify(prompt)}</div>
    ${sent
      ? `<div class="pa"><span class="ok">✓</span><span class="txt">${esc(answer)}</span>${auto ? '<em class="pill">filter swapped this</em>' : ''}<button class="btn ghost small" data-edit="${key}">Change</button></div>`
      : `<div class="pi"><input data-in="${key}" maxlength="${max}" placeholder="${esc(placeholder)}" autocomplete="off" enterkeyhint="send"><button class="btn teal" data-send="${key}" data-act="${action}">Send</button></div>`}
  </div>`;
}

function wireCtrl(el: HTMLElement) {
  $$('[data-cmd]', el).forEach(b => (b.onclick = () => {
    const c = b.dataset.cmd!;
    if (c === 'hub') return leaveTable();
    room?.send(c);
  }));
  $$('[data-next]', el).forEach(b => (b.onclick = () => room?.send('pick', { mode: b.dataset.next })));
  $$('[data-set]', el).forEach(g => g.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest('button'); if (!b || !T) return;
    const k = g.dataset.set!, v = b.dataset.v!;
    room?.send('settings', { [k]: k === 'ranked' || k === 'open' ? v === '1' : v });
  }));
  $$('[data-send]', el).forEach(b => (b.onclick = () => {
    const key = b.dataset.send!;
    const inp = $<HTMLInputElement>(`[data-in="${key}"]`, el);
    const text = inp.value.trim();
    if (!text) return toast('Type something first');
    const [a, i] = b.dataset.act!.split(':');
    room?.send('act', a === 'answer' ? { t: 'answer', i: Number(i), text } : a === 'final' ? { t: 'final', text } : { t: a, text });
    editing.delete(key);
    inp.value = '';
  }));
  $$('[data-edit]', el).forEach(b => (b.onclick = () => { editing.add(b.dataset.edit!); render(); }));
  $$('[data-vote]', el).forEach(b => (b.onclick = () => room?.send('act', { t: 'vote', side: Number(b.dataset.vote) })));
  $$('[data-fav]', el).forEach(b => (b.onclick = () => {
    const mine = T?.game?.doodle?.gallery?.favs ?? [], x = Number(b.dataset.fav);
    const seats = mine.includes(x) ? mine.filter(y => y !== x) : [...mine, x];
    if (seats.length > 3) return toast('You can pick 3. Tap one to unpick it.');
    room?.send('act', { t: 'favs', seats });
  }));
  $$<HTMLInputElement>('[data-guessr]', el).forEach(b => {
    b.oninput = () => { $('#guessOut', el).textContent = b.value; };
    b.onchange = () => room?.send('act', { t: 'poll', guess: Number(b.value) });
  });
  $$('[data-pick]', el).forEach(b => (b.onclick = () => room?.send('act', { t: 'pick', option: Number(b.dataset.pick) })));
  $$('[data-accuse]', el).forEach(b => (b.onclick = () => room?.send('act', { t: 'accuse', seat: Number(b.dataset.accuse) })));
  $$('[data-yes]', el).forEach(b => (b.onclick = () => room?.send('act', { t: 'poll', yes: b.dataset.yes === '1' })));
  $$('[data-guessn]', el).forEach(b => (b.onclick = () => room?.send('act', { t: 'poll', guess: Number(b.dataset.guessn) })));
  $$('[data-tpick]', el).forEach(b => (b.onclick = () => room?.send('act', { t: 'titlePick', option: Number(b.dataset.tpick) })));
  $$('[data-skipword]', el).forEach(b => (b.onclick = () => room?.send('act', { t: 'skipWord' })));
  $$('[data-allgot]', el).forEach(b => (b.onclick = () => room?.send('act', { t: 'allGot' })));
  $$('[data-buzz]', el).forEach(b => (b.onclick = () => room?.send('act', { t: 'buzz', choice: Number(b.dataset.buzz) })));
  $$('[data-cwtap]', el).forEach(b => (b.onclick = () => room?.send('act', { t: 'cwTap', card: Number(b.dataset.cwtap) })));
  $$('[data-cwpass]', el).forEach(b => (b.onclick = () => room?.send('act', { t: 'cwPass' })));
  $$('[data-cwn]', el).forEach(b => (b.onclick = () => {
    const text = $<HTMLInputElement>('[data-cwclue]', el)?.value.trim() ?? '';
    if (!text) return toast('Type a one-word clue first, then tap how many words it fits');
    room?.send('act', { t: 'cwClue', text, n: Number(b.dataset.cwn) });
  }));
  $$('[data-fpick]', el).forEach(b => (b.onclick = () => {
    const f = T?.game?.final; if (!f) return;
    const k = Number(b.dataset.fpick);
    let keys = f.picks.includes(k) ? f.picks.filter(x => x !== k) : [...f.picks, k];
    if (keys.length > 3) { toast('You can pick 3. Tap one to unpick it.'); keys = keys.slice(0, 3); return; }
    room?.send('act', { t: 'picks', keys });
  }));
}

// Living Room Live mics from the launcher Locker arrive after the first draw.
onLooksChange(() => { if (T) render(); });
