// The dice on screen must always show the numbers the server rolled.
import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { planThrow } from '../src/dice3d.js';

const FACES: Record<number, [number, number, number]> = { 1: [0, 0, 1], 6: [0, 0, -1], 2: [0, -1, 0], 5: [0, 1, 0], 3: [1, 0, 0], 4: [-1, 0, 0] };

it('every throw lands flat with the right numbers on top, for all 36 rolls', () => {
  for (let i = 0; i < 360; i++) {
    const want: [number, number] = [1 + (i % 6), 1 + (Math.floor(i / 6) % 6)];
    const plan = planThrow(want, i * 37 + 5);
    expect(plan, `seed ${i}`).not.toBeNull();
    const end = plan!.frames[plan!.frames.length - 1];
    want.forEach((v, k) => {
      const up = new Vector3(...FACES[v]).applyQuaternion(plan!.turn[k]).applyQuaternion(end[k].q).z;
      expect(up).toBeGreaterThan(0.998);
    });
  }
});

it('the same seed is the same throw on every screen', () => {
  expect(planThrow([3, 4], 77)!.frames).toEqual(planThrow([3, 4], 77)!.frames);
});
