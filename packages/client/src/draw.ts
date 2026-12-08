// Doodle Dupe drawing pad. Strokes are kept here by prompt, so a controller repaint never loses the drawing.
import { MAX_POINTS, MAX_STROKES, PENS, type Stroke } from '@llr/rules';
import { toast } from './ui.js';

const WIDTHS = [0, 5, 10, 22];
let prompt = '';
let strokes: Stroke[] = [];
let pen = 0;
let width = 2;

function paint(cv: HTMLCanvasElement) {
  const ctx = cv.getContext('2d')!;
  const W = cv.width, H = cv.height, k = W / 1000;
  ctx.fillStyle = PENS[7];
  ctx.fillRect(0, 0, W, H);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const st of strokes) {
    ctx.strokeStyle = ctx.fillStyle = PENS[st.c];
    const lw = WIDTHS[st.w] * k;
    ctx.lineWidth = lw;
    const x = (i: number) => (st.p[i] / 1000) * W, y = (i: number) => (st.p[i + 1] / 1000) * H;
    if (st.p.length <= 2) { ctx.beginPath(); ctx.arc(x(0), y(0), lw / 2, 0, Math.PI * 2); ctx.fill(); continue; }
    ctx.beginPath(); ctx.moveTo(x(0), y(0));
    for (let i = 2; i < st.p.length; i += 2) ctx.lineTo(x(i), y(i));
    ctx.stroke();
  }
}

/** Numbers used so far (two per point), the same count the server caps at MAX_POINTS. */
const points = () => strokes.reduce((n, s) => n + s.p.length, 0);

export function wireDraw(pad: HTMLElement, send: (s: Stroke[]) => void) {
  const p = pad.dataset.prompt ?? '';
  if (p !== prompt) { prompt = p; strokes = []; }
  const cv = pad.querySelector('canvas')!;
  const fit = () => {
    const r = cv.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.max(200, Math.round(r.width * dpr));
    cv.height = Math.round(cv.width * 0.75);
    paint(cv);
  };
  requestAnimationFrame(fit);
  new ResizeObserver(fit).observe(cv);

  const mark = () => {
    pad.querySelectorAll<HTMLElement>('[data-pen]').forEach(b => b.classList.toggle('on', Number(b.dataset.pen) === pen));
    pad.querySelectorAll<HTMLElement>('[data-width]').forEach(b => b.classList.toggle('on', Number(b.dataset.width) === width));
  };
  mark();
  pad.querySelectorAll<HTMLElement>('[data-pen]').forEach(b => (b.onclick = () => { pen = Number(b.dataset.pen); mark(); }));
  pad.querySelectorAll<HTMLElement>('[data-width]').forEach(b => (b.onclick = () => { width = Number(b.dataset.width); mark(); }));
  (pad.querySelector('[data-undo]') as HTMLElement).onclick = () => { strokes.pop(); paint(cv); };
  (pad.querySelector('[data-clear]') as HTMLElement).onclick = () => { strokes = []; paint(cv); };
  (pad.querySelector('[data-drawdone]') as HTMLElement).onclick = () => {
    if (!strokes.length) return toast('Draw something first');
    send(strokes);
  };

  let cur: Stroke | null = null;
  const at = (e: PointerEvent): [number, number] => {
    const r = cv.getBoundingClientRect();
    const cl = (v: number) => Math.max(0, Math.min(1000, Math.round(v)));
    return [cl(((e.clientX - r.left) / r.width) * 1000), cl(((e.clientY - r.top) / r.height) * 1000)];
  };
  cv.onpointerdown = e => {
    if (strokes.length >= MAX_STROKES || points() >= MAX_POINTS) return toast('That’s as much as the pad holds. Undo or clear to keep going.');
    e.preventDefault();
    cv.setPointerCapture(e.pointerId);
    cur = { c: pen, w: width, p: at(e) };
    strokes.push(cur);
    paint(cv);
  };
  cv.onpointermove = e => {
    if (!cur) return;
    const [x, y] = at(e);
    const n = cur.p.length;
    if (Math.abs(cur.p[n - 2] - x) + Math.abs(cur.p[n - 1] - y) < 4) return;
    if (points() >= MAX_POINTS) { cur = null; return; }
    cur.p.push(x, y);
    paint(cv);
  };
  cv.onpointerup = cv.onpointercancel = () => { cur = null; };
}
