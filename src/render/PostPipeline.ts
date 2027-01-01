import * as THREE from 'three';
import type { Sky } from './atmosphere';
import { skyUniforms } from './atmosphere';
import type { NightLights } from './NightLights';
import { GroundMirror } from './post/GroundMirror';
import { Movers } from './post/Movers';
import { AIR_BLUR, airShader, aoShader, BLUR, COMPOSE, DOWN, FINAL, FLOW, FLOW_TILE, mirrorShader, SMEAR, TILE_MAX, UP, VERT } from './post/passes';
import type { SunShadows } from './SunShadows';

export interface PostOptions {
  /** Multisampling of the scene. */
  samples: number;
  /** Ambient occlusion: directions x steps. */
  aoDirections: number;
  aoSteps: number;
  /** Steps of a reflection ray; 0 = none. */
  reflectionSteps: number;
  /** Mirrored picture of the scene for level wet ground: share of the full size, every so many frames, how far. */
  planar: { share: number; every: number; far: number } | null;
  /** Steps through the air for mist and sun shafts; 0 = plain fog. */
  airSteps: number;
  /** Reads along a smear; 0 = no motion blur. */
  blurTaps: number;
  bloomLevels: number;
}

/** What changes from frame to frame outside the scene graph. */
export interface FrameState {
  sky: Sky;
  time: number;
  dt: number;
  /** Ground under the car, for the mirror and the mist. */
  ground: { normal: THREE.Vector3; point: THREE.Vector3; shiny: boolean };
}

/** Time the shutter is open, s, and the longest smear as a share of the picture. */
const SHUTTER = 0.011, LONGEST = 0.045;

/**
 * Everything between the drawn scene and the screen: ambient occlusion, wet
 * reflections, air with sun shafts, motion blur, bloom, grade. Depth is the only
 * extra input; how much a pixel mirrors travels in the alpha channel of the
 * scene (1 = not at all).
 */
