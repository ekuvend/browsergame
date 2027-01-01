import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { NightLights } from '../render/NightLights';
import { skyUniforms } from '../render/atmosphere';

/** One body type, close and far. Half sizes in metres. */
export interface FleetCar { name: string; near: THREE.BufferGeometry; far: THREE.BufferGeometry; half: { x: number; y: number; z: number } }

/** Colours Estonians buy: grey, white, black, then the rest. */
export const PAINTS = [0x8d9196, 0x5c6065, 0xd9dcdd, 0x15171a, 0x2a2d31, 0xb7babd, 0x1b2c52, 0x6d1414, 0x24463c, 0x7a6a50, 0x3a5f86, 0x9a9c96].map((c) => new THREE.Color(c));

/** Town buses. The colours are made up, like the bus. */
export const BUS_PAINTS = [0x2c6e4f, 0xd9dcdd, 0x2c6e4f, 0x1f5a8a].map((c) => new THREE.Color(c));

/** Trams of no operator. */
export const TRAM_PAINTS = [0xa32a1e, 0xd6d8d6, 0xc8661c, 0xa32a1e].map((c) => new THREE.Color(c));

/** Trains of no operator, in the orange people here expect. */
export const TRAIN_PAINTS = [0xd4560f].map((c) => new THREE.Color(c));
/** Rolling stock that nobody has washed for years. */
export const WAGON_PAINTS: Record<string, THREE.Color[]> = {
  engine: [new THREE.Color(0xa8401a)],
  tank: [0x2b2c2d, 0x3a3b3a, 0x6d6f6c, 0x8a8678, 0x4b2a20].map((c) => new THREE.Color(c)),
  hopper: [0x6f7568, 0x7d7c72, 0x556258, 0x6a3b2a].map((c) => new THREE.Color(c)),
  box: [0x5b2b1e, 0x6a3524, 0x4c2a20, 0x3f4a3c].map((c) => new THREE.Color(c)),
};

export async function loadFleet(url: string): Promise<FleetCar[]> {
  const scene = (await new GLTFLoader().loadAsync(url)).scene, out: FleetCar[] = [];
  for (const o of scene.children) {
    const [name, level] = o.name.split('_'), { geometry: g } = o as THREE.Mesh, size = o.userData as { L: number; W: number; H: number };
    g.setAttribute('kind', g.getAttribute('color'));
    g.deleteAttribute('color');
    let car = out.find((c) => c.name === name);
    if (!car) out.push((car = { name, near: g, far: g, half: { x: size.W / 2, y: size.H / 2, z: size.L / 2 } }));
    car[level as 'near' | 'far'] = g;
  }
  return out;
}

/** One material for paint, glass, rubber and snow. The vertex alpha tells which.
 *  Instances carry `dress`: snow (0 swept, 1 covered), dirt, lamps (0 off, 1 on, 2 braking). */
export function fleetMaterial(night: NightLights): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.5 });
  m.customProgramCacheKey = () => 'fleet';
  m.onBeforeCompile = (s) => {
    s.uniforms.uNight = skyUniforms.uNight;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 kind; attribute vec3 dress; varying vec4 vKind; varying vec3 vDress; varying vec3 vCar; flat varying float vWhat;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vKind = kind; vDress = dress; vCar = position; vWhat = floor(kind.a * 255.0 + 0.5);
        if (vWhat == 64.0 && dress.x < 0.5) transformed = vec3(0.0);`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vKind; varying vec3 vDress; varying vec3 vCar; flat varying float vWhat; uniform float uNight;')
      .replace('#include <color_fragment>', `
        vec3 own = vKind.rgb * vKind.rgb;
        bool painted = vWhat > 250.0, glassy = vWhat > 100.0 && vWhat < 190.0, lampy = vWhat > 190.0 && vWhat < 193.5;
        diffuseColor.rgb = painted ? own * vColor.rgb : own;
        float low = (1.0 - smoothstep(0.2, 0.95, vCar.y)) * vDress.y;
        if (vWhat != 64.0) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.155, 0.145) * (painted ? own.r : 0.4), (painted || vWhat < 5.0 ? 0.75 : 0.45) * low + 0.06 * vDress.y);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = painted ? mix(0.22, 0.8, low) : glassy ? 0.05 : lampy ? 0.12 : vWhat == 194.0 ? 0.35 : 0.9;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vWhat == 194.0 ? 0.6 : 0.0;')
      .replace('#include <emissivemap_fragment>', `
        if (vDress.z > 0.0 && lampy) totalEmissiveRadiance += (vWhat == 193.0 ? vec3(1.6, 0.05, 0.03) * (vDress.z > 1.5 ? 4.0 : 1.0) : vec3(5.0, 4.4, 3.4));
        // A bus: the board above the windscreen, and the lit saloon behind the glass.
        if (vDress.z > 0.0 && vWhat == 195.0) totalEmissiveRadiance += vec3(1.5, 0.62, 0.06) * step(0.35, fract(dot(vCar, vec3(3.1, 0.0, 3.1)))) * step(0.25, fract(vCar.y * 11.0));
        if (vDress.z > 0.0 && vWhat == 130.0) totalEmissiveRadiance += vec3(0.95, 0.88, 0.70) * uNight * (0.16 + 0.30 * smoothstep(1.4, 2.5, vCar.y));`);
    night.patch(s);
  };
  return m;
}
