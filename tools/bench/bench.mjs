#!/usr/bin/env node
/** Drives a set route in headless Chromium and prints real numbers.
 *  Usage: node tools/bench/bench.mjs [url] [seconds] [screenshot dir]
 *  First part drives the car. Second part drags it across town at 40 m/s to
 *  measure chunk streaming.
 *  Needs a running server (npm run preview) and Playwright on the machine. */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [url = 'http://localhost:4173/?q=medium', seconds = '20', shots] = process.argv.slice(2);

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text().slice(0, 400)));
page.on('pageerror', (e) => errors.push(String(e)));
const t0 = Date.now();
await page.goto(url);
await page.waitForFunction(() => window.game?.world && window.game.loop && !window.game.loop.paused, null, { timeout: 60000 });
const ready = Date.now() - t0;
await page.waitForFunction(() => window.game.world.stats.pending === 0, null, { timeout: 90000 });
const full = Date.now() - t0;
const shot = async (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
await shot('start');

const result = await page.evaluate(async (secs) => {
  const g = window.game, frames = [], cpu = [], phys = [], calls = [], tris = [];
  // Drive without a person: hold the gas, wander, keep physics honest.
  g.device = { read: (o) => Object.assign(o, { throttle: 0.8, brake: 0, steer: Math.sin(performance.now() / 1700) * 0.5, handbrake: false }) };
  const end = performance.now() + secs * 1000;
  let last = performance.now();
  await new Promise((done) => {
    const tick = (now) => {
      frames.push(now - last); last = now;
      cpu.push(g.loop.cpuMs); phys.push(g.loop.physicsMs);
      calls.push(g.renderer.info.render.calls); tris.push(g.renderer.info.render.triangles);
      now < end ? requestAnimationFrame(tick) : done();
    };
    requestAnimationFrame(tick);
  });
  // Streaming: real time, so slow frames do not make the trip slower.
  const stream = [], from = performance.now();
  let missing = 0;
  await new Promise((done) => {
    const tick = (now) => {
      const x = -1900 + ((now - from) / 1000) * 40;
      g.vehicle.body.setTranslation({ x, y: 60, z: 640 }, true);
      g.vehicle.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      stream.push(g.loop.cpuMs);
      if (now - from > 2000 && !g.world.isSolid(x, 640)) missing++;
      now - from < secs * 1000 ? requestAnimationFrame(tick) : done();
    };
    requestAnimationFrame(tick);
  });
  const q = (a, p) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * p)];
  const gl = g.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '?', frames: frames.length,
    frameMs: [q(frames, 0.5), q(frames, 0.99)], cpuMs: [q(cpu, 0.5), q(cpu, 0.99)], physicsMs: [q(phys, 0.5), q(phys, 0.99)],
    streamCpuMs: [q(stream, 0.5), q(stream, 0.99), q(stream, 1)], framesWithoutGround: missing,
    calls: [q(calls, 0.5), q(calls, 1)], trisK: [q(tris, 0.5) / 1e3, q(tris, 1) / 1e3],
    chunkBuildMs: [q(g.world.loader.buildMs, 0.5), q(g.world.loader.buildMs, 1)], live: g.world.stats.live,
    heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1e6 : null,
    end: g.vehicle.position.toArray().map((v) => +v.toFixed(1)), speedKmh: g.vehicle.speed * 3.6,
  };
}, Number(seconds));
await shot('end');
console.log(JSON.stringify({ readyMs: ready, fullMs: full, ...result, errors }, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v), 1));
await browser.close();
