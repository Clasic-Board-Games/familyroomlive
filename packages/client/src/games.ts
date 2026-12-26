// Stage and controller screens for Doodle Dupe, Camera Charades, Odd One Out, Family Poll, Codeword Crew and Buzz Off!
// table.ts calls newStage()/newCtrl() for these phases and wires the data-* buttons they render.
import { BIG_ACTORS, BIG_DRAWINGS, CLUE_MAX, LIE_MAX, PENS, SHAPE, isBig, oddCount, type GalleryArt, type Stroke, type View } from '@llr/rules';
import { PEN_WIDTHS, penScale } from './draw.js';
import { esc, fmt } from './ui.js';

export const who = (g: View, seat: number) => {
  const p = g.players[seat];
  return p ? `<span class="who" style="--c:${p.color}">${esc(p.name)}</span>` : '';
};
export const chips = (g: View, seats: number[]) => seats.map(s => `<span class="chip" style="--c:${g.players[s]?.color}">${esc(g.players[s]?.name ?? '')}</span>`).join('');
/** "Sam" or "Sam and Bea" when only a couple are left, else "7 players". */
export function whoList(g: View, n: number) {
  const left = g.players.filter(p => !p.bot && !p.done).map(p => esc(p.name));
  return n <= 2 && left.length === n ? left.join(' and ') : `${n} players`;
}
/** Who scored what this round. Twenty chips don't fit on a TV, so a big group shows the best eight. */
export function gains(g: View, points: number[], note: (seat: number) => string = () => '', none = '') {
  const all = points.map((p, i) => ({ p, i })).filter(x => x.p);
  const top = isBig(g.players.length) && all.length > 8 ? [...all].sort((a, b) => b.p - a.p).slice(0, 8) : all;
  return `<div class="gains">${top.map(x => `<span class="chip" style="--c:${g.players[x.i].color}">${esc(g.players[x.i].name)} +${fmt(x.p)}${note(x.i)}</span>`).join('') || none}${top.length < all.length ? `<span class="muted small">and ${all.length - top.length} more</span>` : ''}</div>`;
}
let art: GalleryArt = { drawings: {}, shapes: {} };
export const setGalleryArt = (g: GalleryArt) => { art = g; };
const artSvg = (seat: number) => strokesSvg(art.drawings[seat] ?? null, art.shapes[seat]);
/** The question, on phones only: there the controller fills the screen and the stage isn't shown beside it. */
export const phoneQ = (label: string, html: string) => `<div class="phoneq"><small>${esc(label)}</small><b>${html}</b></div>`;
const pts = (n: number) => (n ? `+${fmt(n)}` : '0');

