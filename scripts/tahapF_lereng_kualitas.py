r"""
Tahap F - Analisis kerentanan longsor per bangunan + evaluasi kualitas data point cloud.

Output (hasil\ dan web\data\):
  risiko_longsor.json      kerentanan lereng di sekitar tiap bangunan (buffer 30 m)
  lereng_curam.png/.json   overlay kelas lereng 15-25, 25-35, >35 derajat (WGS84)
  kerapatan_pc.png/.json   overlay kerapatan point cloud mentah (titik/m2)
  void_data.png/.json      overlay area AOI tanpa titik point cloud
  kerapatan_pc_1m.tif      raster kerapatan (UTM 50S)
  kualitas_data.json       ringkasan statistik kualitas data

Jalankan:  jalankan.bat scripts\tahapF_lereng_kualitas.py   (butuh PDAL + GDAL bawaan QGIS)
"""
import json
import math
import shutil
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from osgeo import gdal, ogr, osr

gdal.UseExceptions()
ogr.UseExceptions()

ROOT = Path(__file__).resolve().parent.parent
H = ROOT / "hasil"
WEB = ROOT / "web" / "data"
WEB.mkdir(parents=True, exist_ok=True)
RAW = ROOT / "data_mentah" / "CROP AOI KIPP IKN 21 NOV"
AOI = RAW / "Shapefile AOI" / "aoi_crop.shp"
LAZ = ROOT / "KIPP IKN_CROP_AOI_RESAMPLE 25CM-002.laz"
CLS = H / "pointcloud_terklasifikasi.laz"
DTM, DSM, NDSM = H / "DTM_05m.tif", H / "DSM_05m.tif", H / "nDSM_05m.tif"
SLOPE = H / "slope_05m_derajat.tif"
BLD = H / "bangunan_lod1.gpkg"
DENS = H / "kerapatan_pc_1m.tif"
# Kerapatan diestimasi dari point cloud hasil decimasi 1/8 (seragam) x 8 -> jauh lebih cepat & hemat RAM
LAZ_DENS = H / "_sementara" / "pc_decim8.laz"
FAKTOR = 8
EPSG = "EPSG:32750"
BUFFER_M = 30.0
LOG = open(H / "log_tahapF.txt", "a", encoding="utf-8")


def log(m):
    line = f"[{time.strftime('%H:%M:%S')}] {m}"
    print(line, flush=True)
    LOG.write(line + "\n")
    LOG.flush()


def p(x):
    return str(x).replace("\\", "/")


PDAL = shutil.which("pdal")
if not PDAL:
    sys.exit("pdal tidak ditemukan - jalankan lewat jalankan.bat (lingkungan QGIS)")


def rgba_ke_png(rgba, gt, wkt, nama):
    """Array RGBA (H,W,4) di grid UTM -> warp ke WGS84 -> PNG + json batas."""
    h_, w_ = rgba.shape[:2]
    mem = gdal.GetDriverByName("MEM").Create("", w_, h_, 4, gdal.GDT_Byte)
    mem.SetGeoTransform(gt)
    mem.SetProjection(wkt)
    for i in range(4):
        mem.GetRasterBand(i + 1).WriteArray(rgba[:, :, i])
    mem.GetRasterBand(4).SetColorInterpretation(gdal.GCI_AlphaBand)
    w = gdal.Warp("", mem, format="MEM", dstSRS="EPSG:4326", resampleAlg="near")
    gdal.Translate(str(WEB / f"{nama}.png"), w, format="PNG")
    g = w.GetGeoTransform()
    b = {"west": g[0], "north": g[3], "east": g[0] + g[1] * w.RasterXSize, "south": g[3] + g[5] * w.RasterYSize}
    (WEB / f"{nama}.json").write_text(json.dumps(b))
    aux = WEB / f"{nama}.png.aux.xml"
    if aux.exists():
        aux.unlink()
    return b


