# Tallinn Winter Beater

Open-world winter driving, for now in the browser, on a map of the real Tallinn.
Streets, houses, trees, street lamps and bridges come from open geodata.

**State:** early MVP. All of mainland Tallinn (1,240 km of streets, 69,000 buildings), one drivable car (an E36 M3), 8,900 parked ones, moving traffic with buses and trams that people get in and out of, passenger and freight trains with platforms and level crossings, and people and dogs on foot.

![Ploughing through a snowbank on Laagna tee](docs/snow-plough.jpg)
![Slide on Vabaduse väljak, snow blown from the wheels](docs/snow-slide.jpg)
![Morning on Narva mnt](docs/morning.jpg)
![Snowfall from the driver's seat](docs/seat.jpg)
![E36 cabin](docs/cabin.jpg)
![Blue hour in Kalasadama](docs/blue-hour.jpg)
![Night on Lossi plats](docs/night.jpg)
![Bus at a stop in Mustamäe](docs/bus-stop.jpg)
![Getting into the tram at Vabaduse väljak](docs/tram.jpg)
![Walls of the Laagna tee canal](docs/laagna-wall.jpg)
![Snow on the M3](docs/m3-snow.jpg)
![Hard braking: the snow slides over the windscreen](docs/roof-snow.jpg)
![Flakes melt to drops on the glass](docs/drops.jpg)
![Train at a level crossing](docs/train.jpg)
![Platform at Lilleküla, blue hour](docs/platform.jpg)
![Freight for Muuga on Viljandi mnt](docs/freight.jpg)
![A car shows where it turns](docs/turn-signal.jpg)
![Footbridge over Laagna tee, Lasnamäe](docs/footbridge.jpg)
![Sõpruse puiestee, blue hour](docs/mustamae.jpg)
![Town map](docs/town-map.jpg)

Taken in the game on `?q=high`, not retouched. The M3 and the people are downloaded models, see [CREDITS](CREDITS.md).
More: [lake](docs/lake.jpg). Older: [living city](docs/living-city.jpg), [own E36 saloon](docs/winter-beater.jpg), [before and after](docs/before-after-2.jpg), [street scene](docs/before-after.jpg), [snowbank](docs/snowbank.jpg).

## Run

Needs Node 22 or newer. The built map is in the repo, so no Python is needed.

```bash
npm install
npm run dev
```

Open http://localhost:5173. Add `?q=low`, `?q=medium` (the default) or `?q=high` for quality.

Add `?bench` and the game visits every start place by day and night, then shows a table with fps and GPU time. F3 shows the same numbers live. A slow machine first loses sharpness, mirrors, motion blur and mist, by itself.

| Key | |
|---|---|
| W A S D / arrows | drive (S = brake, then reverse) |
| Space | handbrake |
| Tab | town map: click any street to go there |
| U | small map on or off |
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
A gamepad works too: left stick steers, triggers are the pedals. Press a button and the game lists the rest.

## Downloaded models

They are in `public/cars/source/`, under their makers' licences. The game looks for:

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
python tools/map/build.py tallinn
```

The geoportal may refuse the script. Then it prints the link to fetch by hand.
Details: [tools/map/README.md](tools/map/README.md).

Rebuild the cars (own models, cut by script, no downloads):

```bash
pip install -r tools/car/requirements.txt
python tools/car/build.py     # the E36
python tools/car/fleet.py     # other cars, the bus, the tram and the train
```

## Docs

[ARCHITECTURE](ARCHITECTURE.md) · [RESEARCH](RESEARCH.md) · [ROADMAP](ROADMAP.md) · [TODO](TODO.md) · [CHANGELOG](CHANGELOG.md) · [CREDITS](CREDITS.md)

## Data credit

Map data © OpenStreetMap contributors, Overture Maps Foundation (ODbL).
Elevation, 3D buildings, road widths and markings (topographic data, orthophoto) 2026: Republic of Estonia Land and Spatial Development Board. Details: [public/world/LICENSE.md](public/world/LICENSE.md).
The credit line on screen is a licence duty. Keep it.
