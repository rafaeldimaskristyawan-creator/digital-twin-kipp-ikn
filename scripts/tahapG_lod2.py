r"""
Tahap G - Rekonstruksi bangunan LOD2 berbasis model (model-driven roof reconstruction).

Untuk tiap footprint LOD1:
  1. Ambil piksel DSM 0,5 m di dalam footprint (dikikis 1 m dari tepi) dengan nDSM > 2 m.
  2. Bangun persegi panjang minimum (MRR) -> sumbu u (sisi panjang) & v (sisi pendek).
  3. Fit 5 model atap standar CityGML dengan least-squares (2 iterasi, buang outlier > 2 sigma):
       datar  z = a
       shed   z = a + b u + c v
       pelana z = a - b |v|            (bubungan sejajar sisi panjang)
       pelana2 z = a - b |u|           (bubungan sejajar sisi pendek)
       limasan z = a - b max(|v|, |u| - (L-W)/2)
  3b. Atap datar dengan RMSE > 1,5 m (gedung bertingkat/podium+menara) -> model "bertingkat":
       grid 2 m searah sumbu bangunan, tinggi sel = median DSM, dikelompokkan k-means 1D (<= 4 level,
       level yang berselisih < 2,5 m digabung), lalu digabung menjadi blok persegi (greedy meshing).
  4. Pilih model: atap non-datar hanya dipilih bila RMSE <= 0,75 x RMSE datar, kemiringan 8-55 derajat
     dan beda tinggi bubungan-lisplang >= 0,8 m. Footprint yang tidak cukup persegi (rasio luas/MRR < 0,75)
     dimodelkan atap datar dengan footprint aslinya.
  5. Buat geometri (dinding, atap, lantai) dan simpan:
       web\data\bangunan_lod2.json        (permukaan 3D WGS84 + tinggi MSL, untuk CesiumJS)
       hasil\bangunan_lod2.city.json       (CityJSON 1.1, EPSG:32750, LOD2 dengan semantik permukaan)
       hasil\bangunan_lod2_ringkasan.csv

Jalankan:  python scripts\tahapG_lod2.py   (Python + numpy; tanpa GDAL)
"""
import csv
import json
import math
import sqlite3
import struct
import zlib
from pathlib import Path

import numpy as np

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



ROOT = Path(__file__).resolve().parent.parent
H = ROOT / "hasil"
WEB = ROOT / "web" / "data"


