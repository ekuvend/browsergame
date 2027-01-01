# Changelog

## Unreleased

- Trams on the real tracks and at the real stops, with lights, bell and motor sound. They have right of way: cars wait
- Drivers change lanes to pass slow cars and buses, and obey painted turn arrows
- Fixed: cars clipped each other's corners in tight junctions. The old test ran one lucky seed; it now runs three and allows none
- The whole mainland town: Lasnamäe, Mustamäe, Õismäe, Kopli, Pirita, Nõmme, Kakumäe and all between
- Town map (Tab): click any street and start there. Small map in the corner (U)
- Eight more start places, one in each big district
- Buses on main streets. They call at the real bus stops
- Footbridges with railings and stairs; columns under high bridges
- Fixed: a driver could brake for amber, change its mind and run the red
- Gamepad: analog steering and pedals, shake on a knock
- What is behind you, or behind houses, is not drawn, and mostly not loaded: 30 to 70 % fewer triangles
- Far fences no longer shimmer in a pattern
- Snow is a mass that moves: the car pushes it, it piles up, slumps, gets pressed, breaks into lumps and keeps its shape
- Light from sky photos; soft shadows that widen with height; mist with sun shafts and lamp cones; bloom and colour grade
- Wet road, ice and sea mirror the street (screen-space rays plus a mirrored picture)
- Motion blur per object: wheels turn, passing cars smear, your own car stays sharp
- Photographed surfaces with normal maps: snow, crust, asphalt, slabs, brick, plaster, concrete, stone, bark, boards, soil, rock
- Trees with real branches, shrubs, and grass that sticks out of the snow
- Blown snow is simulated on the GPU: wheels, nose, roof, ground drift and other cars. Flakes part around the car
- Padded coats, scarves, gloves, boots and knitted caps on people
- New dashboard, hood and doors; smooth shade inside; salt and dirt on the paint
- M3 has its own engine voice
- Sea with drifting ice, calmer blue hour, no black outline on far trees
- Far trees let the sky through; edges, wires and railings are smoother on medium and high
- Speed test (`?bench`), GPU time under F3, finer steps of saving on slow machines
- Fixed: quality never dropped below 4 frames a second
- Fixed: steep road ramps by tunnels, 10 down to 2
- Houses wear what the map knows: plaster, wood, brick, stone, glass or metal, their colour and their number of floors
- Roofs have the colour the orthophoto shows. Snow slides off steep ones, so the Old Town is red again
- Churches have pointed windows; Linnahall and the towers of the town wall are plain stone; workshops have a band of panes
- Windows stop at the eaves, gables get attic windows. Lit panes show a room or a shop inside
- The car drives as the M3 it looks like: 210 kW, 1,490 kg with driver, lower and stiffer, held at 250 km/h
- People wait at traffic lights until the cars are held
- Exhausts steam in the cold, people breathe out clouds, chimneys smoke
- Fixed: the street under the railway at Rohu was blocked by a jagged slope
- Other drivers: they keep lanes and distance, stop at red, give way, brake for you and for people, sound the horn, and crash if you ram them
- People on foot: they walk the pavements, look before they cross, jump aside and get up again after a fall
- Mirrors work: left, right and inside
- Snow sticks to tyres and body. In a slide or in a bank it lands on the windscreen; wipers clear it (V)
- Lumps of snow fly from the wheels. Dust, flakes and tyre tracks take the light of lamps and headlights
- Brake lights redden the snow; nights are a little brighter, headlights less harsh
- You hear other cars go by
- Parked cars slide when hit
- Your own car and figure models are read from `public/cars/source/`
- Map files carry the height of each road and mark bridges
- Fixed: tyre tracks glowed at night
- New car: E36 saloon with cockpit, moving gauges and steering wheel, five gears, clutch, lights and plates. Own model, no download
- Sound: straight-six made in an audio worklet, plus tyres, wind, snow, impacts and horn
- Light: five times of day, ambient occlusion, reflections on wet road, bloom, headlights, street lamps, lit windows
- 3,400 parked cars of five body types, with snow on most
- Tram wires and masts, bus shelters, benches, bins, spruces, chimneys, roof edges with icicles, drainpipes, balconies
- Fixed: triangles showed in the light on snowbanks
- Fixed: wet road was see-through on low quality
- Façades: windows, plinths, doors and shops start from the real ground at each wall, so none sink into slopes
- Traffic signals moved from the road centre to the kerb, with mast arms on wide roads, pedestrian heads and working lamps
- Road surface: wear, cracks, wheel tracks, slush, lane and edge lines, crossings, stop lines and arrows
- Surveyed road widths and road paint measured in the national orthophoto
- Raised kerbs and sidewalks, lowered at crossings and driveways
- Snowbanks with real depth. They slow the car, give way, and keep the rut
- Fixed: banks beside tram tracks had a saw-tooth crest (squared distance used as distance)
- Fixed: banks and kerbs poked through bridge decks
- Quality levels set ground detail and texture filtering; low keeps a plain ground
- Real ground: Land and Spatial Development Board 1 m lidar model instead of the 30 m surface model. Toompea, the klint, the Laagna tee channel and road cuts have their true shape
- Real houses: 14 046 measured LOD2 buildings (walls, roof planes, spires) replace most boxes. Mapped footprints stay for new houses and canopies
- Passages are cut through measured houses, for example the gate at the end of Pikk
- Railway bridges are bridges now (the flag was read only at the middle of each line)
- Rough steps on streets 9 to 2
- Opened passages where lanes run through a building and the source has no tunnel tag (blocked spots on all lanes 198 to 134)
- Removed walls that stood across low bridge decks, and snow that poked through them (blocked spots on streets 2 to 0)
- Trees: no branches below 3 m, planted woods keep 2.5 m from the road, conifers do not reach into lanes
- `tools/bench/inspect.mjs` now records real impacts

## 0.1.0 - 2026-12-30

First playable version.

- Map pipeline from Overture Maps and Copernicus data to 256 m chunks
- Region: Tallinn city centre, Kalamaja, Kadriorg, Kristiine, Ülemiste
- Streaming world with roads, buildings, bridges, walls, trees and lamps
- Rear-drive winter beater with slip-based tyres on four surfaces
- Chase, far and bonnet cameras; HUD with street names
- Tests for map data, 331 km of streets, start places and car behaviour
