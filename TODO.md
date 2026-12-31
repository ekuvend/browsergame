# TODO

A task moves to Completed only after a test or a look at the running game.

## In Progress

- Nothing right now

## Planned (next)

- [ ] Lane counts and turn lanes from OSM. Overpass resets the connection from the build machine; try another extract
- [ ] Cheaper ground shader near the car, after a measurement on a real GPU
- [ ] Façades of single landmarks. Materials and colours are real where the map knows them; the windows are still made by rule
- [ ] Signals: match real phases and the 44 junction approaches without room for a pole
- [ ] Merge manifests, so several regions can be built side by side
- [ ] Next regions: Lasnamäe, Mustamäe, Kopli, Pirita
- [ ] Pedestrian bridges over streets
- [ ] Gamepad input
- [ ] Models of clear origin and free licence for car and people, before going public (see CREDITS)
- [ ] M3 sound and gearbox: the sound is the 325i's, the ratios are carried over from it and not confirmed by a source
- [ ] Better own figures for people. The fallback is plain
- [ ] Traffic: overtaking, buses and trams, lane choice by turn arrows
- [ ] People: stops, doors, dogs, bags

## Testing

- [ ] **Frame rate on a real GPU.** Never measured. Traffic and people add about 19 % to a frame in software (low 242 to 289 ms, medium 574 to 681 ms); the mirrors add 30 % (low) and 62 % (medium) to the frames that redraw them, one in three and one in two. On the software renderer a frame went from about 100 to 420 ms on low and 150 to 870 ms on medium, against the build before the street scene. That overstates pixel cost, but it is dearer. Script time per frame stays near 5 ms. Compare `?q=low`, `medium`, `high`
- [ ] Handling feel, played by a person. Tuned by simulation up to now
- [ ] Snowbank feel, played by a person
- [ ] E36 sound, heard by a person. Tests check pitch and level only
- [ ] E36 gearbox and clutch feel
- [ ] Firefox and Safari
- [ ] Traffic and people, played by a person: is it fair, is it too full
- [ ] Sound of passing cars, heard by a person. Checked only that it runs

## Completed

- [x] House walls from the map: material, colour and floor count where known (2 827 materials, 7 154 floor counts), after a similar neighbour for 6 710 more (tests, pictures)
- [x] Roof colours of 14 046 houses measured in the orthophoto; clay tiles and sheet metal show where snow slides off
- [x] Brick walls, church windows, windowless old stone (Linnahall, town wall towers), workshop windows, attic windows, rooms behind lit panes
- [x] People wait for the red light of the cars before they cross at signals (tests)
- [x] Exhaust clouds, breath of people, smoke from chimneys
- [x] M3 drives by M3 numbers: 0-100 and top speed near the published ones on summer grip (test)
- [x] Rohu underpass can be driven: 4 blocked spots to 0 (street check)
- [x] Moving traffic: lanes from the map, lights, right of way, distance, horn, crashes (tests: 5 minutes, 40 cars, no red light run; ramming check)
- [x] People on foot: pavements, crossings, jump aside, fall and get up (tests, hit check)
- [x] Parked cars slide when hit
- [x] Mirrors: left, right and inside show the street behind, on all quality levels
- [x] Snow on tyres, tail and flanks; flakes, slush and lumps on the windscreen; wipers
- [x] Snow lumps and dust, lit by lamps and headlights; brake light on the snow
- [x] Player's own car and figure models from `public/cars/source/`

- [x] E36 saloon: own model with cockpit, gauges, lamps; spec, gearbox and clutch (tests)
- [x] Straight-six sound, made live in the browser (level and pitch tested)
- [x] Five times of day, headlights, street lamps, lit windows
- [x] Ambient occlusion, wet-road reflections, bloom, fog (medium and high)
- [x] 3,400 parked cars on real aisles and side streets, solid to the touch (tests, ramming check)
- [x] Tram wires and masts, shelters, benches, bins, spruces, chimneys, eaves, icicles, drainpipes, balconies
- [x] Windows and doors stand above the ground on slopes (33 957 wall corners checked; 21 are off)
- [x] Traffic signals at the kerb, facing their lane, none on the carriageway
- [x] Road widths from the national topographic database where it has them (3 886 of 11 124 ways)
- [x] Road paint: lines measured in the 10 cm orthophoto on 1 103 of 3 559 ways, the rest by rule; crossings, stop lines, arrows
- [x] Raised kerbs and sidewalks with dropped kerbs, shared by picture and physics
- [x] Deep snowbanks: drive in, get slowed, leave a rut, get stuck
- [x] No snow through bridge decks (test)
- [x] Measured LOD2 houses, with passages cut through
- [x] 1 m lidar ground from the Land and Spatial Development Board
- [x] Visual inspection of about 100 spots in six city sectors, findings checked and fixed
- [x] Research: maps, data, licences, engines, physics
- [x] Map pipeline and first region (495 chunks, 9.1 MB with measured houses)
- [x] Chunk streaming in workers; no missing ground at 144 km/h
- [x] Ground, buildings, roofs, walls, trees, lamps, bridges
- [x] Car: suspension, tyres, automatic gearbox, handbrake, reverse
- [x] Keyboard, chase camera (3 views), speedometer, street names
- [x] Collisions with buildings, walls, fences, trees, lamps
- [x] Respawn at the last good place; seven start places
- [x] Automatic check of 331 km of streets

## Known Issues

- E36 body is cut by script from measured outlines. It is close, not a scan. No badges, on purpose
- Wall materials after a neighbour are guesses: 6 710 houses. Two in three houses have no mapped floor count
- Rooms behind windows show on medium and high only
- Two traffic cars may touch now and then, about one pair in 5 minutes with 40 cars
- Traffic follows lane counts by rule, so some junctions have fewer lanes than real
- People may cross anywhere up to 19 m wide, not only at zebras
- Dust over a wet road shows faint stripes from the reflection pass
- The seat view keeps the saloon cabin, also with the M3 coupe outside
- Snow on the glass is drawn only from the seat
- Which car stands where, shelters, benches, chimneys, balconies and masts are placed by rule, not surveyed
- Ground is drawn on a 4 m grid: retaining walls and steep cuts are softer than real
- Two thirds of road widths are class defaults
- About two thirds of streets have lane lines by rule, not measured. Photos show no paint under shade, cars and road works
- 21 wall corners still have ground above the stated level (worst 4 m)
- Signal places follow map nodes and the kerb. Pole types and phases are rules, not surveyed
- 10 rough steps left, 8 on one lane by the Peterburi tee ramp (`ROAD_REPORT=out.json npx vitest run tests/roads.test.ts`)
- Tunnels are open cuts
- Footbridges are missing
- About 130 service lanes end in a wall. Most are garage doors and loading bays; not checked one by one
- Trams, rails and crossings are drawn but have no function

## Research

- [ ] Rapier vs own height sampling for wheel rays, if physics cost grows with traffic
- [ ] WebGPU renderer, once many-mesh scenes are not slower
- [ ] Texture compression (KTX2), when real textures arrive

## Future Features

See [ROADMAP](ROADMAP.md).