# ---------------------------------------------------------------- pembaca GeoTIFF (tiled, DEFLATE)
def baca_tif(path):
    b = path.read_bytes()
    bo = "<" if b[:2] == b"II" else ">"
    ifd = struct.unpack(bo + "I", b[4:8])[0]
    n = struct.unpack(bo + "H", b[ifd:ifd + 2])[0]
    size = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 11: 4, 12: 8, 16: 8}
    fmt = {1: "B", 3: "H", 4: "I", 11: "f", 12: "d", 16: "Q"}
    tags = {}
    for i in range(n):
        e = ifd + 2 + 12 * i
        tag, typ, cnt = struct.unpack(bo + "HHI", b[e:e + 8])
        nb = size[typ] * cnt
        off = e + 8 if nb <= 4 else struct.unpack(bo + "I", b[e + 8:e + 12])[0]
        raw = b[off:off + nb]
        tags[tag] = raw.rstrip(b"\0").decode() if typ == 2 else struct.unpack(bo + fmt.get(typ, "B") * cnt, raw) if typ != 5 else None
    W, Hh = tags[256][0], tags[257][0]
    pred = tags.get(317, (1,))[0]
    tw, th = tags[322][0], tags[323][0]
    arr = np.full((Hh, W), np.nan, dtype="float32")
    tx = (W + tw - 1) // tw
    for k, (o, c) in enumerate(zip(tags[324], tags[325])):
        raw = np.frombuffer(zlib.decompress(b[o:o + c]), dtype=np.uint8)
        if pred == 3:
            rows = np.cumsum(raw.reshape(th, tw * 4), axis=1, dtype=np.uint64).astype(np.uint8)
            tile = rows.reshape(th, 4, tw).transpose(0, 2, 1).copy().view(">f4").reshape(th, tw)
        else:
            tile = raw.view(bo + "f4").reshape(th, tw)
        r0, c0 = (k // tx) * th, (k % tx) * tw
        arr[r0:r0 + min(th, Hh - r0), c0:c0 + min(tw, W - c0)] = tile[:min(th, Hh - r0), :min(tw, W - c0)]
    nd = float(tags[42113]) if 42113 in tags else None
    if nd is not None:
        arr[arr == nd] = np.nan
    sc, tie = tags[33550], tags[33922]
    return arr, (tie[3], sc[0], tie[4], -sc[1])   # x0, dx, y0, dy


# ---------------------------------------------------------------- footprint dari GeoPackage
def baca_footprint(path):
    con = sqlite3.connect(path)
    tbl, gcol = con.execute("select table_name, column_name from gpkg_geometry_columns").fetchone()
    cols = [r[1] for r in con.execute(f'pragma table_info("{tbl}")')]
    out = []
    for row in con.execute(f'select * from "{tbl}"'):
        d = dict(zip(cols, row))
        blob = d[gcol]
        env = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(blob[3] >> 1) & 7]
        w = blob[8 + env:]
        bo = "<" if w[0] == 1 else ">"
        typ = struct.unpack(bo + "I", w[1:5])[0] % 1000
        off = 5
        if typ == 6:                       # MultiPolygon -> ambil poligon pertama
            off += 4
            bo = "<" if w[off] == 1 else ">"
            off += 5
        nring = struct.unpack(bo + "I", w[off:off + 4])[0]
        off += 4
        rings = []
        for _ in range(nring):
            npt = struct.unpack(bo + "I", w[off:off + 4])[0]
            off += 4
            pts = np.frombuffer(w[off:off + 16 * npt], dtype=bo + "f8").reshape(npt, 2).copy()
            off += 16 * npt
            rings.append(pts)
        out.append({k: v for k, v in d.items() if k not in (gcol, "fid")} | {"rings": rings})
    return out


def di_poligon(x, y, ring):
    """Ray casting tervektorisasi."""
    inside = np.zeros(x.shape, dtype=bool)
    xs, ys = ring[:, 0], ring[:, 1]
    j = len(ring) - 1
    for i in range(len(ring)):
        cond = ((ys[i] > y) != (ys[j] > y)) & (x < (xs[j] - xs[i]) * (y - ys[i]) / (ys[j] - ys[i] + 1e-12) + xs[i])
        inside ^= cond
        j = i
    return inside


def jarak_ke_tepi(x, y, ring):
    d = np.full(x.shape, np.inf)
    for i in range(len(ring) - 1):
        (x1, y1), (x2, y2) = ring[i], ring[i + 1]
        dx, dy = x2 - x1, y2 - y1
        t = np.clip(((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy + 1e-12), 0, 1)
        d = np.minimum(d, np.hypot(x - (x1 + t * dx), y - (y1 + t * dy)))
    return d


def hull(p):
    p = sorted(map(tuple, p))
    def cross(o, a, b): return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for q in p:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], q) <= 0: lo.pop()
        lo.append(q)
    for q in reversed(p):
        while len(up) >= 2 and cross(up[-2], up[-1], q) <= 0: up.pop()
        up.append(q)
    return np.array(lo[:-1] + up[:-1])


def mrr(ring):
    h = hull(ring)
    best = None
    for i in range(len(h)):
        e = h[(i + 1) % len(h)] - h[i]
        a = math.atan2(e[1], e[0])
        c, s = math.cos(a), math.sin(a)
        u = h[:, 0] * c + h[:, 1] * s
        v = -h[:, 0] * s + h[:, 1] * c
        area = (u.max() - u.min()) * (v.max() - v.min())
        if best is None or area < best[0]:
            best = (area, a, u.min(), u.max(), v.min(), v.max())
    area, a, u0, u1, v0, v1 = best
    if (u1 - u0) < (v1 - v0):           # pastikan u = sisi panjang
        a += math.pi / 2
        c, s = math.cos(a), math.sin(a)
        u = h[:, 0] * c + h[:, 1] * s
        v = -h[:, 0] * s + h[:, 1] * c
        u0, u1, v0, v1 = u.min(), u.max(), v.min(), v.max()
    c, s = math.cos(a), math.sin(a)
    uc, vc = (u0 + u1) / 2, (v0 + v1) / 2
    cx, cy = uc * c - vc * s, uc * s + vc * c
    return {"cx": cx, "cy": cy, "ang": a, "L": u1 - u0, "W": v1 - v0, "area": area}


