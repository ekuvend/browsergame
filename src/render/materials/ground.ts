import * as THREE from 'three';
import { RAIL_SCALE, SDF_SCALE, texelSize } from '../../map/build/mask';
import { ICE_GLSL, ICE_ON_ROAD } from '../../map/ice';
import { BANK_GLSL, BANK_SCALE, KERB_FACE, KERB_SCALE, LANE_SCALE, LOOSE_DEPTH, WALK_SCALE } from '../../map/relief';
import { SNOW_FIELD_GLSL } from '../../map/SnowField';
import type { NightLights } from '../NightLights';

/** Values every chunk shares. */
export interface GroundShared {
  uNoise: { value: THREE.Texture };
  uSnow: { value: THREE.Texture };
  /** car x, car z, 1 / width of the snow window */
  uSnowAt: { value: THREE.Vector3 };
  /** where raised detail starts to fade, and where it is gone */
  uFade: { value: THREE.Vector2 };
}

export interface GroundTextures {
  mask: THREE.Texture;
  relief: THREE.Texture;
  /** Height and normal x, z of the 4 m grid. */
  grid: THREE.Texture;
}

const f = (v: number) => v.toFixed(4);

/** Height of kerbs and banks. The CPU twin is SurfaceSampler.shape. */
const RELIEF_GLSL = /* glsl */ `
  uniform sampler2D uMask; uniform sampler2D uRelief; uniform vec2 uMaskScale; uniform vec2 uFade;
  ${SNOW_FIELD_GLSL}
  ${BANK_GLSL}
  float roadOf(vec4 m) { return (m.r * 255.0 - 128.0) / ${SDF_SCALE.toFixed(1)}; }
  /** x hard surface, y ploughed snow. */
  vec2 shapeOf(float road, vec4 q) {
    return vec2(q.g * ${f(255 / KERB_SCALE)} * smoothstep(0.0, ${f(KERB_FACE)}, -road), bankProfile(q.r * ${f(255 / BANK_SCALE)}, -road));
  }`;

/** Whole ground of a chunk: snow, roads, kerbs, banks, lots, rails, lake ice.
 *  Kerbs come from distance fields, so they stay sharp at any zoom.
 *  `raised` is for the fine tiles near the car, which also move the vertices. */