/** A drawing as SVG, 1000 wide and as tall as the pad it was drawn on. */
export function strokesSvg(strokes: Stroke[] | null, shape = SHAPE) {
  const y = (v: number) => Math.round((v * shape) / 1000), pen = penScale(shape);
  const lines = (strokes ?? []).map(st => {
    const pts = [];
    for (let i = 0; i < st.p.length; i += 2) pts.push(`${st.p[i]},${y(st.p[i + 1])}`);
    const w = Math.round((PEN_WIDTHS[st.w] ?? 10) * pen);
    return pts.length === 1 || (pts.length === 2 && pts[0] === pts[1])
      ? `<circle cx="${st.p[0]}" cy="${y(st.p[1])}" r="${w / 2}" fill="${PENS[st.c]}"/>`
      : `<polyline points="${pts.join(' ')}" stroke="${PENS[st.c]}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join('');
  return `<svg class="doodle" style="--shape:${1000 / shape}" viewBox="0 0 1000 ${shape}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="A player's drawing">${lines}</svg>`;
}

export function introHow(game: string, people = 0): string {
  if (isBig(people)) switch (game) {
    case 'odd': if (oddCount(people) > 1) return `Everyone gets the same secret word except ${oddCount(people)} people, who share a close one. Give one-word clues, then vote for all ${oddCount(people)}. Nobody knows if they’re an odd one!`; break;
    case 'poll': return 'Answer a yes-or-no question in secret, then guess how many people at the table said yes. The closer you are, the more you score.';
    case 'doodle': return `Everyone draws a secret prompt. ${BIG_DRAWINGS} drawings get fake titles and a hunt for the real one. The rest go to the gallery, where you pick your favorites.`;
    case 'charades': return `Two crews, ${BIG_ACTORS} actors each. Actors act it out in the room, or on camera if they’re somewhere else: no talking! Everyone types guesses, and the more of the actor’s crew that gets it, the more that crew scores.`;
    case 'codeword': return 'Two crews, 25 words. Each clue-giver gives a one-word clue and a number. Talk it over and vote on your phones: a word turns over when more than half the crew picks it. Never touch the trap!';
  }
  switch (game) {
    case 'odd': return 'Everyone gets the same secret word except one person, who gets a close one. Give one-word clues, then vote out the odd one. Nobody knows if they’re the odd one!';
    case 'poll': return 'Answer a yes-or-no question in secret, then guess how many people at the table said yes. Nobody ever sees your own answer.';
    case 'doodle': return 'Draw your secret prompt on your own screen. Then everyone writes a fake title for each drawing, and you all hunt for the real one.';
    case 'charades': return 'Take turns acting out a word on your camera. No talking! Type your guesses: the faster you get it, the more you score.';
    case 'codeword': return 'Two crews, 25 words. Each crew’s clue-giver sees which words are theirs and gives a one-word clue and a number. Find your crew’s words, and never touch the trap!';
    case 'piggy': return 'Take turns rolling. Every roll feeds the same pig, and doubles double it. Tap Bank to keep the pot, but do it before somebody rolls a 7! The first three rolls are safe.';
    case 'buzz': return 'A question and four answers on the big screen. Tap your answer on your phone: right answers score, faster ones score more, and the fastest gets a bonus.';
  }
  return '';
}

/* ------------------------------------------------------------------ Codeword Crew + Buzz Off! helpers */
export const CREW = [{ name: 'Coral Crew', color: '#FF6B57' }, { name: 'Teal Crew', color: '#2DD4BF' }];
const crewChip = (t: number) => `<span class="chip" style="--c:${CREW[t].color}">${CREW[t].name}</span>`;
function cwGrid(g: View, tap: boolean): string {
  const c = g.codeword!;
  return `<div class="cwgrid">${c.grid.map((card, i) => {
    const own = card.owner;
    const n = c.crew?.votes[i] ?? 0;
    const cls = own == null ? '' : own === 3 ? ' trap' : own === 2 ? ' plain' : ` crew${own}`;
    const inner = `<span class="w">${esc(card.w)}</span>${card.up && card.by != null ? `<span class="by">${esc(g.players[card.by]?.name ?? '')}</span>` : ''}${own === 3 && !card.up ? '<span class="by">trap</span>' : ''}${n && !card.up ? `<span class="cwv">${n} of ${c.crew!.needs}</span>` : ''}`;
    return tap && !card.up ? `<button class="cwcard${cls}${c.crew?.mine === i ? ' mine' : ''}" data-cwtap="${i}">${inner}</button>` : `<div class="cwcard${cls}${card.up ? ' up' : ''}">${inner}</div>`;
  }).join('')}</div>`;
}
/** Words found so far, on phones only: there the crews' side of the stage isn't shown while you play. */
const cwCount = (g: View) => `<div class="cwcount">${([0, 1] as const).map(t => `<span style="--c:${CREW[t].color}">${CREW[t].name} <b>${g.codeword!.found[t]} / ${g.codeword!.need[t]}</b></span>`).join('')}</div>`;
function cwSide(g: View): string {
  const c = g.codeword!;
  const team = (t: 0 | 1) => `<div class="cwteam${c.turn === t && c.winner == null ? ' on' : ''}" style="--c:${CREW[t].color}"><b>${CREW[t].name}</b><span class="cwscore">${c.found[t]} / ${c.need[t]}</span>
    <div class="cwppl">${g.players.map((p, i) => (c.team[i] === t ? `<span class="chip" style="--c:${CREW[t].color}">${esc(p.name)}${c.givers[t] === i ? ' · clues' : ''}</span>` : '')).join('')}</div></div>`;
  return `<div class="cwside">${team(0)}${team(1)}${c.log.length ? `<div class="cwlog">${c.log.slice().reverse().map(l => `<div><span class="dot" style="background:${CREW[l.team].color}"></span><b>${esc(l.text)}</b> ${l.n} · found ${l.got}</div>`).join('')}</div>` : ''}</div>`;
}

/** Odd One Out with two or three odd ones: who the table voted out, then who they were. */
function oddCrowd(g: View, head: string, votes: (seat: number) => number[]): string {
  const o = g.odd!, r = o.reveal!, stealing = g.phase === 'steal';
  const card = (seat: number, tag: string, cls: string) => `<div class="ocard ${cls}" style="--c:${g.players[seat].color}"><b>${esc(g.players[seat].name)}</b><span class="otag">${tag}</span><span class="muted small">${votes(seat).length} ${votes(seat).length === 1 ? 'vote' : 'votes'}</span></div>`;
  const cards = [
    ...r.accused.map(x => (r.caught.includes(x) ? card(x, stealing ? 'Caught! Guessing the word…' : r.stole.includes(x) ? `Caught, but stole it: “${esc(r.steals[x])}”` : r.steals[x] ? `Caught! Guessed “${esc(r.steals[x])}”` : 'Caught!', r.stole.includes(x) ? 'escaped' : 'caught') : card(x, 'Had the same word as everyone', 'wrong'))),
    ...(stealing ? [] : r.odds.filter(x => !r.caught.includes(x)).map(x => card(x, 'Escaped!', 'escaped'))),
  ];
  return `${head}<div><h2 class="center">${stealing ? `The table caught ${r.caught.length} of ${o.count}` : `${r.caught.length} of ${o.count} caught`}</h2><div class="ocards">${cards.join('') || '<p class="muted">It’s a tie! Nobody was voted out.</p>'}</div>
    <div class="owords"><div class="mainword"><span>The odd ones had</span><b>${esc(r.oddWord)}</b></div>${r.main ? `<div class="mainword"><span>Everyone else had</span><b>${esc(r.main)}</b></div>` : ''}</div>
    ${stealing ? '' : gains(g, r.points)}</div>`;
}

/* ------------------------------------------------------------------ stage */
export function newStage(g: View, head: string, meId: string | null): string | null {
  switch (g.phase) {
    case 'cwClue':
    case 'cwGuess':
    case 'cwEnd': {
      const c = g.codeword!;
      const t = c.turn;
      const status = g.phase === 'cwEnd'
        ? `<div class="cwbanner" style="--c:${CREW[c.winner ?? 0].color}">${CREW[c.winner ?? 0].name} wins! <span>${c.reason === 'trap' ? 'The other crew touched the trap.' : c.reason === 'time' ? 'Out of turns: fewer words left.' : 'Every word found.'}</span></div>`
        : g.phase === 'cwClue'
          ? `<div class="cwbanner" style="--c:${CREW[t].color}">${esc(g.players[c.givers[t]].name)} is thinking of a clue for ${CREW[t].name}…</div>`
          : `<div class="cwbanner" style="--c:${CREW[t].color}">Clue: <b>${esc(c.clue?.text ?? '')}</b> ${c.clue?.n ?? ''} <span>${CREW[t].name} · ${c.left} ${c.left === 1 ? 'guess' : 'guesses'} left${c.crew ? ` · a word needs ${c.crew.needs} votes` : ''}</span></div>`;
      return `<div class="shead"><span class="kicker">${esc(g.segment.label)}</span><span class="step">${crewChip(0)} vs ${crewChip(1)}</span></div>
        ${status}<div class="cwwrap">${cwGrid(g, false)}${cwSide(g)}</div>`;
    }
    case 'buzz':
    case 'buzzReveal': {
      const b = g.buzz!;
      const r = b.reveal;
      const letters = ['A', 'B', 'C', 'D'];
      const pickers = (i: number) => (r ? r.picks.map((p, s) => (p === i ? s : -1)).filter(s => s >= 0) : []);
      return `<div class="shead"><span class="kicker">${esc(g.segment.label)}</span><span class="step">${g.segment.mult > 1 ? `Points ×${g.segment.mult} · ` : ''}${r ? 'The answer' : `${b.answered} of ${g.players.length} buzzed in`}</span></div>
        <div class="buzzq"><div class="prompt big">${esc(b.q)}</div>
        <div class="buzzopts">${b.choices.map((c, i) => `<div class="buzzopt${r ? (i === r.right ? ' right' : ' wrong') : ''}"><span class="n">${letters[i]}</span><span class="txt">${esc(c)}</span>${r ? `<span class="votes">${chips(g, pickers(i))}</span>` : ''}</div>`).join('')}</div>
        ${r ? gains(g, r.points, i => (r.first === i ? ' · fastest!' : ''), '<span class="muted">Nobody got it!</span>')
          : `<div class="dones">${g.players.map(p => `<span class="done${p.done ? ' y' : ''}" style="--c:${p.color}">${p.done ? '✓ ' : ''}${esc(p.name)}</span>`).join('')}</div>`}</div>`;
    }
    case 'clue':
    case 'oddVote': {
      const o = g.odd!;
      const vote = g.phase === 'oddVote';
      return `${head}<div class="odd"><div class="oddtop"><span class="pill dark">Category: ${esc(o.cat)}</span><span class="muted">${vote ? (o.count > 1 ? `Vote for the ${o.count} odd ones out` : 'Vote for the odd one out') : `Clue ${o.clueN + 1} of 2: one word each`}</span></div>
        <div class="cluegrid">${g.players.map((p, i) => `<div class="cluecard${p.done ? ' done' : ''}" style="--c:${p.color}"><b>${esc(p.name)}</b><div class="cl">${(o.clues[i] ?? []).map(c => (c ? `<span>${esc(c)}</span>` : '')).join('') || '<em>Thinking…</em>'}</div>${p.done ? '<i class="tick">✓</i>' : ''}</div>`).join('')}</div>
        <p class="muted">${vote ? (o.count > 1 ? `The ${o.count} with the most votes are out. A tie for the last place saves everyone in it.` : 'Most votes is out. A tie means the odd one escapes.') : 'Prove you know the word without giving it away. The odd one out has to bluff.'}</p></div>`;
    }
    case 'steal':
    case 'oddReveal': {
      const o = g.odd!, r = o.reveal!;
      const votes = (seat: number) => r.votes.map((v, i) => (v.includes(seat) ? i : -1)).filter(i => i >= 0);
      if (o.count > 1) return oddCrowd(g, head, votes);
      const out = r.accused[0], odd = g.players[(r.odds[0] ?? out)!], steal = r.steals[r.odds[0]];
      const accused = out != null ? `<div class="accused" style="--c:${g.players[out].color}"><span>The table voted out</span><b>${esc(g.players[out].name)}</b><div class="votes">${chips(g, votes(out))}</div></div>` : '<div class="accused"><span>It’s a tie!</span><b>Nobody voted out</b></div>';
      let verdict: string;
      if (g.phase === 'steal') verdict = `<div class="verdict good">Caught! ${esc(odd.name)} had “${esc(r.oddWord)}”.</div><div class="verdict wait">${esc(odd.name)} gets one guess at the table’s word to steal the round…</div>`;
      else if (r.caught.length) verdict = `<div class="verdict good">Caught! ${esc(odd.name)} had “${esc(r.oddWord)}”.</div>${r.stole.length ? `<div class="verdict steal">Stolen! They guessed “${esc(steal ?? '')}”.</div>` : `<div class="verdict">${steal ? `Their guess “${esc(steal)}” missed.` : 'No steal.'}</div>`}`;
      else verdict = `<div class="verdict steal">${esc(odd.name)} escaped! They had “${esc(r.oddWord)}”.</div>`;
      const won = g.phase === 'oddReveal' ? gains(g, r.points) : '';
      return `${head}<div><div class="oddrev"><div>${accused}</div><div class="col">${verdict}${r.main ? `<div class="mainword"><span>Everyone else had</span><b>${esc(r.main)}</b></div>` : ''}</div></div>${won}</div>`;
    }
    case 'poll': {
      const q = g.poll!;
      return `${head}<div class="pollq"><div class="prompt big">${esc(q.question)}</div>
        <p class="muted">Answer in secret, then guess how many of the ${q.n} said <b>yes</b>.</p>
        <div class="dones">${g.players.filter(p => !p.bot).map(p => `<span class="done${p.done ? ' y' : ''}" style="--c:${p.color}">${p.done ? '✓ ' : ''}${esc(p.name)}</span>`).join('')}</div></div>`;
    }
    case 'pollReveal': {
      const q = g.poll!, r = q.reveal!;
      const cells = Array.from({ length: q.n + 1 }, (_, v) => `<div class="pcell"><div class="pg">${r.guesses.map((x, i) => (x === v ? `<span class="chip" style="--c:${g.players[i].color}">${esc(g.players[i].name)}</span>` : '')).join('')}</div><div class="pn${v === r.count ? ' hit' : ''}">${v}</div></div>`).join('');
      return `${head}<div class="pollrev"><div class="pq2">${esc(q.question)}</div><div class="bigcount"><b>${r.count}</b><span>of ${r.total} said yes</span></div>
        <div class="pline">${cells}</div>
        ${gains(g, r.points, i => (r.guesses[i] === r.count ? ' · exact!' : ''))}</div>`;
    }
    case 'draw': {
      const n = g.players.filter(p => !p.bot).length, done = g.players.filter(p => !p.bot && p.done).length;
      return `${head}<div class="writing"><h2>Everyone’s drawing</h2><p class="muted">${done} of ${n} drawings in. No words in your drawing!</p>
        <div class="dones">${g.players.filter(p => !p.bot).map(p => `<span class="done${p.done ? ' y' : ''}" style="--c:${p.color}">${p.done ? '✓ ' : ''}${esc(p.name)}</span>`).join('')}</div></div>`;
    }
    case 'title':
    case 'titlePick':
    case 'titleReveal': {
      const d = g.doodle!;
      const by = d.artist != null ? g.players[d.artist] : null;
      const side = g.phase === 'title'
        ? `<div class="dside"><h2>What is this?</h2><p class="muted">Write a fake title that could fool everyone. ${esc(by?.name ?? '')} knows the real one.</p><div class="dones">${g.players.map((p, i) => (i === d.artist ? '' : `<span class="done${p.done ? ' y' : ''}" style="--c:${p.color}">${p.done ? '✓ ' : ''}${esc(p.name)}</span>`)).join('')}</div></div>`
        : g.phase === 'titlePick'
          ? `<div class="dside"><h2>Which title is real?</h2><div class="opts col">${d.dealt ? `<p class="muted">Everyone has the real title and a few of the fakes on their phone. ${g.waiting ? `Waiting on ${whoList(g, g.waiting)}…` : 'All in!'}</p>` : d.options.map(o => `<div class="opt${d.pick === o.key ? ' on' : ''}">${esc(o.text)}</div>`).join('')}</div></div>`
          : `<div class="dside"><div class="frev2 col">${(d.reveal ?? []).map(o => `<div class="opt ${o.truth ? 'truth' : 'lie'}"><div class="txt">${esc(o.text)}</div><div class="by">${o.truth ? '<b class="pill good">THE REAL TITLE</b>' : o.house ? '<em class="pill">House fake</em>' : `Fake by ${o.by.map(b => who(g, b)).join(' & ')}`}</div><div class="votes">${o.pickers.length ? chips(g, o.pickers) : ''}${o.aud ? `<span class="chip aud">+${o.aud} audience</span>` : ''}</div></div>`).join('')}</div>
            ${d.more ? `<p class="muted small">${d.more} more ${d.more === 1 ? 'fake' : 'fakes'} fooled someone too.</p>` : ''}${d.points ? gains(g, d.points) : ''}</div>`;
      return `<div class="shead"><span class="kicker">${esc(g.segment.label)}</span><span class="step">Drawing ${d.n} of ${d.of} · by ${esc(by?.name ?? '')}</span></div>
        <div class="dgrid"><div class="dpaper" style="--shape:${1000 / d.shape}">${strokesSvg(d.drawing, d.shape)}</div>${side}</div>`;
    }
    case 'gallery':
    case 'galleryReveal': {
      const gal = g.doodle!.gallery!;
      const order = gal.seats.map((seat, i) => ({ seat, i, n: gal.votes?.[i] ?? 0 }));
      if (gal.votes) order.sort((a, b) => b.n - a.n);
      const best = Math.max(1, ...order.map(x => x.n));
      return `${head}<div class="gallery"><h2>${gal.votes ? 'The table’s favorites' : 'The gallery'}</h2><p class="muted">${gal.votes ? 'Each pick is worth 100 points.' : `Pick up to 3 favorites on your phone. ${g.waiting ? `Waiting on ${whoList(g, g.waiting)}…` : 'All in!'}`}</p>
        <div class="ggrid">${order.map(x => `<div class="gcard${gal.votes && x.n === best ? ' win' : ''}" style="--c:${g.players[x.seat].color}">${artSvg(x.seat)}<span class="gcap">${who(g, x.seat)}${gal.votes ? `<b>${x.n} ${x.n === 1 ? 'pick' : 'picks'}</b>` : ''}</span></div>`).join('')}</div></div>`;
    }
    case 'act':
    case 'actReveal': {
      const c = g.charades!;
      const actor = g.players[c.actor];
      const crew = c.team ? CREW[c.team[c.actor]] : null;
      const got = (crew && c.got.length > 10 ? c.got.slice(0, 10) : c.got).map(x => `<span class="chip" style="--c:${g.players[x.seat].color}">${esc(g.players[x.seat].name)} · ${(x.ms / 1000).toFixed(0)}s · +${fmt(x.pts)}</span>`).join('') + (crew && c.got.length > 10 ? `<span class="muted">and ${c.got.length - 10} more</span>` : '');
      if (g.phase === 'actReveal') {
        return `<div class="shead"><span class="kicker">${esc(g.segment.label)}</span><span class="step">Turn ${c.n} of ${c.of}</span></div>
          <div class="actrev"><span class="muted">${esc(actor.name)} was acting out</span><div class="prompt big">${esc(c.reveal?.word ?? '')}</div>
          <div class="gains">${got || '<span class="muted">Nobody got it this time!</span>'}</div><p><b>${esc(actor.name)} +${fmt(c.reveal?.actorPts ?? 0)}</b> for ${c.got.length} ${c.got.length === 1 ? 'guess' : 'guesses'}${crew ? ` · everyone else on ${crew.name} +${fmt(c.reveal?.crewPts ?? 0)}` : ''}</p></div>`;
      }
      return `<div class="shead"><span class="kicker">${esc(g.segment.label)} · Turn ${c.n} of ${c.of}</span><span class="step">${crew ? `<span class="chip" style="--c:${crew.color}">${crew.name}</span> · ${c.got.length} of ${g.players.length - 1} got it · ` : ''}No talking, no mouthing words</span></div>
        <div class="spotwrap"><div class="spot" id="spotSlot"></div><span class="spotlbl"><i></i>${esc(actor.name)} is acting${c.actor === g.you ? ' (you!)' : ''}</span><span class="spothint">${esc(c.cat)} · ${c.words} ${c.words === 1 ? 'word' : 'words'}</span></div>
        <div class="gotrow"><span class="muted">Got it:</span>${got || '<span class="muted">nobody yet</span>'}</div>`;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ controller */
const icon = (d: string) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const UNDO = icon('M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10H9'), BIN = icon('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13');
type Pad = (key: string, prompt: string, answer: string, auto: boolean, max: number, action: string, placeholder?: string) => string;
export function newCtrl(g: View, opts: { audience: boolean; pad: Pad; wrap: (s: string) => string }): string | null {
  const { wrap, pad } = opts;
  const msg = (b: string, s: string) => wrap(`<div class="cmsg"><b>${b}</b><span>${s}</span></div>`);
  const me = g.you != null ? g.players[g.you] : null;
  switch (g.phase) {
    case 'cwClue': {
      const c = g.codeword!;
      if (c.amGiver && c.givers[c.turn] === g.you) {
        return `<div class="cbody"><p class="ask">Your clue for ${CREW[c.turn].name}: one word and how many words it fits <span class="muted">(only clue-givers see the colours)</span></p>${cwCount(g)}
          <div class="cwclue"><input data-in="cw${c.log.length}" data-cwclue maxlength="${CLUE_MAX}" placeholder="One-word clue" autocomplete="off" enterkeyhint="send">
          <div class="nums">${[1, 2, 3, 4].map(n => `<button class="nbtn" data-cwn="${n}">${n}</button>`).join('')}</div></div>
          ${cwGrid(g, false)}</div>`;
      }
      if (c.amGiver) return wrap(`<p class="ask">The other crew is getting a clue. Your board:</p>${cwCount(g)}${cwGrid(g, false)}`);
      return msg(`${esc(g.players[c.givers[c.turn]].name)} is thinking of a clue…`, c.myTeam === c.turn ? 'Get ready to find your crew’s words.' : 'It’s the other crew’s turn.');
    }
    case 'cwGuess': {
      const c = g.codeword!;
      const mine = c.myTeam === c.turn && !c.amGiver && g.you != null;
      if (!mine) return wrap(`<p class="ask">${c.amGiver && c.givers[c.turn] === g.you ? 'Your crew is guessing. No hints now!' : `${CREW[c.turn].name} is guessing.`} Clue: <b>${esc(c.clue?.text ?? '')} ${c.clue?.n ?? ''}</b></p>${cwCount(g)}${cwGrid(g, false)}`);
      return `<div class="cbody"><p class="ask">Clue: <b>${esc(c.clue?.text ?? '')} ${c.clue?.n ?? ''}</b> <span class="muted">· ${c.left} ${c.left === 1 ? 'guess' : 'guesses'} left · ${c.crew ? `a word needs ${c.crew.needs} votes, tap yours` : 'tap a word'}</span></p>${cwCount(g)}
        ${cwGrid(g, true)}<div class="row center"><button class="btn ${c.crew?.mine === -1 ? 'teal' : 'ghost'}" data-cwpass>${c.crew ? `Vote to end our turn${c.crew.pass ? ` (${c.crew.pass} of ${c.crew.needs})` : ''}` : 'End our turn'}</button></div></div>`;
    }
    case 'cwEnd': {
      const c = g.codeword!;
      return msg(c.myTeam != null && c.myTeam === c.winner ? 'Your crew won!' : c.myTeam != null ? 'The other crew won this one.' : `${CREW[c.winner ?? 0].name} won!`, 'Scores next.');
    }
    case 'buzz': {
      const b = g.buzz!;
      if (g.you == null) return msg('The players are buzzing in.', 'Pick your answer in your head!');
      const letters = ['A', 'B', 'C', 'D'];
      if (b.pick != null) return msg(`You buzzed ${letters[b.pick]}!`, 'Locked in. Wait for the answer…');
      return `<div class="cbody">${phoneQ(g.segment.label, esc(b.q))}<p class="ask wide">${esc(b.q)}</p><div class="buzzbtns">${b.choices.map((c, i) => `<button class="buzzbtn b${i}" data-buzz="${i}"><span class="n">${letters[i]}</span>${esc(c)}</button>`).join('')}</div></div>`;
    }
    case 'buzzReveal': {
      const b = g.buzz!, r = b.reveal!;
      const mine = g.you != null ? r.points[g.you] : 0;
      return msg(g.you == null ? `The answer: ${esc(b.choices[r.right])}` : mine ? `Right! +${fmt(mine)}${r.first === g.you ? ' · fastest!' : ''}` : b.pick == null ? 'Too slow this time!' : 'Not this one.', `The answer: ${esc(b.choices[r.right])}`);
    }
    case 'clue': {
      const o = g.odd!;
      if (!o.word) return msg('The players are giving clues.', 'Watch the stage. You can’t vote in this game.');
      return wrap(`<div class="wordbox"><span class="lbl">Your secret word</span><b>${esc(o.word)}</b><span class="muted small">You won’t know if you’re the odd one out. Category: ${esc(o.cat)}</span></div>
        ${pad(`c${g.si}-${o.clueN}`, `Clue ${o.clueN + 1} of 2: one word, not your word`, o.myClue ?? '', false, CLUE_MAX, 'clue', 'One-word clue')}`);
    }
    case 'oddVote': {
      const o = g.odd!;
      if (g.you == null) return msg('The players are voting.', 'Who do you think is the odd one out?');
      return wrap(`<p class="ask">${o.count > 1 ? `Pick the ${o.count} odd ones out (${o.myVotes.length} of ${o.count})` : 'Who is the odd one out?'} <span class="muted">Your word: ${esc(o.word ?? '')}</span></p><div class="fbtns">${g.players.map((p, i) => (i === g.you ? '' : `<button class="fbtn${o.myVotes.includes(i) ? ' on' : ''}" data-accuse="${i}"><span class="dot" style="background:${p.color}"></span>${esc(p.name)} <em>${(o.clues[i] ?? []).filter(Boolean).map(c => esc(c!)).join(', ')}</em></button>`)).join('')}</div>`);
    }
    case 'steal': {
      const o = g.odd!;
      if (o.amOdd) return wrap(`<p class="ask">You were ${o.count > 1 ? 'an' : 'the'} odd one! Your word was “${esc(o.reveal?.oddWord ?? '')}”.</p>${pad(`s${g.si}`, 'Guess the word everyone else had to steal the round', o.mySteal ?? '', false, 30, 'steal', 'Their word was…')}`);
      const names = o.reveal!.caught.map(i => esc(g.players[i].name)).join(' and ');
      return msg(`${names} ${o.reveal!.caught.length > 1 ? 'are' : 'is'} guessing your word…`, 'If they get it, they steal the round.');
    }
    case 'oddReveal': {
      const o = g.odd!;
      return msg(me ? `You got ${pts(o.reveal?.points[g.you!] ?? 0)} this round` : 'Round over', 'Next round coming up.');
    }
    case 'poll': {
      const q = g.poll!;
      if (g.you == null) return msg('The players are answering.', 'Make your own guess in your head!');
      const start = q.guess ?? Math.round(q.n / 2);
      const nums = isBig(q.n) ? `<div class="gslide"><output id="guessOut">${start}</output><input type="range" min="0" max="${q.n}" value="${start}" data-guessr aria-label="How many said yes"><span class="muted small">${q.guess == null ? 'Slide to your guess, or' : `Your guess is ${q.guess}.`}</span>${q.guess == null ? `<button class="btn ghost small" data-guessn="${start}">Guess ${start}</button>` : ''}</div>` : Array.from({ length: q.n + 1 }, (_, v) => `<button class="nbtn${q.guess === v ? ' on' : ''}" data-guessn="${v}">${v}</button>`).join('');
      return wrap(`${phoneQ(g.segment.label, esc(q.question))}<div class="pollctl"><div><p class="ask">1. Your answer <span class="muted">(secret)</span></p><div class="yn"><button class="ynb${q.yes === true ? ' on' : ''}" data-yes="1">Yes</button><button class="ynb${q.yes === false ? ' on' : ''}" data-yes="0">No</button></div></div>
        <div><p class="ask">2. How many of the ${q.n} said yes?</p><div class="nums">${nums}</div></div></div>`);
    }
    case 'pollReveal': {
      const q = g.poll!;
      return msg(me ? `You got ${pts(q.reveal?.points[g.you!] ?? 0)}` : 'The answer is in', q.guess != null ? `You guessed ${q.guess}.` : 'Next question coming up.');
    }
    case 'draw': {
      const d = g.doodle!;
      if (!d.prompt) return msg('The players are drawing.', 'Fake titles come next.');
      const widths = [['Thin', 6], ['Medium', 13], ['Thick', 22]] as const;
      return `<div class="cbody"><div class="drawhead"><span class="lbl">Your secret prompt</span><b>${esc(d.prompt)}</b><span class="muted small">${d.drawn ? 'Sent! You can keep improving it until time runs out.' : 'No words or letters in your drawing'}</span></div>
        <div class="drawpad" id="drawPad" data-prompt="${esc(d.prompt)}"><div class="paper"><canvas></canvas></div><div class="dtools">
        <div class="pens">${PENS.map((c, i) => `<button class="pen" data-pen="${i}" style="background:${c}" aria-label="${i === 7 ? 'Eraser' : 'Pen color'}"></button>`).join('')}</div>
        <div class="row widths">${widths.map(([name, dot], i) => `<button class="btn ghost small" data-width="${i + 1}" aria-label="${name}"><span>${name}</span><i style="--d:${dot}px"></i></button>`).join('')}</div>
        <div class="row fixes"><button class="btn ghost small" data-undo aria-label="Undo"><span>Undo</span><i>${UNDO}</i></button><button class="btn ghost small" data-clear aria-label="Clear"><span>Clear</span><i>${BIN}</i></button></div>
        <button class="btn teal wide" data-drawdone>${d.drawn ? 'Update' : 'Done'}</button></div></div></div>`;
    }
    case 'title': {
      const d = g.doodle!;
      if (d.artist === g.you) return msg('Everyone is writing titles for your drawing.', 'Sit tight. You score when people find your real title.');
      if (g.you == null) return msg('The players are writing fake titles.', 'You can vote for the real one next.');
      return wrap(pad(`t${g.si}-${d.n}`, `Write a fake title for ${esc(g.players[d.artist!].name)}’s drawing`, d.myFake ?? '', false, LIE_MAX, 'title', 'A title that sounds real'));
    }
    case 'titlePick': {
      const d = g.doodle!;
      if (d.artist === g.you) return msg('Everyone is hunting for your real title.', 'Fingers crossed!');
      return wrap(`<p class="ask">Which title is real?</p><div class="fbtns">${d.options.map(o => `<button class="fbtn${d.pick === o.key ? ' on' : ''}" data-tpick="${o.key}" ${o.mine ? 'disabled' : ''}>${esc(o.text)}${o.mine ? ' <em>(your fake)</em>' : ''}</button>`).join('')}</div>`);
    }
    case 'titleReveal': {
      const d = g.doodle!;
      return msg(me ? `You got ${pts(d.points?.[g.you!] ?? 0)}` : 'The real title is out', d.n < d.of ? 'Next drawing coming up.' : isBig(g.players.length) ? 'The gallery is next.' : 'Scores next.');
    }
    case 'gallery': {
      const d = g.doodle!, gal = d.gallery!;
      if (g.you == null) return msg('The players are picking favorites.', 'Which one is yours?');
      return wrap(`<p class="ask">Pick up to 3 favorites <span class="muted">(${gal.favs.length} of 3)</span></p><div class="ggrid pick">${gal.seats.map(x => `<button class="gcard${gal.favs.includes(x) ? ' on' : ''}" style="--c:${g.players[x].color}" data-fav="${x}" ${x === g.you ? 'disabled' : ''}>${artSvg(x)}<span class="gcap">${esc(g.players[x].name)}${x === g.you ? ' (yours)' : ''}</span></button>`).join('')}</div>`);
    }
    case 'galleryReveal':
      return msg(me ? `You got ${pts(g.doodle!.points?.[g.you!] ?? 0)}` : 'The favorites are in', 'Scores next.');
    case 'act': {
      const c = g.charades!;
      if (c.actor === g.you) {
        return wrap(`<div class="actbox"><span class="lbl">You’re acting · only you can see this</span><b>${esc(c.word ?? '')}</b><span class="muted small">${esc(c.cat)} · ${c.words} ${c.words === 1 ? 'word' : 'words'} · ${c.team ? 'stand up where the room can see you' : 'step back so they can see your arms'}</span>
          <div class="row center"><button class="btn ghost" data-skipword ${c.skips <= 0 || c.got.length ? 'disabled' : ''}>Skip this word (${c.skips} left)</button>${c.team ? `<button class="btn teal" data-allgot ${c.got.length ? '' : 'disabled'}>Everyone’s got it</button>` : ''}<span class="muted">${c.got.length} of ${g.players.length - 1} got it</span></div></div>`);
      }
      if (g.you == null) return msg(`${esc(g.players[c.actor].name)} is acting.`, 'Only players can guess. Shout along at home!');
      if (c.iGot) return msg(`You got it! +${fmt(c.got.find(x => x.seat === g.you)?.pts ?? 0)}`, 'Don’t give it away in chat. Waiting for the others…');
      return wrap(`<div class="guessrow">${pad(`g${c.n}`, `What is ${esc(g.players[c.actor].name)} acting out? (${esc(c.cat)}, ${c.words} ${c.words === 1 ? 'word' : 'words'})`, '', false, 40, 'guess', 'Type a guess and press Enter')}</div>
        ${c.tries.length ? `<div class="tries"><span class="muted small">Not it:</span>${c.tries.map(t => `<s>${esc(t)}</s>`).join('')}</div>` : ''}`);
    }
    case 'actReveal':
      return msg(me ? `You have ${fmt(me.score)} points` : 'Next actor coming up', g.charades!.n < g.charades!.of ? 'Next actor coming up.' : 'Scores next.');
  }
  return null;
}
