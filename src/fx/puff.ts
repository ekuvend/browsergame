import * as THREE from 'three';

/** Everything that hangs in the air drifts the same way, m/s. */
export const WIND = { x: 0.9, z: 0.5 };

/** Ragged edge and thin places, so a puff is no disc. `u` runs -1..1, `seed` 0..1. */
export const PUFF_GLSL = /* glsl */ `
  float pfh(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
  float pfn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(pfh(i), pfh(i + vec2(1, 0)), f.x), mix(pfh(i + vec2(0, 1)), pfh(i + vec2(1, 1)), f.x), f.y); }
  float puff(vec2 u, float seed, float age) {
    vec2 q = u * 1.7 + seed * 57.0 + age * 0.5;
    float n = pfn(q) * 0.6 + pfn(q * 2.3 + 5.0) * 0.4, r = length(u);
    return smoothstep(1.0, 0.0, r + (0.5 - n) * 0.9) * (0.45 + 0.75 * n) * smoothstep(1.0, 0.75, r);
  }`;

/** A square of -1..1 as the base of instanced puffs. */
export function puffQuads(count: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry(), p: number[] = [], index: number[] = [];
  for (let i = 0; i < count; i++) {
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) p.push(x, y, i / count);
    index.push(...[0, 1, 2, 0, 2, 3].map((k) => k + i * 4));
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(index);
  return g;
}
