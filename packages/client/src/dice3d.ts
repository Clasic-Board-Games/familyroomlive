// Two real 3D dice seen from above. Each roll is a small physics simulation (thrown in, bouncing off the floor, the
// sides and each other), worked out before it plays. The server already picked the numbers, so once we know which side
// of a die ends up on top, its pips are turned to put the right number there. Loaded only when Piggy Panic is on stage.
import { Body, Box, ContactMaterial, Material, Plane, Vec3, World } from 'cannon-es';
import {
  CircleGeometry, DirectionalLight, Group, HemisphereLight, Mesh, MeshLambertMaterial, MeshPhysicalMaterial, PCFSoftShadowMap, PerspectiveCamera,
  PlaneGeometry, Quaternion, Scene, ShadowMaterial, Vector3, WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/** Canvas size on the design board, and how big a die is on it. The tray is 420 x 250 in the middle. */
export const VIEW = { w: 520, h: 350 } as const;
const PX = 84;
const HALF_W = 420 / PX / 2 - 0.1, HALF_H = 250 / PX / 2 - 0.08;
const TILT = (17 * Math.PI) / 180; // almost straight down: the top is easy to read and you still see it's a cube
const LIFT = 170; // ms to pick the old dice up
const STEP = 1 / 120;

export interface Hit { at: number; force: number }
interface Pose { p: Vector3; q: Quaternion }
interface Throw { frames: [Pose, Pose][]; turn: [Quaternion, Quaternion]; hits: Hit[]; secs: number }

/* Which way each number faces on an unturned die (opposite sides add up to 7). */
const SIDES: Record<number, Vector3> = {
  1: new Vector3(0, 0, 1), 6: new Vector3(0, 0, -1), 2: new Vector3(0, -1, 0), 5: new Vector3(0, 1, 0), 3: new Vector3(1, 0, 0), 4: new Vector3(-1, 0, 0),
};
const UP = new Vector3(0, 0, 1);
const PIPS: Record<number, [number, number][]> = {
  1: [[0, 0]], 2: [[-1, 1], [1, -1]], 3: [[-1, 1], [0, 0], [1, -1]], 4: [[-1, 1], [1, 1], [-1, -1], [1, -1]],
  5: [[-1, 1], [1, 1], [0, 0], [-1, -1], [1, -1]], 6: [[-1, 1], [-1, 0], [-1, -1], [1, 1], [1, 0], [1, -1]],
};

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** The die's own side that is closest to straight up. */
function topSide(q: Quaternion) {
  const all = Object.values(SIDES).map(v => ({ v, up: v.clone().applyQuaternion(q).z }));
  return all.reduce((a, b) => (b.up > a.up ? b : a));
}

/** One throw with these starting numbers, or null if it lands badly (leaning, stacked, touching, or too slow). */
function simulate(seed: number): Omit<Throw, 'turn'> | null {
  const r = rng(seed), mat = new Material();
  const world = new World({ gravity: new Vec3(0, 0, -42) });
  world.addContactMaterial(new ContactMaterial(mat, mat, { friction: 0.28, restitution: 0.42 }));
  const wall = (x: number, y: number, ax: Vec3 | null, angle = 0) => {
    const b = new Body({ type: Body.STATIC, material: mat, shape: new Plane(), position: new Vec3(x, y, 0) });
    if (ax) b.quaternion.setFromAxisAngle(ax, angle);
    return b;
  };
  const X = new Vec3(1, 0, 0), Y = new Vec3(0, 1, 0), q = Math.PI / 2;
  world.addBody(wall(0, 0, null));
  world.addBody(wall(-HALF_W, 0, Y, q)); world.addBody(wall(HALF_W, 0, Y, -q)); world.addBody(wall(0, HALF_H, X, q));
  // Each die has its own front side, which goes up once that die is in the tray.
  const fronts = [2, 4].map(g => Object.assign(wall(0, -HALF_H, X, -q), { collisionFilterGroup: 8, collisionFilterMask: g }));
  const inside = [false, false];
  let t = 0;
  const hits: Hit[] = [];
  const dice = [0, 1].map(i => {
    const b = new Body({ mass: 1, material: mat, shape: new Box(new Vec3(0.5, 0.5, 0.5)), linearDamping: 0.18, angularDamping: 0.2, collisionFilterGroup: i ? 4 : 2, collisionFilterMask: 1 | 2 | 4 | 8 });
    b.position.set(-0.1 + i * 1.5 + r() * 0.2, -3.2 - i * 0.8, 1.9 + r() * 0.5);
    b.quaternion.setFromEuler(r() * 6.3, r() * 6.3, r() * 6.3);
    b.velocity.set(-3 - r() * 2.5, 11 + i * 1.5 + r() * 2.5, 2 + r() * 2);
    b.angularVelocity.set(-10 - r() * 9, -8 - r() * 9, (r() - 0.5) * 12);
    b.addEventListener('collide', (e: { contact: { getImpactVelocityAlongNormal(): number } }) => {
      const force = Math.abs(e.contact.getImpactVelocityAlongNormal());
      if (force > 0.8 && (!hits.length || t - hits[hits.length - 1].at > 0.03)) hits.push({ at: t, force });
    });
    world.addBody(b);
    return b;
  });
  const frames: [Pose, Pose][] = [];
  let still = 0;
  for (; t < 2.2; t += STEP) {
    dice.forEach((b, i) => { if (!inside[i] && b.position.y > -HALF_H + 0.75) { inside[i] = true; world.addBody(fronts[i]); } });
    world.step(STEP);
    frames.push(dice.map(b => ({ p: new Vector3(b.position.x, b.position.y, b.position.z), q: new Quaternion(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w) })) as [Pose, Pose]);
    still = dice.every(b => b.velocity.length() < 0.12 && b.angularVelocity.length() < 0.2) ? still + 1 : 0;
    if (still > 5) break;
  }
  const end = frames[frames.length - 1];
  const good = still > 5 && inside[0] && inside[1] && t > 0.85 && t < 1.8 && end.every(d => topSide(d.q).up > 0.999 && Math.abs(d.p.z - 0.5) < 0.03 && Math.abs(d.p.x) < HALF_W && Math.abs(d.p.y) < HALF_H)
    && end[0].p.distanceTo(end[1].p) > 1.3;
  return good ? { frames, hits, secs: t } : null;
}
/** A throw that lands on these two numbers. The same seed gives everyone at the table the same throw. */
export function planThrow(values: [number, number], seed: number): Throw | null {
  for (let i = 0; i < 60; i++) {
    const s = simulate(seed * 101 + i);
    if (!s) continue;
    const end = s.frames[s.frames.length - 1];
    const turn = values.map((v, k) => new Quaternion().setFromUnitVectors(SIDES[v], topSide(end[k].q).v)) as [Quaternion, Quaternion];
    return { ...s, turn };
  }
  return null;
}

export class Dice3D {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(30, VIEW.w / VIEW.h, 0.1, 60);
  /** Each die: the outer group moves, the inner one is turned so the right number ends up on top. */
  private dice: { move: Group; turn: Group }[] = [];
  private raf = 0;
  private ends = 0;
  private shown = '';
  /** Called if the browser takes the 3D away (then the flat dice take over). */
  onLost = () => {};

  constructor() {
    this.gl = new WebGLRenderer({ alpha: true, antialias: true });
    this.canvas = this.gl.domElement;
    this.canvas.className = 'pgcanvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.addEventListener('webglcontextlost', () => { cancelAnimationFrame(this.raf); this.onLost(); });
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = PCFSoftShadowMap;
    const far = VIEW.h / PX / 2 / Math.tan((15 * Math.PI) / 180);
    this.camera.position.set(0, -Math.sin(TILT) * far, Math.cos(TILT) * far);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 0, 0);
    const sun = new DirectionalLight(0xfff4e0, 2.5);
    sun.position.set(-3.2, 3.6, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.radius = 5;
    Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 20 });
    sun.shadow.normalBias = 0.03;
    this.scene.add(new HemisphereLight(0xffffff, 0x8f8fd0, 1.75), sun);
    const floor = new Mesh(new PlaneGeometry(420 / PX, 250 / PX), new ShadowMaterial({ opacity: 0.5, color: 0x05061a }));
    floor.receiveShadow = true;
    this.scene.add(floor);

    const ivory = new MeshPhysicalMaterial({ color: 0xfffaf0, roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.2 });
    const ink = new MeshLambertMaterial({ color: 0x14172e }), red = new MeshLambertMaterial({ color: 0xe0301e });
    const box = new RoundedBoxGeometry(1, 1, 1, 5, 0.13), pip = new CircleGeometry(0.095, 24), big = new CircleGeometry(0.15, 28);
    for (let i = 0; i < 2; i++) {
      const move = new Group(), turn = new Group();
      const body = new Mesh(box, ivory);
      body.castShadow = body.receiveShadow = true;
      turn.add(body);
      for (const [v, spots] of Object.entries(PIPS)) {
        const face = new Group();
        face.quaternion.setFromUnitVectors(UP, SIDES[Number(v)]);
        for (const [x, y] of spots) {
          const m = new Mesh(v === '1' ? big : pip, v === '1' ? red : ink);
          m.position.set(x * 0.24, y * 0.24, 0.502);
          face.add(m);
        }
        turn.add(face);
      }
      move.add(turn);
      this.scene.add(move);
      this.dice.push({ move, turn });
    }
  }

  /** `scale`: how many real pixels one design-board pixel takes. */
  size(scale: number) {
    const w = Math.max(1, Math.round(VIEW.w * scale)), h = Math.max(1, Math.round(VIEW.h * scale));
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.gl.setSize(w, h, false);
    this.draw();
  }
  private draw() { this.gl.render(this.scene, this.camera); }

  /** Dice at rest on these numbers. A roll that already landed there stays where it fell. */
  set(values: [number, number]) {
    if (this.shown === values.join() && performance.now() > this.ends - 200) return;
    cancelAnimationFrame(this.raf);
    this.shown = values.join(); this.ends = 0;
    values.forEach((v, i) => {
      const d = this.dice[i];
      d.move.scale.setScalar(1);
      d.move.position.set(i ? 0.95 : -0.95, i ? 0.12 : -0.1, 0.5);
      d.move.quaternion.setFromAxisAngle(UP, i ? -0.22 : 0.3);
      d.turn.quaternion.setFromUnitVectors(SIDES[v], UP);
    });
    this.draw();
  }

  /** Throw them. Starts `late` ms in for someone whose update came late. Returns when each bounce happens, in ms. */
  roll(values: [number, number], seed: number, ms: number, late = 0): Hit[] {
    const plan = planThrow(values, seed);
    if (!plan) { this.set(values); return []; }
    cancelAnimationFrame(this.raf);
    this.shown = values.join();
    const t0 = performance.now() - late, play = ms - LIFT - 260; // lands with a moment left to read it
    this.ends = t0 + ms - 260;
    const from = this.dice.map(d => ({ p: d.move.position.clone(), q: d.move.quaternion.clone() }));
    let thrown = false;
    const { frames } = plan, last = frames.length - 1;
    const frame = () => {
      const t = performance.now() - t0;
      if (t < LIFT) {
        // The old dice get scooped up toward the next player.
        const k = Math.max(0, t / LIFT) ** 2;
        this.dice.forEach((d, i) => { d.move.position.lerpVectors(from[i].p, new Vector3(1.5 + i, -4.2, 1.6), k); });
      } else {
        if (!thrown) { thrown = true; this.dice.forEach((d, i) => d.turn.quaternion.copy(plan.turn[i])); }
        const at = Math.min(last, ((t - LIFT) / play) * last), n = Math.floor(at), k = at - n;
        const a = frames[n], b = frames[Math.min(last, n + 1)];
        this.dice.forEach((d, i) => { d.move.position.lerpVectors(a[i].p, b[i].p, k); d.move.quaternion.slerpQuaternions(a[i].q, b[i].q, k); });
      }
      this.draw();
      if (t < LIFT + play) this.raf = requestAnimationFrame(frame);
    };
    frame();
    return plan.hits.map(h => ({ at: LIFT + (h.at / plan.secs) * play - late, force: h.force })).filter(h => h.at >= 0);
  }
}
