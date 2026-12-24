import type { Room } from 'colyseus.js';
import { DEFAULT_SETTINGS, GAME_INFO, LEVEL_LABEL, MODE_INFO, MODES, PIGGY_ROUNDS, RANKED_MIN_HUMANS, rankable, type Level, type Mode, type TableMeta, type TableSettings } from '@llr/rules';
import type { Me } from './auth.js';
import { av } from './launcher-av.js';
import { bridge } from './launcher-bridge.js';
import { familyBoard, isKid, myStats } from './launcher.js';
import { authed } from './net.js';
import { $, $$, esc, fmt, modal, toast } from './ui.js';
import { goTable } from './main.js';
import { rankTag } from './rank-badge.js';

interface Listing { roomId: string; clients: number; maxClients: number; metadata?: TableMeta }

let room: Room | null = null;
let me: Me | null = null;
const tables = new Map<string, Listing>();
let online: { id: string; name: string; fam: string | null }[] = [];
let wired = false;

/** The game tiles. Camera Charades, Codeword Crew and Buzz Off! have no ladder: they're always casual. */
const TILES: { key: string; name: string; blurb: string; color: string; icon: string; mode?: Mode; ladder?: string }[] = [
  { key: 'quip', name: 'Quip Clash', blurb: 'Write the funniest answer. Two answers face off, everyone votes.', color: '#FFB238', icon: '💬', mode: 'quip', ladder: 'quip-clash' },
  { key: 'fake', name: 'Fake Out', blurb: 'Write a fake answer to a true fact. Fool the table, find the truth.', color: '#FF6B57', icon: '🎭', mode: 'fake', ladder: 'fake-out' },
  { key: 'doodle', name: 'Doodle Dupe', blurb: 'Draw a secret prompt. Fool the table with fake titles, find the real one.', color: '#60A5FA', icon: '✏️', mode: 'doodle', ladder: 'doodle-dupe' },
  { key: 'charades', name: 'Camera Charades', blurb: 'Act out a word on camera. Fast guesses score more.', color: '#A78BFA', icon: '🎬', mode: 'charades' },
  { key: 'odd', name: 'Odd One Out', blurb: 'One player has a different word. Give clues, catch them.', color: '#4ADE80', icon: '🕵️', mode: 'odd', ladder: 'odd-one-out' },
  { key: 'poll', name: 'Family Poll', blurb: 'Answer yes or no in secret, then guess how many said yes.', color: '#F472B6', icon: '📊', mode: 'poll', ladder: 'family-poll' },
  { key: 'codeword', name: 'Codeword Crew', blurb: 'Two crews, one-word clues. Find your words, dodge the trap.', color: '#FF6B57', icon: '🔤', mode: 'codeword' },
  { key: 'buzz', name: 'Buzz Off!', blurb: 'Trivia on the big screen. Your phone is the buzzer.', color: '#E11D48', icon: '🔔', mode: 'buzz' },
  { key: 'piggy', name: 'Piggy Panic', blurb: 'Feed the pig, bank the pot, don’t get caught by a 7.', color: '#FB93B9', icon: '🐷', mode: 'piggy', ladder: 'piggy-panic' },
];

export async function enter(m: Me) {
  me = m;
  wire();
  $('#meName').innerHTML = `${bridge.avatarImg(m.id, m.name, 26)}${esc(m.name)}`;
  renderTiles();
  void loadRatings();
  if (room) return;
  try {
    room = await authed().joinOrCreate('hub');
    tables.clear();
    room.onMessage('rooms', (list: Listing[]) => { tables.clear(); list.forEach(r => tables.set(r.roomId, r)); renderLive(); });
    room.onMessage('+', ([id, r]: [string, Listing]) => { tables.set(id, r); renderLive(); });
    room.onMessage('-', (id: string) => { tables.delete(id); renderLive(); });
    room.onMessage('online', (list: typeof online) => { online = list; renderOnline(); });
    room.onMessage('me', () => {});
    room.onMessage('seat', (r: { roomId?: string; error?: string }) => { if (r.roomId) void goTable(r.roomId); else toast(r.error || 'Could not find a table', { error: true }); });
    room.onLeave(() => { room = null; });
  } catch (e: any) {
    $('#liveTables').innerHTML = `<p class="muted">Can't reach the game server right now (${esc(e?.message || 'offline')}).</p>`;
  }
}

export function leave() { const r = room; room = null; void r?.leave(); }

function wire() {
  if (wired) return;
  wired = true;
  $('#hubAv').onclick = () => av.open();
  $('#quickBtn').onclick = () => quick('show');
  $('#hostBtn').onclick = () => hostSheet('show');
  bridge.onChange(() => { if (document.body.dataset.view === 'hub') { renderLive(); renderOnline(); } });
}

