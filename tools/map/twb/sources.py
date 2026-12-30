"""Download and cache raw geodata, projected to the pipeline frame."""
import urllib.error
import urllib.request

import numpy as np
import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as pafs
import pyarrow.parquet as pq
import shapely
from pyproj import Transformer

from .config import CACHE, CRS, E0, N0, OVERTURE_RELEASE

THEMES = {
    "building": "buildings",
    "building_part": "buildings",
    "segment": "transportation",
    "land_use": "base",
    "land": "base",
    "water": "base",
    "infrastructure": "base",
}
_fwd = Transformer.from_crs(4326, CRS, always_xy=True)
_inv = Transformer.from_crs(CRS, 4326, always_xy=True)


def to_local(lon, lat):
    e, n = _fwd.transform(lon, lat)
    return np.asarray(e) - E0, np.asarray(n) - N0


def to_lonlat(x, y):
    return _inv.transform(np.asarray(x) + E0, np.asarray(y) + N0)


def _lonlat_bbox(b):
    lon, lat = to_lonlat([b[0], b[0], b[2], b[2]], [b[1], b[3], b[1], b[3]])
    return min(lon), min(lat), max(lon), max(lat)


def fetch_overture(kind, bounds, tag):
    path = CACHE / f"overture-{OVERTURE_RELEASE}-{tag}-{kind}.parquet"
    if path.exists():
        return path
    CACHE.mkdir(parents=True, exist_ok=True)
    w, s, e, n = _lonlat_bbox(bounds)
    fs = pafs.S3FileSystem(anonymous=True, region="us-west-2")
    root = f"overturemaps-us-west-2/release/{OVERTURE_RELEASE}/theme={THEMES[kind]}/type={kind}/"
    f = pc.field
    table = ds.dataset(root, filesystem=fs, format="parquet").to_table(
        filter=(f("bbox", "xmin") < e) & (f("bbox", "xmax") > w)
        & (f("bbox", "ymin") < n) & (f("bbox", "ymax") > s)
    )
    tmp = path.with_suffix(".tmp")
    pq.write_table(table, tmp)
    tmp.rename(path)
    return path


def load_overture(kind, bounds, tag):
    """DataFrame with `geom` in the pipeline frame, cut to bounds."""
    df = pq.read_table(fetch_overture(kind, bounds, tag)).to_pandas()
    geom = shapely.from_wkb(df.pop("geometry").values)
    geom = shapely.transform(geom, lambda c: np.column_stack(to_local(c[:, 0], c[:, 1])))
    df["geom"] = geom
    return df[shapely.intersects(geom, shapely.box(*bounds))].reset_index(drop=True)


def fetch_copernicus():
    """Copernicus GLO-30 surface model tile that holds Tallinn."""
    name = "Copernicus_DSM_COG_10_N59_00_E024_00_DEM"
    path = CACHE / f"{name}.tif"
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        urllib.request.urlretrieve(
            f"https://copernicus-dem-30m.s3.amazonaws.com/{name}/{name}.tif", tmp)
        tmp.rename(path)
    return path


GEOPORTAL = "https://geoportaal.maaruum.ee/index.php?lang_id=2&plugin_act=otsing&dl=1"


def _download(url, path):
    """Atomic, so a broken transfer never looks like a cached file."""
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        try:
            urllib.request.urlretrieve(url, tmp)
        except urllib.error.HTTPError as e:
            raise SystemExit(f"{e}\nDownload this by hand and save it as {path}:\n{url}") from None
        tmp.rename(path)
    return path


def dtm_sheets(bounds):
    """1:10 000 map sheets (5 x 5 km) that touch the bounds.

    63942: 6 = 500 km east, 39 = 6590 km north, 4 = 540 km east, 2 = south-east quarter.
    """
    km5 = 5000
    for n in range(int((bounds[1] + N0) // km5), int((bounds[3] + N0) // km5) + 1):
        for e in range(int((bounds[0] + E0) // km5), int((bounds[2] + E0) // km5) + 1):
            e10, n10 = e // 2, n // 2
            yield f"{e10 // 10 + 1}{n10 - 620}{e10 % 10}{1 + e % 2 + 2 * (n % 2)}"


def fetch_dtm(sheet):
    """1 m bare-ground lidar model. Land and Spatial Development Board, open data."""
    path = CACHE / f"{sheet}_dtm_1m.tif"
    return _download(f"{GEOPORTAL}&page_id=664&andmetyyp=dem_1m_geotiff&kaardiruut={sheet}"
                     f"&f={sheet}_dtm_1m.tif", path)


def fetch_lod2(town):
    """LOD2 buildings of one municipality. Same source and licence."""
    return _download(f"{GEOPORTAL}&page_id=837&andmetyyp=hooned_lod2&f=hooned_lod2-{town}-gdb.zip",
                     CACHE / f"lod2-{town}-gdb.zip")


def name_of(row_names):
    return (row_names or {}).get("primary") if row_names is not None else None


def tags_of(v):
    return dict(v) if v is not None else {}


def load_etak_roads(bounds):
    """(lines, surveyed widths, one-way flags) of the national topographic database.

    Land and Spatial Development Board, open data. Width 0 means not surveyed.
    """
    import pyogrio
    path = _download(f"{GEOPORTAL}&page_id=618&andmetyyp=ETAK&f=ETAK_Eesti_SHP_transport.zip",
                     CACHE / "etak-transport.zip")
    box = (bounds[0] + E0, bounds[1] + N0, bounds[2] + E0, bounds[3] + N0)
    meta, _, geom, cols = pyogrio.raw.read(f"/vsizip/{path}", layer="E_501_tee_j", bbox=box,
                                           columns=["laius", "liiklus"])
    f = list(meta["fields"])
    geom = shapely.transform(shapely.force_2d(shapely.from_wkb(geom)), lambda c: c - [E0, N0])
    return geom, cols[f.index("laius")].astype(float), cols[f.index("liiklus")] != 10
