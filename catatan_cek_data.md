# Catatan Cek Data – KIPP IKN Digital Twin (Tahap A)

Dicek 29 Nov 2026 dari header file (belum membaca isi titik).

## Sistem koordinat
| Data | CRS | Catatan |
|---|---|---|
| `KIPP IKN_CROP_AOI_RESAMPLE 25CM.laz` | WGS 84 / UTM zone 50S (EPSG:32750) | dari GeoKeys LAS |
| `ORTHO KIPP IKN_CROP_INC BGN.ecw` | WGS 84 / UTM zone 50S | dari .prj |
| `Shapefile AOI/aoi_crop.shp` | WGS 84 / UTM zone 50S | .prj identik dengan ortho |

Ketiganya **konsisten secara horizontal**, tidak perlu reproyeksi.

## Point cloud 25 cm
- Format LAS 1.2, point format 3 (XYZ + intensity + GPS time + RGB), dibuat dengan Global Mapper
- Jumlah titik: **364.687.326**
- Skala koordinat 0,001 m
- Batas X 466169,73 – 469120,96; Y 9890784,78 – 9894206,75 (≈ 2,95 × 3,42 km ≈ 10 km²) → rata-rata ±36 titik/m²
- Rentang Z: **−27,39 s.d. 185,82 m**. Nilai minimum negatif hampir pasti noise (titik rendah palsu), jadi perlu filter noise.
- **Referensi tinggi tidak dicantumkan** di header (tidak ada vertical CRS). Perlu dikonfirmasi ke dosen/asisten apakah tinggi ellipsoid atau orthometrik (EGM2008/geoid lokal), lalu dicatat sebagai keterbatasan di laporan.

## Orthophoto
- Ukuran piksel **5,1 cm** (dari world file .eww)
- Pojok kiri atas 466169,75 ; 9894207,96. Ini cocok dengan batas AOI & point cloud (selisih < 3 cm), jadi **ortho dan point cloud konsisten**.

## AOI
- Bounding box X 466169,72 – 469120,97; Y 9890784,75 – 9894207,98 (sama dengan batas point cloud)

## File lain
- `KIPP IKN_CROP_AOI_RESAMPLE 10CM.laz` (13,6 GB) tidak dipakai. Versi 25 cm sudah cukup untuk DTM/DSM 0,5 m dan bangunan LOD1.

## Temuan saat pengolahan (Tahap A–B)
- **Area tanpa data point cloud** di sekitar kompleks bangunan pusat (dekat area istana): DSM/DTM bernilai kosong di sana, sehingga bangunan di area ini tidak bisa dimodelkan dari LiDAR. Catat sebagai keterbatasan, atau digitasi manual dari orthophoto dengan tinggi dari sumber lain.
- **Parameter SMRF**: dengan window 18 m, atap datar gedung besar ikut terklasifikasi sebagai ground (nDSM ≈ 0). Window dinaikkan ke 60 m (slope 0,2) sehingga gedung besar terdeteksi. Hasil versi lama disimpan di `hasil/_lama_smrf18/` sebagai pembanding.
- **Jalan layang/jembatan** sempat terdeteksi sebagai bangunan, lalu disaring dengan rasio sisi minimum rotated rectangle > 4.
- Deteksi bangunan: nDSM > 3 m, ExG ortho < 0,04 (bukan vegetasi), kekasaran nDSM < 1,5 m (bukan tajuk pohon), luas ≥ 80 m². Hasilnya 310 footprint kandidat, dengan 40 terbesar dipilih sebagai model LOD1.
