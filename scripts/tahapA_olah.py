r"""
Tahap A - Spatial Data Preparation (KIPP IKN Digital Twin)

Jalankan dari "OSGeo4W Shell" (ikut terinstal bersama QGIS), di folder proyek:
    python scripts\tahapA_olah.py

Script ini pakai pdal.exe + GDAL Python yang sudah dibundel QGIS (QGIS >= 3.32).
Setiap langkah dilewati kalau output-nya sudah ada, jadi aman dijalankan ulang.
Hapus file di folder hasil\ kalau mau mengulang langkah tertentu.

Opsi (set sebelum menjalankan, contoh:  set DECIM=4):
    DECIM      ambil 1 dari tiap N titik (default 8; makin kecil makin rapat & berat RAM)
    RES        resolusi DTM/DSM dalam meter (default 0.5)
    RES_ORTHO  resolusi orthophoto GeoTIFF dalam meter (default 0.10)
"""
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from osgeo import gdal, ogr

gdal.UseExceptions()

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data_mentah" / "CROP AOI KIPP IKN 21 NOV"
LAZ = ROOT / "KIPP IKN_CROP_AOI_RESAMPLE 25CM-002.laz"
ECW = RAW / "ORTHO KIPP IKN_CROP_INC BGN.ecw"
AOI = RAW / "Shapefile AOI" / "aoi_crop.shp"
OUT = ROOT / "hasil"
TMP = OUT / "_sementara"
EPSG = "EPSG:32750"  # WGS 84 / UTM zone 50S (sama untuk LAZ, ortho, AOI)

DECIM = int(os.environ.get("DECIM", 8))
RES = float(os.environ.get("RES", 0.5))
RES_ORTHO = float(os.environ.get("RES_ORTHO", 0.10))
# window SMRF harus lebih besar dari setengah lebar gedung terbesar (gedung KIPP s.d. ~100 m)
SMRF_WINDOW = float(os.environ.get("SMRF_WINDOW", 60.0))
SMRF_SLOPE = float(os.environ.get("SMRF_SLOPE", 0.2))
CONTOUR_INTERVAL = 2.0
NODATA = -9999.0

OUT.mkdir(exist_ok=True)
TMP.mkdir(exist_ok=True)
LOG = open(OUT / "log_tahapA.txt", "a", encoding="utf-8")


def log(msg):
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    print(line, flush=True)
    LOG.write(line + "\n")
    LOG.flush()


def p(path):
    return str(path).replace("\\", "/")


def run(cmd, out_file=None):
    log("  > " + " ".join(cmd))
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        log(res.stdout[-3000:])
        log(res.stderr[-3000:])
        sys.exit(f"GAGAL: {' '.join(cmd[:2])} (lihat hasil\\log_tahapA.txt)")
    if out_file:
        Path(out_file).write_text(res.stdout, encoding="utf-8")
    return res.stdout


def pdal_pipeline(stages, name):
    f = TMP / f"pipeline_{name}.json"
    f.write_text(json.dumps({"pipeline": stages}, indent=2), encoding="utf-8")
    # salinan pipeline disimpan juga untuk lampiran laporan / repo
    shutil.copy(f, OUT / f"pipeline_{name}.json")
    t = time.time()
    run([PDAL, "pipeline", p(f)])
    log(f"  selesai {name} dalam {(time.time() - t) / 60:.1f} menit")


def need(path):
    if Path(path).exists():
        log(f"  (lewati, sudah ada: {Path(path).name})")
        return False
    return True


# ---------------------------------------------------------------- cek alat
PDAL = shutil.which("pdal")
if not PDAL:
    sys.exit("pdal tidak ditemukan. Jalankan script ini dari 'OSGeo4W Shell' bawaan QGIS 3.32+.")
for f in (LAZ, ECW, AOI):
    if not f.exists():
        sys.exit(f"File tidak ditemukan: {f}")
log(f"=== Tahap A mulai | DECIM={DECIM} RES={RES} m RES_ORTHO={RES_ORTHO} m SMRF window={SMRF_WINDOW} slope={SMRF_SLOPE} ===")
log("PDAL: " + run([PDAL, "--version"]).strip().splitlines()[-1] + " | GDAL " + gdal.__version__)

