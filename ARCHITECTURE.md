# Architecture

```
open geodata ──> tools/map (Python, offline) ──> public/world (chunks)
                                                     │ fetch
                                        chunk.worker (build meshes, masks)
                                                     │ transfer
   input ──> Vehicle <──> Rapier <── ChunkCollider ── World ──> ChunkView ──> Three.js
```

## Folders

| Folder | Job |
|---|---|
| `src/engine` | loop, event bus, wiring (`Game.ts`) |
| `src/map` | chunk format, streaming, ground queries; `build/` runs in workers |
| `src/physics` | Rapier world, chunk colliders, pooled pole colliders |
| `src/vehicle` | car simulation, tyre, drivetrain, view; `specs/` = one file per car |
| `src/camera`, `src/input`, `src/ui`, `src/debug` | what the names say |
| `src/render` | light, sky, snowfall, materials, quality governor |
| `src/fx` | tyre tracks, snow spray |
| `src/assets` | shared prop meshes |
| `src/config` | quality levels, surfaces, start places |
| `tools/map` | geodata to chunks |
| `tools/bench` | speed measurement, visual inspection |

There is no mission folder yet. Missions should live in `src/mission`, listen
on `EventBus` (`street`, `impact`, `respawn`), and not touch other systems.

## Decisions

**World frame.** L-EST97 (EPSG:3301), the Estonian national grid. 1 unit = 1 m.
Origin next to Raekoja plats. Game x = east, y = up, z = south. All state data
uses this grid, so it drops in without warping.

**Chunks.** 256 m squares on one global grid, `x_z.bin`, gzip inside the file.
Regions only say which chunks to build, so a new region is a JSON file and a
build run. The header names its sections and readers ignore unknown ones.

**Ground is one mesh plus a distance-field mask.** Chunks ship road and lot
*polygons*. A worker turns them into a 512² texture of signed distances. Why:
one draw call for all ground, no z-fighting, junctions merge by themselves,
sharp kerbs from 0.5 m texels, and the CPU reads the same mask for grip. What
you see is what you drive on. Ice patches use one integer hash in GLSL and TS.

**Road heights are solved, not draped.** All ways form one network. A least
squares fit keeps it near the ground, limits grade change, and forces 5.6 m of
clearance where ways cross on different levels. Terrain is pressed to the result.
With lidar ground the fit trusts the data: a gap over 4 m is kept as measured.

**Houses are measured where possible.** LOD2 faces go into the chunk as rings
(`lod_*`, built in `measured.ts`). Everything else is a footprint pushed up
(`bld_*`, `buildings.ts`). Both use the same wall colours and window styles.
Colliders are upright boards at the foot of each wall only.

**Tunnels are open cuts.** A height field has no holes. Roads above get decks.

**Own tyre model, Rapier for the rest.** Rapier's vehicle controller descends
from Bullet's and has no slip curve. Here each wheel is a ray with a combined-slip tyre: power and
side grip share one budget. Wheel spin is integrated semi-implicitly at 120 Hz.
Assists for on/off keys (`selfAlign`, `spinAssist`, `yawAssist`) are per-car numbers.

**WebGL2 renderer.** See RESEARCH. GLSL lives only in `render/materials`, `Environment`,
`fx` and the contact shadow, which is the list to port for WebGPU.

**No floating origin.** 32-bit floats give about 1 mm at 15 km. All of Tallinn fits.

## Performance rules

- Heavy work goes in the worker; the main thread attaches one chunk per frame.
- Colliders exist only within 110 m of the car.
- Trees and lamps are instanced. Near the car, 40 pooled cylinders give them collision.
- `QualityGovernor` lowers resolution first, then view distance.
- Six or fewer draw calls per chunk plus props. Measure with `npm run bench`.

## Add things

- **Car:** copy `src/vehicle/specs/beater.ts`. RWD, FWD and AWD are one number.
- **Region:** add `tools/map/regions/<id>.json`, run `build.py <id>`.
  Building a second region still overwrites the manifest; merging is on the TODO list.
- **Input device:** implement `InputDevice`.