def mask_aoi(gt, w_, h_, wkt):
    mem = gdal.GetDriverByName("MEM").Create("", w_, h_, 1, gdal.GDT_Byte)
    mem.SetGeoTransform(gt)
    mem.SetProjection(wkt)
    ds = ogr.Open(str(AOI))
    lyr = ds.GetLayer()
    gdal.RasterizeLayer(mem, [1], lyr, burn_values=[1])
    return mem.GetRasterBand(1).ReadAsArray() == 1


log("=== Tahap F mulai ===")

# ================================================================ 1. lereng curam
log("1. Overlay kelas lereng (resampel 1 m)")
s1 = gdal.Warp("", str(SLOPE), format="MEM", xRes=1, yRes=1, resampleAlg="average")
sa = s1.GetRasterBand(1).ReadAsArray().astype("float32")
nd = s1.GetRasterBand(1).GetNoDataValue()
valid = np.isfinite(sa) & (sa != nd if nd is not None else True) & (sa >= 0)
rgba = np.zeros(sa.shape + (4,), dtype="uint8")
for lo, hi, col in [(15, 25, (255, 235, 59, 120)), (25, 35, (255, 152, 0, 165)), (35, 91, (229, 57, 53, 200))]:
    m = valid & (sa >= lo) & (sa < hi)
    rgba[m] = col
b_lereng = rgba_ke_png(rgba, s1.GetGeoTransform(), s1.GetProjection(), "lereng_curam")
aoi_s = mask_aoi(s1.GetGeoTransform(), s1.RasterXSize, s1.RasterYSize, s1.GetProjection()) & valid
kelas_lereng = {k: round(float(((sa >= lo) & (sa < hi) & aoi_s).sum()) / 1e4, 2)
                for k, lo, hi in [("0-15", 0, 15), ("15-25", 15, 25), ("25-35", 25, 35), (">35", 35, 91)]}
log(f"   luas per kelas lereng (ha): {kelas_lereng}")

# ================================================================ 2. kerentanan longsor per bangunan
log(f"2. Kerentanan lereng per bangunan (cincin buffer {BUFFER_M:.0f} m)")
sds = gdal.Open(str(SLOPE))
dds = gdal.Open(str(DTM))
S = sds.GetRasterBand(1).ReadAsArray().astype("float32")
Z = dds.GetRasterBand(1).ReadAsArray().astype("float32")
snd, znd = sds.GetRasterBand(1).GetNoDataValue(), dds.GetRasterBand(1).GetNoDataValue()
gt = sds.GetGeoTransform()
srs = osr.SpatialReference()
srs.ImportFromWkt(sds.GetProjection())
risiko = {}
bds = ogr.Open(str(BLD))
blyr = bds.GetLayer()
for f in blyr:
    g = f.GetGeometryRef().Clone()
    ring = g.Buffer(BUFFER_M).Difference(g)
    minx, maxx, miny, maxy = ring.GetEnvelope()
    c0, c1 = max(0, int((minx - gt[0]) / gt[1])), min(S.shape[1], int((maxx - gt[0]) / gt[1]) + 1)
    r0, r1 = max(0, int((maxy - gt[3]) / gt[5])), min(S.shape[0], int((miny - gt[3]) / gt[5]) + 1)
    mem = gdal.GetDriverByName("MEM").Create("", c1 - c0, r1 - r0, 1, gdal.GDT_Byte)
    mem.SetGeoTransform((gt[0] + c0 * gt[1], gt[1], 0, gt[3] + r0 * gt[5], 0, gt[5]))
    mem.SetProjection(sds.GetProjection())
    vds = ogr.GetDriverByName("Memory").CreateDataSource("")   # simpan referensi datasource (cegah GC)
    vl = vds.CreateLayer("r", srs, ogr.wkbPolygon)
    ft = ogr.Feature(vl.GetLayerDefn())
    ft.SetGeometry(ring)
    vl.CreateFeature(ft)
    gdal.RasterizeLayer(mem, [1], vl, burn_values=[1])
    m = mem.GetRasterBand(1).ReadAsArray() == 1
    sw, zw = S[r0:r1, c0:c1], Z[r0:r1, c0:c1]
    ok = m & (sw != snd) & (zw != znd) & np.isfinite(sw)
    if ok.sum() < 10:
        continue
    v, z = sw[ok], zw[ok]
    p90 = float(np.percentile(v, 90))
    f30 = float((v > 30).mean())
    relief = float(z.max() - z.min())
    if p90 >= 35 or f30 >= 0.25:
        kel = "Tinggi"
    elif p90 >= 25 or f30 >= 0.10:
        kel = "Sedang"
    else:
        kel = "Rendah"
    risiko[f.GetField("id")] = {"lereng_p90": round(p90, 1), "lereng_maks": round(float(v.max()), 1),
                                "persen_lereng_30": round(f30 * 100, 1), "relief_m": round(relief, 1), "kerentanan": kel}