def lsq(X, z):
    keep = np.ones(len(z), bool)
    for _ in range(2):
        coef, *_ = np.linalg.lstsq(X[keep], z[keep], rcond=None)
        r = z - X @ coef
        sd = r[keep].std() or 1e-6
        keep = np.abs(r) < 2 * sd
    return coef, float(np.sqrt(np.mean(r[keep] ** 2)))


def kmeans1d(x, k):
    c = np.quantile(x, np.linspace(0.1, 0.9, k))
    for _ in range(30):
        lab = np.argmin(np.abs(x[:, None] - c[None, :]), axis=1)
        c = np.array([np.median(x[lab == i]) if np.any(lab == i) else c[i] for i in range(k)])
    return np.sort(np.unique(np.round(c, 2)))


def bertingkat(f, M, ring, sel=2.5):
    """Grid sel 2 m searah sumbu MRR -> level tinggi -> blok persegi (u0,u1,v0,v1,z)."""
    ca, sa = math.cos(M["ang"]), math.sin(M["ang"])
    nu, nv = max(1, int(math.ceil(M["L"] / sel))), max(1, int(math.ceil(M["W"] / sel)))
    uu = -M["L"] / 2 + (np.arange(nu) + 0.5) * M["L"] / nu
    vv = -M["W"] / 2 + (np.arange(nv) + 0.5) * M["W"] / nv
    U, V = np.meshgrid(uu, vv)
    X, Y = M["cx"] + U * ca - V * sa, M["cy"] + U * sa + V * ca
    inside = di_poligon(X, Y, ring)
    hz = np.full(U.shape, np.nan)
    smp = []
    for a in (-0.6, 0, 0.6):
        for b in (-0.6, 0, 0.6):
            xs, ys = X + a * ca - b * sa, Y + a * sa + b * ca
            cc = np.clip(((xs - x0) / dx).astype(int), 0, dsm.shape[1] - 1)
            rr = np.clip(((ys - y0) / dy).astype(int), 0, dsm.shape[0] - 1)
            zz = dsm[rr, cc].astype("float64")
            gg = dtm[rr, cc].astype("float64")
            zz[~(zz - gg > 2.0)] = np.nan
            smp.append(zz)
    with np.errstate(all="ignore"):
        import warnings
        warnings.simplefilter("ignore")
        hz = np.nanmedian(np.stack(smp), axis=0)
    ok = inside & np.isfinite(hz)
    if ok.sum() < 10:
        return None
    lv = kmeans1d(hz[ok], 4)
    gab = [lv[0]]
    for v_ in lv[1:]:
        if v_ - gab[-1] >= 2.5:
            gab.append(v_)
    lv = np.array(gab)
    lab = np.full(U.shape, -1)
    lab[ok] = np.argmin(np.abs(hz[ok][:, None] - lv[None, :]), axis=1)
    # sel di dalam footprint tanpa data atap -> level terendah (lantai dasar)
    lab[inside & ~ok] = 0
    # haluskan label (filter mayoritas 3x3, 3 kali) agar blok tidak terfragmentasi oleh noise
    for _ in range(3):
        pad = np.pad(lab, 1, constant_values=-1)
        st = np.stack([pad[a:a + lab.shape[0], b:b + lab.shape[1]] for a in range(3) for b in range(3)])
        cnt = np.stack([(st == k).sum(0) for k in range(len(lv))])
        maj = np.argmax(cnt, 0)
        lab = np.where(inside, np.where(cnt.max(0) >= 5, maj, lab), -1)
    tinggi = np.array([np.median(hz[ok][lab[ok] == i]) if np.any(lab[ok] == i) else lv[i] for i in range(len(lv))])
    used = np.zeros(lab.shape, bool)
    rects = []
    H_, W_ = lab.shape
    for i in range(H_):
        for j in range(W_):
            if used[i, j] or lab[i, j] < 0:
                continue
            k = lab[i, j]
            w = 1
            while j + w < W_ and not used[i, j + w] and lab[i, j + w] == k:
                w += 1
            h = 1
            while i + h < H_ and all((not used[i + h, j + t]) and lab[i + h, j + t] == k for t in range(w)):
                h += 1
            used[i:i + h, j:j + w] = True
            du, dv = M["L"] / nu, M["W"] / nv
            rects.append((-M["L"] / 2 + j * du, -M["L"] / 2 + (j + w) * du, -M["W"] / 2 + i * dv, -M["W"] / 2 + (i + h) * dv, float(tinggi[k])))
    return rects