export function createGroundMaterial(t: GroundTextures, shared: GroundShared, maskSize: number, chunkSize: number,
                                     raised: boolean, rich: boolean, night: NightLights): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  mat.customProgramCacheKey = () => `ground-${raised}-${rich}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, {
      uMask: { value: t.mask }, uRelief: { value: t.relief }, uGrid: { value: t.grid },
      uMaskScale: { value: new THREE.Vector2(1 / texelSize(maskSize, chunkSize), 1 / maskSize) },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec2 vLocal; varying vec2 vGround;
        ${raised ? `attribute vec4 tile; uniform highp sampler2D uGrid; ${RELIEF_GLSL}
        vec3 gGrid;
        /** Same two triangles per cell as the coarse mesh and the physics. */
        vec3 gridAt(vec2 p) {
          vec2 g = p / 4.0; ivec2 i = ivec2(min(floor(g), vec2(${chunkSize / 4 - 1}.0))); vec2 a = g - vec2(i);
          vec3 b = texelFetch(uGrid, i + ivec2(1, 0), 0).xyz, d = texelFetch(uGrid, i + ivec2(0, 1), 0).xyz;
          if (a.x + a.y < 1.0) { vec3 o = texelFetch(uGrid, i, 0).xyz; return o + a.x * (b - o) + a.y * (d - o); }
          vec3 e = texelFetch(uGrid, i + ivec2(1, 1), 0).xyz;
          return e + (1.0 - a.x) * (d - e) + (1.0 - a.y) * (b - e);
        }` : ''}`)
      .replace('#include <beginnormal_vertex>', raised ? `
        vec2 tp = position.xz * tile.z + tile.xy;
        gGrid = gridAt(tp);
        vec3 objectNormal = normalize(vec3(gGrid.y, 1.0, gGrid.z));` : '#include <beginnormal_vertex>')
      .replace('#include <begin_vertex>', raised ? `
        vLocal = tp; vGround = tp + modelMatrix[3].xz;
        vec2 tuv = (tp * uMaskScale.x + 0.5) * uMaskScale.y;
        vec4 tm = textureLod(uMask, tuv, 0.0), tq = textureLod(uRelief, tuv, 0.0);
        float troad = roadOf(tm);
        vec2 up = shapeOf(troad, tq);
        // Average over the grid spacing, or a coarse grid makes teeth of the crest.
        up.y = 0.5 * up.y + 0.25 * (shapeOf(troad - tile.w * 1.2, tq).y + shapeOf(troad + tile.w * 1.2, tq).y);
        vec2 moved = snowChange(vGround);
        float loose = ${f(LOOSE_DEPTH)} * smoothstep(0.3, 1.2, -troad)
          * (1.0 - smoothstep(-0.3, 0.1, (tm.g * 255.0 - 128.0) / ${SDF_SCALE.toFixed(1)})) * step(tm.a, 0.588);
        float away = distance(vGround, uSnowAt.xy);
        float lift = up.x + max(up.y - moved.x, -loose) + moved.y;
        vec3 transformed = vec3(tp.x, gGrid.x + lift * (1.0 - smoothstep(uFade.x, uFade.y, away)) - position.y, tp.y);` : `
        vec3 transformed = position;
        vLocal = position.xz; vGround = position.xz + modelMatrix[3].xz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uNoise;
        varying vec2 vLocal; varying vec2 vGround;
        float gRough; float gBump; float gShade;
        ${RELIEF_GLSL}
        ${ICE_GLSL}
        float edge(float d) { float w = max(fwidth(d), 0.03); return smoothstep(-w, w, d); }`)
      .replace('#include <color_fragment>', `
        vec2 muv = (vLocal * uMaskScale.x + 0.5) * uMaskScale.y;
        vec4 m = texture2D(uMask, muv), q = texture2D(uRelief, muv);
        float road = roadOf(m);
        float pave = (m.g * 255.0 - 128.0) / ${SDF_SCALE.toFixed(1)};
        float walk = (q.a * 255.0 - 128.0) / ${WALK_SCALE.toFixed(1)};
        float rail = m.b * 255.0 / ${RAIL_SCALE.toFixed(1)};
        float lake = clamp(m.a * 2.0 - 1.0, 0.0, 1.0);
        float salt = clamp(1.0 - m.a * 2.0, 0.0, 1.0);
        float lane = q.b * ${f(255 / LANE_SCALE)};
        vec2 shape = shapeOf(road, q), moved = snowChange(vGround);
        float px = fwidth(vGround.x) + fwidth(vGround.y);
        float fine = 1.0 - smoothstep(0.15, 1.2, px);
        vec4 t0 = texture2D(uNoise, vGround / 61.0), t1 = texture2D(uNoise, vGround / 9.3), t2 = ${rich ? 'texture2D(uNoise, vGround / 2.3)' : 't1'};
        float stones = ${rich ? 'fine > 0.0 ? textureGrad(uNoise, vGround / 0.71, dFdx(vGround) / 0.71, dFdy(vGround) / 0.71).g : 0.5' : 't2.g'};
        float n1 = road > -0.2 && salt < 0.99 ? iceNoise(vGround) : 0.0;
        float slow = t0.r, mid = t1.r, lump = t1.a, grain = t2.g;
        float gone = clamp(moved.x * 9.0, 0.0, 1.0);          // driven over
        float snowUp = max(shape.y - moved.x, 0.0) + moved.y;  // what is left of a bank

        // Untouched snow: soft drifts, fine crystals.
        vec3 snow = vec3(0.79, 0.84, 0.91) * (0.90 + 0.10 * mid + 0.07 * (grain - 0.5) * fine);
        vec3 col = mix(snow, vec3(0.62, 0.66, 0.73), gone * 0.55);
        gRough = 0.92;
        gBump = mid * 0.10 + lump * 0.05 + grain * 0.006;

        // Yards, lots and paths: trodden and ploughed, gravel on top.
        float p = edge(pave);
        vec3 trod = mix(vec3(0.50, 0.52, 0.56), vec3(0.70, 0.73, 0.78), smoothstep(0.25, 0.75, mid * 0.7 + lump * 0.3));
        trod *= 0.93 + 0.14 * (grain - 0.5) * fine;
        gBump = mix(gBump, lump * 0.022 + grain * 0.004, p);

        // Raised pavement: concrete slabs show where feet and grit wore the snow off.
        float w = edge(walk) * p;
        vec2 slab = vGround / 0.5, sj = abs(fract(slab) - 0.5);
        float joint = smoothstep(0.455, 0.485, max(sj.x, sj.y)) * (1.0 - smoothstep(0.02, 0.12, px));
        vec3 stone = vec3(0.235, 0.232, 0.225) * (0.86 + 0.28 * t2.a) * (1.0 - 0.35 * joint);
        float clear = smoothstep(0.42, 0.72, mid * 0.55 + lump * 0.3 + slow * 0.25);
        float grit = step(0.80, stones) * fine;
        vec3 pathCol = mix(vec3(0.55, 0.57, 0.61) * (0.92 + 0.16 * lump), stone, clear * 0.8);
        pathCol = mix(pathCol, vec3(0.25, 0.19, 0.16), grit * 0.55);
        trod = mix(trod, pathCol, w);
        gBump -= joint * clear * w * 0.004;
        col = mix(col, trod, p * 0.95);
        gRough = mix(gRough, 0.88, p);

        // Asphalt: stones, worn wheel paths, sealed cracks, old patches.
        // Nobody drives a perfect line: the tracks wander and fade.
        float track = lane + (mid - 0.5) * 0.35;
        float wheel = (1.0 - smoothstep(0.10, 0.58, abs(track - 0.76))) * (0.45 + 0.55 * smoothstep(0.25, 0.65, slow * 0.6 + lump * 0.4));
        float inLane = 1.0 - smoothstep(1.9, 2.4, lane);
        vec3 tar = vec3(0.092, 0.093, 0.097) * (0.80 + 0.42 * slow) * (1.0 + (stones - 0.5) * 0.75 * fine);
        float crack = t0.b * step(0.48, t1.a) * fine;
        float patch_ = ${rich ? 'smoothstep(0.80, 0.82, textureLod(uNoise, floor(vGround / vec2(3.1, 5.3)) / 37.0, 0.0).r)' : '0.0'};
        tar *= 1.0 - 0.28 * patch_ * step(0.35, slow);
        tar = mix(tar, vec3(0.018), crack * 0.75);

        // Salted main road: wet black wheel paths, grey salt film, slush between and at the edge.
        float side_ = 1.0 - smoothstep(0.15, 1.15, road + (mid - 0.5) * 0.9);
        float ridge = smoothstep(1.15, 1.6, lane) * (0.35 + 0.65 * lump);
        float middle = 1.0 - smoothstep(0.0, 0.42, lane);
        float slush = clamp(ridge * 0.62 * inLane + middle * 0.35 * lump + (1.0 - inLane) * 0.30 * mid - wheel * 0.5, 0.0, 1.0);
        slush = max(slush * smoothstep(0.30, 0.62, mid * 0.6 + slow * 0.55), side_);
        vec3 film = mix(tar * 1.35 + 0.02, tar * 0.72, max(wheel, 0.5 * mid));
        vec3 slushCol = mix(vec3(0.21, 0.20, 0.19), vec3(0.52, 0.54, 0.57), side_ * 0.75 + 0.35 * lump) * (0.85 + 0.3 * grain);
        vec3 wet = mix(film, slushCol, slush);
        float wetRough = mix(mix(0.62, 0.30, wheel), 0.88, slush);

        // Side street: packed snow, polished and thin where wheels run.
        float thin = wheel * smoothstep(0.34, 0.70, mid * 0.55 + slow * 0.5);
        vec3 packed_ = mix(vec3(0.60, 0.635, 0.69), vec3(0.42, 0.45, 0.50), wheel * 0.55) * (0.90 + 0.16 * lump + 0.10 * (grain - 0.5) * fine);
        packed_ = mix(packed_, tar * 1.3 + 0.02, thin * 0.6);
        float ice = smoothstep(${(ICE_ON_ROAD - 0.05).toFixed(3)}, ${(ICE_ON_ROAD + 0.03).toFixed(3)}, n1);
        packed_ = mix(packed_, vec3(0.27, 0.36, 0.44), ice * 0.85);
        float packedRough = mix(mix(0.80, 0.55, wheel), 0.12, ice);

        float r = edge(road);
        vec3 roadCol = mix(packed_, wet, salt);
        // Loose snow left at the kerb by the plough.
        float rim = 1.0 - smoothstep(0.05, 0.65, road + 0.5 * (lump - 0.4));
        roadCol = mix(roadCol, mix(vec3(0.66, 0.69, 0.74), vec3(0.42, 0.42, 0.42), salt * 0.55) * (0.88 + 0.2 * grain), rim);
        col = mix(col, roadCol, r);
        gRough = mix(gRough, mix(packedRough, wetRough, salt), r);
        gBump = mix(gBump, stones * 0.0035 + lump * mix(0.018, 0.004, salt) + slush * salt * 0.012 + rim * 0.03, r);

        // Kerb stone: grey granite with a joint every metre, snow in patches on top.
        float high = q.g * ${f(255 / KERB_SCALE)};
        float kerb = edge(-road - 0.01) * (1.0 - edge(-road - 0.27)) * smoothstep(0.02, 0.06, high);
        float kj = smoothstep(0.47, 0.49, abs(fract(dot(vGround, vec2(0.71, 0.70))) - 0.5)) * fine;
        vec3 granite = vec3(0.30, 0.295, 0.29) * (0.78 + 0.45 * stones) * (1.0 - 0.25 * kj);
        granite = mix(granite, snow * 0.86, smoothstep(0.55, 0.75, mid * 0.6 + lump * 0.4) * smoothstep(0.10, 0.2, -road));
        col = mix(col, granite, kerb * (1.0 - smoothstep(0.02, 0.10, snowUp)));

        // Ploughed bank: dirty blocks towards the lane, clean snow behind.
        float bank = smoothstep(0.03, 0.16, snowUp);
        float crest = 0.55 + 0.4 * snowUp;
        float dirt = (1.0 - smoothstep(crest * 0.55, crest * 1.25, -road)) * (0.35 + 0.55 * salt + 0.35 * lump);
        vec3 bankCol = mix(snow, vec3(0.36, 0.345, 0.33), clamp(dirt * 0.72, 0.0, 0.85)) * (0.84 + 0.26 * lump);
        bankCol = mix(bankCol, vec3(0.70, 0.74, 0.80), gone * 0.5);
        col = mix(col, bankCol, bank);
        gRough = mix(gRough, 0.94, bank);
        gBump = mix(gBump, mid * 0.10 + lump * 0.02 + t2.a * 0.02 + grain * 0.005, bank);

        // Lake ice with wind-blown snow
        if (lake > 0.5) {
          float bare = smoothstep(0.35, 0.6, iceNoise(vGround * 0.31 + 9.0) * 0.6 + mid * 0.4);
          col = mix(vec3(0.72, 0.78, 0.85), vec3(0.34, 0.47, 0.56), bare);
          col = mix(col, vec3(0.62, 0.72, 0.78), t0.b * bare * 0.5);
          gRough = mix(0.8, 0.16, bare);
        }

        // Rails: sleepers and ballast off the street, bare steel everywhere
        float bed = (1.0 - smoothstep(1.3, 2.0, rail)) * (1.0 - r);
        col = mix(col, vec3(0.42, 0.41, 0.41), bed * 0.55 * (0.4 + 0.6 * mid));
        float steel = (1.0 - smoothstep(0.05, 0.05 + max(px, 0.03), abs(rail - 0.72))) * (1.0 - smoothstep(0.2, 1.0, px));
        col = mix(col, vec3(0.16, 0.15, 0.15), steel);
        gRough = mix(gRough, 0.35, steel);
        gBump += shape.x + max(shape.y - moved.x, -${f(LOOSE_DEPTH)} * (1.0 - r) * (1.0 - p)) + moved.y;
        diffuseColor.rgb = col;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', `
        // Slope of the ground shape over the map plane. Slopes over the mesh
        // surface would show its triangles.
        vec2 jx = dFdx(vGround), jy = dFdy(vGround), hb = vec2(dFdx(gBump), dFdy(gBump));
        float jd = jx.x * jy.y - jx.y * jy.x;
        vec2 slope = vec2(jy.y * hb.x - jx.y * hb.y, jx.x * hb.y - jy.x * hb.x) * sign(jd) / max(abs(jd), 1e-9);
        slope *= min(1.0, 3.0 / max(length(slope), 1e-4));
        normal = normalize(normal - mat3(viewMatrix) * vec3(slope.x, 0.0, slope.y) * fine);`)
      // Alpha tells the post pass how much this spot mirrors.
      // Alpha carries the wetness to the reflection pass. Without that pass it would make holes in the page.
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>\n${rich ? 'gl_FragColor.a = 1.0 - smoothstep(0.62, 0.14, gRough);' : ''}`);
    night.patch(shader);
  };
  return mat;
}
