# Tallinn Winter Beater

Open-world winter driving in the browser, on a map of the real Tallinn.
Streets, houses, trees, street lamps and bridges come from open geodata.

**State:** early MVP. One region (city centre, 6.7 × 5.4 km), one drivable car (an E36 saloon), 3,400 parked ones, moving traffic and people on foot.

![Traffic, snow on the windscreen, mirrors, a slide](docs/living-city.jpg)
![E36 by day, at dusk, at night and from the driver's seat](docs/winter-beater.jpg)
![Before and after](docs/before-after-2.jpg)

Older pictures: [street scene](docs/before-after.jpg), [snowbank](docs/snowbank.jpg).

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
| E / Q | gear up / down |
| G | automatic or manual gears |
| Shift | clutch (hold; let go fast to kick the tail out) |
| L / B / M | lights / horn (people jump aside) / sound on or off |
| V | wipers: by themselves, fast, off |
| N | next time of day: afternoon, blue hour, night, snowfall, morning |
| C / P / F3 / H | camera (4 views, one from the seat) / pause / numbers / help |

Keys are read by position, so any keyboard layout works.

## Own models

Put downloaded models in `public/cars/source/`. Git ignores that folder. The game looks for:

| File | Shows as |
|---|---|
| `1999_bmw_m3_e36_coupe.glb` | your car from outside (the seat view keeps our cabin, driving stays the same) |
| `20_npc_characters_pack_-_lowpoly.glb` | the people. The browser gives them bones and a walk; 10 of the 20 fit a winter street |

Missing files are fine: the game's own car and plain figures step in. Makers and licences: [CREDITS](CREDITS.md).

## Other commands

```bash
npm test          # map data, every street, car physics, traffic, people, start places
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

Rebuild the cars (own models, cut by script, no downloads):

```bash
pip install -r tools/car/requirements.txt
python tools/car/build.py     # the E36
python tools/car/fleet.py     # parked cars
```

## Docs

[ARCHITECTURE](ARCHITECTURE.md) · [RESEARCH](RESEARCH.md) · [ROADMAP](ROADMAP.md) · [TODO](TODO.md) · [CHANGELOG](CHANGELOG.md) · [CREDITS](CREDITS.md)

## Data credit

Map data © OpenStreetMap contributors, Overture Maps Foundation (ODbL).
Elevation, 3D buildings, road widths and markings (topographic data, orthophoto) 2026: Republic of Estonia Land and Spatial Development Board. Details: [public/world/LICENSE.md](public/world/LICENSE.md).
The credit line on screen is a licence duty. Keep it.