# ---------------------------------------------------------------- muat data
dsm, gt = baca_tif(H / "DSM_05m.tif")
dtm, _ = baca_tif(H / "DTM_05m.tif")
x0, dx, y0, dy = gt
fps = baca_footprint(H / "bangunan_lod1.gpkg")
print(f"DSM {dsm.shape}, {len(fps)} footprint")

hasil, ringkas = [], []
for f in fps:
    ring = f["rings"][0]
    minx, miny = ring.min(0)
    maxx, maxy = ring.max(0)
    c0, c1 = int((minx - x0) / dx), int((maxx - x0) / dx) + 1
    r0, r1 = int((maxy - y0) / dy), int((miny - y0) / dy) + 1
    cc, rr = np.meshgrid(np.arange(c0, c1), np.arange(r0, r1))
    px, py = x0 + (cc + 0.5) * dx, y0 + (rr + 0.5) * dy
    m = di_poligon(px, py, ring) & (jarak_ke_tepi(px, py, ring) > 1.0)
    Z = dsm[r0:r1, c0:c1][m]
    G = dtm[r0:r1, c0:c1][m]
    ok = np.isfinite(Z) & np.isfinite(G) & (Z - G > 2.0)
    base = float(f["z_dasar_m"])
    M = mrr(ring)
    rect = (f["luas_m2"] / M["area"]) if M["area"] else 0
    ca, sa = math.cos(M["ang"]), math.sin(M["ang"])
    u = (px[m][ok] - M["cx"]) * ca + (py[m][ok] - M["cy"]) * sa
    v = -(px[m][ok] - M["cx"]) * sa + (py[m][ok] - M["cy"]) * ca
    z = Z[ok].astype("float64")
    L, W = M["L"], M["W"]
    model, par = "datar", {"a": float(np.median(z)) if len(z) else base + f["tinggi_m"]}
    rmse = {}
    if len(z) >= 30:
        one = np.ones_like(z)
        fits = {
            "datar": lsq(one[:, None], z),
            "shed": lsq(np.c_[one, u, v], z),
            "pelana": lsq(np.c_[one, -np.abs(v)], z),
            "pelana2": lsq(np.c_[one, -np.abs(u)], z),
            "limasan": lsq(np.c_[one, -np.maximum(np.abs(v), np.abs(u) - (L - W) / 2)], z),
        }
        rmse = {k: round(v_[1], 3) for k, v_ in fits.items()}
        par = {"a": float(fits["datar"][0][0])}
        if rect >= 0.75:
            kandidat = []
            for k in ("shed", "pelana", "pelana2", "limasan"):
                coef, e = fits[k]
                if k == "shed":
                    slope = math.hypot(coef[1], coef[2])
                    drop = slope * math.hypot(L, W) / 2
                else:
                    slope = coef[1]
                    drop = slope * (L / 2 if k == "pelana2" else W / 2)
                deg = math.degrees(math.atan(abs(slope)))
                if slope > 0 and 8 <= deg <= 55 and drop >= 0.8 and e <= 0.75 * fits["datar"][1]:
                    kandidat.append((e, k, coef, deg))
            if kandidat:
                e, model, coef, deg = min(kandidat)
                par = {"a": float(coef[0]), "b": float(coef[1]), "c": float(coef[2]) if model == "shed" else 0.0, "pitch": round(deg, 1)}
    blok = None
    if model == "datar" and rmse.get("datar", 0) > 1.5 and len(z) >= 100:
        blok = bertingkat(f, M, ring)
        if blok:
            model = "bertingkat"
            par = {"a": max(b_[4] for b_ in blok), "level": sorted({round(b_[4], 1) for b_ in blok})}
    hasil.append({"f": f, "M": M, "rect": rect, "model": model, "par": par, "base": base, "rmse": rmse, "n": int(len(z)), "blok": blok,
                  "uvz": (u, v, z)})
    ringkas.append([f["id"], model, round(rect, 2), round(L, 1), round(W, 1), par.get("pitch", 0), rmse.get(model, ""), rmse.get("datar", ""), len(z)])
    print(f"{f['id']}: {model:10s} blok={len(hasil[-1]['blok'] or [])} rect={rect:.2f} L={L:5.1f} W={W:5.1f} pitch={par.get('pitch', 0)} rmse={rmse.get(model, '-')}/{rmse.get('datar', '-')}")