function quick(mode: Mode) {
  if (!room) return toast('Still connecting…');
  room.send('quick', { mode, friends: friendIds() });
}

/** Family members online in the hub (same family id on the launcher token). */
function friendIds() { return online.filter(p => p.id !== me?.id && known(p.fam)).map(p => p.id); }
const known = (fam: string | null) => !!me?.fam && fam === me.fam;

function renderTiles() {
  $('#gameTiles').innerHTML = TILES.map(t => `
    <div class="tile${t.mode ? '' : ' soon'}" style="--c:${t.color}">
      <div class="ti">${t.icon}</div>
      <div class="tt"><b>${esc(t.name)}</b><span>${esc(t.blurb)}</span></div>
      ${t.mode ? `<div class="tb">${t.ladder ? `<span class="rate" data-rate="${t.ladder}"></span>` : '<span class="rate">Always casual</span>'}<button class="btn small" data-quick="${t.mode}">Play</button><button class="btn small ghost" data-host="${t.mode}">Host</button></div>` : '<div class="tb"><span class="pill">Coming soon</span></div>'}
    </div>`).join('');
  $$('[data-quick]').forEach(b => (b.onclick = () => quick(b.dataset.quick as Mode)));
  $$('[data-host]').forEach(b => (b.onclick = () => hostSheet(b.dataset.host as Mode)));
}

function modeLabel(m: Mode) { return m === 'show' ? 'Full show' : MODE_INFO[m].name; }

function renderLive() {
  const list = [...tables.values()].filter(t => t.metadata && t.metadata.status !== 'over');
  const mine = (t: Listing) => t.metadata!.seats.some(s => !s.bot && s.id !== me?.id && known(s.fam));
  const visible = list.filter(t => t.metadata!.open || mine(t)).sort((a, b) => Number(mine(b)) - Number(mine(a)) || b.metadata!.humans - a.metadata!.humans);
  $('#liveCount').textContent = visible.length ? `${visible.length} table${visible.length > 1 ? 's' : ''}` : '';
  if (!visible.length) {
    $('#liveTables').innerHTML = `<div class="empty"><b>No shows on right now.</b><span>Start one with Quick show, then invite the family.</span></div>`;
    return;
  }
  $('#liveTables').innerHTML = visible.slice(0, 12).map(t => {
    const md = t.metadata!;
    const full = md.humans >= md.max;
    const canSit = md.status === 'waiting' && !full;
    const faces = md.seats.slice(0, 6).map(s => s.bot ? `<span class="bot" title="${esc(s.name)} (bot)">🤖</span>` : bridge.avatarImg(s.id, s.name, 26)).join('');
    const tags = [modeLabel(md.mode), LEVEL_LABEL[md.level], md.ranked ? 'Ranked' : 'Casual'].map(x => `<span class="pill">${esc(x)}</span>`).join('');
    return `<div class="lcard${mine(t) ? ' fam' : ''}">
      <div class="lh"><b>${esc(md.name || md.host + '’s table')}</b>${mine(t) ? '<span class="pill amber">Family</span>' : ''}</div>
      <div class="ls">${esc(md.status === 'waiting' ? 'Waiting room' : md.progress)}</div>
      <div class="faces">${faces}</div>
      <div class="tags">${tags}</div>
      <div class="lf"><span class="muted small">${md.humans} of ${md.max}${md.audience ? ` · ${md.audience} watching` : ''}</span>
      <button class="btn small ${canSit ? 'amber' : 'ghost'}" data-go="${t.roomId}" data-watch="${canSit ? '' : '1'}">${canSit ? 'Join' : 'Watch'}</button></div>
    </div>`;
  }).join('');
  $$('[data-go]').forEach(b => (b.onclick = () => void goTable(b.dataset.go!, !!b.dataset.watch)));
}

function renderOnline() {
  const others = online.filter(p => p.id !== me?.id);
  $('#online').innerHTML = others.length
    ? others.slice(0, 20).map(p => `<div class="orow">${bridge.avatarImg(p.id, p.name, 24)}<span>${esc(p.name)}</span><i class="dot"></i></div>`).join('')
    : '<p class="muted small">Nobody else is in the hub yet.</p>';
}

