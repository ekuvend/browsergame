import * as THREE from 'three';
import { allow, SHADE } from './Sight';

export interface ShadowOptions {
  /** Texels per side of the map close to the car, and of the wide one. */
  near: number;
  far: number;
  /** Reads per pixel for the soft edge. */
  taps: number;
  /** Draw the wide map every so many frames. */
  every: number;
}

/** Half size of each map, m, and how far back from the scene the light stands. */
export const NEAR_HALF = 27, FAR_HALF = 135;
const BACK = 350, CLIP = { near: 10, far: 700 };
const DEPTH = CLIP.far - CLIP.near;
/** How fast an edge softens with distance to what throws it. Winter haze makes the sun wide. */
const SPREAD = 0.026;

const f = (v: number) => v.toFixed(6);

/**
 * Soft edges that start sharp at the foot and widen with distance. The maps
 * only answer "is something in front of depth z?", so the distance of the
 * caster is found by asking again with z moved towards the sun.
 */
const softGlsl = (taps: number) => /* glsl */ `
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS == 2
  float sunShadow() {
    vec3 a = vDirectionalShadowCoord[ 1 ].xyz, b = vDirectionalShadowCoord[ 0 ].xyz;
    vec2 e = abs( a.xy - 0.5 );
    float close = 1.0 - smoothstep( 0.43, 0.49, max( e.x, e.y ) ), phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2, lit = 1.0;
    if ( close < 1.0 && max( abs( b.x - 0.5 ), abs( b.y - 0.5 ) ) < 0.499 ) {
      float s = 0.0; float z = b.z - ${f(0.35 / DEPTH)};
      float r = ( 0.13 + 0.30 * ( 1.0 - texture( directionalShadowMap[ 0 ], vec3( b.xy, z - ${f(14 / DEPTH)} ) ) ) ) * ${f(1 / (2 * FAR_HALF))};
      for ( int i = 0; i < 6; i ++ ) s += texture( directionalShadowMap[ 0 ], vec3( b.xy + vogelDiskSample( i, 6, phi ) * r, z ) );
      lit = s / 6.0;
    }
    if ( close > 0.0 ) {
      float z = a.z - ${f(0.02 / DEPTH)}, s = 0.0, high = 0.0, mid = 0.0, low = 0.0;
      const float M = ${f(1 / (2 * NEAR_HALF))};
      for ( int i = 0; i < 3; i ++ ) {
        vec2 o = vogelDiskSample( i, 3, phi + 1.0 );
        low += texture( directionalShadowMap[ 1 ], vec3( a.xy + o * M * 0.05, z - ${f(1.2 / DEPTH)} ) );
        mid += texture( directionalShadowMap[ 1 ], vec3( a.xy + o * M * 0.16, z - ${f(5 / DEPTH)} ) );
        high += texture( directionalShadowMap[ 1 ], vec3( a.xy + o * M * 0.40, z - ${f(16 / DEPTH)} ) );
      }
      float r = 0.016 + ${f(SPREAD)} * ( ( 3.0 - low ) * 0.7 + ( 3.0 - mid ) * 1.9 + ( 3.0 - high ) * 4.6 ) * 1.3;
      // A wide search on a slanted face would shade itself.
      z -= r * ${f(0.35 / DEPTH)};
      // Four looks settle full sun and full shade; only a soft edge pays for the rest.
      for ( int i = 0; i < 4; i ++ ) s += texture( directionalShadowMap[ 1 ], vec3( a.xy + vogelDiskSample( i * ${Math.floor(taps / 4)} + 1, ${taps}, phi ) * M * r, z ) );
      float all = low + mid + high;
      if ( ( s > 3.99 && all > 8.99 ) || ( s < 0.01 && all < 0.01 ) ) s *= 0.25;
      else {
        s = 0.0;
        for ( int i = 0; i < ${taps}; i ++ ) s += texture( directionalShadowMap[ 1 ], vec3( a.xy + vogelDiskSample( i, ${taps}, phi ) * M * r, z ) );
        s /= ${taps}.0;
      }
      lit = mix( lit, s, close );
    }
    return lit;
  }
#endif`;

let installed = false;