# ---------------------------------------------------------------- validasi akurasi atap vs DSM
def z_model(h, u, v):
    p, model = h["par"], h["model"]
    L2, W2 = h["M"]["L"] / 2, h["M"]["W"] / 2
    if model == "bertingkat":
        out = np.full(u.shape, np.nan)
        for (u0, u1, v0, v1, zt) in h["blok"]:
            out[(u >= u0) & (u <= u1) & (v >= v0) & (v <= v1)] = zt
        return out
    if model == "datar": return np.full(u.shape, p["a"])
    if model == "shed": return p["a"] + p["b"] * u + p["c"] * v
    if model == "pelana": return p["a"] - p["b"] * np.abs(v)
    if model == "pelana2": return p["a"] - p["b"] * np.abs(u)
    return p["a"] - p["b"] * np.maximum(np.abs(v), np.abs(u) - (L2 - W2))


validasi = {}
for h in hasil:
    u, v, z = h["uvz"]
    if len(z) < 10:
        continue
    z1 = h["base"] + float(h["f"]["tinggi_m"])                # LOD1: blok datar di median nDSM
    r1 = z - z1
    z2 = z_model(h, u, v)
    ok = np.isfinite(z2)
    r2 = z[ok] - z2[ok]
    validasi[h["f"]["id"]] = {
        "rmse_lod1_m": round(float(np.sqrt(np.mean(r1 ** 2))), 2), "rmse_lod2_m": round(float(np.sqrt(np.mean(r2 ** 2))), 2),
        "mae_lod2_m": round(float(np.mean(np.abs(r2))), 2), "bias_lod2_m": round(float(np.mean(r2)), 2),
        "persen_dalam_1m_lod2": round(100 * float(np.mean(np.abs(r2) <= 1.0)), 1),
        "persen_dalam_1m_lod1": round(100 * float(np.mean(np.abs(r1) <= 1.0)), 1), "piksel": int(len(z))}
v1 = np.array([x["rmse_lod1_m"] for x in validasi.values()])
v2 = np.array([x["rmse_lod2_m"] for x in validasi.values()])
w = np.array([x["piksel"] for x in validasi.values()])
ringkasan_val = {
    "metode": "Residual DSM 0,5 m (piksel atap, nDSM>2 m, 1 m dari tepi) terhadap permukaan atap model",
    "rmse_lod1_median_m": round(float(np.median(v1)), 2), "rmse_lod2_median_m": round(float(np.median(v2)), 2),
    "rmse_lod1_tertimbang_m": round(float(np.sqrt(np.sum(w * v1 ** 2) / w.sum())), 2),
    "rmse_lod2_tertimbang_m": round(float(np.sqrt(np.sum(w * v2 ** 2) / w.sum())), 2),
    "persen_bangunan_lod2_lebih_baik": round(100 * float(np.mean(v2 < v1)), 1),
    "persen_piksel_dalam_1m_lod1": round(float(np.average([x["persen_dalam_1m_lod1"] for x in validasi.values()], weights=w)), 1),
    "persen_piksel_dalam_1m_lod2": round(float(np.average([x["persen_dalam_1m_lod2"] for x in validasi.values()], weights=w)), 1),
}
print("VALIDASI:", ringkasan_val)


