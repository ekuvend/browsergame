# Changelog

## Unreleased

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
