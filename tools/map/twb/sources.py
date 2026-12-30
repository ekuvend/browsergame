"""Download and cache raw geodata, projected to the pipeline frame."""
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


def name_of(row_names):
    return (row_names or {}).get("primary") if row_names is not None else None


def tags_of(v):
    return dict(v) if v is not None else {}
