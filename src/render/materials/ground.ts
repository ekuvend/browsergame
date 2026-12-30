import * as THREE from 'three';
import { RAIL_SCALE, SDF_SCALE, texelSize } from '../../map/build/mask';
import { ICE_GLSL, ICE_ON_ROAD } from '../../map/ice';

/** Whole ground of a chunk in one draw: snow, roads, lots, rails, lake ice.
 *  Kerbs come from distance fields, so they stay sharp at any zoom. */
export function createGroundMaterial(mask: THREE.Texture, maskSize: number, chunkSize: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  mat.customProgramCacheKey = () => 'ground';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMask = { value: mask };
    shader.uniforms.uMaskScale = { value: new THREE.Vector2(1 / texelSize(maskSize, chunkSize), 1 / maskSize) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec2 vLocal; varying vec2 vGround;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLocal = position.xz; vGround = (modelMatrix * vec4(position, 1.0)).xz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uMask; uniform vec2 uMaskScale;
        varying vec2 vLocal; varying vec2 vGround;
        float gRough; float gBump;
        ${ICE_GLSL}
        float edge(float d) { float w = max(fwidth(d), 0.04); return smoothstep(-w, w, d); }`)
      .replace('#include <color_fragment>', `
        vec4 m = texture2D(uMask, (vLocal * uMaskScale.x + 0.5) * uMaskScale.y);
        float road = (m.r * 255.0 - 128.0) / ${SDF_SCALE.toFixed(1)};
        float pave = (m.g * 255.0 - 128.0) / ${SDF_SCALE.toFixed(1)};
        float rail = m.b * 255.0 / ${RAIL_SCALE.toFixed(1)};
        float lake = clamp(m.a * 2.0 - 1.0, 0.0, 1.0);
        float salt = clamp(1.0 - m.a * 2.0, 0.0, 1.0);
        float px = fwidth(vGround.x) + fwidth(vGround.y);
        float fine = 1.0 - smoothstep(0.15, 1.2, px);
        float n1 = iceNoise(vGround);
        float n2 = iceNoise(vGround * 6.3 + 40.0);
        float n3 = mix(0.5, iceNoise(vGround * 31.0), fine);

        vec3 snow = vec3(0.80, 0.85, 0.92) * (0.93 + 0.07 * n2 + 0.05 * (n3 - 0.5));
        vec3 col = snow;
        gRough = 0.92; gBump = n2 * 0.10 + n3 * 0.035;

        // Trodden walks and lots
        vec3 trod = mix(vec3(0.56, 0.59, 0.64), vec3(0.70, 0.73, 0.78), n2);
        float p = edge(pave);
        col = mix(col, trod, p * 0.9);
        gBump *= 1.0 - 0.7 * p;

        // Packed snow with wheel tracks that follow the kerb
        float track = abs(fract(max(road, 0.0) / 3.0) - 0.45) * 3.0;
        float worn = (1.0 - smoothstep(0.35, 0.95, track)) * smoothstep(0.5, 1.2, road);
        vec3 packed_ = mix(vec3(0.60, 0.64, 0.70), vec3(0.36, 0.38, 0.42), worn * (0.45 + 0.5 * n2));
        float ice = smoothstep(${(ICE_ON_ROAD - 0.05).toFixed(3)}, ${(ICE_ON_ROAD + 0.03).toFixed(3)}, n1);
        packed_ = mix(packed_, vec3(0.30, 0.40, 0.49), ice * 0.85);
        float packedRough = mix(0.8, 0.12, ice);

        // Salted main road: wet asphalt, slush off the wheel tracks
        float slush = (1.0 - worn) * (0.35 + 0.4 * n2) + 0.12 * (n3 - 0.5);
        slush = max(slush, 1.0 - smoothstep(0.2, 1.3, road + n2 * 0.7));
        vec3 wet = mix(vec3(0.085, 0.090, 0.100), vec3(0.36, 0.37, 0.39), clamp(slush, 0.0, 1.0));
        float wetRough = mix(0.32, 0.85, slush);

        float r = edge(road);
        vec3 roadCol = mix(packed_, wet, salt);
        // Loose snow at the kerb, dirty bank just outside it
        roadCol = mix(roadCol, vec3(0.70, 0.74, 0.79), 1.0 - smoothstep(0.1, 0.55, road + 0.25 * n3));
        float bank = (1.0 - r) * (1.0 - smoothstep(0.0, 1.6, -road)) * (1.0 - p);
        col = mix(col, col * vec3(0.80, 0.79, 0.78), bank * (0.4 + 0.6 * n2));
        col = mix(col, roadCol, r);
        gRough = mix(gRough, mix(packedRough, wetRough, salt), r);
        gBump *= 1.0 - 0.75 * r;

        // Lake ice with wind-blown snow
        float bare = smoothstep(0.35, 0.6, iceNoise(vGround * 0.31 + 9.0) * 0.6 + n2 * 0.4);
        vec3 lakeCol = mix(vec3(0.72, 0.78, 0.85), vec3(0.34, 0.47, 0.56), bare);
        float l = step(0.5, lake);
        col = mix(col, lakeCol, l);
        gRough = mix(gRough, mix(0.8, 0.16, bare), l);

        // Rails: sleepers and ballast off the street, bare steel everywhere
        float bed = (1.0 - smoothstep(1.3, 2.0, rail)) * (1.0 - r);
        col = mix(col, vec3(0.42, 0.41, 0.41), bed * 0.55 * (0.5 + 0.5 * n2));
        float steel = (1.0 - smoothstep(0.05, 0.05 + max(px, 0.03), abs(rail - 0.72))) * (1.0 - smoothstep(0.2, 1.0, px));
        col = mix(col, vec3(0.16, 0.15, 0.15), steel);
        gRough = mix(gRough, 0.35, steel);
        diffuseColor.rgb = col;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', `
        vec3 q1 = dFdx(vViewPosition), q2 = dFdy(vViewPosition);
        vec3 r1 = cross(q2, normal), r2 = cross(normal, q1);
        float det = dot(q1, r1);
        vec3 g = sign(det) * (dFdx(gBump) * r1 + dFdy(gBump) * r2);
        normal = normalize(abs(det) * normal + g * fine);`);
  };
  return mat;
}
