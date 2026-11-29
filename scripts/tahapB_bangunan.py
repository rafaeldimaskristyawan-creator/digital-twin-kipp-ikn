r"""
Tahap B - 3D City Reconstruction (LOD1) - KIPP IKN Digital Twin

Langkah:
  1. Mask kandidat bangunan dari nDSM (tinggi > MIN_H), buang vegetasi
     (indeks ExG dari orthophoto) dan permukaan kasar (pohon).
  2. Rapikan mask (opening/closing), lalu poligonisasi jadi footprint.
  3. Saring footprint (luas, kekompakan), sederhanakan bentuknya.
  4. Hitung tinggi bangunan = median nDSM di dalam footprint,
     tinggi dasar = median DTM di bawah footprint.
  5. Beri ID & atribut, simpan:
       hasil\bangunan_footprint_semua.gpkg   (semua kandidat, UTM 50S)
       hasil\bangunan_lod1.gpkg              (bangunan terpilih, UTM 50S)
       hasil\bangunan_lod1.geojson           (bangunan terpilih, WGS84, untuk Cesium)
       hasil\bangunan_lod1.csv               (tabel atribut)

Jalankan dengan:  jalankan.bat scripts\tahapB_bangunan.py
Opsi (set sebelum menjalankan): MIN_H (m, default 3), MIN_AREA (m2, default 80),
EXG (ambang vegetasi, default 0.04), JUMLAH (jumlah bangunan terpilih, default 40)
"""
import csv
import json
import math
import os
import time
from pathlib import Path

import numpy as np
from osgeo import gdal, ogr, osr

gdal.UseExceptions()
ogr.UseExceptions()

ROOT = Path(__file__).resolve().parent.parent
H = ROOT / "hasil"
NDSM, DTM, ORTHO = H / "nDSM_05m.tif", H / "DTM_05m.tif", H / "ortho_10cm.tif"
MIN_H = float(os.environ.get("MIN_H", 3.0))
MIN_AREA = float(os.environ.get("MIN_AREA", 80))
MAX_ASPECT = float(os.environ.get("MAX_ASPECT", 4.0))
EXG = float(os.environ.get("EXG", 0.04))
JUMLAH = int(os.environ.get("JUMLAH", 40))
NODATA = -9999.0
LOG = open(H / "log_tahapB.txt", "a", encoding="utf-8")


def log(m):
    line = f"[{time.strftime('%H:%M:%S')}] {m}"
    print(line, flush=True)
    LOG.write(line + "\n")
    LOG.flush()


def shift_stack(a, pad_value):
    p = np.pad(a, 1, constant_values=pad_value)
    r, c = a.shape
    return [p[i:i + r, j:j + c] for i in range(3) for j in range(3)]


def erode(m, n):
    for _ in range(n):
        m = np.logical_and.reduce(shift_stack(m, False))
    return m


def dilate(m, n):
    for _ in range(n):
        m = np.logical_or.reduce(shift_stack(m, False))
    return m


def aspect_ratio(geom):
    """Rasio sisi panjang/pendek minimum rotated rectangle (rotating calipers)."""
    hull = geom.ConvexHull()
    ring = hull.GetGeometryRef(0)
    if ring is None or ring.GetPointCount() < 4:
        return 99.0
    pts = np.array(ring.GetPoints())[:, :2]
    best = None
    for i in range(len(pts) - 1):
        dx, dy = pts[i + 1] - pts[i]
        a = math.atan2(dy, dx)
        c, s_ = math.cos(a), math.sin(a)
        x = pts[:, 0] * c + pts[:, 1] * s_
        y = -pts[:, 0] * s_ + pts[:, 1] * c
        w, h = x.max() - x.min(), y.max() - y.min()
        if best is None or w * h < best[0]:
            best = (w * h, max(w, h) / max(min(w, h), 1e-6))
    return best[1]


