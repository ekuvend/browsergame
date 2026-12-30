import * as THREE from 'three';
import { STYLE } from '../../map/build/mesh';

/** Buildings, walls and bridges. Windows are drawn from wall metres, so the
 *  floor count follows the real building height. */
function patch(shader: THREE.WebGLProgramParametersWithUniforms, fence: boolean): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec4 tint; attribute vec4 wall;
      varying vec3 vTint; varying vec4 vWall; flat varying float vStyle; flat varying float vSeed;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vTint = tint.rgb; vStyle = floor(tint.a * 255.0 + 0.5); vWall = wall;
      vSeed = fract(wall.z * 7.31 + wall.w * 3.17);`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying vec3 vTint; varying vec4 vWall; flat varying float vStyle; flat varying float vSeed;
      vec3 gGlow;
      float h21(vec2 p) { p = fract(p * vec2(0.1031, 0.1030) + vSeed); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.7); }
      float band(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }`)
    .replace('#include <color_fragment>', `
      vec3 col = pow(vTint, vec3(2.2));
      gGlow = vec3(0.0);
      ${fence ? `
      float fw = fwidth(vWall.x) * 7.0;
      float bar = abs(fract(vWall.x * 7.0) - 0.5);
      float railing = step(1.35, vWall.y) * step(vWall.y, 1.5) + step(0.45, vWall.y) * step(vWall.y, 0.55);
      if (fw < 0.8 && bar > 0.14 + fw * 0.3 && railing < 0.5) discard;
      if (fw >= 0.8 && fract(gl_FragCoord.x * 0.5 + gl_FragCoord.y * 0.25) > 0.4) discard;` : `
      float u = vWall.x, v = vWall.y, len = vWall.z, high = vWall.w;
      bool homes = vStyle == ${STYLE.homes}.0, office = vStyle == ${STYLE.office}.0;
      if (vStyle != ${STYLE.plain}.0 && vStyle != ${STYLE.snow}.0) {
        col *= 0.86 + 0.14 * smoothstep(0.0, 2.5, v);
        if (vStyle == ${STYLE.hall}.0) col *= 0.93 + 0.07 * step(0.5, fract(u * 1.6));
        if (vStyle == ${STYLE.stone}.0) {
          vec2 b = vec2(u / 0.9 + 0.5 * floor(mod(v / 0.45, 2.0)), v / 0.45);
          col *= 0.86 + 0.14 * h21(floor(b)) ;
        }
      }
      if (homes || office) {
        float top = high - 0.35;
        float floors = max(1.0, floor((top - 0.5) / 3.0));
        float fh = (top - 0.5) / floors;
        float cols = max(1.0, floor(len / (office ? 2.2 : 2.9)));
        float cw = len / cols;
        vec2 cell = vec2(u / cw, (v - 0.5) / fh);
        vec2 id = floor(cell), f = cell - id;
        vec2 w = fwidth(cell);
        float blur = clamp(max(w.x, w.y) * 1.6, 0.0, 1.0);
        vec2 half_ = office ? vec2(0.44, 0.36) : vec2(min(0.62 / cw, 0.34), 0.25);
        float win = band(f.x, 0.5 - half_.x, 0.5 + half_.x, w.x) * band(f.y, 0.56 - half_.y, 0.56 + half_.y, w.y);
        win = mix(win, 4.0 * half_.x * half_.y, blur);
        win *= step(0.0, id.y) * step(id.y, floors - 0.5) * step(1.6, len);
        float frame = band(f.x, 0.44 - half_.x, 0.56 + half_.x, w.x) * band(f.y, 0.52 - half_.y, 0.60 + half_.y, w.y);
        col = mix(col, col * 1.25, frame * (1.0 - blur) * (office ? 0.0 : 0.6));
        float r = h21(id + 3.0);
        col = mix(col, mix(vec3(0.05, 0.065, 0.085), vec3(0.16, 0.20, 0.26), r), win);
        float lit = mix(step(0.78, h21(id * 1.7 + 11.0)), 0.22, blur);
        gGlow = win * lit * mix(vec3(1.0, 0.62, 0.28), vec3(1.0, 0.82, 0.55), r) * 0.75;
      }`}
      diffuseColor.rgb = col;`)
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gGlow;');
}

export function createStructureMaterials() {
  const solid = new THREE.MeshLambertMaterial();
  solid.customProgramCacheKey = () => 'structure';
  solid.onBeforeCompile = (s) => patch(s, false);
  const fence = new THREE.MeshLambertMaterial();
  fence.customProgramCacheKey = () => 'fence';
  fence.onBeforeCompile = (s) => patch(s, true);
  return { solid, fence };
}
