// Stage and controller screens for Doodle Dupe, Camera Charades, Odd One Out and Family Poll.
// table.ts calls newStage()/newCtrl() for these phases and wires the data-* buttons they render.
import { CLUE_MAX, LIE_MAX, PENS, type Stroke, type View } from '@llr/rules';
import { esc, fmt } from './ui.js';

export const who = (g: View, seat: number) => {
  const p = g.players[seat];
  return p ? `<span class="who" style="--c:${p.color}">${esc(p.name)}</span>` : '';
};
export const chips = (g: View, seats: number[]) => seats.map(s => `<span class="chip" style="--c:${g.players[s]?.color}">${esc(g.players[s]?.name ?? '')}</span>`).join('');
const pts = (n: number) => (n ? `+${fmt(n)}` : '0');

/** A drawing as SVG (pad coordinates are 0..1000 by 0..750). */
export function strokesSvg(strokes: Stroke[] | null, cls = 'doodle') {
  const lines = (strokes ?? []).map(st => {
    const pts = [];
    for (let i = 0; i < st.p.length; i += 2) pts.push(`${st.p[i]},${Math.round(st.p[i + 1] * 0.75)}`);
    const w = [0, 5, 10, 22][st.w] ?? 10;
    return pts.length === 1 || (pts.length === 2 && pts[0] === pts[1])
      ? `<circle cx="${st.p[0]}" cy="${Math.round(st.p[1] * 0.75)}" r="${w / 2}" fill="${PENS[st.c]}"/>`
      : `<polyline points="${pts.join(' ')}" stroke="${PENS[st.c]}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join('');
  return `<svg class="${cls}" viewBox="0 0 1000 750" preserveAspectRatio="xMidYMid meet" role="img" aria-label="A player's drawing">${lines}</svg>`;
}

export function introHow(game: string): string {
  switch (game) {
    case 'odd': return 'Everyone gets the same secret word except one person, who gets a close one. Give one-word clues, then vote out the odd one. Nobody knows if they’re the odd one!';
    case 'poll': return 'Answer a yes-or-no question in secret, then guess how many people at the table said yes. Nobody ever sees your own answer.';
    case 'doodle': return 'Draw your secret prompt on your own screen. Then everyone writes a fake title for each drawing, and you all hunt for the real one.';
    case 'charades': return 'Take turns acting out a word on your camera. No talking! Type your guesses: the faster you get it, the more you score.';
  }
  return '';
}

/* ------------------------------------------------------------------ stage */
export function newStage(g: View, head: string, meId: string | null): string | null {
  switch (g.phase) {
    case 'clue':
    case 'oddVote': {
      const o = g.odd!;
      const vote = g.phase === 'oddVote';
      return `${head}<div class="odd"><div class="oddtop"><span class="pill dark">Category: ${esc(o.cat)}</span><span class="muted">${vote ? 'Vote for the odd one out' : `Clue ${o.clueN + 1} of 2: one word each`}</span></div>
        <div class="cluegrid">${g.players.map((p, i) => `<div class="cluecard${p.done ? ' done' : ''}" style="--c:${p.color}"><b>${esc(p.name)}</b><div class="cl">${(o.clues[i] ?? []).map(c => (c ? `<span>${esc(c)}</span>` : '')).join('') || '<em>Thinking…</em>'}</div>${p.done ? '<i class="tick">✓</i>' : ''}</div>`).join('')}</div>
        <p class="muted">${vote ? 'Most votes is out. A tie means the odd one escapes.' : 'Prove you know the word without giving it away. The odd one out has to bluff.'}</p></div>`;
    }
    case 'steal':
    case 'oddReveal': {
      const o = g.odd!, r = o.reveal!;
      const votes = (seat: number) => r.votes.map((v, i) => (v === seat ? i : -1)).filter(i => i >= 0);
      const accused = r.accused != null ? `<div class="accused" style="--c:${g.players[r.accused].color}"><span>The table voted out</span><b>${esc(g.players[r.accused].name)}</b><div class="votes">${chips(g, votes(r.accused))}</div></div>` : '<div class="accused"><span>It’s a tie!</span><b>Nobody voted out</b></div>';
      let verdict: string;
      if (g.phase === 'steal') verdict = `<div class="verdict good">Caught! ${esc(g.players[r.odd].name)} had “${esc(r.oddWord)}”.</div><div class="verdict wait">${esc(g.players[r.odd].name)} gets one guess at the table’s word to steal the round…</div>`;
      else if (r.caught) verdict = `<div class="verdict good">Caught! ${esc(g.players[r.odd].name)} had “${esc(r.oddWord)}”.</div>${r.stole ? `<div class="verdict steal">Stolen! They guessed “${esc(r.steal ?? '')}”.</div>` : `<div class="verdict">${r.steal ? `Their guess “${esc(r.steal)}” missed.` : 'No steal.'}</div>`}`;
      else verdict = `<div class="verdict steal">${esc(g.players[r.odd].name)} escaped! They had “${esc(r.oddWord)}”.</div>`;
      const gains = g.phase === 'oddReveal' ? `<div class="gains">${r.points.map((p, i) => (p ? `<span class="chip" style="--c:${g.players[i].color}">${esc(g.players[i].name)} ${pts(p)}</span>` : '')).join('')}</div>` : '';
      return `${head}<div><div class="oddrev"><div>${accused}</div><div class="col">${verdict}${r.main ? `<div class="mainword"><span>Everyone else had</span><b>${esc(r.main)}</b></div>` : ''}</div></div>${gains}</div>`;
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
        <div class="gains">${r.points.map((p, i) => (p ? `<span class="chip" style="--c:${g.players[i].color}">${esc(g.players[i].name)} ${pts(p)}${p >= 1000 ? ' · exact!' : ''}</span>` : '')).join('')}</div></div>`;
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
          ? `<div class="dside"><h2>Which title is real?</h2><div class="opts col">${d.options.map((o, i) => `<div class="opt${d.pick === i ? ' on' : ''}">${esc(o.text)}</div>`).join('')}</div></div>`
          : `<div class="dside"><div class="frev2 col">${(d.reveal ?? []).map(o => `<div class="opt ${o.truth ? 'truth' : 'lie'}"><div class="txt">${esc(o.text)}</div><div class="by">${o.truth ? '<b class="pill good">THE REAL TITLE</b>' : o.house ? '<em class="pill">House fake</em>' : `Fake by ${o.by.map(b => who(g, b)).join(' & ')}`}</div><div class="votes">${o.pickers.length ? chips(g, o.pickers) : ''}${o.aud ? `<span class="chip aud">+${o.aud} audience</span>` : ''}</div></div>`).join('')}</div>
            ${d.points ? `<div class="gains">${d.points.map((p, i) => (p ? `<span class="chip" style="--c:${g.players[i].color}">${esc(g.players[i].name)} ${pts(p)}</span>` : '')).join('')}</div>` : ''}</div>`;
      return `<div class="shead"><span class="kicker">${esc(g.segment.label)}</span><span class="step">Drawing ${d.n} of ${d.of} · by ${esc(by?.name ?? '')}</span></div>
        <div class="dgrid"><div class="dpaper">${strokesSvg(d.drawing)}</div>${side}</div>`;
    }
    case 'act':
    case 'actReveal': {
      const c = g.charades!;
      const actor = g.players[c.actor];
      const got = c.got.map(x => `<span class="chip" style="--c:${g.players[x.seat].color}">${esc(g.players[x.seat].name)} · ${(x.ms / 1000).toFixed(0)}s · +${fmt(x.pts)}</span>`).join('');
      if (g.phase === 'actReveal') {
        return `<div class="shead"><span class="kicker">${esc(g.segment.label)}</span><span class="step">Turn ${c.n} of ${c.of}</span></div>
          <div class="actrev"><span class="muted">${esc(actor.name)} was acting out</span><div class="prompt big">${esc(c.reveal?.word ?? '')}</div>
          <div class="gains">${got || '<span class="muted">Nobody got it this time!</span>'}</div><p><b>${esc(actor.name)} +${fmt(c.reveal?.actorPts ?? 0)}</b> for ${c.got.length} ${c.got.length === 1 ? 'guess' : 'guesses'}</p></div>`;
      }
      return `<div class="shead"><span class="kicker">${esc(g.segment.label)} · Turn ${c.n} of ${c.of}</span><span class="step">No talking, no mouthing words</span></div>
        <div class="spotwrap"><div class="spot" id="spotSlot"></div><span class="spotlbl"><i></i>${esc(actor.name)} is acting${c.actor === g.you ? ' (you!)' : ''}</span><span class="spothint">${esc(c.cat)} · ${c.words} ${c.words === 1 ? 'word' : 'words'}</span></div>
        <div class="gotrow"><span class="muted">Got it:</span>${got || '<span class="muted">nobody yet</span>'}</div>`;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ controller */
type Pad = (key: string, prompt: string, answer: string, auto: boolean, max: number, action: string, placeholder?: string) => string;
export function newCtrl(g: View, opts: { audience: boolean; pad: Pad; wrap: (s: string) => string }): string | null {
  const { wrap, pad } = opts;
  const msg = (b: string, s: string) => wrap(`<div class="cmsg"><b>${b}</b><span>${s}</span></div>`);
  const me = g.you != null ? g.players[g.you] : null;
  switch (g.phase) {
    case 'clue': {
      const o = g.odd!;
      if (!o.word) return msg('The players are giving clues.', 'Watch the stage. You can’t vote in this game.');
      return wrap(`<div class="wordbox"><span class="lbl">Your secret word</span><b>${esc(o.word)}</b><span class="muted small">You won’t know if you’re the odd one out. Category: ${esc(o.cat)}</span></div>
        ${pad(`c${g.si}-${o.clueN}`, `Clue ${o.clueN + 1} of 2: one word, not your word`, o.myClue ?? '', false, CLUE_MAX, 'clue', 'One-word clue')}`);
    }
    case 'oddVote': {
      const o = g.odd!;
      if (g.you == null) return msg('The players are voting.', 'Who do you think is the odd one out?');
      return wrap(`<p class="ask">Who is the odd one out? <span class="muted">Your word: ${esc(o.word ?? '')}</span></p><div class="fbtns">${g.players.map((p, i) => (i === g.you ? '' : `<button class="fbtn${o.myVote === i ? ' on' : ''}" data-accuse="${i}"><span class="dot" style="background:${p.color}"></span>${esc(p.name)} <em>${(o.clues[i] ?? []).filter(Boolean).map(c => esc(c!)).join(', ')}</em></button>`)).join('')}</div>`);
    }
    case 'steal': {
      const o = g.odd!;
      if (o.amOdd) return wrap(`<p class="ask">You were the odd one! Your word was “${esc(o.reveal?.oddWord ?? '')}”.</p>${pad(`s${g.si}`, 'Guess the word everyone else had to steal the round', '', false, 30, 'steal', 'Their word was…')}`);
      return msg(`${esc(g.players[o.reveal!.odd].name)} is guessing your word…`, 'If they get it, they steal the round.');
    }
    case 'oddReveal': {
      const o = g.odd!;
      return msg(me ? `You got ${pts(o.reveal?.points[g.you!] ?? 0)} this round` : 'Round over', 'Next round coming up.');
    }
    case 'poll': {
      const q = g.poll!;
      if (g.you == null) return msg('The players are answering.', 'Make your own guess in your head!');
      const nums = Array.from({ length: q.n + 1 }, (_, v) => `<button class="nbtn${q.guess === v ? ' on' : ''}" data-guessn="${v}">${v}</button>`).join('');
      return wrap(`<div class="pollctl"><div><p class="ask">1. Your answer <span class="muted">(secret)</span></p><div class="yn"><button class="ynb${q.yes === true ? ' on' : ''}" data-yes="1">Yes</button><button class="ynb${q.yes === false ? ' on' : ''}" data-yes="0">No</button></div></div>
        <div><p class="ask">2. How many of the ${q.n} said yes?</p><div class="nums">${nums}</div></div></div>`);
    }
    case 'pollReveal': {
      const q = g.poll!;
      return msg(me ? `You got ${pts(q.reveal?.points[g.you!] ?? 0)}` : 'The answer is in', q.guess != null ? `You guessed ${q.guess}.` : 'Next question coming up.');
    }
    case 'draw': {
      const d = g.doodle!;
      if (!d.prompt) return msg('The players are drawing.', 'You’ll write fake titles for their drawings next.');
      return `<div class="cbody"><div class="drawhead"><span class="lbl">Your secret prompt</span><b>${esc(d.prompt)}</b><span class="muted small">No words or letters in your drawing</span></div>
        <div class="drawpad" id="drawPad" data-prompt="${esc(d.prompt)}"><canvas></canvas><div class="dtools">
        <div class="pens">${PENS.map((c, i) => `<button class="pen" data-pen="${i}" style="background:${c}" aria-label="${i === 7 ? 'Eraser' : 'Pen colour'}"></button>`).join('')}</div>
        <div class="row"><button class="btn ghost small" data-width="1">Thin</button><button class="btn ghost small" data-width="2">Medium</button><button class="btn ghost small" data-width="3">Thick</button></div>
        <div class="row"><button class="btn ghost small" data-undo>Undo</button><button class="btn ghost small" data-clear>Clear</button></div>
        <button class="btn teal wide" data-drawdone>${d.drawn ? 'Update drawing' : 'Done'}</button>${d.drawn ? '<span class="muted small center">Sent! You can keep improving it until time runs out.</span>' : ''}</div></div></div>`;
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
      return wrap(`<p class="ask">Which title is real?</p><div class="fbtns">${d.options.map((o, i) => `<button class="fbtn${d.pick === i ? ' on' : ''}" data-tpick="${i}" ${o.mine ? 'disabled' : ''}>${esc(o.text)}${o.mine ? ' <em>(your fake)</em>' : ''}</button>`).join('')}</div>`);
    }
    case 'titleReveal': {
      const d = g.doodle!;
      return msg(me ? `You got ${pts(d.points?.[g.you!] ?? 0)}` : 'The real title is out', d.n < d.of ? 'Next drawing coming up.' : 'Scores next.');
    }
    case 'act': {
      const c = g.charades!;
      if (c.actor === g.you) {
        return wrap(`<div class="actbox"><span class="lbl">You’re acting · only you can see this</span><b>${esc(c.word ?? '')}</b><span class="muted small">${esc(c.cat)} · ${c.words} ${c.words === 1 ? 'word' : 'words'} · step back so they can see your arms</span>
          <div class="row center"><button class="btn ghost" data-skipword ${c.skips <= 0 || c.got.length ? 'disabled' : ''}>Skip word (${c.skips} left)</button><span class="muted">${c.got.length} of ${g.players.length - 1} got it</span></div></div>`);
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
