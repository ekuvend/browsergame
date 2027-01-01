import * as THREE from 'three';
import { expect, it } from 'vitest';
import { RoofFalls, type Eave } from '../src/fx/RoofFalls';
import { EAVE_STRIDE } from '../src/map/build/eaves';
import { NightLights } from '../src/render/NightLights';
import { loadChunk } from './helpers';

it('the old town has eaves that hang over its streets', () => {
  const c = loadChunk(-1, -2, 256), e = c.eaves, n = e.length / EAVE_STRIDE;
  console.log(n, 'eaves');
  expect(n).toBeGreaterThan(40);
  for (let i = 0; i < e.length; i += EAVE_STRIDE) {
    expect(Math.hypot(e[i + 2] - e[i], e[i + 3] - e[i + 1])).toBeGreaterThan(1.99);
    expect(Math.hypot(e[i + 5], e[i + 6])).toBeCloseTo(1, 4);
    expect(e[i + 7]).toBeGreaterThan(0.3);
  }
});

it('snow slides off a roof, falls in front of the house, and all of it lands', () => {
  let s = 5;
  const edge: Eave = { ax: 0, az: 0, bx: 12, bz: 0, y: 8, nx: 0, nz: 1, steep: 1 }, down: THREE.Vector3[] = [];
  const falls = new RoofFalls({ eaves: () => [edge], ground: () => 0, dust: () => {}, onCar: () => false, land: (at) => down.push(at.clone()) }, new NightLights(), () => ((s = (s * 16807) % 2147483647) / 2147483647));
  expect(falls.drop(6, -10, 30)).toBe(false); // behind the house
  expect(falls.drop(6, 10, 30)).toBe(true);
  const n = falls.lumps.length;
  for (let t = 0; t < 5; t += 1 / 60) falls.update(1 / 60, 6, 10);
  expect(down.length).toBe(n);
  for (const p of down) {
    expect(p.z).toBeGreaterThan(0.1);
    expect(p.z).toBeLessThan(6);
  }
});
