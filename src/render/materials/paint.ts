import * as THREE from 'three';
import type { NightLights } from '../NightLights';

/** Road paint. Wear and snow come from the same noise as the asphalt below. */
export function createPaintMaterial(noise: THREE.Texture, night: NightLights): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xd9dbdc, roughness: 0.6, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  mat.customProgramCacheKey = () => 'paint';
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNoise = { value: noise };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 stripe; attribute float look; varying vec4 vStripe; varying float vLook; varying vec2 vGround;`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vStripe = stripe; vLook = look; vGround = (modelMatrix * vec4(position, 1.0)).xz;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uNoise; varying vec4 vStripe; varying float vLook; varying vec2 vGround;`)
      .replace('#include <color_fragment>', `
        float on = 1.0, period = vStripe.z + vStripe.w;
        if (period > 0.0) {
          float w = fwidth(vStripe.x), at = mod(vStripe.x, period);
          on = smoothstep(-w, w, at) * (1.0 - smoothstep(vStripe.z - w, vStripe.z + w, at));
          on = mix(on, vStripe.z / period, clamp(w * 1.5 / period, 0.0, 1.0));
        }
        float slow = texture2D(uNoise, vGround / 61.0).r, mid = texture2D(uNoise, vGround / 9.3).r;
        float chips = texture2D(uNoise, vGround / 0.71).g, lump = texture2D(uNoise, vGround / 2.3).a;
        // Worn by tyres, then covered by packed snow in patches.
        float worn = smoothstep(0.18, 0.5, chips * 0.55 + lump * 0.5);
        float hidden = smoothstep(0.42, 0.72, mid * 0.55 + slow * 0.5) * (1.45 - vLook);
        diffuseColor.a = on * (0.30 + 0.70 * worn) * clamp(vLook * 1.05 - hidden, 0.0, 1.0);
        if (diffuseColor.a < 0.02) discard;
        diffuseColor.rgb *= 0.82 + 0.25 * lump;`);
    night.patch(s);
  };
  return mat;
}
