r"""
Tahap C (persiapan) - ekspor data vektor untuk aplikasi web (tanpa GDAL, Python murni).

  hasil\bangunan_lod1.geojson   -> web\data\bangunan_lod1.geojson
  hasil\kontur_2m.gpkg          -> web\data\kontur_10m.geojson (kontur indeks 10 m, disederhanakan)
  AOI shapefile                 -> web\data\aoi.geojson
  ringkasan bbox/titik tengah   -> web\data\info_aoi.json

Jalankan:  python scripts\tahapC_siapkan_data_web.py
"""
import json
import math
import shutil
import sqlite3
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
H = ROOT / "hasil"
AOI = ROOT / "data_mentah" / "CROP AOI KIPP IKN 21 NOV" / "Shapefile AOI" / "aoi_crop.shp"
OUT = ROOT / "web" / "data"
OUT.mkdir(parents=True, exist_ok=True)

# ---------------------------------------------------------------- UTM 50S -> WGS84 (Snyder 1987)
A, F = 6378137.0, 1 / 298.257223563
E2 = F * (2 - F)
EP2 = E2 / (1 - E2)
K0, LON0 = 0.9996, math.radians(117.0)
E1 = (1 - math.sqrt(1 - E2)) / (1 + math.sqrt(1 - E2))


def utm_to_ll(E, N):
    x, y = E - 500000.0, N - 10000000.0
    mu = (y / K0) / (A * (1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256))
    p = (mu + (3 * E1 / 2 - 27 * E1 ** 3 / 32) * math.sin(2 * mu)
         + (21 * E1 ** 2 / 16 - 55 * E1 ** 4 / 32) * math.sin(4 * mu)
         + (151 * E1 ** 3 / 96) * math.sin(6 * mu) + (1097 * E1 ** 4 / 512) * math.sin(8 * mu))
    s, c, t = math.sin(p), math.cos(p), math.tan(p)
    C1, T1 = EP2 * c * c, t * t
    N1 = A / math.sqrt(1 - E2 * s * s)
    R1 = A * (1 - E2) / (1 - E2 * s * s) ** 1.5
    D = x / (N1 * K0)
    lat = p - (N1 * t / R1) * (D ** 2 / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * EP2) * D ** 4 / 24
                               + (61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 252 * EP2 - 3 * C1 ** 2) * D ** 6 / 720)
    lon = LON0 + (D - (1 + 2 * T1 + C1) * D ** 3 / 6
                  + (5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * EP2 + 24 * T1 ** 2) * D ** 5 / 120) / c
    return round(math.degrees(lon), 7), round(math.degrees(lat), 7)


def simplify(pts, tol):
    """Douglas-Peucker."""
    if len(pts) < 3:
        return pts
    (x1, y1), (x2, y2) = pts[0], pts[-1]
    dx, dy = x2 - x1, y2 - y1
    L = math.hypot(dx, dy) or 1e-9
    dmax, idx = 0.0, 0
    for i in range(1, len(pts) - 1):
        d = abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / L
        if d > dmax:
            dmax, idx = d, i
    if dmax > tol:
        return simplify(pts[:idx + 1], tol)[:-1] + simplify(pts[idx:], tol)
    return [pts[0], pts[-1]]


def gpkg_lines(blob):
    """Parse GeoPackage geometry blob berisi LineString/MultiLineString 2D."""
    flags = blob[3]
    env = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(flags >> 1) & 7]
    wkb = blob[8 + env:]
    out = []

    def read(off):
        bo = "<" if wkb[off] == 1 else ">"
        typ = struct.unpack(bo + "I", wkb[off + 1:off + 5])[0] % 1000
        off += 5
        if typ == 2:
            n = struct.unpack(bo + "I", wkb[off:off + 4])[0]
            off += 4
            pts = [struct.unpack(bo + "2d", wkb[off + 16 * i:off + 16 * i + 16]) for i in range(n)]
            out.append(pts)
            return off + 16 * n
        if typ == 5:
            n = struct.unpack(bo + "I", wkb[off:off + 4])[0]
            off += 4
            for _ in range(n):
                off = read(off)
            return off
        raise ValueError(f"tipe geometri {typ} tidak didukung")

    read(0)
    return out


# ---------------------------------------------------------------- bangunan
shutil.copy(H / "bangunan_lod1.geojson", OUT / "bangunan_lod1.geojson")
print("bangunan_lod1.geojson disalin")

# ---------------------------------------------------------------- kontur 10 m
con = sqlite3.connect(H / "kontur_2m.gpkg")
tbl, gcol = con.execute("select table_name, column_name from gpkg_geometry_columns").fetchone()
feats = []
for elev, blob in con.execute(f'select elev, "{gcol}" from "{tbl}"'):
    if elev is None or abs(elev / 10 - round(elev / 10)) > 1e-6:
        continue
    for line in gpkg_lines(blob):
        pts = simplify(line, 1.0)
        if len(pts) < 2:
            continue
        feats.append({"type": "Feature", "properties": {"elev": round(elev, 1)},
                      "geometry": {"type": "LineString", "coordinates": [utm_to_ll(x, y) for x, y in pts]}})
con.close()
json.dump({"type": "FeatureCollection", "features": feats}, open(OUT / "kontur_10m.geojson", "w"),
          separators=(",", ":"))
print(f"kontur_10m.geojson: {len(feats)} garis")

# ---------------------------------------------------------------- AOI (shapefile polygon murni)
b = AOI.read_bytes()
xmin, ymin, xmax, ymax = struct.unpack("<4d", b[36:68])
off, rings = 100, []
while off < len(b):
    clen = struct.unpack(">i", b[off + 4:off + 8])[0] * 2
    rec = b[off + 8:off + 8 + clen]
    if struct.unpack("<i", rec[:4])[0] == 5:
        nparts, npts = struct.unpack("<2i", rec[36:44])
        parts = list(struct.unpack(f"<{nparts}i", rec[44:44 + 4 * nparts])) + [npts]
        base = 44 + 4 * nparts
        allp = [struct.unpack("<2d", rec[base + 16 * i:base + 16 * i + 16]) for i in range(npts)]
        for i in range(nparts):
            rings.append([utm_to_ll(x, y) for x, y in allp[parts[i]:parts[i + 1]]])
    off += 8 + clen
json.dump({"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {"nama": "AOI KIPP IKN"},
          "geometry": {"type": "Polygon", "coordinates": rings}}]}, open(OUT / "aoi.geojson", "w"))
lon0, lat0 = utm_to_ll((xmin + xmax) / 2, (ymin + ymax) / 2)
w, s = utm_to_ll(xmin, ymin)
e, n = utm_to_ll(xmax, ymax)
info = {"center": [lon0, lat0], "bbox": [w, s, e, n], "crs_sumber": "EPSG:32750"}
json.dump(info, open(OUT / "info_aoi.json", "w"), indent=2)
print("aoi.geojson & info_aoi.json:", info)
