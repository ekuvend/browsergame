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
| `src/render` | light, sky, snowfall, materials, quality governor, and what can be seen (`Sight`, `Horizon`, `Crowd`) |
| `src/audio` | engine synth in a worklet, tyre, wind and impact sound |
| `src/traffic` | lane graph, drivers, people, their bodies and pictures; `Town.ts` ties them to the game |
| `src/foliage` | grown trees and shrubs, far pictures of them, grass |
| `src/fx` | tyre tracks, GPU powder, snow lumps, vapour |
| `src/assets` | shared prop meshes |
| `src/config` | quality levels, surfaces, start places |
| `tools/map` | geodata to chunks |
| `tools/car` | car models made by script |
| `tools/textures` | packs photo surfaces and skies |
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

**A second texture holds relief.** Next to the mask, each chunk has a 512² texture:
bank size, kerb height, lane distance, sidewalk distance. Near the car, fine
16 m tiles are moved up by it in the vertex shader. `SurfaceSampler.shape` reads
the same numbers for physics. The bank profile lives in `relief.ts`, once in TS and once in GLSL.

**Snow gives way in a height field.** `SnowField` is a wrapping texture with 0.125 m
cells around the car. Tyres and the car body press it and pile snow at the sides.
`vehicle/snow.ts` turns depth into lift and drag, with a braking cap, so a bank is
never a rigid wall. Ruts are lost once the car is far away.

**Paint is geometry.** The pipeline ships lines, crossings, stop lines and arrows.
`marks.ts` makes thin meshes; the shader wears them and hides them under snow.

**Signals are placed by the pipeline** (`twb/street.py`): at the kerb of the approach,
turned to the lane, two phases per junction.

**Tunnels are open cuts.** A height field has no holes. Roads above get decks.

**Own tyre model, Rapier for the rest.** Rapier's vehicle controller descends
from Bullet's and has no slip curve. Here each wheel is a ray with a combined-slip tyre: power and
side grip share one budget. Wheel spin is integrated semi-implicitly at 120 Hz.
Assists for on/off keys (`selfAlign`, `spinAssist`, `yawAssist`) are per-car numbers.

**WebGL2 renderer.** See RESEARCH. GLSL lives only in `render/materials`, `Environment`,
`fx` and the contact shadow, which is the list to port for WebGPU.

**No floating origin.** 32-bit floats give about 1 mm at 15 km. All of Tallinn fits.

**Cars are made by script.** `tools/car/e36.py` carves the E36 as a solid from its outlines,
cuts panel gaps, glass and lamps, then bakes shade per vertex into `public/cars/e36.glb`.
Materials get their look in `CarModel.ts` by name, so another GLB with the same
part names drops in. `fleet.py` makes five plain bodies in two levels of detail.

**Drivetrain is a chain.** Engine with its own inertia, clutch that slips, gearbox, differential,
wheels (`Drivetrain.ts`). Numbers are in `specs/e36.ts`.

**Sound follows the engine, not a sample.** `EngineSynth` fires six cylinders in order from
rpm and load. Nothing to license, and every rpm sounds different.

**Light in two ways.** Medium and high render to an HDR target; `PostPipeline` adds occlusion,
reflections, marched mist, motion blur, bloom, edge smoothing, colour grade and tone mapping. The target's alpha says how wet a pixel is.
Low draws straight to the screen, so its materials must not write alpha.
Street lamps are one light texture around the car and headlights are maths in the
shader (`NightLights.ts`), so thousands of lamps cost no light sources.

**Shadows are two maps.** `SunShadows` keeps a sharp one near the car and a wide one that is redrawn
every few frames. Blockers at three heights set how soft an edge is. It replaces the light loop in
three.js's shader chunks, so an update of three.js must be checked there; it throws if the loop changed.

**Motion blur knows who moved.** The camera's move comes from depth; each moving thing draws its box
into a flow picture. The smear then follows the longest move nearby.

**Two kinds of mirror.** Rays through the picture find what is on screen; a flat mirrored picture of the
scene fills in the rest on wet road and ice. Only where alpha says the ground shines.

**Photo surfaces are one texture array.** `surf()` reads slope, brightness and height of a material.
Colours stay with the map data; photos only give relief and grain.

