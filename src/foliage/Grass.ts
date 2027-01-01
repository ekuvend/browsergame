import * as THREE from 'three';
import type { GroundTextures } from '../render/materials/ground';
import { RAISED_GLSL, type GroundShared } from '../render/materials/ground';
import type { NightLights } from '../render/NightLights';
import { texelSize } from '../map/build/mask';
import { foliageUniforms } from './material';
import { dice } from './grow';

/** Last year's grass and weeds that stick out of the snow. One patch fills one
 *  ground tile; the same tile list as the fine ground draws it, so it costs no
 *  work of its own on the CPU. */
export function grassPatch(tufts: number): { index: THREE.BufferAttribute; attributes: Record<string, THREE.BufferAttribute> } {
  const rnd = dice(41), blade: number[] = [], twist: number[] = [], root: number[] = [], index: number[] = [], BLADES = 5;
  for (let t = 0; t < tufts; t++) {
    const x = rnd(), z = rnd(), mood = rnd();
    for (let b = 0; b < BLADES; b++) {
      const a = rnd() * 6.283, lean = 0.15 + 0.75 * rnd() * rnd(), high = 0.55 + 0.45 * rnd(), o = twist.length;
      // Three rows: wide at the foot, bent over at the tip. x = side, y = up the blade, z = lean.
      for (const [side, up] of [[-1, 0], [1, 0], [-0.8, 0.55], [0.8, 0.55], [0, 1]]) {
        blade.push(side, up * high, lean);
        twist.push(a);
        root.push(x, z, mood, t / tufts);
      }
      index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4);
    }
  }
  return {
    index: new THREE.BufferAttribute(new (twist.length > 65535 ? Uint32Array : Uint16Array)(index), 1),
    attributes: { position: new THREE.BufferAttribute(new Float32Array(blade), 3), root: new THREE.BufferAttribute(new Float32Array(root), 4), twist: new THREE.BufferAttribute(new Float32Array(twist), 1) },
  };
}

export function createGrassMaterial(t: GroundTextures, shared: GroundShared, maskSize: number, chunkSize: number, night: NightLights): THREE.Material {
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  m.customProgramCacheKey = () => 'grass';
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, {
      uMask: { value: t.mask }, uRelief: { value: t.relief }, uGrid: { value: t.grid }, uWindTime: foliageUniforms.uWindTime, uNoise: shared.uNoise,
      uMaskScale: { value: new THREE.Vector2(1 / texelSize(maskSize, chunkSize), 1 / maskSize) },
    });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 root; attribute float twist; varying vec3 vGrass; uniform float uWindTime; uniform sampler2D uNoise;
        ${RAISED_GLSL(chunkSize)}
        vec3 gPlace;`)
      .replace('#include <beginnormal_vertex>', `
        // Every tile turns the patch its own way.
        vec2 id = floor((tile.xy + modelMatrix[3].xz) / tile.z); float turn = floor(fract(dot(id, vec2(0.37, 0.61))) * 4.0);
        vec2 r = root.xy - 0.5; if (turn > 0.5) r = vec2(-r.y, r.x); if (turn > 1.5) r = vec2(-r.y, r.x); if (turn > 2.5) r = vec2(-r.y, r.x);
        vec2 lp = (r + 0.5) * tile.z + tile.xy, wp = lp + modelMatrix[3].xz, uvm = (lp * uMaskScale.x + 0.5) * uMaskScale.y;
        gGrid = gridAt(lp);
        vec4 gm = textureLod(uMask, uvm, 0.0), gq = textureLod(uRelief, uvm, 0.0);
        float road = roadOf(gm), pave = (gm.g * 255.0 - 128.0) / 20.0; vec2 up2 = shapeOf(road, gq); vec3 moved = snowChange(wp);
        float laid = looseAt(road, gm, gq, wp), lift = up2.x + (moved.x != 0.0 ? max(up2.y + moved.x, -laid) : up2.y);
        // It grows in tussocks, thick along fences and ditches, and not where anything drives.
        float clump = textureLod(uNoise, wp / 23.0, 0.0).r * 0.6 + textureLod(uNoise, wp / 5.3, 0.0).a * 0.4;
        float there = smoothstep(0.50, 0.66, clump + root.z * 0.08) * smoothstep(-0.9, -1.7, road) * smoothstep(-0.4, -1.0, pave) * step(gm.a, 0.55) * step(0.25, gm.a);
        float away = distance(wp, uSnowAt.xy), far = smoothstep(uGrassEnd * 0.6, uGrassEnd, away);
        float high = (0.20 + 0.42 * root.z * root.z + 0.1 * clump) * there * step(far, root.w * 0.97 + 0.02);
        high = max(high - max(up2.y + max(moved.x, 0.0), 0.0) * 0.9, 0.0);
        // Under a wheel it lies flat in the rut.
        float flat_ = clamp(moved.y * 1.3, 0.0, 1.0), t = position.y;
        vec3 side = vec3(cos(twist), 0.0, sin(twist)), out_ = vec3(-side.z, 0.0, side.x);
        float wind = (0.5 + 0.5 * sin(uWindTime * 1.7 + wp.x * 0.6 + wp.y * 0.4)) * (0.6 + 0.4 * sin(uWindTime * 5.1 + root.z * 40.0));
        float lean = mix(position.z, 2.2, flat_) + 0.16 * wind;
        gPlace = vec3(lp.x, gGrid.x + lift - 0.02, lp.y) + (vec3(0.0, t, 0.0) * mix(1.0, 0.12, flat_) + out_ * lean * t * t) * high + vec3(0.19, 0.0, 0.10) * wind * t * t * high
          + side * position.x * (0.0042 + away * 0.00042) * step(0.01, high);
        if (high < 0.02) gPlace = vec3(lp.x, gGrid.x - 3.0, lp.y);
        vGrass = vec3(t, root.z, clump);
        vec3 objectNormal = normalize(vec3(0.0, 1.0, 0.0) + out_ * 0.35);`)
      .replace('#include <begin_vertex>', 'vec3 transformed = gPlace;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGrass;')
      .replace('#include <color_fragment>', `
        vec3 straw = mix(vec3(0.25, 0.185, 0.095), vec3(0.155, 0.125, 0.062), vGrass.y);
        straw *= 0.45 + 0.75 * vGrass.x;
        // Rime at the foot and on the tips.
        diffuseColor.rgb = mix(straw, vec3(0.76, 0.81, 0.88), max(smoothstep(0.24, 0.0, vGrass.x) * 0.8, smoothstep(0.55, 1.0, vGrass.x + 0.25 * vGrass.z) * 0.55));`)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal *= faceDirection;');
    night.patch(s);
  };
  return m;
}
