# Research

December 2026. "Seen" = we loaded the data or read the package itself. "Reported" = from
web search summaries, the page itself not opened from here.

## Ready-made Tallinn maps

| Found | Usable? |
|---|---|
| Tallinn in Euro Truck Simulator 2 (Baltic DLC), ProMods | No. Closed, and a small stylised city |
| Pirita-Kose map for MudRunner | No. Other engine, licence unknown, small |
| 3D city models on CGTrader, RenderHub | No. Paid, not checked for accuracy or roads |
| [Tallinn city 3D model](https://www.tallinn.ee/en/tallinn-geoportal) (reported) | Maybe later, for landmarks. Terms need checking |

No drivable, open map of Tallinn was found. So we generate it.

## Geodata

| Source | Content | Licence | Status |
|---|---|---|---|
| [Overture Maps](https://docs.overturemaps.org/attribution) 2026-12-16 | OSM streets, buildings, trees, lamps, barriers | ODbL | **Used.** Seen |
| [Copernicus GLO-30](https://registry.opendata.aws/copernicus-dem/) | 30 m surface heights | Free with notice | Fallback for places outside Estonia (`"elevation": "copernicus"` in the region file) |
| Mapzen terrain tiles (AWS) | Heights | Mixed | Rejected: 57 m at Toompea, real is about 48 |
| [Land and Spatial Development Board heights](https://geoportaal.maaruum.ee/eng/spatial-data/elevation-data/download-elevation-data-p664.html) | 1 m bare-ground lidar model, EPSG:3301, 5 km sheets | [Open data licence](https://geoportaal.maaruum.ee/opendata-licence): commercial use allowed, name source and date | **Used.** Licence read |
| [Land and Spatial Development Board 3D buildings](https://geoportaal.maaruum.ee/eng/spatial-data/geo3d/download-3d-data-p837.html) | LOD2, 49 816 buildings in Tallinn, mostly flown 2020 | Same open data licence | **Used** |
| [Land and Spatial Development Board](https://geoportaal.maaruum.ee/opendata-licence) topographic database (ETAK) | Road axes with surveyed width | Same open data licence | **Used** |
| Land and Spatial Development Board orthophoto | 10 cm aerial photo, 1 km sheets | Same open data licence | **Used** to measure paint. No pixels shipped. Three sea sheets (591542 to 591544) have no photo |
| Google Maps, Earth, Street View | Photos | Terms forbid extraction | Not used, not reachable from the build machine |
| tallinn.ee map services | City data | Not checked | Not reachable from the build machine |
| OSM direct (Overpass) | `lanes`, `width`, roof tags | ODbL | Wanted: Overture drops lane counts. Host allowed, but it resets the connection from the build machine |

In the whole city box Overture holds 89 290 buildings (66 415 with height),
65 815 street and rail segments, 41 074 single trees and 23 049 street lamps.

### Known accuracy limits

- **Heights:** 1 m lidar, averaged to 2 m, drawn on a 4 m grid. Retaining walls and
  kerbs are softer than in reality. Roads sit 0.01 m (median) and 0.32 m (99th percentile)
  from the measured ground.
- **Road width:** 3 886 of 11 124 ways have a surveyed one. The rest is a default per class,
  shrunk to fit mapped sidewalks and houses.
- **Paint:** measured from above, not checked on site. Where no line was found, a rule draws it.
- **Façades:** generated from building type and size. They do not copy real ones.
- **Buildings:** 14 046 of about 18 600 in this region are measured. The rest is mostly
  canopies, sheds and houses built after the flight; they are boxes from footprints.

## Engine

| | For | Against |
|---|---|---|
| **Three.js 0.188** (MIT) | Small, full control of shaders and buffers, most examples | No built-in game layer |
| Babylon.js 9 (Apache-2.0) | Complete engine, inspector | Much of it unused here; we stream our own binary chunks anyway |

Chosen: Three.js. Our cost is in custom streaming and ground shading, where a
thin library helps more than a full engine.

**WebGL2, not WebGPU yet.** Users
[report](https://discourse.threejs.org/t/webgpurenderer-2x-slower-cpu-and-5-10x-slower-first-frame-than-webglrenderer-on-many-mesh-scenes-r183-same-on-both-backends/91904)
that Three's WebGPU renderer costs more CPU in scenes with many meshes. That is our scene. Recheck later.

## Physics

| | For | Against |
|---|---|---|
| **Rapier 0.21** (Apache-2.0) | Fast WASM, height fields, CCD, active | Its car model has no slip curve |
| cannon-es 0.20 (MIT) | Simple JS | Last release 2022 |
| Jolt (MIT) | Strong vehicle model | Larger API; own tyre still wanted for snow |

Chosen: Rapier for bodies and rays, own wheel and tyre code.

### Snow

| | For | Against |
|---|---|---|
| Soft body or particles (MPM) | Real clumps | Rapier has no soft bodies; own solver is too heavy next to a city in a browser |
| **Height field that deforms** | Cheap, same data for picture and physics | No overhangs, no loose lumps |

Chosen: height field. It now behaves like a mass: a column has loose snow, hardness and lumps; the body shoves
it forward and aside, heaps slump to their angle of rest, wheels press it. What flies is a separate GPU
particle system. Still no overhangs, and it is not a true soft-body solver.

## Similar projects

[Rhyflitzer](https://discourse.threejs.org/t/rhyflitzer-map-madness-open-world-arcade-racer-on-real-swiss-towns-three-js-buildless/96708)
(three.js, OSM + swisstopo, source on GitHub, licence not checked) and
[Roadarium](https://discourse.threejs.org/t/roadarium-drive-the-real-streets-of-119-cities-in-your-browser/95169)
show the idea works. No code was taken from either.

## E36 model

Looked for a finished, free model. The good ones are on Sketchfab. The build machine cannot reach
the site, and downloads need an account. Licences below come from credits files and search
summaries, not from the pages: check the page before use.

| Model | Licence | Note |
|---|---|---|
| [E36 M3, Martin Trafas](https://sketchfab.com/3d-models/bmw-e36-m3-762b90efd3dc413cb61c3e3c8097b8ac) | CC BY 4.0 | First choice |
| [3-Series e36 Street, Black Snow](https://sketchfab.com/3d-models/bmw-3-series-e36-street-13d0a12ecda04317b96ce1e618300412) | CC BY 4.0 | |
| [3 Series Sedan E36, Merc_TV](https://sketchfab.com/3d-models/bmw-3-series-sedan-e36-1990-1999-5219e3bee5984350a8efd38dbc2675a6) | CC BY | Right body type |
| [E36 sedan, Quore](https://sketchfab.com/3d-models/bmw-e36-sedan-0b911a44855b46d78c462e2a428d7d96) | non-commercial | Not used |

Chosen for now: own model by script. Badges are trade marks and stay off it. A CC BY model needs
the maker's name in the credits from the first public day, not at the end.

**Update.** The owner downloaded [1999 BMW M3 E36 Coupe](https://sketchfab.com/3d-models/1999-bmw-m3-e36-coupe-0300a10d893345f1bc25c3b457b139af)
(CC BY-NC-SA 4.0) and a pack of 20 figures (CC BY 4.0). Licences read from the files. Both have
hints of coming from other games, so they are stand-ins until models of clear origin turn up. The owner chose to keep them in the repo for now. See [CREDITS](CREDITS.md).

**M3 numbers.** 286 hp at 7000 rpm, 320 Nm at 3600, 1460 kg, 0-100 in 6.0 s, five gears
([auto-data.net](https://www.auto-data.net/en/bmw-m3-coupe-e36-3.0i-286hp-9879)); 210 kW
([BMW Group Classic](https://www.bmwgroup-classic.com/en/models/bmw-classics/product-description-page.ad-463-7.bmw-m3-coupe-e36-286-hp.html)).
A second search supports the 3.15 final drive of the 3.0 in several places
([supercars.net](https://supercars.net/blog/1996-bmw-m3), [e30zone](https://www.e30zone.net/forum/viewtopic.php?p=2882530)).
A 4.20 first gear (ZF S5D 310Z) turned up in one place only, and the other ratios in none, so the gearbox stays as it is. Springs, dampers and bars are own estimates.

## Winter grip

Search summaries give about 0.4 for winter tyres on packed snow
([Lund](https://lup.lub.lu.se/record/1452490)). With that value the rear-drive car
needed 5 s to reach 26 km/h: honest but dull. The game uses 0.52, and keeps the
order wet asphalt > packed snow > loose snow > ice.

## Trains and crossings

Tracks, switches and halts come from the map. Not found in any source we could open: closing times of Estonian level
crossings, which crossings have arms, and the exact size of the local trains. Those numbers in the game are ours:
lights 26 s before the train, arms from 6 s later, a train of 74 m.
Freight runs on tracks the map marks as real, from the Liiva line past Ülemiste toward Muuga. How often, how long and with
which wagons is ours.