**Plants are grown, then photographed.** `foliage/grow.ts` makes branches; the game bakes far pictures
at start. Near plants are meshes, far ones crossed cards, in a few instanced draws.

**Powder lives on the GPU.** `fx/Powder.ts` keeps place and speed in two float textures and steps them in a
shader. The car body, its wake and the ground plane act on each grain.

**Traffic runs on the map's own ways.** `lanes.ts` (worker) ships ways and pavements with each
chunk; `LaneGraph` joins them as chunks come and go. A `Route` is a smooth line through the
next lanes and carries its lights and crossings. `Traffic` is plain maths without physics or
Three.js, so tests run it for minutes in seconds. Only the ten nearest cars own a
Rapier body; a hard hit hands the car over to physics.

**People are the same idea.** `People` decides, `PeopleView` draws. Bones are worked out in the
vertex shader from the place of each point on the body, so any figure that stands with
spread arms can walk, and a crowd is a few instanced draws.

**One picture for three mirrors.** `RearView` draws the street behind once, wide. Each mirror
finds its part by true reflection from the driver's eye. The own flank and the frame of the
rear window are maths. Quality sets size and how often it is redrawn.

**Snow on the car is state, not a texture.** `Wear` holds amounts per wheel and panel;
`Windscreen` is a grid of 128 x 64 cells that flakes, slush, lumps and the wiper blades change.

**Houses say what they are made of.** `tools/map/twb/looks.py` writes nine bytes per house;
`looks.ts` (worker) turns them into a colour and a style, and `structure.ts` draws all styles in
one shader. Style and floor count share one byte per vertex. Rooms behind lit panes are a ray
into a box, worked out per pixel, no geometry.

**Vapour is written once.** A puff gets its place, speed and size at birth; the shader
moves it by its age (`fx/Vapour.ts`). Chimney smoke needs no script time at all.

**Things added by rule.** `room.ts` answers "is there space here?" from the finished ground.
Tram masts, furniture and parked cars ask it, in that order. They are dealt from a hash of the
place, so they are the same on each visit.

### Draw only what can be seen

- The world loads where the camera looks: full reach ahead, less to the sides and behind. Chunks that fall out of
  reach wait ready-made on a shelf, so a turn back costs no work.
- `Sight` holds the view cone of a frame. Chunks, tree cells, cars and people ask it before they are drawn.
  Sun shadows ask a second question: does the shadow fall into view.
- `Horizon` keeps the height of houses and hills around the camera; what lies below that line is left out.
  Cars and people never count as cover.
- `Crowd` packs the visible copies of an instanced mesh to the front. Far shadow maps get a light stand-in.
- It costs 1 to 2 ms of script a frame and saves 30 to 70 % of triangles. Pictures with and without it are the same (tests/sight.test.ts, pixel check).

### Whole town

- A region is a municipality outline; chunks exist only where the town is. The manifest lists them, and one that is
  not listed is the end of the world: the car goes back to its last good place.
- Terrain is worked on in pieces, so memory does not grow with the town.
- The map sheet (`overview.json`, `ui/TownMap.ts`) is drawn on a 2D canvas, apart from the 3D world. A click finds the
  nearest street; when the ground there is loaded, `LaneGraph.nearest` puts the car in the right lane.

### Buses

A bus is a driver like the others with a longer wheelbase. It keeps to main streets and the nearside lane, and calls at
`bus_stop` signs on its right. Every driver carries its own size, so trucks only need a body.

### Right of way without locks

A driver books a crossing before it drives in, and nobody books one that conflicts. Big junctions are many small ones in a
row, so four rules keep them from locking (`Traffic.decide`, `free`, `untangle`; `tests/jams.test.ts`):

- Bookings are given back by who stands behind somebody, or waits for an earlier crossing.
- The booking of a driver who stands in the queue behind me does not stop me.
- Who has waited 18 s is let in by all who can still brake and are not in the junction yet.
- A ring of drivers nose to tail is found once a second. The one with the shortest queue behind it rolls back.

Ways of buses are compared with all their body sweeps over (`swept`). `forBus` keeps them out of streets where two cannot pass.

### Changing lanes

