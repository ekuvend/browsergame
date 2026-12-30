# TODO

A task moves to Completed only after a test or a look at the running game.

## In Progress

- Nothing right now

## Planned (next)

- [ ] Land Board 1 m terrain: real cliffs, Laagna tee channel, embankments. Needs host access for the build
- [ ] Lane counts and widths straight from OSM
- [ ] Land Board LOD2 roofs where OSM has no roof shape
- [ ] Merge manifests, so several regions can be built side by side
- [ ] Next regions: Lasnamäe, Mustamäe, Kopli, Pirita
- [ ] Pedestrian bridges over streets
- [ ] Gamepad input
- [ ] Engine and tyre sound

## Testing

- [ ] Frame rate on real mid-range GPUs. Only a software renderer was available, so only CPU cost is measured so far
- [ ] Handling feel, played by a person. Tuned by simulation up to now
- [ ] Firefox and Safari

## Completed

- [x] Visual inspection of about 100 spots in six city sectors, findings checked and fixed
- [x] Research: maps, data, licences, engines, physics
- [x] Map pipeline and first region (495 chunks, 5.3 MB)
- [x] Chunk streaming in workers; no missing ground at 144 km/h
- [x] Ground, buildings, roofs, walls, trees, lamps, bridges
- [x] Car: suspension, tyres, automatic gearbox, handbrake, reverse
- [x] Keyboard, chase camera (3 views), speedometer, street names
- [x] Collisions with buildings, walls, fences, trees, lamps
- [x] Respawn at the last good place; seven start places
- [x] Automatic check of 331 km of streets

## Known Issues

- Heights are a cleaned 30 m surface model: cliffs are slopes, small hills are soft
- Most road widths are class defaults
- 9 rough steps, mostly at the Ülemiste and Tartu mnt ramps (`ROAD_REPORT=out.json npx vitest run tests/roads.test.ts`)
- Tunnels are open cuts
- Footbridges are missing
- Bridge decks look like bare asphalt between snowy roads
- About 130 service lanes end in a wall. Most are garage doors and loading bays; not checked one by one
- Trams, rails and crossings are drawn but have no function

## Research

- [ ] Rapier vs own height sampling for wheel rays, if physics cost grows with traffic
- [ ] WebGPU renderer, once many-mesh scenes are not slower
- [ ] Texture compression (KTX2), when real textures arrive

## Future Features

See [ROADMAP](ROADMAP.md).