log(f"=== Tahap B mulai | MIN_H={MIN_H} MIN_AREA={MIN_AREA} EXG={EXG} JUMLAH={JUMLAH} ===")
nd_ds = gdal.Open(str(NDSM))
gt, proj = nd_ds.GetGeoTransform(), nd_ds.GetProjection()
nx, ny = nd_ds.RasterXSize, nd_ds.RasterYSize
res = gt[1]
nd = nd_ds.GetRasterBand(1).ReadAsArray().astype("float32")
dtm_ds = gdal.Open(str(DTM))
dtm = dtm_ds.GetRasterBand(1).ReadAsArray().astype("float32")
valid = (nd != NODATA) & (dtm != NODATA)

# ------------------------------------------------ 1. indeks vegetasi dari ortho (diresample ke grid nDSM)
log("1. Resample ortho ke grid nDSM & hitung ExG")
bounds = (gt[0], gt[3] + gt[5] * ny, gt[0] + gt[1] * nx, gt[3])
ort = gdal.Warp("", str(ORTHO), format="MEM", outputBounds=bounds, width=nx, height=ny,
                resampleAlg="average", dstSRS=proj)
rgb = ort.ReadAsArray().astype("float32")
s = rgb.sum(axis=0)
s[s == 0] = np.nan
r, g, b = rgb[0] / s, rgb[1] / s, rgb[2] / s
exg = np.nan_to_num(2 * g - r - b, nan=1.0)
del rgb, r, g, b, s, ort

# ------------------------------------------------ 2. kekasaran permukaan (pohon kasar, atap halus)
log("2. Kekasaran permukaan nDSM (std 3x3)")
nd0 = np.where(valid, nd, 0)
st = np.stack(shift_stack(nd0, 0.0))
rough = st.std(axis=0)
del st

# ------------------------------------------------ 3. mask bangunan
log("3. Mask bangunan & perapian morfologi")
mask = valid & (nd > MIN_H) & (exg < EXG) & (rough < 1.5)
mask = dilate(erode(mask, 2), 2)      # opening: buang bintik kecil
mask = erode(dilate(mask, 2), 2)      # closing: tutup lubang kecil
log(f"   piksel bangunan: {int(mask.sum())} ({mask.sum() * res * res / 1e4:.1f} ha)")

# ------------------------------------------------ 4. poligonisasi
log("4. Poligonisasi")
srs = osr.SpatialReference()
srs.ImportFromWkt(proj)
mem = gdal.GetDriverByName("MEM").Create("", nx, ny, 1, gdal.GDT_Byte)
mem.SetGeoTransform(gt)
mem.SetProjection(proj)
mem.GetRasterBand(1).WriteArray(mask.astype("uint8"))
vmem = ogr.GetDriverByName("Memory").CreateDataSource("")
raw = vmem.CreateLayer("raw", srs, ogr.wkbPolygon)
raw.CreateField(ogr.FieldDefn("v", ogr.OFTInteger))
gdal.Polygonize(mem.GetRasterBand(1), mem.GetRasterBand(1), raw, 0, [])

cand = []
for f in raw:
    geom = f.GetGeometryRef().Clone()
    a = geom.GetArea()
    if a < MIN_AREA:
        continue
    geom = geom.SimplifyPreserveTopology(res * 1.5)
    per = geom.Boundary().Length()
    compact = 4 * math.pi * geom.GetArea() / (per * per) if per > 0 else 0
    if compact < 0.15:            # buang bentuk berliku (tepi tebing, deret pohon, dsb.)
        continue
    if aspect_ratio(geom) > MAX_ASPECT:  # buang bentuk memanjang (jalan layang/jembatan)
        continue
    cand.append(geom)
log(f"   kandidat footprint: {len(cand)}")

# ------------------------------------------------ 5. statistik tinggi per footprint
log("5. Statistik tinggi per footprint")
lab_ds = gdal.GetDriverByName("MEM").Create("", nx, ny, 1, gdal.GDT_Int32)
lab_ds.SetGeoTransform(gt)
lab_ds.SetProjection(proj)
tmp = vmem.CreateLayer("cand", srs, ogr.wkbPolygon)
tmp.CreateField(ogr.FieldDefn("pid", ogr.OFTInteger))
for i, geom in enumerate(cand, start=1):
    ft = ogr.Feature(tmp.GetLayerDefn())
    ft.SetField("pid", i)
    ft.SetGeometry(geom)
    tmp.CreateFeature(ft)
