# Tallinn Winter Beater

Open-world winter driving in the browser, on a map of the real Tallinn.
Streets, houses, trees, street lamps and bridges come from open geodata.

**State:** early MVP. One region (city centre, 6.7 × 5.4 km), one car.

![Before and after](docs/before-after.jpg)
![Car in a snowbank](docs/snowbank.jpg)

## Run

Needs Node 22 or newer. The built map is in the repo, so no Python is needed.

```bash
npm install
npm run dev
```

Open http://localhost:5173. Add `?q=low`, `?q=medium` or `?q=high` for quality.

| Key | |
|---|---|
| W A S D / arrows | drive (S = brake, then reverse) |
| Space | handbrake |
| R | back to the last good spot |
| T | next start place |
| C / P / F3 / H | camera / pause / numbers / help |

Keys are read by position, so any keyboard layout works.

## Other commands

```bash
npm test          # map data, every street, car physics, start places
npm run build     # static site in dist/, works in any folder on any host
npm run bench     # drives in headless Chromium, prints numbers (needs a running `npm run preview`)
```

Rebuild the map (Python 3.11+, downloads about 40 MB once):

```bash
pip install -r tools/map/requirements.txt
python tools/map/build.py kesklinn
```

The geoportal may refuse the script. Then it prints the link to fetch by hand.
Details: [tools/map/README.md](tools/map/README.md).

## Docs

[ARCHITECTURE](ARCHITECTURE.md) · [RESEARCH](RESEARCH.md) · [ROADMAP](ROADMAP.md) · [TODO](TODO.md) · [CHANGELOG](CHANGELOG.md)

## Data credit

Map data © OpenStreetMap contributors, Overture Maps Foundation (ODbL).
Elevation, 3D buildings, road widths and markings (topographic data, orthophoto) 2026: Republic of Estonia Land and Spatial Development Board. Details: [public/world/LICENSE.md](public/world/LICENSE.md).
The credit line on screen is a licence duty. Keep it.
