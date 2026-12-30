import * as THREE from 'three';
import { skyUniforms } from '../atmosphere';
import type { NightLights } from '../NightLights';
import { STYLE } from '../../map/build/mesh';

const is = (s: keyof typeof STYLE) => `(vStyle == ${STYLE[s]}.0)`;

/** Facades are drawn from wall metres. Floors are counted from the ground floor
 *  of the house, not from the foot of the wall, which is buried. A window is
 *  drawn only where its sill clears the real ground at that place. */
const FACADE = /* glsl */ `
  float u = vWall.x, v = vWall.y, len = max(vWall.z, 0.01), high = vWall.w;
  float px = max(fwidth(u), fwidth(v)) + 1e-4, crisp = 1.0 - smoothstep(0.05, 0.22, px);
  float soil = mix(vFoot.x, vFoot.y, clamp(u / len, 0.0, 1.0)), above = v - soil;
  bool timber = ${is('timber')}, panel = ${is('panel')}, office = ${is('office')};
  bool homes = ${is('homes')} || timber || panel;
  bool wallLike = homes || office || ${is('hall')} || ${is('stone')};
  vec4 stain = texture2D(uNoise, vec2(u, v) / 11.0 + vSeed), rough_ = texture2D(uNoise, vec2(u, v) / 1.7);
  if (wallLike) {
    col *= 0.88 + 0.20 * stain.r;
    col *= 1.0 + (rough_.g - 0.5) * 0.10 * crisp;
    if (${is('hall')}) col *= 0.90 + 0.10 * mix(0.5, smoothstep(0.25, 0.4, abs(fract(u * 3.0) - 0.5)), crisp);
    if (${is('stone')}) {
      vec2 b = vec2(u / 0.9 + 0.5 * floor(mod(v / 0.42, 2.0)), v / 0.42), e = abs(fract(b) - 0.5);
      col *= mix(0.93, 0.84 + 0.16 * h21(floor(b)), crisp) * (1.0 - 0.22 * crisp * max(smoothstep(0.47, 0.49, e.x), smoothstep(0.44, 0.48, e.y)));
    }
    if (timber) {
      float b = fract(v / 0.17);
      col *= 1.0 - 0.26 * crisp * (1.0 - smoothstep(0.0, 0.16, b)) + 0.05 * crisp * b;
      float corner = 1.0 - band(u, 0.14, len - 0.14, px);
      col = mix(col, vec3(0.62, 0.60, 0.55), corner * 0.75);
    }
  }
  if ((homes || office) && len > 1.5) {
    const float BASE = 0.55;                    // plinth, metres above the ground floor
    float top = high - 0.35;
    float floors = max(1.0, floor((top - BASE) / (panel ? 2.75 : 3.05)));
    float fh = max((top - BASE) / floors, 1.9);
    float cols = max(1.0, floor(len / (office ? 2.2 : panel ? 3.2 : 2.8))), cw = len / cols;
    vec2 cell = vec2(u / cw, (v - BASE) / fh), id = floor(cell);
    vec2 at = (cell - id - vec2(0.5, 0.56)) * vec2(cw, fh);     // metres from the window centre
    float mid = mix(vFoot.x, vFoot.y, (id.x + 0.5) / cols);     // ground below this window
    bool street = id.y == 0.0 && abs(mid) < 0.7;
    bool shop = street && !timber && !panel && high > 6.5 && fract(vSeed * 13.7) > 0.55;
    float dice = h21(id + 3.0);
    vec2 size = office ? vec2(cw * 0.46, fh * 0.37) : vec2(min(timber ? 0.5 : 0.62, cw * 0.34), min(fh * 0.25, 0.85));
    if (panel && fract(id.x * 0.5 + vSeed) < 0.5) size.x = min(cw * 0.40, 1.05);
    if (shop) { size = vec2(cw * 0.42, fh * 0.36); at.y += fh * 0.05; }

    float sill = BASE + (id.y + 0.56) * fh - size.y - (shop ? fh * 0.05 : 0.0);
    // The whole window, frame and sill clear the snow, or there is none.
    float open = step(mid + 0.45, sill) * step(id.y, floors - 0.5) * step(sill + 2.0 * size.y, high - 0.1);

    // House door: from the real ground up, once per wall that has a street floor.
    float doorCol = floor(h21(vec2(7.0, 1.0)) * cols);
    bool door = homes && len > 5.0 && id.x == doorCol && abs(mid) < 1.1 && v < BASE + fh;
    if (door) open = 0.0;

    // Plinth, joints, string course, cornice
    float plinth = 1.0 - smoothstep(BASE - 0.12 - px, BASE - 0.12 + px, v);
    if (!office) col = mix(col, vec3(0.20, 0.195, 0.185) * (0.75 + 0.5 * rough_.a), plinth * 0.85);
    if (panel) {
      vec2 j = abs(fract(vec2(cell.x * 0.5, cell.y)) - 0.5);
      float line = max(smoothstep(0.5 - 0.02 / cw - px / cw, 0.5, j.x), smoothstep(0.5 - 0.03 / fh - px / fh, 0.5, j.y));
      col *= 1.0 - 0.30 * line * crisp;
    }
    if (homes && !timber && !panel) {
      col = mix(col, col * 1.22, band(v, BASE + fh - 0.10, BASE + fh + 0.10, px) * step(1.5, floors) * 0.8);
      col = mix(col, col * 1.18, step(high - 0.36, v));
      col *= 1.0 - 0.35 * band(v, high - 0.46, high - 0.36, px);
    }

    vec2 a = abs(at);
    float glass = box(a, size, px) * open;
    float trim = box(a, size + (timber ? 0.13 : 0.10), px) * open * (office ? 0.0 : 1.0);
    col = mix(col, timber ? vec3(0.66, 0.65, 0.61) : col * 1.22, trim * 0.85);
    // Frame, mullion and transom, then the pane set back in shade.
    vec2 pane = office ? vec2(size.x, size.y) : size - 0.055;
    float bars = box(a, pane, px);
    if (!office) {
      bars *= 1.0 - (1.0 - smoothstep(0.022, 0.022 + px, a.x)) * step(shop ? 9.0 : 0.0, 1.0);
      if (!panel && !shop) bars *= 1.0 - (1.0 - smoothstep(0.022, 0.022 + px, abs(at.y - size.y * 0.35)));
    }
    bars = mix(box(a, pane, px) * (office ? 1.0 : 0.88), bars, crisp) * open;
    vec3 frameCol = office ? vec3(0.09, 0.10, 0.11) : fract(vSeed * 5.3) > 0.35 ? vec3(0.60, 0.60, 0.58) : vec3(0.17, 0.12, 0.09);
    float lit = step(mix(0.86, 0.52, uNight), h21(id * 1.7 + 11.0));
    vec3 eye = normalize(vViewPosition), n = normalize(vNormal);
    float graze = pow(1.0 - clamp(abs(dot(eye, n)), 0.0, 1.0), 3.0);
    vec3 inside = mix(vec3(0.028, 0.034, 0.044), vec3(0.10, 0.10, 0.095), dice * step(0.4, dice) * step(-0.1, at.y) * (shop || office ? 0.25 : 1.0));  // curtains
    #ifndef STANDARD
    inside += vec3(0.30, 0.36, 0.44) * (0.10 + 0.75 * graze) * (0.75 + 0.35 * at.y / size.y) * (1.0 - uNight);
    #endif
    inside *= 1.0 - 0.55 * smoothstep(size.y - 0.22, size.y - 0.04, at.y);
    col = mix(col, frameCol, glass);
    col = mix(col, inside, bars);
    gGloss = bars;
    vec3 lamp = mix(vec3(1.0, 0.60, 0.26), vec3(1.0, 0.82, 0.56), dice);
    float far = 1.0 - crisp;
    gGlow = bars * mix(lit, mix(0.14, 0.48, uNight), far * 0.5) * lamp * (shop ? 0.9 : 0.62) * (0.85 + 0.2 * rough_.r);
    if (shop) gGlow += bars * lamp * 0.05 * smoothstep(-size.y, size.y, at.y);
    // Snow on the sill
    float ledge = band(at.y, -size.y - 0.11, -size.y - 0.03, px) * (1.0 - smoothstep(size.x + 0.10, size.x + 0.10 + px, a.x)) * open;
    if (!office) col = mix(col, vec3(0.78, 0.83, 0.90), ledge * 0.9 * crisp);

    if (door) {
      vec2 d = vec2(abs(at.x), v - mid);
      float leaf = (1.0 - smoothstep(0.55, 0.55 + px, d.x)) * band(d.y, -1.0, 2.15, px);
      float jamb = (1.0 - smoothstep(0.68, 0.68 + px, d.x)) * band(d.y, -1.0, 2.30, px);
      vec3 wood = mix(vec3(0.14, 0.075, 0.045), vec3(0.055, 0.085, 0.075), step(0.5, fract(vSeed * 9.1)));
      wood *= 1.0 - 0.35 * crisp * band(d.y, 1.35, 1.42, px) - 0.3 * crisp * step(d.x, 0.012 + px);
      col = mix(col, vec3(0.45, 0.44, 0.41), jamb);
      col = mix(col, wood, leaf);
      float light = box(vec2(d.x, abs(d.y - 1.78)), vec2(0.36, 0.22), px) * leaf;
      col = mix(col, vec3(0.05), light);
      gGlow += light * lamp * 0.4;
    }
  }
  if (wallLike) {
    // Splash dirt and a crust of drifted snow where the wall meets the ground.
    col *= 0.72 + 0.28 * smoothstep(0.0, 1.1, above + 0.4 * stain.a);
    float crust = 1.0 - smoothstep(0.02, 0.10 + px, above - 0.26 * stain.a);
    col = mix(col, vec3(0.74, 0.79, 0.86), crust * 0.9);
    gGlow *= 1.0 - crust;
  }
  if (${is('snow')}) {
    vec4 t = texture2D(uNoise, vPlan / 7.0);
    col *= 0.93 + 0.10 * t.r + 0.04 * t.a;
  }
  if (${is('road')}) {
    // Bridge deck: u across from the middle, len = half width. Salted, like the streets below.
    vec4 t = texture2D(uNoise, vPlan / 9.3);
    float slow = texture2D(uNoise, vPlan / 61.0).r, grain = texture2D(uNoise, vPlan / 0.71).g;
    vec3 tar = vec3(0.095, 0.096, 0.10) * (0.85 + 0.35 * slow) * (1.0 + (grain - 0.5) * 0.6 * crisp);
    float lane = abs(fract((abs(u) + 0.2) / 3.5) - 0.5) * 3.5, wheel = 1.0 - smoothstep(0.2, 0.5, abs(lane - 0.76));
    float slush = clamp(smoothstep(0.35, 0.7, t.r * 0.6 + slow * 0.5) - wheel * 0.4, 0.0, 1.0);
    slush = max(slush * 0.55, smoothstep(len - 1.5, len - 0.7, abs(u) + (t.a - 0.5) * 0.6));
    col = mix(tar * mix(1.3, 0.8, wheel), vec3(0.30, 0.305, 0.32) * (0.8 + 0.4 * t.a), slush);
  }`;