async function loadRatings() {
  const [stats, board] = await Promise.all([myStats(), familyBoard('night')]);
  const rows = [{ key: 'night', name: 'Full show' }, ...TILES.filter(t => t.ladder).map(t => ({ key: t.ladder!, name: t.name }))];
  $('#myRatings').innerHTML = rows.map(r => {
    const s = stats?.ladders?.[r.key];
    return `<div class="rrow"><span>${r.name}</span>${s ? `<b>${fmt(s.rating)}</b><em>${s.games} shows</em>` : '<em>Not rated yet</em>'}</div>`;
  }).join('') + `<p class="muted small">Ranked tables need ${RANKED_MIN_HUMANS} or more people. Bots never count.</p>`;
  for (const r of rows.slice(1)) {
    const s = stats?.ladders?.[r.key];
    const el = $(`[data-rate="${r.key}"]`);
    if (el) el.textContent = s ? fmt(s.rating) : 'Unrated';
  }
  $('#leaders').innerHTML = board?.length
    ? board.slice(0, 6).map((p, i) => `<div class="lrow${p.playerId === me?.id ? ' me' : ''}"><span class="n">${i + 1}</span>${bridge.avatarImg(p.playerId, p.displayName, 24)}<span class="nm">${rankTag(p.playerId)}${esc(p.displayName)}</span><b>${fmt(p.rating)}</b></div>`).join('')
    : '<p class="muted small">Play a ranked full show to get on the board.</p>';
}

/** Host a table: one game or the full show, prompt level, ranked, who can join. */
export function hostSheet(mode: Mode) {
  const s: TableSettings = { ...DEFAULT_SETTINGS, mode, name: `${me?.name ?? 'My'}’s table`, level: isKid ? 'kids' : DEFAULT_SETTINGS.level };
  const seg = (k: string, opts: [string, string][], val: string) =>
    `<div class="seg" data-k="${k}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${v === val ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
  const levels: [Level, string][] = [['kids', 'Kids'], ['family', 'Family'], ['teen', 'Teen']];
  const m = modal(`<h2>Host a table</h2>
    <label class="fl">Table name<input id="hName" maxlength="28" value="${esc(s.name)}"></label>
    <div class="fl">Show${seg('mode', MODES.map(k => [k, modeLabel(k)] as [string, string]), s.mode).replace('class="seg"', 'class="seg wrap"')}</div>
    <p class="muted small" id="hModeNote"></p>
    <div class="fl" id="hRounds">Rounds${seg('rounds', PIGGY_ROUNDS.map(n => [String(n), String(n)] as [string, string]), String(s.rounds))}</div>
    <div class="fl" id="hLevel">Prompts${seg('level', isKid ? levels.slice(0, 1) : levels, s.level)}</div>
    <div class="row2">
      <div class="fl" id="hRanked">Play${seg('ranked', [['1', 'Ranked'], ['0', 'Casual']], '1')}</div>
      <div class="fl">Who can join${seg('open', [['1', 'Friends can join'], ['0', 'Invite only']], '1')}</div>
    </div>
    <div class="fl">Timers${seg('timers', [['normal', 'Normal'], ['relaxed', 'Relaxed (more time)']], 'normal')}</div>
    <p class="muted small">Ranked needs ${RANKED_MIN_HUMANS} or more people. A kid at the table switches prompts to Kids automatically.</p>
    <button class="btn amber big wide" id="hGo">Open the table</button>`);
  const note = () => {
    $('#hModeNote', m.el).textContent = s.mode === 'show'
      ? 'Two rounds of Quip Clash, two of Fake Out, then the Quip Clash finale. About 20 minutes.'
      : `${GAME_INFO[s.mode].blurb} About ${s.mode === 'piggy' ? Math.round(s.rounds * 1.1) : 10} minutes.`;
    $('#hRounds', m.el).hidden = s.mode !== 'piggy';
    $('#hLevel', m.el).hidden = s.mode === 'piggy';
    const casual = !rankable(s.mode);
    $('#hRanked', m.el).hidden = casual;
    s.ranked = !casual && ($('#hRanked button.on', m.el) as HTMLElement | null)?.dataset.v === '1';
  };
  note();
  $$('.seg', m.el).forEach(g => g.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest('button'); if (!b) return;
    $$('button', g).forEach(x => x.classList.toggle('on', x === b));
    const k = g.dataset.k!, v = b.dataset.v!;
    if (k === 'ranked' || k === 'open') (s as any)[k] = v === '1'; else if (k === 'rounds') s.rounds = Number(v); else (s as any)[k] = v;
    note();
  }));
  $('#hGo', m.el).onclick = () => {
    s.name = ($('#hName', m.el) as HTMLInputElement).value.trim() || s.name;
    if (!room) return toast('Still connecting…');
    room.send('create', { settings: s });
    m.close();
  };
}