export class PostPipeline {
  far = 900;
  /** Steps of saving, taken by the governor: 1 drops the mirrored picture, 2 the smear, 3 the marched air. */
  thrift = 0;
  readonly mirror: GroundMirror | null;
  readonly movers: Movers;
  private scene: THREE.WebGLRenderTarget;
  private ao: THREE.WebGLRenderTarget[];
  private shine: THREE.WebGLRenderTarget | null;
  private air: THREE.WebGLRenderTarget[];
  private lit: THREE.WebGLRenderTarget;
  private smear: THREE.WebGLRenderTarget | null;
  private flow: THREE.WebGLRenderTarget;
  private tiles: THREE.WebGLRenderTarget[];
  private down: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];
  private quad = new THREE.Mesh(new THREE.BufferGeometry());
  private stage = new THREE.Scene();
  private moving = new THREE.Scene();
  private lens = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private size = new THREE.Vector2();
  private lastView = new THREE.Matrix4();
  private lastEye = new THREE.Vector3(Infinity, 0, 0);
  private u;
  private mats;

  constructor(private renderer: THREE.WebGLRenderer, options: PostOptions, private shadows: SunShadows, night: NightLights, noise: THREE.Texture) {
    this.quad.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
    const hdr = { type: THREE.HalfFloatType, depthBuffer: false } as const, hard = { ...hdr, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter } as const;
    const target = (o: THREE.RenderTargetOptions = hdr) => new THREE.WebGLRenderTarget(1, 1, o);
    this.scene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: options.samples, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
    this.ao = [0, 1].map(() => target({ ...hard, format: THREE.RGFormat }));
    this.shine = options.reflectionSteps ? target() : null;
    this.air = options.airSteps ? [0, 1].map(() => target(hard)) : [];
    this.lit = target();
    this.smear = options.blurTaps ? target() : null;
    this.flow = target(hard);
    this.tiles = [0, 1].map(() => target(hard));
    for (let i = 0; i < options.bloomLevels; i++) this.down.push(target());
    for (let i = 0; i < options.bloomLevels - 1; i++) this.up.push(target());
    this.mirror = options.planar ? new GroundMirror(options.planar.share, options.planar.every, options.planar.far) : null;

    const tex = (value: THREE.Texture | null = null) => ({ value }), num = (value = 0) => ({ value }), m4 = () => ({ value: new THREE.Matrix4() });
    const u = (this.u = {
      tDepth: tex(this.scene.depthTexture), uProj: m4(), uUnproj: m4(), uFull: { value: new THREE.Vector2() }, uHalf: { value: new THREE.Vector2() },
      uToView: { value: new THREE.Matrix3() }, uToWorld: { value: new THREE.Matrix3() }, uEye: { value: new THREE.Vector3() },
      tScene: tex(this.scene.texture), uExposure: num(1), uHaze: num(), uFar: num(), uTime: num(),
      tNear: tex(), tFar: tex(), uNearM: m4(), uFarM: m4(), uShafts: num(), uMist: num(), uFloor: num(), uWind: num(), uNoise: tex(noise),
      uBack: m4(), uLast: m4(), uViewProj: m4(), uShutter: num(), uMost: num(LONGEST),
      uShade: { value: new THREE.Vector3() }, uLight: { value: new THREE.Vector3() }, uGrade: { value: new THREE.Vector2() },
      ...skyUniforms, ...night.uniforms,
    });
    const make = (fragmentShader: string, own: Record<string, THREE.IUniform> = {}, defines: Record<string, number> = {}) =>
      new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader, uniforms: { ...u, ...own }, defines, depthTest: false, depthWrite: false, toneMapped: false });
    const planar = this.mirror;
    this.mats = {
      ao: make(aoShader(options)),
      blur: make(BLUR, { tMap: tex(this.ao[0].texture) }),
      shine: make(mirrorShader(options), planar ? { tPlanar: tex(planar.target.texture), uPlanarVP: planar.viewProj, uPlane: planar.plane, uPlanarOn: planar.on } : {}, planar ? { PLANAR: 1 } : {}),
      air: make(airShader(Math.max(1, options.airSteps))),
      airBlur: make(AIR_BLUR, { tMap: tex(this.air[0]?.texture) }),
      compose: make(COMPOSE, { tAo: tex(this.ao[1].texture), tMirror: tex(this.shine?.texture), tAir: tex(this.air[1]?.texture) }, this.shine ? { MIRROR: 1 } : {}),
      composeAir: make(COMPOSE, { tAo: tex(this.ao[1].texture), tMirror: tex(this.shine?.texture), tAir: tex(this.air[1]?.texture) }, { AIR: 1, ...(this.shine ? { MIRROR: 1 } : {}) }),
      flow: make(FLOW),
      tile: make(TILE_MAX, { tMap: tex(this.flow.texture), uSide: num(FLOW_TILE) }),
      spread: make(TILE_MAX, { tMap: tex(this.tiles[0].texture), uSide: num(3) }),
      smear: make(SMEAR(Math.max(1, options.blurTaps)), { tMap: tex(this.lit.texture), tFlow: tex(this.flow.texture), tTiles: tex(this.tiles[1].texture) }),
      down: make(DOWN, { tMap: tex(), uTexel: { value: new THREE.Vector2() }, uFirst: num() }),
      up: make(UP, { tMap: tex(), tWide: tex(), uTexel: { value: new THREE.Vector2() }, uMix: num(0.72) }),
      final: make(FINAL, { tScene: tex(), tBloom: tex(this.up[0].texture) }),
    };
    this.movers = new Movers(u);
    this.moving.add(this.movers.mesh);
  }

  /** The last picture before blur and bloom; still there while the next one is drawn. */
  get last(): THREE.Texture {
    return this.lit.texture;
  }

  private resize(): void {
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    if (s.equals(this.size)) return;
    this.size.copy(s);
    const w = Math.max(2, s.x), h = Math.max(2, s.y), hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
    for (const t of [this.scene, this.lit, this.smear]) t?.setSize(w, h);
    for (const t of [...this.ao, ...this.air, this.shine, this.flow]) t?.setSize(hw, hh);
    for (const t of this.tiles) t.setSize(Math.ceil(hw / FLOW_TILE), Math.ceil(hh / FLOW_TILE));
    this.mirror?.setSize(w, h);
    this.u.uFull.value.set(w, h);
    this.u.uHalf.value.set(hw, hh);
    this.down.forEach((t, i) => t.setSize(Math.max(1, hw >> i), Math.max(1, hh >> i)));
    this.up.forEach((t, i) => t.setSize(Math.max(1, hw >> i), Math.max(1, hh >> i)));
  }

  private pass(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.stage, this.lens);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, { sky, time, dt, ground }: FrameState): void {
    this.resize();
    const r = this.renderer, { u, mats: m } = this;
    // The mirrored picture uses the shadow maps of the last frame.
    this.mirror?.render(r, scene, camera, ground.normal, ground.point, ground.shiny && this.thrift < 1);
    r.setRenderTarget(this.scene);
    r.render(scene, camera);

    u.uProj.value.copy(camera.projectionMatrix);
    u.uUnproj.value.copy(camera.projectionMatrixInverse);
    u.uToWorld.value.setFromMatrix4(camera.matrixWorld);
    u.uToView.value.setFromMatrix4(camera.matrixWorldInverse);
    u.uEye.value.setFromMatrixPosition(camera.matrixWorld);
    u.uExposure.value = sky.exposure;
    u.uHaze.value = sky.haze;
    u.uFar.value = this.far;
    u.uTime.value = time;
    const auto = r.shadowMap.autoUpdate, clear = r.autoClear;
    r.shadowMap.autoUpdate = false;

    this.pass(m.ao, this.ao[0]);
    this.pass(m.blur, this.ao[1]);
    if (this.shine) this.pass(m.shine, this.shine);
    const marched = this.air.length > 0 && this.thrift < 3;
    if (marched) {
      const s = this.shadows.maps;
      u.uShafts.value = s && sky.sunPower > 0.2 ? 1 : 0;
      if (s) {
        u.tNear.value = s.near;
        u.tFar.value = s.far;
        u.uNearM.value.copy(s.nearMatrix);
        u.uFarM.value.copy(s.farMatrix);
      }
      u.uMist.value = sky.mist;
      u.uFloor.value = ground.point.y;
      u.uWind.value = time * 0.004;
      this.pass(m.air, this.air[0]);
      this.pass(m.airBlur, this.air[1]);
    }
    this.pass(marched ? m.composeAir : m.compose, this.lit);

    let picture = this.lit;
    const now = u.uViewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.smear && this.thrift < 2 && dt > 0) {
      // After a jump there is no last frame to smear from.
      if (this.lastEye.distanceTo(u.uEye.value) > 6) this.lastView.copy(now);
      u.uShutter.value = Math.min(1, SHUTTER / dt);
      u.uLast.value.copy(this.lastView);
      u.uBack.value.multiplyMatrices(this.lastView, camera.matrixWorld);
      this.pass(m.flow, this.flow);
      r.autoClear = false;
      r.render(this.moving, this.lens);
      r.autoClear = clear;
      this.pass(m.tile, this.tiles[0]);
      this.pass(m.spread, this.tiles[1]);
      this.pass(m.smear, (picture = this.smear));
    }
    this.lastView.copy(now);
    this.lastEye.copy(u.uEye.value);

    this.down.forEach((t, i) => {
      const from = i ? this.down[i - 1] : picture;
      m.down.uniforms.tMap.value = from.texture;
      m.down.uniforms.uTexel.value.set(1 / from.width, 1 / from.height);
      m.down.uniforms.uFirst.value = i ? 0 : sky.exposure;
      this.pass(m.down, t);
    });
    for (let i = this.up.length - 1; i >= 0; i--) {
      const wide = i === this.up.length - 1 ? this.down[i + 1] : this.up[i + 1];
      m.up.uniforms.tMap.value = this.down[i].texture;
      m.up.uniforms.tWide.value = wide.texture;
      m.up.uniforms.uTexel.value.set(1 / wide.width, 1 / wide.height);
      this.pass(m.up, this.up[i]);
    }

    u.uShade.value.set(...sky.shade);
    u.uLight.value.set(...sky.light);
    u.uGrade.value.set(sky.colour, sky.contrast);
    m.final.uniforms.tScene.value = picture.texture;
    this.pass(m.final, null);
    r.shadowMap.autoUpdate = auto;
  }
}