# ---------------------------------------------------------------- geometri permukaan
def permukaan(h):
    """Daftar (jenis, [(x,y,z),...]) dalam UTM + MSL."""
    f, M, model, p, base = h["f"], h["M"], h["model"], h["par"], h["base"]
    ca, sa = math.cos(M["ang"]), math.sin(M["ang"])
    to_xy = lambda u, v: (M["cx"] + u * ca - v * sa, M["cy"] + u * sa + v * ca)
    L2, W2 = M["L"] / 2, M["W"] / 2
    S = []
    if model == "datar" and h["rect"] < 0.75:
        ring = [tuple(q) for q in h["f"]["rings"][0][:-1]]
        top = p["a"]
        S.append(("RoofSurface", [(x, y, top) for x, y in ring]))
        for i in range(len(ring)):
            (xa, ya), (xb, yb) = ring[i], ring[(i + 1) % len(ring)]
            S.append(("WallSurface", [(xa, ya, base), (xb, yb, base), (xb, yb, top), (xa, ya, top)]))
        S.append(("GroundSurface", [(x, y, base) for x, y in reversed(ring)]))
        return S

    if model == "bertingkat":
        for (u0, u1, v0, v1, zt) in h["blok"]:
            C4 = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
            S.append(("RoofSurface", [(*to_xy(u, v), zt) for u, v in C4]))
            for i in range(4):
                (ua, va), (ub, vb) = C4[i], C4[(i + 1) % 4]
                S.append(("WallSurface", [(*to_xy(ua, va), base), (*to_xy(ub, vb), base), (*to_xy(ub, vb), zt), (*to_xy(ua, va), zt)]))
            S.append(("GroundSurface", [(*to_xy(u, v), base) for u, v in reversed(C4)]))
        return S

    def zroof(u, v):
        if model == "datar": return p["a"]
        if model == "shed": return p["a"] + p["b"] * u + p["c"] * v
        if model == "pelana": return p["a"] - p["b"] * abs(v)
        if model == "pelana2": return p["a"] - p["b"] * abs(u)
        return p["a"] - p["b"] * max(abs(v), abs(u) - (L2 - W2))

    C = [(-L2, -W2), (L2, -W2), (L2, W2), (-L2, W2)]      # sudut CCW
    P = lambda u, v: (*to_xy(u, v), zroof(u, v))
    if model in ("datar", "shed"):
        S.append(("RoofSurface", [P(u, v) for u, v in C]))
        for i in range(4):
            (ua, va), (ub, vb) = C[i], C[(i + 1) % 4]
            S.append(("WallSurface", [(*to_xy(ua, va), base), (*to_xy(ub, vb), base), P(ub, vb), P(ua, va)]))
    elif model == "pelana":
        S += [("RoofSurface", [P(-L2, -W2), P(L2, -W2), P(L2, 0), P(-L2, 0)]),
              ("RoofSurface", [P(L2, W2), P(-L2, W2), P(-L2, 0), P(L2, 0)])]
        for (ua, va), (ub, vb) in [(C[0], C[1]), (C[2], C[3])]:
            S.append(("WallSurface", [(*to_xy(ua, va), base), (*to_xy(ub, vb), base), P(ub, vb), P(ua, va)]))
        for (ua, va), (ub, vb) in [(C[1], C[2]), (C[3], C[0])]:   # dinding ujung (segilima)
            S.append(("WallSurface", [(*to_xy(ua, va), base), (*to_xy(ub, vb), base), P(ub, vb), P(ua, 0), P(ua, va)]))
    elif model == "pelana2":
        S += [("RoofSurface", [P(L2, -W2), P(L2, W2), P(0, W2), P(0, -W2)]),
              ("RoofSurface", [P(-L2, W2), P(-L2, -W2), P(0, -W2), P(0, W2)])]
        for (ua, va), (ub, vb) in [(C[1], C[2]), (C[3], C[0])]:
            S.append(("WallSurface", [(*to_xy(ua, va), base), (*to_xy(ub, vb), base), P(ub, vb), P(ua, va)]))
        for (ua, va), (ub, vb) in [(C[0], C[1]), (C[2], C[3])]:
            S.append(("WallSurface", [(*to_xy(ua, va), base), (*to_xy(ub, vb), base), P(ub, vb), P(0, va), P(ua, va)]))
    else:  # limasan
        d = L2 - W2
        S += [("RoofSurface", [P(-L2, -W2), P(L2, -W2), P(d, 0), P(-d, 0)]),
              ("RoofSurface", [P(L2, W2), P(-L2, W2), P(-d, 0), P(d, 0)]),
              ("RoofSurface", [P(L2, -W2), P(L2, W2), P(d, 0)]),
              ("RoofSurface", [P(-L2, W2), P(-L2, -W2), P(-d, 0)])]
        for i in range(4):
            (ua, va), (ub, vb) = C[i], C[(i + 1) % 4]
            S.append(("WallSurface", [(*to_xy(ua, va), base), (*to_xy(ub, vb), base), P(ub, vb), P(ua, va)]))
    S.append(("GroundSurface", [(*to_xy(u, v), base) for u, v in reversed(C)]))
    return S


