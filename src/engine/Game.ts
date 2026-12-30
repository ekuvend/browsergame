import * as THREE from 'three';
import { ChaseCamera } from '../camera/ChaseCamera';
import { SPAWNS, type Spawn } from '../config/game';
import type { Quality } from '../config/quality';
import { DebugPanel } from '../debug/DebugPanel';
import { SnowSpray } from '../fx/SnowSpray';
import { TyreTracks } from '../fx/TyreTracks';
import { Keyboard, type Action, type InputDevice } from '../input/InputSystem';
import { World } from '../map/World';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { Environment } from '../render/Environment';
import { QualityGovernor } from '../render/QualityGovernor';
import { Hud } from '../ui/Hud';
import { BEATER } from '../vehicle/specs/beater';
import { Vehicle } from '../vehicle/Vehicle';
import { VehicleView } from '../vehicle/VehicleView';
import { EventBus } from './EventBus';
import { Loop, type System } from './Loop';

/** Last place the car stood well, to come back to after a fall. */
interface SafeSpot { x: number; y: number; z: number; heading: number }

/** Wires the systems together. Holds no game rules of its own beyond respawn. */
export class Game {
  readonly events = new EventBus();
  loop!: Loop;
  vehicle!: Vehicle;
  world!: World;
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(60, 1, 0.15, 3000);
  private physics!: PhysicsWorld;
  private chase!: ChaseCamera;
  private hud!: Hud;
  private debug!: DebugPanel;
  private tracks!: TyreTracks;
  private device!: InputDevice;
  private governor!: QualityGovernor;
  private spawn = 0;
  private safe: SafeSpot[] = [];
  private safeTimer = 0;
  private slowTimer = 0;
  /** Waiting for ground at the target before physics may run. */
  private pendingSpawn: SafeSpot | null = null;

  constructor(canvas: HTMLCanvasElement, private ui: HTMLElement, private quality: Quality) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.82;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
  }

  async start(baseUrl: string): Promise<void> {
    this.physics = await PhysicsWorld.create();
    this.world = await World.load(`${baseUrl}world/`, this.scene, this.physics, this.quality);
    this.hud = new Hud(this.ui, this.world.manifest.attribution);
    this.hud.loading('Clearing the snow…');

    this.vehicle = new Vehicle(this.physics.world, BEATER, this.world.surfaceAt, this.world);
    const view = new VehicleView(this.vehicle);
    this.tracks = new TyreTracks(this.vehicle);
    const spray = new SnowSpray(this.vehicle);
    this.scene.add(view.group, this.tracks.mesh, spray.points);
    this.chase = new ChaseCamera(this.camera, this.vehicle, this.physics.world);
    const env = new Environment(this.scene, this.camera, this.quality);
    this.device = new Keyboard(window, (a) => this.act(a));

    const rules: System = {
      fixedUpdate: (dt) => {
        this.device.read(this.vehicle.controls);
        this.vehicle.beforeStep(dt);
      },
      update: (dt, alpha) => {
        this.watch(dt);
        view.update(alpha);
        this.tracks.update();
        spray.update(dt);
        env.setFocus(this.vehicle.position);
        this.hud.update(this.vehicle);
      },
    };
    const step = () => {
      this.physics.step();
      this.vehicle.afterStep();
      if (this.vehicle.impact > 1) this.events.emit('impact', { speed: this.vehicle.impact });
    };
    const systems: System[] = [rules, this.world, this.chase, env];
    this.loop = new Loop(systems, step, (dt) => this.render(dt));
    this.governor = new QualityGovernor(this.quality, (scale, radius) => {
      this.world.viewRadius = radius;
      env.setViewRadius(radius);
      this.resize(scale);
    });
    this.debug = new DebugPanel(this.ui, this.renderer, this.loop, this.world, this.vehicle, this.governor);
    systems.push(this.debug);
    env.setViewRadius(this.quality.viewRadius);
    this.events.on('street', ({ name }) => this.hud.setStreet(name));

    window.addEventListener('resize', () => this.resize(this.governor.scale));
    this.resize(1);
    this.goTo(SPAWNS[0]);
    this.loop.start();
  }

  private resize(scale: number): void {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality.maxPixelRatio) * scale);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private render(dt: number): void {
    if (!this.pendingSpawn) this.governor.frame(dt);
    this.renderer.info.reset();
    this.renderer.render(this.scene, this.camera);
  }

  private act(action: Action): void {
    switch (action) {
      case 'reset': return this.recover();
      case 'camera': return this.chase.next();
      case 'debug': return this.debug.toggle();
      case 'help': return this.hud.toggleHelp();
      case 'pause':
        if (this.pendingSpawn) return;
        this.loop.paused = !this.loop.paused;
        return this.hud.say(this.loop.paused ? 'Paused' : 'Go');
      case 'spawn':
        this.spawn = (this.spawn + 1) % SPAWNS.length;
        return this.goTo(SPAWNS[this.spawn]);
    }
  }

  goTo(s: Spawn): void {
    this.safe = [];
    this.respawn({ x: s.x, y: NaN, z: s.z, heading: THREE.MathUtils.degToRad(s.heading) });
    this.hud.say(s.name);
    this.events.emit('respawn', { name: s.name });
  }

  /** Back to where the car last stood well; again and again goes further back. */
  private recover(): void {
    const spot = this.safe.pop();
    if (spot) this.respawn(spot);
    else this.goTo(SPAWNS[this.spawn]);
  }

  private respawn(spot: SafeSpot): void {
    this.pendingSpawn = spot;
    this.loop.paused = true;
    this.world.setFocus({ x: spot.x, y: 0, z: spot.z });
    this.tracks.lift();
  }

  private watch(dt: number): void {
    const v = this.vehicle, p = v.position;
    const wait = this.pendingSpawn;
    if (wait) {
      if (!this.world.isSolid(wait.x, wait.z)) return;
      v.place(wait.x, Number.isNaN(wait.y) ? this.world.height(wait.x, wait.z) : wait.y, wait.z, wait.heading);
      this.chase.snap();
      this.pendingSpawn = null;
      this.loop.paused = false;
      this.safeTimer = 0;
      this.hud.start();
      this.events.emit('worldReady', undefined);
    }
    this.world.setFocus(p);

    // Sea, edge of the map, or through a gap: put the car back.
    if (p.y < -0.9 || !this.world.exists(p.x, p.z)) {
      this.hud.say(this.world.exists(p.x, p.z) ? 'Too wet' : 'End of the map');
      return this.recover();
    }
    this.safeTimer += dt;
    if (this.safeTimer > 1.5 && v.grounded === 4 && p.y > 0.8 && Math.abs(v.slipAngle) < 0.5) {
      this.safeTimer = 0;
      this.safe.push({ x: p.x, y: p.y - v.spec.comHeight, z: p.z, heading: v.heading });
      if (this.safe.length > 20) this.safe.shift();
    }
    this.slowTimer += dt;
    if (this.slowTimer > 0.4) {
      this.slowTimer = 0;
      this.events.emit('street', { name: this.world.streetAt(p.x, p.z) });
    }
  }
}