ringkas = {k: sum(1 for r in risiko.values() if r["kerentanan"] == k) for k in ("Rendah", "Sedang", "Tinggi")}
log(f"   kerentanan bangunan: {ringkas}")
(WEB / "risiko_longsor.json").write_text(json.dumps({
    "metode": f"Cincin buffer {BUFFER_M:.0f} m di luar footprint; Tinggi: P90 lereng >= 35 deg atau >= 25% area > 30 deg; "
              "Sedang: P90 >= 25 deg atau >= 10% area > 30 deg; selain itu Rendah. Lereng dari DTM 0,5 m.",
    "ambang_hujan_mm_24j": {"waspada": 50, "siaga": 100}, "bangunan": risiko}, indent=1))

# ================================================================ 3. kerapatan point cloud mentah
log("3. Kerapatan point cloud (estimasi dari sampel decimasi 1/8 x 8, grid 1 m)")
dsA = ogr.Open(str(AOI))
lyrA = dsA.GetLayer()
xmin, xmax, ymin, ymax = lyrA.GetExtent()
if not DENS.exists():
    pipe = {"pipeline": [{"type": "readers.las", "filename": p(LAZ_DENS)},
                         {"type": "writers.gdal", "filename": p(DENS), "resolution": 1.0, "output_type": "count",
                          "data_type": "float32", "nodata": -1, "override_srs": EPSG, "gdalopts": "COMPRESS=DEFLATE,TILED=YES",
                          "bounds": f"([{xmin:.3f},{xmax:.3f}],[{ymin:.3f},{ymax:.3f}])"}]}
    pf = H / "_sementara" / "pipeline_3_kerapatan.json"
    pf.write_text(json.dumps(pipe, indent=2))
    shutil.copy(pf, H / "pipeline_3_kerapatan.json")
    t = time.time()
    r = subprocess.run([PDAL, "pipeline", "--stream", p(pf)], capture_output=True, text=True)   # streaming: hemat RAM
    if r.returncode:
        log(r.stderr[-2000:])
        sys.exit("pdal gagal")
    log(f"   selesai dalam {(time.time() - t) / 60:.1f} menit")
dd = gdal.Open(str(DENS))
D = dd.GetRasterBand(1).ReadAsArray().astype("float32")
D[D < 0] = 0
# writers.gdal "count" menghitung titik dalam radius r = resolusi x sqrt(2) -> bagi luas lingkaran (pi r^2)
r_cnt = 1.0 * math.sqrt(2)
D *= FAKTOR / (math.pi * r_cnt ** 2)
aoi_d = mask_aoi(dd.GetGeoTransform(), dd.RasterXSize, dd.RasterYSize, dd.GetProjection())
dv = D[aoi_d]
void = aoi_d & (D == 0)
q = {"rata2_titik_per_m2": round(float(dv.mean()), 1), "median_titik_per_m2": round(float(np.median(dv)), 1),
     "p05_titik_per_m2": round(float(np.percentile(dv, 5)), 1), "p95_titik_per_m2": round(float(np.percentile(dv, 95)), 1),
     "luas_aoi_ha": round(float(aoi_d.sum()) / 1e4, 2), "luas_tanpa_data_ha": round(float(void.sum()) / 1e4, 2),
     "persen_tanpa_data": round(100 * float(void.sum()) / float(aoi_d.sum()), 2),
     "persen_sel_kurang_4_titik": round(100 * float(((D < 4) & aoi_d).sum()) / float(aoi_d.sum()), 2),
     "titik_per_m2_teoritis": round(364687326 / (float(aoi_d.sum())), 1),
     "metode_kerapatan": "estimasi: titik sampel decimasi 1/8 dalam radius 1,41 m x 8 / luas lingkaran (titik per m2)"}
