# TODO

A task moves to Completed only after a test or a look at the running game.

## In Progress

- Nothing right now

## Planned (next)

- [ ] Lane counts and turn lanes from OSM. Overpass and Geofabrik both reset the connection from the build machine
- [ ] Cheaper ground shader: it is about 70 % of a medium frame in software. First measure on a real GPU
- [ ] Façades of single landmarks. Materials and colours are real where the map knows them; the windows are still made by rule
- [ ] Signals: match real phases. 12 junction approaches still have no room for a pole
- [ ] Liiva trains do not call at Kitseküla: the map has no platform on their track there
- [ ] The junction of many short pieces in Lasnamäe (near 5100, 770) can still lock while somebody watches: 2300 s lost by 40 cars in 32 minutes, 16 400 s before
- [ ] Aegna island, and the roads just outside the town border
- [ ] Models of clear origin and free licence for car and people, before going public (see CREDITS)
- [ ] M3 gearbox: only the 3.15 final drive is confirmed by sources (see RESEARCH)
- [ ] Better own figures for people. The fallback is plain
- [ ] Trams on their real lines (the open data has tracks and stops, no line numbers)

## Testing

- [ ] **Frame rate on a real GPU.** Never measured. Open `?bench` and read the table. The new light and snow made a software frame (960 x 540) go from 319 to 500 ms on low and from 668 to 2867 ms on medium.
  Earlier numbers: Traffic and people add about 19 % to a frame in software (low 242 to 289 ms, medium 574 to 681 ms); the mirrors add 30 % (low) and 62 % (medium) to the frames that redraw them, one in three and one in two. On the software renderer a frame went from about 100 to 420 ms on low and 150 to 870 ms on medium, against the build before the street scene. That overstates pixel cost, but it is dearer. Script time per frame stays near 5 ms. Compare `?q=low`, `medium`, `high`
- [ ] Handling feel, played by a person. Tuned by simulation up to now
- [ ] Feel of the moving snow, played by a person
- [ ] Motion blur, mist and powder in motion. Checked in still pictures only
- [ ] E36 sound, heard by a person. Tests check pitch and level only
- [ ] E36 gearbox and clutch feel
- [ ] Firefox and Safari
- [ ] Gamepad with a real controller. Only simulated input was tested
- [ ] Bus, tram and train sound, crossing bell, thud of falling snow, heard by a person
- [ ] Snow falling from the car and from roofs: too much, too little, too often?
- [ ] Traffic and people, played by a person: is it fair, is it too full
- [ ] Sound of passing cars, heard by a person. Checked only that it runs

## Completed