A route is a fixed line, so a driver who moves over gets a new route in the other lane. `swap` holds how far the car still
is from it; it runs out over 20 m or more. Others see both places until it is done. Turn arrows come from the chunk
(`arrows` in `lanes.ts`), hang on the lane they are painted in, and bind at the next junction with a choice.

### Trains

`tools/map/twb/trains.py` finds the way of each line over the real switches (Dijkstra, dearer on the left of two tracks),
works out speeds from bends, halts, motors and brakes, and writes where the nose is at each second. It then searches waits
and starting times until no two trains use a track at once. `Trains.ts` only looks things up by the clock, so a level
crossing knows its train long before. A train never brakes for anybody, as in life.

- Halts, tracks and switches are from the map. Speeds, times and the platform in the main station are ours. The line to
  Liiva is single track and has a train each way every 30 minutes, the others every 10.
- Freight (`MUUGA`, `WAGONS`) passes through without a halt, slow to start and to stop. It gets the first start at which it
  meets nobody of the finished passenger timetable. Every 30 minutes each way. Which wagons come is drawn by the number of the run.
- Nobody drives onto the rails without room behind them. `Traffic.queueEnd` adds up everybody between us and those who
  stand, as if all had moved up. A gate counts only on its own carriageway.
- A crossing is where a street meets such a track on the level. Its depth is where a strip as wide as a train lies
  over the road, so a slant or a bend makes it deeper.
- `tests/trains.test.ts` runs half an hour of all trains and ten minutes of traffic at each street crossing: no touch.

### Platforms

`tools/map/twb/platforms.py` takes the railway platforms of the map, an outline or only a middle line, and puts the edge
beside the track at 1.68 m from its middle, farther where a car cuts the corner of a bend. The top is 0.55 m above the
rails, with ramps at both ends. Chunks carry the finished triangles (`plat_*`), the walls (`rim_*`), furniture (`post_*`)
and a line to walk on (`stroll_*`); `map/build/platforms.ts` draws them and makes them solid. Name boards are in
`world/trains.json`.

- The height grid knows nothing of platforms. `World.platform(x, z)` gives the top; feet, sight lines and the surface
  under a wheel ask it first. A triangle belongs to one chunk and may reach 12 m into the next.
- Walks on platforms are marked. Nobody leaves one but at its ends, and few people stroll there; most wait.
- Routes pay 1.5 km extra for passing a halt on a track without its platform. Where that is not enough the train does not call.
- Ramps, lamps every 26 m, benches, the yellow line and the look of the boards are ours. The height is that of Estonian
  low-floor platforms, one value for all.

### Cabin

`tools/car/cabin.py` models dash, tunnel, seats, doors, pedals and wheel of the E36 after photos. It is one cabin for both
views: from the seat with our own shell around it, from outside within the downloaded body, whose own interior is hidden.

- `Frame` is a face in space: the centre stack turned 9 degrees to the driver, the dials, the light switch. Parts are drawn
  flat and put there. `dials` and `facia` are empty nodes with a size; `Gauges.ts` and `Facia.ts` paint them on a canvas.
- Shade is baked per corner, so long edges are split first, and what touches is joined to one skin: a corner buried in
  another part would come out black.
- The screen-space shade fades out nearer than 2.4 m. Its steps are made for streets and drew stripes on the seats.

### Trams

`tools/map/twb/trams.py` turns the tracks of the map into `world/trams.json`: directed runs from switch to switch, with
stops. OSM draws tram tracks in the direction of travel, so no run is guessed; the largest part where every run leads back
to every other is kept. `Trams.ts` moves three stiff parts on bogies along them, `RailBodies.ts` makes the nearest two solid.

- Every pair of trams settles once who goes first where their tracks meet, and keeps to it. Two that each decide alone
  end up both waiting or both going.
- A tram claims the track it will reach in the next seconds. Cars stop before a claim they would cross; cars in a lane that
  only runs beside the track lean away instead.
- `tests/trams.test.ts` runs six minutes of town from several seeds and allows no touch at all. Try new seeds after a change.

### Walls in a height field

A grid of 4 m turns a wall into a slope. `tools/map/twb/cliffs.py` finds walls in the 1 m ground model (nearly all of the
height lies within two cells, and the ground stays high behind) and cuts them into the grid:

