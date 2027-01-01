import * as THREE from 'three';
import { RAIL_SCALE, SDF_SCALE, texelSize } from '../../map/build/mask';
import { ICE_GLSL, ICE_ON_ROAD } from '../../map/ice';
import { BANK_GLSL, BANK_SCALE, KERB_FACE, KERB_SCALE, LANE_SCALE, LOOSE_GLSL, WALK_SCALE } from '../../map/relief';
import { SNOW_FIELD_GLSL } from '../../map/SnowField';
import type { NightLights } from '../NightLights';
import { SURF, SURF_GLSL, surfaceUniforms } from '../surfaces';

/** Values every chunk shares. */
export interface GroundShared {
  uNoise: { value: THREE.Texture };
  uSnow: { value: THREE.Texture };
  /** car x, car z, 1 / width of the snow window */
  uSnowAt: { value: THREE.Vector3 };
  /** where raised detail starts to fade, and where it is gone */
  uFade: { value: THREE.Vector2 };
  /** Grass is gone past this, metres. */
  uGrassEnd: { value: number };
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
  uniform sampler2D uMask; uniform sampler2D uRelief; uniform vec2 uMaskScale; uniform vec2 uFade; uniform float uGrassEnd;
  ${SNOW_FIELD_GLSL}
  ${BANK_GLSL}
  ${ICE_GLSL}
  ${LOOSE_GLSL}
  float roadOf(vec4 m) { return (m.r * 255.0 - 128.0) / ${SDF_SCALE.toFixed(1)}; }
  /** x hard surface, y ploughed snow. */
  vec2 shapeOf(float road, vec4 q) {
    return vec2(q.g * ${f(255 / KERB_SCALE)} * smoothstep(0.0, ${f(KERB_FACE)}, -road), bankProfile(q.r * ${f(255 / BANK_SCALE)}, -road));
  }
  /** Loose snow below the grid surface. m = mask, q = relief. */
  float looseAt(float road, vec4 m, vec4 q, vec2 world) {
    return looseDepth(road, (m.g * 255.0 - 128.0) / ${SDF_SCALE.toFixed(1)}, (q.a * 255.0 - 128.0) / ${WALK_SCALE.toFixed(1)}, q.b * ${f(255 / LANE_SCALE)}, m.a, m.a > 0.588 ? lakeSnow(world) : iceNoise(world * 1.3));
  }`;

/** What the vertex shader of a fine tile knows about the ground under it. */
export const RAISED_GLSL = (chunkSize: number) => /* glsl */ `
  attribute vec4 tile; uniform highp sampler2D uGrid; ${RELIEF_GLSL}
  vec3 gGrid;
  /** Same two triangles per cell as the coarse mesh and the physics. */
  vec3 gridAt(vec2 p) {
    vec2 g = p / 4.0; ivec2 i = ivec2(min(floor(g), vec2(${chunkSize / 4 - 1}.0))); vec2 a = g - vec2(i);
    vec3 b = texelFetch(uGrid, i + ivec2(1, 0), 0).xyz, d = texelFetch(uGrid, i + ivec2(0, 1), 0).xyz;
    if (a.x + a.y < 1.0) { vec3 o = texelFetch(uGrid, i, 0).xyz; return o + a.x * (b - o) + a.y * (d - o); }
    vec3 e = texelFetch(uGrid, i + ivec2(1, 1), 0).xyz;
    return e + (1.0 - a.x) * (d - e) + (1.0 - a.y) * (b - e);
  }`;

/** Whole ground of a chunk: snow, roads, kerbs, banks, lots, rails, lake ice.
 *  Kerbs come from distance fields, so they stay sharp at any zoom.
 *  `raised` is for the fine tiles near the car, which also move the vertices. */
export function createGroundMaterial(t: GroundTextures, shared: GroundShared, maskSize: number, chunkSize: number,
                                     raised: boolean, rich: boolean, night: NightLights): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  mat.customProgramCacheKey = () => `ground-${raised}-${rich}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, surfaceUniforms, {
      uMask: { value: t.mask }, uRelief: { value: t.relief }, uGrid: { value: t.grid },
      uMaskScale: { value: new THREE.Vector2(1 / texelSize(maskSize, chunkSize), 1 / maskSize) },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec2 vLocal; varying vec2 vGround;
        ${raised ? RAISED_GLSL(chunkSize) : ''}`)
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
        float away = distance(vGround, uSnowAt.xy);
        vec3 moved = snowChange(vGround);
        float lift = up.x + (moved.x != 0.0 ? max(up.y + moved.x, -looseAt(troad, tm, tq, vGround)) : up.y);
        vec3 transformed = vec3(tp.x, gGrid.x + lift * (1.0 - smoothstep(uFade.x, uFade.y, away)) - position.y, tp.y);` : `
        vec3 transformed = position;
        vLocal = position.xz; vGround = position.xz + modelMatrix[3].xz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uNoise;
        varying vec2 vLocal; varying vec2 vGround;
        float gRough; float gBump; float gShade;
        vec2 gSlope; float gSelf; vec2 gPhoto;
        ${rich ? SURF_GLSL : ''}
        ${RELIEF_GLSL}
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
        vec2 shape = shapeOf(road, q);
        vec3 moved = snowChange(vGround);
        float loose = looseAt(road, m, q, vGround), deep = max(shape.y + loose + moved.x, 0.0), hard = moved.y, churn = moved.z;
        float px = fwidth(vGround.x) + fwidth(vGround.y);
        float fine = 1.0 - smoothstep(0.15, 1.2, px);
        vec4 t0 = texture2D(uNoise, vGround / 61.0), t1 = texture2D(uNoise, vGround / 9.3), t2 = ${rich ? 'texture2D(uNoise, vGround / 2.3)' : 't1'};
        float stones = ${rich ? 'fine > 0.0 ? textureGrad(uNoise, vGround / 0.71, dFdx(vGround) / 0.71, dFdy(vGround) / 0.71).g : 0.5' : 't2.g'};
        float n1 = road > -0.2 && salt < 0.99 ? iceNoise(vGround) : 0.0;
        float slow = t0.r, mid = t1.r, lump = t1.a, grain = t2.g;
        float snowUp = max(deep - loose, 0.0);                // stands above the ground: a bank or a heap
        float crumb = ${rich ? 'fine > 0.0 && churn > 0.01 ? textureGrad(uNoise, vGround / 1.27, dFdx(vGround) / 1.27, dFdy(vGround) / 1.27).a : 0.5' : 't2.a'};

        // Photographed relief: wind-worn snow, trodden crust, tar, slabs, frozen soil.
        vec4 fSnow = vec4(0.0, 0.0, 1.0, 0.5), fCrust = fSnow, fTar = fSnow, fSlab = fSnow, fSoil = fSnow;
        ${rich ? `vec2 dx = dFdx(vGround), dy = dFdy(vGround);
        if (px < 1.5) {
          if (road < 0.3 && (pave < 0.1 || road > -0.1 || snowUp > 0.02)) fSnow = surfWide(${SURF.snow}.0, vGround / 2.9, mid, dx / 2.9, dy / 2.9);
          if (px < 0.5) {
            if (hard + churn > 0.01 || pave > -0.1 || road > -0.1 || snowUp > 0.02) fCrust = surfWide(${SURF.crust}.0, vGround / 1.35, lump, dx / 1.35, dy / 1.35);
            if (road > -0.1) fTar = surfWide(${SURF.asphalt}.0, vGround / 1.9, mid, dx / 1.9, dy / 1.9);
            if (walk > -0.1) fSlab = surf(${SURF.pavers}.0, vGround / 3.0, dx / 3.0, dy / 3.0);
            if (loose > 0.03 && deep < 0.04) fSoil = surf(${SURF.soil}.0, vGround / 1.6, dx / 1.6, dy / 1.6);
          }
        }` : ''}

        // Untouched snow: soft drifts, fine crystals.
        vec3 snow = vec3(0.79, 0.84, 0.91) * (0.90 + 0.10 * mid + 0.07 * (grain - 0.5) * fine) * mix(1.0, fSnow.z, 0.7);
        gPhoto = mix(fSnow.xy * 2.4, fCrust.xy * 1.5, clamp(hard + churn, 0.0, 1.0));
        // Pressed snow is bluer and shines a little; broken snow has dark gaps between the lumps.
        vec3 pressed = vec3(0.60, 0.645, 0.72) * (0.92 + 0.14 * lump) * mix(1.0, fCrust.z, 0.8);
        vec3 col = mix(snow, pressed, hard * 0.75) * (1.0 - churn * 0.30 * smoothstep(0.55, 0.25, crumb));
        // Dug down to the frozen lawn.
        float dug = (1.0 - smoothstep(0.006, 0.028, deep)) * smoothstep(0.03, 0.06, loose);
        col = mix(col, vec3(0.115, 0.105, 0.07) * (0.7 + 0.6 * grain) * fSoil.z, dug);
        gPhoto = mix(gPhoto, fSoil.xy * 1.6, dug);
        gRough = 0.92;
        gBump = (mid * 0.10 + lump * 0.05) * (1.0 - 0.8 * hard) + grain * 0.006;

        // Yards, lots and paths: trodden and ploughed, gravel on top.
        float p = edge(pave);
        vec3 trod = mix(vec3(0.50, 0.52, 0.56), vec3(0.70, 0.73, 0.78), smoothstep(0.25, 0.75, mid * 0.7 + lump * 0.3));
        trod *= (0.93 + 0.14 * (grain - 0.5) * fine) * mix(1.0, fCrust.z, 0.7);
        vec2 trodN = fCrust.xy * 1.3;
        gBump = mix(gBump, lump * 0.022 + grain * 0.004, p);
        // Thin loose snow, on yards and on streets nobody salts.
        vec3 powder = mix(vec3(0.72, 0.765, 0.83) * (0.90 + 0.13 * mid + 0.08 * (grain - 0.5) * fine), pressed * 0.93, hard * 0.8);
        float cover = smoothstep(0.004, 0.034, deep + (lump - 0.5) * 0.012);
        trod = mix(trod, powder, cover * 0.9);

        // Raised pavement: concrete slabs show where feet and grit wore the snow off.
        float w = edge(walk) * p;
        vec2 slab = vGround / 0.5, sj = abs(fract(slab) - 0.5);
        float joint = smoothstep(0.455, 0.485, max(sj.x, sj.y)) * (1.0 - smoothstep(0.02, 0.12, px));
        ${rich ? 'joint = (1.0 - smoothstep(0.18, 0.42, fSlab.w)) * (1.0 - smoothstep(0.02, 0.12, px));' : ''}
        vec3 stone = vec3(0.235, 0.232, 0.225) * (0.86 + 0.28 * t2.a) * (1.0 - 0.35 * joint) * fSlab.z;
        float clear = smoothstep(0.42, 0.72, mid * 0.55 + lump * 0.3 + slow * 0.25);
        float grit = step(0.80, stones) * fine;
        vec3 pathCol = mix(vec3(0.55, 0.57, 0.61) * (0.92 + 0.16 * lump), stone, clear * 0.8);
        pathCol = mix(pathCol, vec3(0.25, 0.19, 0.16), grit * 0.55);
        // Snow stays longest in the joints.
        pathCol = mix(pathCol, vec3(0.62, 0.65, 0.70), joint * clear * 0.75 * step(0.5, fine));
        trod = mix(trod, pathCol, w);
        trodN = mix(trodN, mix(fCrust.xy, fSlab.xy * 1.4, clear), w);
        gBump -= joint * clear * w * 0.004;
        col = mix(col, trod, p * 0.95);
        gPhoto = mix(gPhoto, trodN, p * (1.0 - dug));
        gRough = mix(gRough, 0.88, p);

        // Asphalt: stones, worn wheel paths, sealed cracks, old patches.
        // Nobody drives a perfect line: the tracks wander and fade.
        float track = lane + (mid - 0.5) * 0.35;
        float wheel = (1.0 - smoothstep(0.10, 0.58, abs(track - 0.76))) * (0.45 + 0.55 * smoothstep(0.25, 0.65, slow * 0.6 + lump * 0.4));
        float inLane = 1.0 - smoothstep(1.9, 2.4, lane);
        vec3 tar = vec3(0.092, 0.093, 0.097) * (0.80 + 0.42 * slow) * (1.0 + (stones - 0.5) * 0.75 * fine) * mix(1.0, fTar.z, 1.6);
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
        packed_ *= mix(1.0, fCrust.z, 0.7 * (1.0 - ice));
        packed_ = mix(packed_, powder, cover);
        packedRough = mix(packedRough, 0.9 - 0.25 * hard, cover);

        float r = edge(road);
        vec3 roadCol = mix(packed_, wet, salt);
        // Loose snow left at the kerb by the plough.
        float rim = 1.0 - smoothstep(0.05, 0.65, road + 0.5 * (lump - 0.4));
        roadCol = mix(roadCol, mix(vec3(0.66, 0.69, 0.74), vec3(0.42, 0.42, 0.42), salt * 0.55) * (0.88 + 0.2 * grain), rim);
        col = mix(col, roadCol, r);
        gRough = mix(gRough, mix(packedRough, wetRough, salt), r);
        gPhoto = mix(gPhoto, mix(mix(fCrust.xy * 1.1, fTar.xy * 2.0, thin) * (1.0 - ice), mix(fTar.xy * 2.2, fCrust.xy * 1.2, slush), salt), r);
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
        // What the car turned over is clean inside, in lumps.
        bankCol = mix(bankCol, mix(snow, bankCol, 0.35 + 0.3 * salt), churn * 0.7);
        bankCol = mix(bankCol, pressed, hard * 0.6) * (1.0 - churn * 0.34 * smoothstep(0.6, 0.25, crumb) * fine);
        col = mix(col, bankCol, bank);
        gRough = mix(gRough, 0.94, bank);
        gPhoto = mix(gPhoto, mix(fSnow.xy * 1.6, fCrust.xy * 2.2, 0.35 + 0.65 * max(churn, dirt)), bank);
        gBump = mix(gBump, mid * 0.10 + lump * 0.02 + t2.a * 0.02 + grain * 0.005, bank);

        // Lake ice with wind-blown snow
        if (lake > 0.5) {
          float bare = 1.0 - smoothstep(0.004, 0.035, deep + (lump - 0.5) * 0.02);
          vec3 ice_ = mix(vec3(0.30, 0.43, 0.52), vec3(0.20, 0.33, 0.43), slow);
          ice_ = mix(ice_, vec3(0.62, 0.72, 0.78), t0.b * 0.5);
          col = mix(mix(vec3(0.76, 0.81, 0.88) * (0.92 + 0.12 * mid), pressed, hard * 0.8) * (1.0 - churn * 0.25 * smoothstep(0.55, 0.25, crumb)), ice_, bare);
          gBump = mix(gBump, grain * 0.002, bare);
          gRough = mix(0.8, 0.16, bare);
          gPhoto = mix(mix(fSnow.xy * 2.0, fCrust.xy * 1.4, max(hard, churn)), vec2(0.0), bare);
        }

        // Rails: sleepers and ballast off the street, bare steel everywhere
        float bed = (1.0 - smoothstep(1.3, 2.0, rail)) * (1.0 - r);
        col = mix(col, vec3(0.42, 0.41, 0.41), bed * 0.55 * (0.4 + 0.6 * mid));
        float steel = (1.0 - smoothstep(0.05, 0.05 + max(px, 0.03), abs(rail - 0.72))) * (1.0 - smoothstep(0.2, 1.0, px));
        col = mix(col, vec3(0.16, 0.15, 0.15), steel);
        gRough = mix(gRough, 0.35, steel);
        gBump += shape.x + shape.y + churn * (crumb * 0.055 + t2.a * 0.03) * smoothstep(0.0, 0.05, deep);
        // The heaps and ruts themselves: slope from the snow columns, and the shadow they throw.
        gSlope = vec2(0.0); gSelf = 1.0;
        if (fine > 0.0 && distance(vGround, uSnowAt.xy) < 0.44 / uSnowAt.z) {
          const vec2 e = vec2(0.11, 0.0);
          gSlope = vec2(snowChange(vGround + e.xy).x - snowChange(vGround - e.xy).x, snowChange(vGround + e.yx).x - snowChange(vGround - e.yx).x) / (2.0 * e.x);
          ${rich ? `#if NUM_DIR_LIGHTS > 0
          vec3 sun = transformDirectionByInverseViewMatrix(directionalLights[0].direction, viewMatrix);
          float flat_ = max(length(sun.xz), 1e-3), rise = sun.y / flat_, hide = 0.0; vec2 to = sun.xz / flat_;
          for (int i = 1; i <= 6; i++) { float l = 0.07 * float(i) * (1.0 + 0.22 * float(i)); hide = max(hide, (snowChange(vGround + to * l).x - moved.x - l * rise) / (0.015 + l * 0.16)); }
          gSelf = 1.0 - clamp(hide, 0.0, 1.0) * fine;
          #endif` : ''}
        }
        diffuseColor.rgb = col;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', `
        // Slope of the ground shape over the map plane. Slopes over the mesh
        // surface would show its triangles.
        vec2 jx = dFdx(vGround), jy = dFdy(vGround), hb = vec2(dFdx(gBump), dFdy(gBump));
        float jd = jx.x * jy.y - jx.y * jy.x;
        vec2 slope = vec2(jy.y * hb.x - jx.y * hb.y, jx.x * hb.y - jy.x * hb.x) * sign(jd) / max(abs(jd), 1e-9);
        slope += gSlope;
        slope *= min(1.0, 3.0 / max(length(slope), 1e-4));
        slope = slope * fine - gPhoto;
        normal = normalize(normal - mat3(viewMatrix) * vec3(slope.x, 0.0, slope.y));`)
      // Alpha tells the post pass how much this spot mirrors.
      // Alpha carries the wetness to the reflection pass. Without that pass it would make holes in the page.
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>\n${rich ? 'gl_FragColor.a = 1.0 - smoothstep(0.62, 0.14, gRough);' : ''}`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= gSelf; reflectedLight.directSpecular *= gSelf;`);
    night.patch(shader);
  };
  return mat;
}
