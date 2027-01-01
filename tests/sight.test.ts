import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CELL_STRIDE } from '../src/map/build/cells';
import { TOP_CELLS } from '../src/map/build/tops';
import { Horizon } from '../src/render/Horizon';
import { REAR, SEEN, SHADE, Sight } from '../src/render/Sight';
import { loadChunk } from './helpers';

const wall = (x0: number, x1: number, z0: number, z1: number, y: number) => {
  const m = new Float32Array(TOP_CELLS * TOP_CELLS);
  for (let r = z0 / 2; r < z1 / 2; r++) for (let c = x0 / 2; c < x1 / 2; c++) m[r * TOP_CELLS + c] = y;
  return m;
};

describe('what is drawn', () => {
  it('hides what a house covers, and nothing else', () => {
    // A house 20 m high, 40 m to the east, 60 m wide.
    const map = wall(140, 160, 70, 130, 20), h = new Horizon();
    h.update(100, 2, 100, 400, 256, (x, z) => (x === 0 && z === 0 ? map : undefined), true);
    expect(h.hides(200, 95, 210, 105, 10)).toBe(true);
    expect(h.hides(200, 95, 210, 105, 80)).toBe(false); // a tower looks over it
    expect(h.hides(200, 190, 210, 200, 10)).toBe(false); // beside it
    expect(h.hides(200, 95, 210, 200, 10)).toBe(false); // sticks out
    expect(h.hides(125, 95, 130, 105, 1)).toBe(false); // in front
    expect(h.hides(40, 95, 50, 105, 10)).toBe(false); // the other way
  });

  it('never hides what a ray can reach, in the real town', () => {
    const chunks = new Map<string, ReturnType<typeof loadChunk>>();
    for (let x = -2; x <= 1; x++) for (let z = -1; z <= 2; z++) chunks.set(`${x},${z}`, loadChunk(x, z, 64));
    const top = (x: number, z: number) => {
      const cx = Math.floor(x / 256), cz = Math.floor(z / 256), c = chunks.get(`${cx},${cz}`);
      return c ? c.tops[Math.floor((z - cz * 256) / 2) * TOP_CELLS + Math.floor((x - cx * 256) / 2)] : -1e3;
    };
    const h = new Horizon(), eye = [-66, top(-66, 318) + 2, 318];
    h.update(eye[0], eye[1], eye[2], 900, 256, (x, z) => chunks.get(`${x},${z}`)?.tops, true);
    let hidden = 0, wrong = 0;
    for (let i = 0; i < 4000; i++) {
      const a = i * 2.399963, d = 20 + (i % 230), x = eye[0] + Math.sin(a) * d, z = eye[2] + Math.cos(a) * d, y = top(x, z) + 1.5;
      if (y < -100 || !h.hides(x - 1, z - 1, x + 1, z + 1, y)) continue;
      hidden++;
      let clear = true;
      for (let t = 2; clear && t < d - 3; t += 0.5) clear = top(eye[0] + ((x - eye[0]) * t) / d, eye[2] + ((z - eye[2]) * t) / d) < eye[1] + ((y - eye[1]) * t) / d;
      if (clear) wrong++;
    }
    expect(hidden).toBeGreaterThan(500);
    expect(wrong).toBe(0);
  });

  it('tells picture, mirror and shadow apart', () => {
    const s = new Sight(), eye = new THREE.PerspectiveCamera(60, 1.7, 0.1, 1000), back = new THREE.PerspectiveCamera(40, 3, 0.1, 200);
    back.rotation.y = Math.PI;
    s.begin(eye, back, new THREE.Vector3(0, 0.3, 1).normalize(), { x: 0, z: 0, half: 135 });
    expect(s.ball(0, 1, -30, 2, 4) & (SEEN | REAR)).toBe(SEEN);
    expect(s.ball(0, 1, 30, 2, 0)).toBe(REAR);
    // Behind the eye with the sun at its back: the shadow falls into the picture.
    expect(s.ball(0, 5, 12, 2, 12) & (SEEN | SHADE)).toBe(SHADE);
    expect(s.ball(0, 5, 120, 2, 3) & (SEEN | SHADE)).toBe(0);
  });

  it('cuts houses into pieces and loses no triangle', () => {
    const c = loadChunk(0, 0, 64), { solid } = c.cells, p = c.solid.position;
    let sum = 0;
    for (let i = 0; i < solid.length; i += CELL_STRIDE) {
      const [from, count, x0, y0, z0, x1, y1, z1] = solid.subarray(i, i + CELL_STRIDE);
      expect(from).toBe(sum);
      sum += count;
      for (let k = from; k < from + count; k++) {
        const v = c.solid.index[k] * 3;
        if (p[v] < x0 || p[v] > x1 || p[v + 1] < y0 || p[v + 1] > y1 || p[v + 2] < z0 || p[v + 2] > z1) throw new Error('outside its box');
      }
    }
    expect(sum).toBe(c.solid.index.length);
  });
});
