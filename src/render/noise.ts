import * as THREE from 'three';

const SIZE = 512;

/** Tileable noise, made once at start.
 *  R soft clouds, G fine grain, B thin crack lines, A lumps. */
export function createNoiseTexture(): THREE.DataTexture {
  let seed = 1219;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  /** Value noise with `n` cells per side, wrapped. */
  const layer = (n: number): Float32Array => {
    const g = new Float32Array(n * n).map(rnd), out = new Float32Array(SIZE * SIZE), k = n / SIZE;
    for (let y = 0; y < SIZE; y++) {
      const v = y * k, j = Math.floor(v), b0 = v - j, b = b0 * b0 * (3 - 2 * b0), r0 = (j % n) * n, r1 = ((j + 1) % n) * n;
      for (let x = 0; x < SIZE; x++) {
        const u = x * k, i = Math.floor(u), a0 = u - i, a = a0 * a0 * (3 - 2 * a0), i1 = (i + 1) % n;
        out[y * SIZE + x] = (g[r0 + i] * (1 - a) + g[r0 + i1] * a) * (1 - b) + (g[r1 + i] * (1 - a) + g[r1 + i1] * a) * b;
      }
    }
    return out;
  };
  const sum = (parts: [number, number][]) => {
    const out = new Float32Array(SIZE * SIZE), total = parts.reduce((t, [, w]) => t + w, 0);
    for (const [n, w] of parts) layer(n).forEach((v, i) => (out[i] += (v * w) / total));
    return out;
  };
  const clouds = sum([[4, 1], [8, 0.55], [16, 0.3], [32, 0.16]]);
  const grain = sum([[256, 1], [512, 0.9], [128, 0.4]]);
  const warp = sum([[6, 1], [12, 0.6], [24, 0.35], [64, 0.12]]);
  const lumps = sum([[20, 1], [40, 0.6], [80, 0.35]]);
  const px = new Uint8Array(SIZE * SIZE * 4);
  const stretch = (v: number) => Math.min(255, Math.max(0, (v - 0.5) * 420 + 127));
  for (let i = 0; i < SIZE * SIZE; i++) {
    px[i * 4] = stretch(clouds[i]);
    px[i * 4 + 1] = stretch(grain[i]);
    px[i * 4 + 2] = 255 * Math.max(0, 1 - Math.abs(warp[i] - 0.5) * 70);
    px[i * 4 + 3] = stretch(lumps[i]);
  }
  const t = new THREE.DataTexture(px, SIZE, SIZE, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapNearestFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