log(f"   kerapatan: {q}")
# overlay kerapatan (ramp biru->kuning) dan void (merah)
stops = np.array([[0, 13, 8, 135], [10, 84, 2, 163], [20, 139, 10, 165], [30, 185, 50, 137], [40, 219, 92, 104],
                  [55, 244, 136, 73], [75, 254, 188, 43], [100, 240, 249, 33]], dtype="float32")
rgba = np.zeros(D.shape + (4,), dtype="uint8")
for i in range(3):
    rgba[:, :, i] = np.interp(np.clip(D, 0, 100), stops[:, 0], stops[:, i + 1]).astype("uint8")
rgba[:, :, 3] = np.where(aoi_d & (D > 0), 190, 0)
b_dens = rgba_ke_png(rgba, dd.GetGeoTransform(), dd.GetProjection(), "kerapatan_pc")
rv = np.zeros(D.shape + (4,), dtype="uint8")
rv[void] = (255, 23, 68, 200)
b_void = rgba_ke_png(rv, dd.GetGeoTransform(), dd.GetProjection(), "void_data")

# ================================================================ 4. statistik klasifikasi & raster
log("4. Statistik klasifikasi titik & raster")
r = subprocess.run([PDAL, "info", p(CLS), "--stats", "--dimensions", "Classification",
                    "--filters.stats.count=Classification"], capture_output=True, text=True)
kelas = {}
try:
    st = json.loads(r.stdout)["stats"]["statistic"][0]
    nama = {"1": "Non-ground (tak terklasifikasi)", "2": "Ground", "7": "Noise"}
    for c in st.get("counts", []):
        k, n = c.split("/")
        k = str(int(float(k)))
        kelas[nama.get(k, "Kelas " + k)] = int(n)
except Exception as e:
    log(f"   gagal membaca statistik kelas: {e}")
tot = sum(kelas.values()) or 1
kelas_persen = {k: round(100 * v / tot, 2) for k, v in kelas.items()}
log(f"   kelas: {kelas_persen}")


def rstat(path):
    ds = gdal.Open(str(path))
    a = ds.GetRasterBand(1).ReadAsArray().astype("float64")
    n = ds.GetRasterBand(1).GetNoDataValue()
    v = a[(a != n) & np.isfinite(a)] if n is not None else a[np.isfinite(a)]
    return {"min": round(float(v.min()), 2), "maks": round(float(v.max()), 2), "rata2": round(float(v.mean()), 2),
            "std": round(float(v.std()), 2), "resolusi_m": ds.GetGeoTransform()[1]}


info_laz = json.loads((H / "info_laz_mentah.json").read_text())["summary"]
out = {
    "point_cloud_mentah": {"jumlah_titik": info_laz.get("num_points"), "crs": "WGS 84 / UTM 50S (EPSG:32750)",
                           "referensi_tinggi": "tidak tercantum di header (perlu konfirmasi)", **q},
    "point_cloud_terklasifikasi": {"decimasi": "1 dari 8 titik", "jumlah_titik": tot, "jumlah_per_kelas": kelas,
                                   "persen_per_kelas": kelas_persen},
    "raster": {"DTM": rstat(DTM), "DSM": rstat(DSM), "nDSM": rstat(NDSM)},
    "lereng_luas_ha": kelas_lereng,
    "longsor_ringkas": ringkas,
    "overlay_wgs84": {"lereng_curam": b_lereng, "kerapatan_pc": b_dens, "void_data": b_void},
}
for tujuan in (H / "kualitas_data.json", WEB / "kualitas_data.json"):
    tujuan.write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
log("=== Tahap F selesai ===")
