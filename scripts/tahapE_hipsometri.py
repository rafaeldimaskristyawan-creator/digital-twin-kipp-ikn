r"""
Analisis genangan - kurva hipsometri DTM (Python murni + numpy, tanpa GDAL).

Menghasilkan web\data\hipsometri.json berisi, untuk tiap ketinggian z (bin 0,25 m):
  luas_bawah[z]  = luas area DTM dengan elevasi < z (m2)
  zsum_bawah[z]  = jumlah (elevasi x luas sel) untuk sel < z (m3)
Volume tampungan sampai muka air h (model "bathtub"):
  S(h) = h * luas_bawah(h) - zsum_bawah(h)
Dipakai aplikasi web untuk mengubah volume limpasan hujan -> tinggi muka air genangan.

Jalankan:  python scripts\tahapE_hipsometri.py
"""
import json
import struct
import zlib
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DTM = ROOT / "hasil" / "DTM_05m.tif"
OUT = ROOT / "web" / "data" / "hipsometri.json"
BIN = 0.25


def baca_geotiff_float32(path):
    b = path.read_bytes()
    bo = "<" if b[:2] == b"II" else ">"
    assert struct.unpack(bo + "H", b[2:4])[0] == 42, "hanya TIFF klasik yang didukung"
    ifd = struct.unpack(bo + "I", b[4:8])[0]
    n = struct.unpack(bo + "H", b[ifd:ifd + 2])[0]
    size = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 11: 4, 12: 8, 16: 8}
    fmt = {1: "B", 2: "c", 3: "H", 4: "I", 5: "II", 11: "f", 12: "d", 16: "Q"}
    tags = {}
    for i in range(n):
        e = ifd + 2 + 12 * i
        tag, typ, cnt = struct.unpack(bo + "HHI", b[e:e + 8])
        nbytes = size[typ] * cnt
        off = e + 8 if nbytes <= 4 else struct.unpack(bo + "I", b[e + 8:e + 12])[0]
        raw = b[off:off + nbytes]
        if typ == 2:
            tags[tag] = raw.rstrip(b"\0").decode()
        elif typ == 5:
            tags[tag] = struct.unpack(bo + "%dI" % (2 * cnt), raw)
        else:
            tags[tag] = struct.unpack(bo + fmt[typ] * cnt, raw)
    W, H = tags[256][0], tags[257][0]
    assert tags[259][0] in (8, 32946), "kompresi harus DEFLATE"
    pred = tags.get(317, (1,))[0]
    tw, th = tags[322][0], tags[323][0]
    offs, cnts = tags[324], tags[325]
    nodata = float(tags[42113]) if 42113 in tags else None
    scale, tie = tags[33550], tags[33922]
    arr = np.full((H, W), np.nan, dtype="float32")
    tx = (W + tw - 1) // tw
    for k, (o, c) in enumerate(zip(offs, cnts)):
        raw = np.frombuffer(zlib.decompress(b[o:o + c]), dtype=np.uint8)
        if pred == 3:
            rows = raw.reshape(th, tw * 4)
            rows = np.cumsum(rows, axis=1, dtype=np.uint64).astype(np.uint8)   # undo differencing (mod 256)
            planes = rows.reshape(th, 4, tw)                                      # byte-plane MSB..LSB
            tile = planes.transpose(0, 2, 1).copy().view(">f4").reshape(th, tw)
        else:
            tile = raw.view(bo + "f4").reshape(th, tw)
        r0, c0 = (k // tx) * th, (k % tx) * tw
        h_, w_ = min(th, H - r0), min(tw, W - c0)
        arr[r0:r0 + h_, c0:c0 + w_] = tile[:h_, :w_]
    if nodata is not None:
        arr[arr == nodata] = np.nan
    return arr, scale, tie


z, scale, tie = baca_geotiff_float32(DTM)
cell = scale[0] * scale[1]
v = z[np.isfinite(z)].astype("float64")
print(f"DTM {z.shape}, sel valid {v.size}, luas {v.size * cell / 1e6:.3f} km2, z {v.min():.2f}..{v.max():.2f}")
edges = np.arange(np.floor(v.min() / BIN) * BIN, np.ceil(v.max() / BIN) * BIN + BIN, BIN)
cnt, _ = np.histogram(v, bins=edges)
zs, _ = np.histogram(v, bins=edges, weights=v)
luas_bawah = np.concatenate([[0], np.cumsum(cnt)]) * cell
zsum_bawah = np.concatenate([[0], np.cumsum(zs)]) * cell
out = {
    "keterangan": "Kurva hipsometri DTM_05m (AOI). S(h)=h*luas_bawah-zsum_bawah (model bathtub).",
    "bin_m": BIN, "luas_sel_m2": cell, "luas_total_m2": float(v.size * cell),
    "z_min": float(v.min()), "z_max": float(v.max()),
    "z_p01": float(np.percentile(v, 1)), "z_p05": float(np.percentile(v, 5)), "z_median": float(np.median(v)),
    "z": [round(float(e), 3) for e in edges],
    "luas_bawah": [round(float(a), 1) for a in luas_bawah],
    "zsum_bawah": [round(float(a), 1) for a in zsum_bawah],
}
OUT.write_text(json.dumps(out, separators=(",", ":")))
print("tersimpan:", OUT, "| p01", round(out["z_p01"], 2), "p05", round(out["z_p05"], 2), "median", round(out["z_median"], 2))
