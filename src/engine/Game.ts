import * as THREE from 'three';
import { CarSound } from '../audio/CarSound';
import { ChaseCamera } from '../camera/ChaseCamera';
import { SPAWNS, type Spawn } from '../config/game';
import type { Quality } from '../config/quality';
import { Bench } from '../debug/Bench';
import { DebugPanel } from '../debug/DebugPanel';
import { Clods } from '../fx/Clods';
import { RoofFalls } from '../fx/RoofFalls';
import { Powder } from '../fx/Powder';
import { TyreTracks } from '../fx/TyreTracks';
import { Vapour } from '../fx/Vapour';
import { AnyDevice, Pad } from '../input/Gamepad';
import { Keyboard, type Action, type InputDevice } from '../input/InputSystem';
import { World } from '../map/World';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { Environment } from '../render/Environment';
import type { Movers } from '../render/post/Movers';
import { PostPipeline } from '../render/PostPipeline';
import { GpuTimer } from '../render/GpuTimer';
import { RearView } from '../render/RearView';
import { Sight } from '../render/Sight';
import { QualityGovernor } from '../render/QualityGovernor';
import { Town } from '../traffic/Town';
import { TownMap } from '../ui/TownMap';
import { Hud } from '../ui/Hud';
import { M3 } from '../vehicle/specs/m3';
import { Vehicle } from '../vehicle/Vehicle';
import { VehicleView } from '../vehicle/VehicleView';
import { behind } from '../vehicle/Drops';
import { WIPE_MODES } from '../vehicle/Windscreen';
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
  private camera = new THREE.PerspectiveCamera(60, 1, 0.12, 3000);
  private physics!: PhysicsWorld;
  private chase!: ChaseCamera;
  private hud!: Hud;
  private debug!: DebugPanel;
  private tracks!: TyreTracks;
  private vapour!: Vapour;
  private device!: InputDevice;
  private governor!: QualityGovernor;
  private gpu!: GpuTimer;
  private bench: Bench | null = null;
  private view!: VehicleView;
  private env!: Environment;
  private post: PostPipeline | null = null;
  private sound!: CarSound;
  private town!: Town;
  private rear!: RearView;
  private time = 0;
  /** What has to be drawn at all. */
  readonly sight = new Sight();
  private ground = { normal: new THREE.Vector3(0, 1, 0), point: new THREE.Vector3(Infinity, 0, 0), shiny: false };
  private slope = new THREE.Vector3();
  private plane = new THREE.Vector4();
  private powder!: Powder;
  private falls!: RoofFalls;
  private shinyTimer = 0;
  private map!: TownMap;
  private spawn = 0;
  private safe: SafeSpot[] = [];
  private safeTimer = 0;
  private slowTimer = 0;
  /** Waiting for ground at the target before physics may run. */
  private pendingSpawn: SafeSpot | null = null;

  constructor(canvas: HTMLCanvasElement, private ui: HTMLElement, private quality: Quality) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.quality.post, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.82;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
  }

  async start(baseUrl: string): Promise<void> {
    this.physics = await PhysicsWorld.create();
    this.world = await World.load(`${baseUrl}world/`, this.scene, this.physics, this.quality);
    this.world.forest.bake(this.renderer);
    this.hud = new Hud(this.ui, this.world.manifest.attribution);
    this.hud.loading('Clearing the snow…');
    this.map = new TownMap(this.ui, `${baseUrl}world/overview.json`, (s) => this.goTo({ ...s, heading: NaN }), () => (this.loop.paused = !!this.pendingSpawn));

    this.vehicle = new Vehicle(this.physics.world, M3, this.world.surfaceAt, this.world);
    const view = (this.view = new VehicleView(this.vehicle, this.world.night));
    await view.load(baseUrl);
    const clods = new Clods(this.vehicle, this.world.night, this.world.height);
    clods.onScreen = (x, y, size) => {
      view.screen.splat(x, y, size);
      this.sound.tick(size);
    };
    const burst = (at: THREE.Vector3, go: THREE.Vector3, volume: number) => {
      clods.burst(at, go, volume);
      this.powder.puff(at, go, 40 + volume * 9000);
      this.world.snow.land(at.x, at.z, volume * 0.8, 0.3);
    };
    const ear = (at: THREE.Vector3) => Math.min(1, 9 / Math.max(1, at.distanceTo(this.camera.position)));
    this.falls = new RoofFalls({
      eaves: (x, z, r) => this.world.eaves(x, z, r), ground: this.world.height, dust: (at, go) => this.powder.puff(at, go, 22),
      land: (at, go, volume, first) => {
        burst(at, go, volume);
        if (first || Math.random() < 0.3) this.sound.thud(1.4 * ear(at));
      },
      onCar: (at, go, volume) => {
        if (!view.caught(at, volume)) return false;
        clods.burst(at, go, volume * 0.3);
        this.powder.puff(at, go, 60);
        this.sound.thud(1.6);
        return true;
      },
    }, this.world.night);
    this.scene.add(this.falls.mesh);
    if (view.roof) {
      view.roof.onBreak = (at, go, volume) => {
        burst(at, go, volume);
        this.sound.thud(volume * 220 * ear(at));
      };
      view.roof.onGlass = (x, y, dt) => Math.random() < dt * 22 && view.screen.splat(x + Math.random() * 0.24 - 0.12, y + Math.random() * 0.1 - 0.05, 0.07);
      this.scene.add(view.roof.inAir);
    }
    this.rear = new RearView(M3, view.seat, view.materials.trim, !!this.quality.post, this.quality.mirrors);
    view.cockpit.add(this.rear.group);
    this.chase = new ChaseCamera(this.camera, this.vehicle, this.physics.world, view.eye);
    const env = (this.env = new Environment(this.scene, this.camera, this.quality, this.renderer, this.world.night, this.world.noise, baseUrl));
    this.tracks = new TyreTracks(this.vehicle, env.air, this.world.night);
    this.powder = new Powder(this.vehicle, this.quality.powder, env.air, this.world.night, env.shadows);
    this.vapour = new Vapour(this.vehicle, env.air, this.world.night);
    this.scene.add(view.group, this.vapour.mesh, this.tracks.mesh, this.powder.points, clods.mesh);
    const { paint, chrome, rim, headlight, glass } = view.materials;
    env.polish([paint, chrome, rim, headlight, glass]);
    if (this.quality.post) this.post = new PostPipeline(this.renderer, this.quality.post, env.shadows, this.world.night, this.world.noise);
    behind.uBehindOn.value = this.post ? 1 : 0;
    behind.tBehind.value = this.post?.last ?? null;
    this.post?.mirror?.hidden.push(env.flakes, this.powder.points, clods.mesh, this.falls.mesh);
    this.sound = new CarSound(this.vehicle, () => this.loop.paused);
    this.events.on('impact', ({ speed }) => {
      this.sound.impact(speed);
      view.knock(speed);
      // A knock against a house shakes its roof.
      if (speed > 2.5) this.falls.drop(this.vehicle.position.x, this.vehicle.position.z, 7, true);
    });
    const act = (a: Action) => this.act(a), pad = new Pad(act);
    this.device = new AnyDevice([new Keyboard(window, act), pad]);
    window.addEventListener('gamepadconnected', (e) => this.hud.pad(e.gamepad.mapping === 'standard'));
    this.events.on('impact', ({ speed }) => pad.shake(speed / 8));

    this.town = new Town(this.world, this.physics.world, this.scene, this.camera, this.vehicle, this.quality.life, baseUrl, (_, speed) => this.sound.impact(Math.min(speed * 0.35, 4)));
    this.town.onSnap = () => this.sound.impact(3);
    this.town.onRing = (x, y, z) => this.sound.ping(0.5 * Math.min(1, 12 / this.camera.position.distanceTo(new THREE.Vector3(x, y, z))), 0);
    const rules: System = {
      fixedUpdate: (dt) => {
        this.device.read(this.vehicle.controls);
        this.vehicle.beforeStep(dt);
        this.town.beforeStep(dt);
      },
      update: (dt, alpha) => {
        pad.poll();
        this.map.steer(pad.point, dt);
        this.watch(dt);
        view.setInside(this.chase.inside);
        this.sound.inside = this.chase.inside;
        view.update(dt, alpha);
        view.weather(this.loop.paused ? 0 : dt, env.now.snowfall, this.world.height);
        this.tracks.update();
        const run = this.loop.paused ? 0 : dt;
        this.powder.update(run, this.town.traffic.drivers, env.now.snowfall, view.roof?.blown ?? 0);
        this.falls.update(run, this.vehicle.position.x, this.vehicle.position.z);
        clods.update(run);
        this.vapour.update(run, this.town.traffic.drivers, this.town.people.walkers);
        this.world.look(this.camera, dt);
        env.setFocus(this.vehicle.position, this.vehicle.heading, this.vehicle.speed);
        this.town.update(run, env.now.night);
        this.sound.near(this.town.noisy(), this.camera);
        this.world.night.night = view.night = env.now.night;
        this.hud.update(this.vehicle);
        this.map.update(this.vehicle.position.x, this.vehicle.position.z, this.vehicle.heading);
      },
    };
    const step = () => {
      this.physics.step();
      this.vehicle.afterStep();
      this.town.afterStep();
      if (this.vehicle.impact > 1) this.events.emit('impact', { speed: this.vehicle.impact });
    };
    const systems: System[] = [rules, this.world, this.chase, env, this.sound];
    this.loop = new Loop(systems, step, (dt) => this.render(dt));
    this.gpu = new GpuTimer(this.renderer);
    this.governor = new QualityGovernor(this.quality, (scale, radius, thrift) => {
      if (this.post) this.post.thrift = thrift;
      this.world.viewRadius = radius;
      env.setViewRadius(radius);
      this.resize(scale);
    });
    this.debug = new DebugPanel(this.ui, this.renderer, this.loop, this.world, this.vehicle, this.governor, this.gpu);
    systems.push(this.debug);
    env.setViewRadius(this.quality.viewRadius);
    this.events.on('street', ({ name }) => this.hud.setStreet(name));

    window.addEventListener('resize', () => this.resize(this.governor.scale));
    this.resize(1);
    this.goTo(SPAWNS[0]);
    if (new URLSearchParams(location.search).has('bench')) this.startBench(env);
    this.loop.start();
  }

  private startBench(env: Environment): void {
    const gl = this.renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
    this.bench = new Bench(this.ui, {
      go: (s) => this.goTo(s), time: (i) => env.setTime(i, true), ready: () => !this.pendingSpawn && this.world.stats.pending === 0, cpuMs: () => this.loop.cpuMs,
      card: () => (info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'graphics card not told'),
    }, this.gpu, `quality ${new URLSearchParams(location.search).get('q') ?? 'medium'}, ${this.renderer.domElement.width} x ${this.renderer.domElement.height}`);
  }

  private resize(scale: number): void {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality.maxPixelRatio) * scale);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** What moves by itself, for the motion blur. */
  private trackMovers(m: Movers): void {
    m.begin();
    this.view.movers((key, pose, half, middle) => m.add(key, pose, half, middle));
    this.town.movers(this.camera.position, (key, pose, half, middle) => m.add(key, pose, half, middle));
    m.end();
  }

  /** Plane of the road under the car, and whether anything around here mirrors. */
  private groundNow(dt: number) {
    const g = this.ground, { position: p, heading: a, wheels } = this.vehicle, w = this.world;
    const touching = wheels.filter((q) => q.grounded), y = touching.length ? touching.reduce((s, q) => s + q.contact.y - q.lift, 0) / touching.length : w.height(p.x, p.z);
    const fx = Math.sin(a), fz = -Math.cos(a), R = 9, level = Math.abs(y - w.height(p.x, p.z)) < 0.5;
    const rise = (x: number, z: number) => (level ? (w.height(p.x + x * R, p.z + z * R) - w.height(p.x - x * R, p.z - z * R)) / (2 * R) : 0);
    const along = rise(fx, fz), across = rise(-fz, fx), k = Math.min(1, dt * 8) || 1;
    this.slope.set(-along * fx + across * fz, 1, -along * fz - across * fx).normalize();
    if (g.point.distanceToSquared(p) > 100) g.normal.copy(this.slope);
    else g.normal.lerp(this.slope, k).normalize();
    g.point.set(p.x, y, p.z);
    // Look around twice a second.
    if ((this.shinyTimer -= dt) <= 0) {
      this.shinyTimer = 0.5;
      g.shiny = false;
      for (let i = 0; i < 24 && !g.shiny; i++) {
        const r = 2 + (i % 4) * 7, t = i * 0.7854 + a, s = w.surfaceAt(p.x + Math.sin(t) * r, y, p.z - Math.cos(t) * r).name;
        g.shiny = s === 'wet asphalt' || s === 'ice';
      }
    }
    return g;
  }

  private render(dt: number): void {
    if (this.bench) this.bench.frame(dt);
    else if (!this.pendingSpawn) this.governor.frame(dt);
    this.renderer.info.reset();
    this.gpu.begin();
    this.draw(dt);
    this.gpu.end();
  }

  private draw(dt: number): void {
    this.time += dt;
    const back = this.chase.inside ? this.rear.aim(this.view.group) : null, { dir, covers } = this.env.shadows;
    this.sight.begin(this.camera, back, dir, covers);
    this.world.cull(this.sight);
    this.town.cull(this.sight);
    if (this.chase.inside) {
      this.rear.haze = this.env.now.haze;
      this.rear.render(this.renderer, this.scene, this.camera, this.view.group, Math.min(1, 0.35 + this.view.wear.body.value.y));
    }
    const run = this.loop.paused ? 0 : dt, ground = this.groundNow(dt), n = ground.normal;
    this.powder.step(this.renderer, run, this.plane.set(n.x, n.y, n.z, -n.dot(ground.point)));
    if (this.post) {
      this.post.far = this.world.viewRadius;
      this.trackMovers(this.post.movers);
      this.post.render(this.scene, this.camera, { sky: this.env.now, time: this.time, dt: run, ground });
    } else {
      this.renderer.toneMappingExposure = this.env.now.exposure;
      this.renderer.render(this.scene, this.camera);
    }
  }

  private act(action: Action): void {
    // Nothing happens to the car behind the sheet, and no sheet while the ground loads.
    if (this.map.open ? action !== 'map' && action !== 'mute' : action === 'map' && this.pendingSpawn) return;
    switch (action) {
      case 'reset': return this.recover();
      case 'camera': return this.chase.next();
      case 'debug': return this.debug.toggle();
      case 'help': return this.hud.toggleHelp();
      case 'up': return this.vehicle.drivetrain.shift(1);
      case 'down': return this.vehicle.drivetrain.shift(-1);
      case 'auto': {
        const d = this.vehicle.drivetrain;
        d.manual = !d.manual;
        return this.hud.say(d.manual ? 'You shift: Q and E' : 'Automatic gears');
      }
      case 'time': return this.hud.say(this.env.next());
      case 'horn':
        this.town.horn = 0.8;
        return this.sound.horn();
      case 'wipers': {
        const s = this.view.screen;
        s.mode = (s.mode + 1) % WIPE_MODES.length;
        return this.hud.say(WIPE_MODES[s.mode]);
      }
      case 'mute': return this.hud.say(this.sound.toggle() ? 'Sound on' : 'Sound off');
      case 'lights':
        this.view.lights = !(this.view.lights ?? true);
        return this.hud.say(this.view.lights ? 'Lights on' : 'Lights off');
      case 'pause':
        if (this.pendingSpawn) return;
        this.loop.paused = !this.loop.paused;
        return this.hud.say(this.loop.paused ? 'Paused' : 'Go');
      case 'map':
        this.map.toggle();
        if (this.map.open) this.loop.paused = true;
        return;
      case 'minimap': return this.map.toggleSmall();
      case 'spawn':
        this.spawn = (this.spawn + 1) % SPAWNS.length;
        return this.goTo(SPAWNS[this.spawn]);
    }
  }

  /** A heading that is not a number means: along the street, on the right side. */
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
      if (Number.isNaN(wait.heading)) {
        // Picked on the map: take the nearest lane.
        this.world.streets.refresh(this.world.unloaded);
        Object.assign(wait, this.world.streets.nearest(wait.x, wait.z) ?? { heading: 0 });
      }
      v.place(wait.x, Number.isNaN(wait.y) ? this.world.height(wait.x, wait.z) : wait.y, wait.z, wait.heading);
      this.chase.snap();
      this.view.clean();
      this.vapour.clear();
      this.falls.clear();
      this.town.reset();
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
