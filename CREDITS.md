# Credits

## Map

See [public/world/LICENSE.md](public/world/LICENSE.md).

## Code

Three.js (MIT), Rapier (Apache-2.0), meshoptimizer (MIT).

## Photo surfaces and skies

All CC0, no credit owed. Given anyway. Packed by `tools/textures/build.py`, from two npm packages:
`aframe-enviropacks` 0.10.0 and `com.mavrodiev.asset-library` 1.4.0.

| Used for | Name |
|---|---|
| Skies | winter_lake_01, the_sky_is_on_fire (Poly Haven, formerly HDRI Haven) |
| Snow, crust | Snow003 (ambientCG), snow_02 (Poly Haven) |
| Asphalt, slabs | clean_asphalt, concrete_pavement_02 (Poly Haven) |
| Brick, concrete, stone | Bricks051, Concrete034, Bricks060 (ambientCG) |
| Plaster, bark, boards | plaster_grey_04, bark_brown_02, brown_planks_04 (Poly Haven) |
| Soil, rock | forrest_ground_01, rock_face_03 (Poly Haven) |

Edge smoothing in the last pass follows the idea of FXAA by Timothy Lottes; the code is our own.

## Downloaded models

In `public/cars/source/`, files unchanged. The game fits and animates them while it runs. Each keeps its own licence, given below.

| Model | Maker | Licence as stated | Open question |
|---|---|---|---|
| [1999 BMW M3 E36 Coupe](https://sketchfab.com/3d-models/1999-bmw-m3-e36-coupe-0300a10d893345f1bc25c3b457b139af) | Ddiaz Design | CC BY-NC-SA 4.0: no commercial use, changes under the same licence | Part names look like an export from another game. Badges are trade marks |
| [20 NPC characters pack](https://sketchfab.com/3d-models/20-npc-characters-pack-lowpoly-be953ba983844586895ef8caf303e3f4) | see the page | CC BY 4.0 | Some clothes point to a known game series, so the origin is in doubt. The maker's account name is offensive, and CC BY asks to name it |

`npm run build` copies them into `dist/`. Both are stand-ins for now: settle the open questions, or swap the models, before the game goes online.