- `height` is the upper surface, `low_at`/`low_z` lowers the corners behind a wall to its foot. The lowered grid is what
  is drawn and driven on.
- `cap` closes the top with the upper surface, clipped along the wall. `face` is the wall, `shut` the side of a wall's end.
- `Ledge` (`src/map/build/ledges.ts`) tells the height at a point; `World.height` asks it. `gridHeight` does not know walls.
- No walls through houses, streets or along water, and none where two would share a cell.

Small closed pits are covered before walls are looked for (`dem.ground_sheet`), but never near a street or water.

### Zebras

`lanes.ts` ships each zebra; `joinZebras` joins those cut by a chunk border. `gatesOf` turns them into ways over the whole
street, from kerb to kerb: a street with an island has a zebra on each part (`Crosswalk.parts`). Each end is tied to a
pavement with no other road between, or people would walk over a side street unseen. `People` takes such a way when one is
near; drivers stop for the parts in use (`Traffic.letPass`) unless lights rule there. Run `tests/zebras.test.ts` with new
seeds after a change.

### Snow on the car, drops on the glass

`snowCover.ts` (`CarTop`) looks straight down on the loaded model in cells of 2.5 cm: how high the car is, where snow may
lie, how far the rim is. `RoofSnow` keeps a fresh and a crusted layer in those cells. Snowfall adds, wind takes the loose
part, heat from the cabin wets the sheet from below. `VehicleView.weather` gives it the acceleration the car feels; past
what the sheet can hold it splits into plates, which slide over the same height field, leave the car, fall and burst.

`Drops` is the windscreen from the seat: each flake that lands melts into a drop with a shape of its own. Drops join, run
with gravity or the wind, leave beads, and bend the last finished picture (`PostPipeline.last`). Wipers take them.
`wetGlass.ts` does the side and rear windows by formula only, as nobody looks at single drops there.

### Snow from house roofs

`build/eaves.ts` finds the lower edge of each sloped roof in the finished house mesh, so every kind of roof counts.
`RoofFalls` picks one on the near side of a house every 16 to 38 s, or the nearest when the car hits something hard.
Lumps slide down, tumble, and end in the movable snow (`SnowField.land`) or on the car (`RoofSnow.catch`).

### Stops, dogs and bags

`People` fills a stop once when it comes near, lets those who wait walk to an open door (`Town.doors`), and lets others
out. Stops on islands and squares belong to the nearest pavement. `Dogs` follows owners; `tools/folk/dog.py` makes the model and
writes into its vertex colours what moves. Bags hang where the shader swings the hand.

### Who may enter a junction

A driver books its way through a junction (`Traffic.booked`) and two ways that touch are never booked at once.
Three rules keep that from locking up: no booking behind a red light, none when the far side is full, and a driver
stuck before the junction gives its booking back. After 16 s of waiting a driver goes anyway, so a jam always ends.

Carriageways come from single map lines with a width. Two lines of a divided road may be closer together than they are
wide; `separate()` in `LaneGraph.ts` then shares the gap between them by width.

## Performance rules

- Heavy work goes in the worker; the main thread attaches one chunk per frame.
- Colliders exist only within 110 m of the car.
- Trees and lamps are instanced. Near the car, 40 pooled cylinders give them collision.
- Parked cars: three batches per body type (full, light with shadow, light), 24 pooled boxes for collision.
- Traffic and people: counts in `config/quality.ts` (`life`), full detail only near the camera.
- Fine ground tiles exist only near the car; `config/quality.ts` sets their reach.
- `QualityGovernor` walks a ladder: resolution, mirrors, motion blur, mist, and view distance last.
- Six or fewer draw calls per chunk plus props. Measure with `?bench` on a real GPU (`debug/Bench.ts`), or `npm run bench`.

## Add things

- **Car:** copy `src/vehicle/specs/e36.ts`. RWD, FWD and AWD are one number.
- **Region:** add `tools/map/regions/<id>.json`, run `build.py <id>`. It may name a municipality.
  One region is in the game at a time.
- **Input device:** implement `InputDevice` (see `input/Gamepad.ts`), add it to `AnyDevice`.