NAMA = {"bertingkat": "Datar bertingkat (stepped)", "datar": "Datar (flat)", "shed": "Miring (shed)", "pelana": "Pelana (gable)", "pelana2": "Pelana (gable)", "limasan": "Limasan (hip)"}
web, city_obj, verts, vidx = [], {}, [], {}


def vid(x, y, z):
    k = (round(x, 3), round(y, 3), round(z, 3))
    if k not in vidx:
        vidx[k] = len(verts)
        verts.append([round(x * 1000), round(y * 1000), round(z * 1000)])
    return vidx[k]


for h in hasil:
    f, S = h["f"], permukaan(h)
    tinggi_atap = max(z for _, poly in S for *_, z in poly)
    tinggi_lis = min(z for t, poly in S if t == "RoofSurface" for *_, z in poly)
    attr = {k: f[k] for k in ("id", "nama", "jenis", "tinggi_m", "z_dasar_m", "luas_m2", "lantai_est")}
    attr.update({"bentuk_atap": NAMA[h["model"]], "kemiringan_atap_deg": h["par"].get("pitch", 0),
                 "z_bubungan_m": round(tinggi_atap, 2), "z_lisplang_m": round(tinggi_lis, 2),
                 "rmse_atap_m": h["rmse"].get(h["model"]), "rmse_datar_m": h["rmse"].get("datar"),
                 "rasio_persegi": round(h["rect"], 2), "piksel_atap": h["n"]})
    attr.update(validasi.get(f["id"], {}))
    web.append({"id": f["id"], "atribut": attr, "permukaan": [
        {"jenis": t, "titik": [[*utm_to_ll(x, y), round(z, 2)] for x, y, z in poly]} for t, poly in S]})
    shell, sem_vals, sem_idx = [], [], []
    for t, poly in S:
        shell.append([[vid(x, y, z) for x, y, z in poly]])
        sem_idx.append(["RoofSurface", "WallSurface", "GroundSurface"].index(t))
    city_obj[f["id"]] = {"type": "Building", "attributes": attr, "geometry": [{
        "type": "Solid", "lod": "2", "boundaries": [shell],
        "semantics": {"surfaces": [{"type": "RoofSurface"}, {"type": "WallSurface"}, {"type": "GroundSurface"}], "values": [sem_idx]}}]}

(WEB / "bangunan_lod2.json").write_text(json.dumps({"keterangan": "LOD2 model-driven; tinggi = MSL (DTM)", "validasi": ringkasan_val, "bangunan": web},
                                                   separators=(",", ":")))
cj = {"type": "CityJSON", "version": "1.1",
      "transform": {"scale": [0.001, 0.001, 0.001], "translate": [0, 0, 0]},
      "metadata": {"title": "Bangunan LOD2 KIPP IKN (rekonstruksi model-driven dari point cloud)",
                   "referenceSystem": "https://www.opengis.net/def/crs/EPSG/0/32750"},
      "CityObjects": city_obj, "vertices": verts}
(H / "bangunan_lod2.city.json").write_text(json.dumps(cj))
with open(H / "bangunan_lod2_ringkasan.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["id", "bentuk_atap", "rasio_persegi", "panjang_m", "lebar_m", "kemiringan_deg", "rmse_model_m", "rmse_datar_m", "piksel"])
    w.writerows(ringkas)
(H / "validasi_lod2.json").write_text(json.dumps({"ringkasan": ringkasan_val, "per_bangunan": validasi}, indent=1))
from collections import Counter
print("Ringkasan bentuk atap:", Counter(h["model"] for h in hasil))
