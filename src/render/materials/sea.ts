import * as THREE from 'three';
import { skyUniforms } from '../atmosphere';
import type { NightLights } from '../NightLights';

/**
 * Tallinn Bay in January: dark water with small waves, and fields of drifting
 * ice. Floes are cells with worn corners; a slow pattern says where they crowd.
 */
export function seaMaterial(noise: THREE.Texture, night: NightLights, rich: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.12 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uNoise = { value: noise };
    s.uniforms.uSkyTime = skyUniforms.uSkyTime;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vSea;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSea = (modelMatrix * vec4(position, 1.0)).xz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vSea; uniform sampler2D uNoise; uniform float uSkyTime;
        vec2 seaSlope; float seaIce;
        vec2 sh(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.xx + p.yx) * p.xy * 7.7); }
        /** Distance to the crack round the nearest floe, and its number. */
        vec2 floe(vec2 p) {
          vec2 i = floor(p), f = fract(p); float a = 9.0, b = 9.0, id = 0.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 g = vec2(x, y), o = sh(i + g); float d = length(g + 0.15 + 0.7 * o - f);
            if (d < a) { b = a; a = d; id = o.x; } else b = min(b, d);
          }
          return vec2(b - a, id);
        }
        vec2 ripple(vec2 p, float size, vec2 run, float px) {
          vec2 q = (p + run * uSkyTime) / size; float e = 1.5 / 512.0, h = texture2D(uNoise, q).a;
          return vec2(texture2D(uNoise, q + vec2(e, 0.0)).a - h, texture2D(uNoise, q + vec2(0.0, e)).a - h) * (1.0 - smoothstep(0.15, 0.6, px / size * 24.0));
        }`)
      .replace('#include <map_fragment>', `
        float px = length(fwidth(vSea)), sheet = texture2D(uNoise, vSea / 610.0).r * 0.7 + texture2D(uNoise, vSea / 143.0).r * 0.3;
        vec2 bent = vSea + (texture2D(uNoise, vSea / 31.0).ra - 0.5) * 3.0, big = floe(bent / 9.0), small = floe(bent / 2.6);
        float crowd = smoothstep(0.44, 0.66, sheet), soft = clamp(px / 2.6, 0.03, 0.5);
        float here = smoothstep(0.0, 0.25, crowd - big.y * 0.85) * smoothstep(0.05, 0.05 + soft, big.x);
        float bits = smoothstep(0.0, 0.2, crowd * 0.85 - small.y * 0.9) * smoothstep(0.10, 0.10 + soft * 2.0, small.x);
        seaIce = max(here, bits * 0.9);
        seaSlope = (ripple(vSea, 17.0, vec2(0.9, 0.5), px) * 1.0 + ripple(vSea.yx, 5.3, vec2(-0.5, 0.7), px) * 0.8 + ripple(vSea, 71.0, vec2(1.6, 0.9), px) * 1.5) * (1.0 - seaIce) * (1.0 - 0.6 * crowd);
        vec4 t = texture2D(uNoise, vSea / 4.3);
        float rim = smoothstep(0.35, 0.06, big.x) * here;
        vec3 ice = mix(vec3(0.33, 0.43, 0.49), vec3(0.70, 0.75, 0.81), smoothstep(0.35, 0.65, t.r * 0.6 + big.y * 0.4 + rim * 0.25));
        diffuseColor.rgb = mix(vec3(0.0075, 0.014, 0.018) * (1.0 + crowd * 1.5), ice, seaIce);`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(0.07 + 0.25 * smoothstep(0.02, 1.2, px), 0.75, seaIce);`)
      .replace('#include <normal_fragment_maps>', `normal = normalize((viewMatrix * vec4(normalize(vec3(-seaSlope.x * 1.6, 1.0, -seaSlope.y * 1.6)), 0.0)).xyz);`)
      // Alpha tells the reflection pass how much this mirrors.
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>\n${rich ? 'gl_FragColor.a = mix(0.35, 1.0, seaIce);' : ''}`);
    night.patch(s);
  };
  return m;
}
