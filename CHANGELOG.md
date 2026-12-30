# Changelog

## Unreleased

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