- [x] Traffic finds its way out of locked junctions (six places, 4 throws of 8 minutes each: no lock left but in Lasnamäe; a test guards four of them)
- [x] Freight trains round the town (tests: no two trains touch in half an hour, no car hit at any of 12 street crossings, 3 seeds; pictures)
- [x] Cars do not stop between the rails (4 crossings, 48 runs)
- [x] Raised platforms at 33 places; people wait there and board trains (3 tests over all trains and halts, pictures)
- [x] E36 cabin after photos, seen from the seat and through the windows (pictures by day and night, side by side with the photos)
- [x] Trains on three lines, with level crossings (tests: no two trains touch, no car hit at any street crossing; pictures)
- [x] Wires over the electric railway (picture)
- [x] Snow on the car grows, blows off and falls off in plates (5 tests, pictures)
- [x] Flakes melt on the windows into drops (4 tests, pictures)
- [x] Snow slides off house roofs (2 tests, pictures)
- [x] Lights of big junctions stand where drivers come in (111 approaches without one before, 12 now)
- [x] People use a zebra when one is near, drivers stop for them (tests: 16 seeds, nobody hit)
- [x] Nobody walks into the side of a moving car (same tests)
- [x] Snow on the M3 is a body with a rounded rim on roof and boot, and melts from the warm bonnet (test, pictures)
- [x] Small closed pits (133 cellar stairs and the like) are covered, so they leave no broken walls (all streets still drivable)
- [x] The small map no longer lies over the list of keys (picture)
- [x] Upright walls and rock faces from the 1 m ground model (tests, pictures of Laagna tee and Toompea; all streets still drivable)
- [x] People at bus and tram stops who get in and out; people keep apart; dogs and shopping bags (tests, pictures)
- [x] Turn signals and hazard lights on other cars, shown before a lane change (tests, picture)
- [x] Traffic: no turning back in a junction, no overlapping carriageways, junctions kept clear (tests, 30 runs of 5 minutes)
- [x] Overtaking: drivers change lanes round slow cars and buses, and move back to the right
- [x] Lanes follow the turn arrows painted on the road, where the photo shows them
- [x] Cars see the corners of others that stand across their way (up to 240 clipped moments in a five-minute run, now 0 to 2)
- [x] Trams on the real tracks: 40 km, 89 named stops. They keep to lights, give way at switches and brake for cars, people and you. Solid: a car bounces off (8 rams at 36 km/h). Nobody was run over in 15 simulated minutes at three places; pavements keep off the rails
- [x] Whole mainland Tallinn in one region (street check of 1,240 km, furniture check, pictures in eight districts)
- [x] Town map and small map, start anywhere (browser check, pictures)
- [x] Buses with stops (5-minute traffic test, pictures)
- [x] Footbridges, stairs, railings, columns (deck check, pictures)
- [x] Gamepad input (tests with simulated input)
- [x] Hide and unload what is out of sight (tests, pixel comparison, triangle counts)
- [x] Far fences: soft edge in place of a pattern
- [x] Snow moves as a mass: pushed, piled, pressed, slides (tests, pictures)
- [x] Sky-photo light, soft shadows, mist with sun shafts, bloom, colour grade (pictures)
- [x] Mirrors on wet road and ice: screen rays and a planar picture (pictures)
- [x] Photo surfaces with normal maps (pictures)
- [x] Instanced trees, shrubs and grass in snow (pictures)
- [x] GPU powder, motion blur per object (still pictures)
- [x] Winter clothes, new dashboard, M3 voice (pictures, level test)
- [x] Smoother ramps at tunnels: 10 rough steps to 2 (street check)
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
- [x] Respawn at the last good place; start places
- [x] Automatic check of 331 km of streets

## Known Issues

- E36 body is cut by script from measured outlines. It is close, not a scan. No badges, on purpose
- Wall materials after a neighbour are guesses: 13 334 houses. Two in three houses have no mapped floor count
- Rooms behind windows show on medium and high only
- Traffic follows lane counts by rule, so some junctions have fewer lanes than real
- Where no zebra is near, people still cross anywhere up to 19 m wide
- Dust over a wet road showed faint stripes before the reflections were rewritten; not checked again
- The seat view uses our own cabin, not the one of the downloaded M3
- Which car stands where, shelters, benches, chimneys, balconies and masts are placed by rule, not surveyed
- Ground is drawn on a 4 m grid. Walls of 2.4 m and more stand upright; lower ones are snow slopes. All have the same stone
- Two thirds of road widths are class defaults
- About two thirds of streets have lane lines by rule, not measured. Photos show no paint under shade, cars and road works
- 21 wall corners still have ground above the stated level (worst 4 m)
- Signal places follow map nodes and the kerb. Pole types and phases are rules, not surveyed
- 2 rough steps left, both on Rohu. The check also names a third, false one on the Paldiski mnt bridge: its ray slips through a seam, the deck is whole (`ROAD_REPORT=out npx vitest run tests/town`)
- Tunnels are open cuts
- Stairs of footbridges are placed by rule
- About 130 service lanes end in a wall. Most are garage doors and loading bays; not checked one by one
- Low quality has no smoothing, photo surfaces or mirrors on the road, and looks plainer
- Trams wander over the network; they do not follow real line numbers. Now and then one waits up to 50 s where cars block a bend. Sidings and depots are left out
- Cars may brush a corner in tight junctions: 2 of 30 simulated runs of 5 minutes, one or two moments each. It was 6 of 18 before
- Some long walls (Harju hill, Toompea) still have short gaps, filled with snow
- Stairwells and cellar pits are covered with snow instead of open
- Turn arrows are known for 867 places only; elsewhere the lane rule is right lane right, left lane left
- Trains run by our timetable, not the real one; the trains are of no maker and our own size. Nobody gets in or out
- Which crossings have arms in real life is not in the map: here all streets do, service roads have lights only

## Research

- [ ] Rapier vs own height sampling for wheel rays, if physics cost grows with traffic
- [ ] WebGPU renderer, once many-mesh scenes are not slower
- [ ] Texture compression (KTX2), when real textures arrive

## Future Features

See [ROADMAP](ROADMAP.md).