# ---------------------------------------------------------------- 1. info data mentah
log("1. Info header point cloud mentah")
if need(OUT / "info_laz_mentah.json"):
    run([PDAL, "info", "--summary", p(LAZ)], OUT / "info_laz_mentah.json")

# ---------------------------------------------------------------- 2. decimation (streaming, hemat RAM)
DEC = TMP / f"pc_decim{DECIM}.laz"
log(f"2. Decimation 1 dari {DECIM} titik (streaming)")
if need(DEC):
    pdal_pipeline([
        {"type": "readers.las", "filename": p(LAZ)},
        {"type": "filters.decimation", "step": DECIM},
        {"type": "writers.las", "filename": p(DEC), "a_srs": EPSG},
    ], "1_decimation")

# ---------------------------------------------------------------- 3. noise + ground + DTM/DSM mentah
CLS = OUT / "pointcloud_terklasifikasi.laz"
DTM_RAW = TMP / "dtm_raw.tif"
DSM_RAW = TMP / "dsm_raw.tif"
log("3. Filter noise (ELM + statistical outlier), klasifikasi ground (SMRF), DTM & DSM")
if need(CLS) or not DTM_RAW.exists() or not DSM_RAW.exists():
    raster_common = {
        "type": "writers.gdal", "resolution": RES, "data_type": "float32",
        "nodata": NODATA, "gdaldriver": "GTiff", "override_srs": EPSG,
        "gdalopts": "COMPRESS=DEFLATE,TILED=YES",
    }
    pdal_pipeline([
        {"type": "readers.las", "filename": p(DEC)},
        {"type": "filters.assign", "value": "Classification = 1"},
        {"type": "filters.elm", "cell": 10.0, "threshold": 1.0},
        {"type": "filters.outlier", "method": "statistical", "mean_k": 12, "multiplier": 2.5},
        {"type": "filters.smrf", "ignore": "Classification[7:7]",
         "slope": SMRF_SLOPE, "window": SMRF_WINDOW, "threshold": 0.5, "scalar": 1.25},
        {"type": "writers.las", "filename": p(CLS), "a_srs": EPSG},
        dict(raster_common, filename=p(DTM_RAW), output_type="idw", window_size=6,
             where="Classification == 2"),
        dict(raster_common, filename=p(DSM_RAW), output_type="max", window_size=2,
             where="Classification != 7"),
    ], "2_ground_dtm_dsm")

log("   statistik kelas titik")
if need(OUT / "info_kelas_titik.json"):
    run([PDAL, "info", p(CLS), "--stats", "--dimensions", "Classification,Z",
         "--filters.stats.enumerate=Classification"], OUT / "info_kelas_titik.json")


# ---------------------------------------------------------------- 4. isi gap + clip AOI
def fill_and_clip(src, dst, max_dist_px):
    tmp = TMP / (Path(dst).stem + "_fill.tif")
    gdal.Translate(str(tmp), str(src), creationOptions=["COMPRESS=DEFLATE", "TILED=YES"])
    ds = gdal.Open(str(tmp), gdal.GA_Update)
    gdal.FillNodata(ds.GetRasterBand(1), None, max_dist_px, 0)
    ds = None
    gdal.Warp(str(dst), str(tmp), cutlineDSName=str(AOI), cropToCutline=True,
              dstNodata=NODATA, creationOptions=["COMPRESS=DEFLATE", "TILED=YES", "PREDICTOR=3"])


DTM = OUT / "DTM_05m.tif"
DSM = OUT / "DSM_05m.tif"
NDSM = OUT / "nDSM_05m.tif"
log("4. Isi celah kecil & potong ke AOI -> DTM_05m.tif, DSM_05m.tif")
if need(DTM):
    fill_and_clip(DTM_RAW, DTM, max_dist_px=int(30 / RES))   # celah bangunan s.d. 30 m
if need(DSM):
    fill_and_clip(DSM_RAW, DSM, max_dist_px=int(5 / RES))