/** Teaches every lit material the two-map shadow. Before the first material is compiled. */
function install(taps: number): void {
  if (installed) return;
  installed = true;
  const C = THREE.ShaderChunk, loop = /directionalLight = directionalLights\[ i \];[\s\S]*?RE_Direct\([^;]*;/;
  if (!loop.test(C.lights_fragment_begin)) throw new Error('three.js changed its light loop');
  C.shadowmap_pars_fragment += softGlsl(taps);
  C.lights_fragment_begin = C.lights_fragment_begin.replace(loop, (own) => `
    #if NUM_DIR_LIGHT_SHADOWS == 2
      #if UNROLLED_LOOP_INDEX == 0
        directionalLight = directionalLights[ i ];
        getDirectionalLightInfo( directionalLight, directLight );
        #if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF )
          directLight.color *= receiveShadow && dot( geometryNormal, directLight.direction ) > 0.0 ? sunShadow() : 1.0;
        #endif
        RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
      #endif
    #else
      ${own}
    #endif`);
}

/**
 * The sun and its shadow. Two maps: a sharp one around the car, drawn every
 * frame, and a wide one for the street, drawn now and then. The second light
 * gives no light, it only carries the sharp map.
 */
export class SunShadows {
  readonly sun = new THREE.DirectionalLight(0xffffff, 1);
  private close: THREE.DirectionalLight | null = null;
  private frame = 0;
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private at = new THREE.Vector3();
  private last = new THREE.Vector3(Infinity, 0, 0);

  /** What the wide map covers, and where the light comes from. */
  readonly covers = { x: 0, z: 0, half: FAR_HALF };
  readonly dir = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene, size: number, private options: ShadowOptions | null) {
    const set = (l: THREE.DirectionalLight, half: number, texels: number) => {
      l.castShadow = true;
      l.shadow.mapSize.set(texels, texels);
      allow(l.shadow.camera, SHADE);
      Object.assign(l.shadow.camera, { left: -half, right: half, top: half, bottom: -half, ...CLIP });
      scene.add(l, l.target);
    };
    set(this.sun, options ? FAR_HALF : 120, options?.far ?? size);
    this.sun.shadow.bias = options ? 0 : -0.0008;
    this.sun.shadow.normalBias = 0.12;
    if (!options) return;
    install(options.taps);
    this.sun.shadow.autoUpdate = false;
    this.close = new THREE.DirectionalLight(0x000000, 1);
    set(this.close, NEAR_HALF, options.near);
    this.close.shadow.normalBias = 0.018;
  }

  /** Maps and matrices for the fog, or null on low quality. */
  /** Two maps with soft edges, not the one plain map. */
  get softly(): boolean {
    return !!this.options;
  }

  get maps() {
    const { sun, close } = this;
    return close?.shadow.map && sun.shadow.map ? { near: close.shadow.map.depthTexture, far: sun.shadow.map.depthTexture, nearMatrix: close.shadow.matrix, farMatrix: sun.shadow.matrix } : null;
  }

  /** Moves a light in whole texels, or the edges crawl. */
  private aim(l: THREE.DirectionalLight, p: THREE.Vector3, dir: THREE.Vector3, half: number, texels: number): void {
    const step = (2 * half) / texels;
    this.right.set(0, 1, 0).cross(dir).normalize();
    this.up.crossVectors(dir, this.right);
    const r = Math.round(p.dot(this.right) / step) * step, u = Math.round(p.dot(this.up) / step) * step, d = p.dot(dir);
    l.target.position.set(0, 0, 0).addScaledVector(this.right, r).addScaledVector(this.up, u).addScaledVector(dir, d);
    l.position.copy(l.target.position).addScaledVector(dir, BACK);
    l.updateMatrixWorld();
    l.target.updateMatrixWorld();
  }

  update(focus: THREE.Vector3, ahead: THREE.Vector3, dir: THREE.Vector3): void {
    const o = this.options;
    this.dir.copy(dir);
    Object.assign(this.covers, { x: focus.x, z: focus.z });
    if (!o || !this.close) return this.aim(this.sun, focus, dir, 120, this.sun.shadow.mapSize.x);
    const flat = Math.hypot(ahead.x, ahead.z) || 1;
    this.at.set(focus.x + (ahead.x / flat) * 15, focus.y, focus.z + (ahead.z / flat) * 15);
    this.aim(this.close, this.at, dir, NEAR_HALF, o.near);
    if (this.frame++ % o.every && this.last.distanceToSquared(focus) < 100) return;
    this.last.copy(focus);
    this.at.set(focus.x + (ahead.x / flat) * 45, focus.y, focus.z + (ahead.z / flat) * 45);
    this.aim(this.sun, this.at, dir, FAR_HALF, o.far);
    this.sun.shadow.needsUpdate = true;
  }

  dispose(scene: THREE.Scene): void {
    for (const l of [this.sun, this.close]) if (l) {
      scene.remove(l, l.target);
      l.dispose();
    }
  }
}
