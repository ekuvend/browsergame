#!/usr/bin/env node
/** Looks at one part of town the way a player would, and writes evidence.
 *  Usage: node tools/bench/inspect.mjs <url> <out dir> <cx0,cz0,cx1,cz1> [spots] [seed]
 *     or: node tools/bench/inspect.mjs <url> <out dir> at <x,z,heading> [x,z,heading ...]
 *  Per spot: NAME-drive.png (after 4 s of driving), NAME-air.png (from above),
 *  and one JSON line with what physics saw. */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const [url, out, area, ...rest] = process.argv.slice(2);
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
page.on('pageerror', (e) => console.log(JSON.stringify({ pageError: String(e) })));
await page.goto(url);
const settled = () => page.waitForFunction(
  () => window.game?.world && !window.game.loop.paused && window.game.world.stats.pending === 0, null, { timeout: 90000 });
await settled();
await page.evaluate(() => {
  const g = window.game;
  g.hud.toggleHelp();
  g.governor.frame = () => {}; // a software renderer must not lower the detail
  g.input = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  g.device = { read: (o) => Object.assign(o, g.input) };
  g.log = { impact: 0, respawns: 0, air: 0, steps: 0 };
  g.events.on('impact', ({ speed }) => (g.log.impact = Math.max(g.log.impact, speed)));
  const recover = g.recover.bind(g);
  g.recover = () => { g.log.respawns++; recover(); };
  const after = g.vehicle.afterStep.bind(g.vehicle);
  g.vehicle.afterStep = () => { after(); g.log.steps++; if (g.vehicle.grounded < 2) g.log.air++; };
  g.chaseUpdate = g.chase.update.bind(g.chase);
});

let spots;
if (area === 'at') {
  spots = rest.map((s) => s.split(',').map(Number));
} else {
  const [cx0, cz0, cx1, cz1] = area.split(',').map(Number);
  const count = Number(rest[0] ?? 8);
  let seed = Number(rest[1] ?? 1) * 7919 + 13;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  spots = [];
  for (let i = 0; i < count; i++) {
    const cx = cx0 + Math.floor(rnd() * (cx1 - cx0 + 1)), cz = cz0 + Math.floor(rnd() * (cz1 - cz0 + 1));
    await page.evaluate(([x, z]) => window.game.goTo({ name: '', x, z, heading: 0 }), [cx * 256 + 128, cz * 256 + 128]);
    await page.waitForTimeout(200);
    try { await settled(); } catch { continue; }
    const spot = await page.evaluate(([cx, cz, r]) => {
      const c = window.game.world.live.get(`${cx},${cz}`);
      if (!c) return null;
      const { xy, start, name, width } = c.data.ways, all = [];
      for (let w = 0; w < name.length; w++)
        for (let i = start[w] + 1; i < start[w + 1]; i++) {
          const dx = xy[i * 2] - xy[i * 2 - 2], dz = xy[i * 2 + 1] - xy[i * 2 - 1];
          if (Math.hypot(dx, dz) > 12 && width[w] > 3.4)
            all.push([cx * 256 + xy[i * 2 - 2] + dx * 0.3, cz * 256 + xy[i * 2 - 1] + dz * 0.3, (Math.atan2(dx, -dz) * 180) / Math.PI]);
        }
      return all.length ? all[Math.floor(r * all.length)] : null;
    }, [cx, cz, rnd()]);
    if (spot) spots.push(spot);
  }
}

for (const [i, [x, z, heading]] of spots.entries()) {
  const name = `s${i}_${Math.round(x)}_${Math.round(z)}`;
  await page.evaluate(([x, z, heading]) => {
    const g = window.game;
    g.chase.update = g.chaseUpdate;
    g.input = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    g.goTo({ name: '', x, z, heading });
  }, [x, z, heading]);
  await page.waitForTimeout(200);
  await settled();
  const report = await page.evaluate(async () => {
    const g = window.game, v = g.vehicle;
    // Step the simulation directly: same result however slow the renderer is.
    const run = (sec, input) => { Object.assign(g.input, input); for (let t = 0; t < sec * 120; t++) { g.device.read(v.controls); v.beforeStep(1 / 120); g.physics.step(); v.afterStep(); } };
    run(1, {});
    Object.assign(g.log, { impact: 0, respawns: 0, air: 0, steps: 0 });
    const a = v.position.clone(), y0 = g.world.height(a.x, a.z);
    run(4, { throttle: 0.7 });
    const p = v.position;
    const up = 1 - 2 * (v.rotation.x ** 2 + v.rotation.z ** 2);
    return {
      street: g.world.streetAt(a.x, a.z), startAboveTerrain: +(a.y - y0 - v.spec.comHeight).toFixed(2),
      moved: +Math.hypot(p.x - a.x, p.z - a.z).toFixed(1), speedKmh: +(v.speed * 3.6).toFixed(0),
      climbed: +(p.y - a.y).toFixed(2), upright: +up.toFixed(2), maxImpact: +g.log.impact.toFixed(1),
      airShare: +(g.log.air / g.log.steps).toFixed(2), surfaces: v.wheels.map((w) => (w.grounded ? w.surface.name : 'air')).join('|'),
    };
  });
  await page.evaluate(() => { const g = window.game; Object.assign(g.input, { throttle: 0, brake: 0 }); g.chase.snap(); });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}/${name}-drive.png` });
  await page.evaluate(() => {
    const g = window.game;
    g.chase.update = () => {
      const q = g.vehicle.position, h = g.vehicle.heading;
      g.camera.position.set(q.x - Math.sin(h) * 55, q.y + 48, q.z + Math.cos(h) * 55);
      g.camera.lookAt(q.x, q.y, q.z);
    };
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/${name}-air.png` });
  console.log(JSON.stringify({ spot: name, x: Math.round(x), z: Math.round(z), heading: Math.round(heading), ...report }));
}
await browser.close();