log("5. nDSM = DSM - DTM (tinggi objek di atas tanah)")
if need(NDSM):
    a = gdal.Open(str(DSM)); b = gdal.Open(str(DTM))
    dsm = a.GetRasterBand(1).ReadAsArray(); dtm = b.GetRasterBand(1).ReadAsArray()
    nd = np.where((dsm == NODATA) | (dtm == NODATA), NODATA, np.clip(dsm - dtm, 0, None)).astype("float32")
    o = gdal.GetDriverByName("GTiff").Create(str(NDSM), a.RasterXSize, a.RasterYSize, 1,
                                              gdal.GDT_Float32, ["COMPRESS=DEFLATE", "TILED=YES"])
    o.SetGeoTransform(a.GetGeoTransform()); o.SetProjection(a.GetProjection())
    o.GetRasterBand(1).WriteArray(nd); o.GetRasterBand(1).SetNoDataValue(NODATA)
    o = None

# ---------------------------------------------------------------- 5. turunan DTM
log("6. Hillshade, slope, kontur")
if need(OUT / "hillshade_05m.tif"):
    gdal.DEMProcessing(str(OUT / "hillshade_05m.tif"), str(DTM), "hillshade",
                       multiDirectional=True, creationOptions=["COMPRESS=DEFLATE"])
if need(OUT / "slope_05m_derajat.tif"):
    gdal.DEMProcessing(str(OUT / "slope_05m_derajat.tif"), str(DTM), "slope",
                       creationOptions=["COMPRESS=DEFLATE"])
KONTUR = OUT / f"kontur_{int(CONTOUR_INTERVAL)}m.gpkg"
if need(KONTUR):
    dtm2 = TMP / "dtm_2m.tif"
    gdal.Warp(str(dtm2), str(DTM), xRes=2, yRes=2, resampleAlg="average", dstNodata=NODATA)
    src = gdal.Open(str(dtm2))
    drv = ogr.GetDriverByName("GPKG")
    vds = drv.CreateDataSource(str(KONTUR))
    lyr = vds.CreateLayer("kontur", src.GetSpatialRef(), ogr.wkbLineString)
    lyr.CreateField(ogr.FieldDefn("id", ogr.OFTInteger))
    lyr.CreateField(ogr.FieldDefn("elev", ogr.OFTReal))
    gdal.ContourGenerate(src.GetRasterBand(1), CONTOUR_INTERVAL, 0, [], 1, NODATA, lyr, 0, 1)
    vds = None

# ---------------------------------------------------------------- 6. orthophoto ECW -> GeoTIFF
ORTHO = OUT / f"ortho_{int(RES_ORTHO * 100)}cm.tif"
log(f"7. Orthophoto ECW -> GeoTIFF {RES_ORTHO} m (COG, JPEG)")
if need(ORTHO):
    if gdal.GetDriverByName("ECW") is None:
        log("  !! GDAL ini tidak punya driver ECW. Buka ECW di QGIS lalu klik kanan layer > Export > "
            f"Save As GeoTIFF (resolusi {RES_ORTHO} m), simpan sebagai {ORTHO.name} di folder hasil.")
    else:
        e = gdal.Open(str(ECW))
        log(f"  ECW: {e.RasterXSize} x {e.RasterYSize} px, {e.RasterCount} band")
        gdal.Translate(str(ORTHO), e, format="COG", bandList=[1, 2, 3],
                       xRes=RES_ORTHO, yRes=RES_ORTHO, resampleAlg="average",
                       creationOptions=["COMPRESS=JPEG", "QUALITY=85", "BIGTIFF=IF_SAFER"])

# ---------------------------------------------------------------- ringkasan
log("8. Ringkasan")
for f in (DTM, DSM, NDSM):
    ds = gdal.Open(str(f))
    s = ds.GetRasterBand(1).ComputeStatistics(False)
    log(f"  {f.name}: {ds.RasterXSize}x{ds.RasterYSize} px, min={s[0]:.2f} max={s[1]:.2f} mean={s[2]:.2f}")
log("=== Tahap A selesai. Folder hasil\\_sementara boleh dihapus kalau ruang disk sempit. ===")