function patch(shader: THREE.WebGLProgramParametersWithUniforms, noise: THREE.Texture, fence: boolean, rich: boolean): void {
  shader.uniforms.uNoise = { value: noise };
  shader.uniforms.uNight = skyUniforms.uNight;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec4 tint; attribute vec4 wall; attribute vec2 foot;
      varying vec3 vTint; varying vec4 vWall; varying vec2 vPlan; flat varying vec2 vFoot; flat varying float vStyle; flat varying float vSeed;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vTint = tint.rgb; vStyle = floor(tint.a * 255.0 + 0.5); vWall = wall; vFoot = foot;
      vPlan = (modelMatrix * vec4(position, 1.0)).xz;
      vSeed = fract(wall.z * 7.31 + wall.w * 3.17);`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform sampler2D uNoise;
      varying vec3 vTint; varying vec4 vWall; varying vec2 vPlan; flat varying vec2 vFoot; flat varying float vStyle; flat varying float vSeed;
      vec3 gGlow; float gGloss; uniform float uNight;
      float h21(vec2 p) { p = fract(p * vec2(0.1031, 0.1030) + vSeed); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.7); }
      float band(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
      float box(vec2 a, vec2 h, float w) { vec2 s = 1.0 - smoothstep(h - w, h + w, a); return s.x * s.y; }`)
    .replace('#include <color_fragment>', `
      vec3 col = pow(vTint, vec3(2.2));
      gGlow = vec3(0.0); gGloss = 0.0;
      ${fence ? `
      float fw = fwidth(vWall.x) * 7.0;
      float bar = abs(fract(vWall.x * 7.0) - 0.5);
      float railing = step(1.35, vWall.y) * step(vWall.y, 1.5) + step(0.45, vWall.y) * step(vWall.y, 0.55);
      if (fw < 0.8 && bar > 0.14 + fw * 0.3 && railing < 0.5) discard;
      if (fw >= 0.8 && fract(gl_FragCoord.x * 0.5 + gl_FragCoord.y * 0.25) > 0.4) discard;` : FACADE}
      diffuseColor.rgb = col;`)
    .replace('#include <normal_fragment_maps>', rich && !fence ? `
      // Old panes are never flat: each mirrors a little askew.
      if (gGloss > 0.5) normal = normalize(normal + (vec3(texture2D(uNoise, vWall.xy / 5.1 + vSeed).ra, 0.5) - 0.5) * 0.05);` : '')
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gGlow * mix(0.55, 0.36, uNight);')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.92, 0.07, gGloss);');
}

/** `rich`: panes mirror the sky, walls take the light of the whole sky. */
export function createStructureMaterials(noise: THREE.Texture, rich: boolean, night: NightLights) {
  const make = (fence: boolean) => {
    const m = rich ? new THREE.MeshStandardMaterial({ roughness: 0.9 }) : new THREE.MeshLambertMaterial();
    m.customProgramCacheKey = () => (fence ? 'fence' : 'structure');
    m.onBeforeCompile = (s) => {
      patch(s, noise, fence, rich);
      night.patch(s);
    };
    return m;
  };
  return { solid: make(false), fence: make(true) };
}
