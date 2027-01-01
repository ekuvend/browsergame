# Map pipeline

```bash
pip install -r requirements.txt
python build.py tallinn
```

`build.py` writes `public/world`. Two regions are defined in `regions/`: `tallinn` (the whole
mainland town, a few minutes) and `kesklinn` (the centre only, one minute, good for trying things).
A region file names a municipality (`town`) or a box of chunks. Downloads go to `tools/map/.cache` (not in git).

## Files to fetch by hand

The geoportal of the Land and Spatial Development Board turns Python's downloader away, but its own
[guide](https://geoportaal.maaruum.ee/est/abi-ja-juhised/andmed/kuidas-on-voimalik-palju-kaardilehti-korraga-alla-laadida/86)
(in Estonian) allows any number of sheets with a plain `wget` script, one after another. When a file is missing,
`build.py` stops, prints the link and the place to save the file. Open the link in
a browser, save it, run again. Its pages:

| Data | Page | Save as |
|---|---|---|
| 1 m heights | [p664](https://geoportaal.maaruum.ee/eng/spatial-data/elevation-data/download-elevation-data-p664.html) | `.cache/<sheet>_dtm_1m.tif` |
| 3D buildings | [p837](https://geoportaal.maaruum.ee/eng/spatial-data/geo3d/download-3d-data-p837.html) | `.cache/lod2-<town>-gdb.zip` |
| Topographic data, transport (SHP) | page 618 of the same site | `.cache/etak-transport.zip` |
| 10 cm orthophoto of towns, only for `measure.py` and `measure_roofs.py` | [p662](https://geoportaal.maaruum.ee/eng/spatial-data/orthophotos/download-orthophotos-p662.html) | `.cache/ortho/<sheet>.tif`, for example `588542.tif` |

## Road paint

`data/<region>-paint.json.gz` holds paint measured in the orthophoto. It is in git,
so a normal build needs no photos. To measure again, get the photo sheets (189 for the town) and run:

```bash
python measure.py tallinn
```

## Footbridges and columns

`twb/foot.py` lifts footbridges: a path marked as a bridge that crosses a street or rails gets a deck, railings,
and stairs where the ground falls away too fast. It also puts columns under all high decks, clear of lanes, rails and water.

## Town map

`twb/overview.py` writes `overview.json`: simplified streets, rails, sea, woods and district names for the map screen.

## Looks of houses

`twb/looks.py` gathers what is known about each house: wall material, wall colour and
floors from Overture (OpenStreetMap), roof colour from the orthophoto. Houses without a
known wall take the material of a similar house within 160 m.
`data/<region>-roofs.npz` holds the measured roof colours, so a normal build needs no photos.
With the photo sheets in the cache, measure again (5 s) with:

```bash
python measure_roofs.py tallinn
```
