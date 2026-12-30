// Pictures of a built car: node view.mjs out.png [id] [view ...]   Needs `npm run dev` or preview at PORT (default 4173).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [out, id = 'e36', ...views] = process.argv.slice(2);
const V = { front: [-3.4, 1.5, -4.2, 0, .6, -.2], rear: [3.4, 1.6, 4.4, 0, .6, .2], side: [-6, 1.0, 0, 0, .65, 0], nose: [0, .9, -4.6, 0, .65, 0], tail: [0, 1, 4.6, 0, .65, 0], top: [-2.5, 5, .5, 0, .6, 0], in: [-.36, 1.16, .35, -.3, .95, -2], wheel: [-1.9, .5, -1.7, -.7, .35, -1.35], lamp: [-1.0, .75, -2.9, -.4, .6, -2], tl: [1.2, .95, 3.2, .5, .75, 2.2] };
const port = process.env.PORT ?? 4173;
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const list = views.length ? views : ['front', 'rear', 'side', 'nose', 'tail', 'top'];
const p = await b.newPage({ viewport: { width: 1600, height: 600 * Math.ceil(list.length / 2) } });
p.on('pageerror', (e) => console.log(String(e)));
p.on('console', (m) => m.type() === 'error' && console.log(m.text()));
await p.goto(`http://localhost:${port}/tools/car/view.html`);
await p.evaluate(([i, l]) => window.show(i, l), [id, list.map((v) => V[v])]);
await p.screenshot({ path: out });
await b.close();