gdal.RasterizeLayer(lab_ds, [1], tmp, options=["ATTRIBUTE=pid"])
lab = lab_ds.GetRasterBand(1).ReadAsArray()
sel = (lab > 0) & valid
L, NDv, DTv = lab[sel], nd[sel], dtm[sel]
order = np.argsort(L, kind="stable")
L, NDv, DTv = L[order], NDv[order], DTv[order]
ids, starts = np.unique(L, return_index=True)
ends = list(starts[1:]) + [len(L)]

rows = []
for pid, s0, s1 in zip(ids, starts, ends):
    h = float(np.median(NDv[s0:s1]))
    if h < MIN_H:
        continue
    geom = cand[pid - 1]
    rows.append({
        "geom": geom,
        "tinggi_m": round(h, 1),
        "tinggi_p90_m": round(float(np.percentile(NDv[s0:s1], 90)), 1),
        "z_dasar_m": round(float(np.median(DTv[s0:s1])), 2),
        "luas_m2": round(geom.GetArea(), 1),
    })
rows.sort(key=lambda r: r["luas_m2"], reverse=True)


def jenis(r):
    if r["luas_m2"] < 150 and r["tinggi_m"] > 20:
        return "Struktur/menara"
    if r["tinggi_m"] > 15:
        return "Gedung tinggi"
    if r["tinggi_m"] > 7:
        return "Gedung menengah"
    return "Bangunan rendah"


for i, r in enumerate(rows, start=1):
    r["id"] = f"BLD-{i:03d}"
    r["nama"] = f"Bangunan {i:03d}"
    r["jenis"] = jenis(r)
    r["lantai_est"] = max(1, round(r["tinggi_m"] / 3.5))
    r["z_atap_m"] = round(r["z_dasar_m"] + r["tinggi_m"], 2)
log(f"   bangunan valid: {len(rows)}; dipilih {min(JUMLAH, len(rows))} terbesar")

# ------------------------------------------------ 6. simpan
FIELDS = [("id", ogr.OFTString), ("nama", ogr.OFTString), ("jenis", ogr.OFTString),
          ("tinggi_m", ogr.OFTReal), ("tinggi_p90_m", ogr.OFTReal), ("z_dasar_m", ogr.OFTReal),
          ("z_atap_m", ogr.OFTReal), ("luas_m2", ogr.OFTReal), ("lantai_est", ogr.OFTInteger)]


def write(path, data, driver, out_srs=None):
    if path.exists():
        ogr.GetDriverByName(driver).DeleteDataSource(str(path))
    ds = ogr.GetDriverByName(driver).CreateDataSource(str(path))
    t_srs = out_srs or srs
    lyr = ds.CreateLayer(path.stem, t_srs, ogr.wkbPolygon)
    for n, t in FIELDS:
        lyr.CreateField(ogr.FieldDefn(n, t))
    ct = osr.CoordinateTransformation(srs, t_srs) if out_srs else None
    for r in data:
        ft = ogr.Feature(lyr.GetLayerDefn())
        for n, _ in FIELDS:
            ft.SetField(n, r[n])
        g = r["geom"].Clone()
        if ct:
            g.Transform(ct)
        ft.SetGeometry(g)
        lyr.CreateFeature(ft)
    ds = None


wgs = osr.SpatialReference()
wgs.ImportFromEPSG(4326)
wgs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
pilih = rows[:JUMLAH]
write(H / "bangunan_footprint_semua.gpkg", rows, "GPKG")
write(H / "bangunan_lod1.gpkg", pilih, "GPKG")
write(H / "bangunan_lod1.geojson", pilih, "GeoJSON", wgs)
with open(H / "bangunan_lod1.csv", "w", newline="", encoding="utf-8") as fh:
    w = csv.DictWriter(fh, fieldnames=[n for n, _ in FIELDS])
    w.writeheader()
    for r in pilih:
        w.writerow({n: r[n] for n, _ in FIELDS})
log("=== Tahap B selesai ===")
