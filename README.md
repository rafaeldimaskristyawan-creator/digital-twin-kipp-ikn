# Digital Twin KIPP IKN

Prototipe **Digital Twin Kawasan Inti Pusat Pemerintahan (KIPP) Ibu Kota Nusantara** berbasis point cloud & orthophoto,
dibangun dengan **CesiumJS**. Tugas proyek mata kuliah *Kembaran Digital (Digital Twin)*.

🌐 **Aplikasi online:** https://rafaeldimaskristyawan-creator.github.io/digital-twin-kipp-ikn/

## Fitur
| Tahap | Isi |
|---|---|
| A. Spatial Data Preparation | cek CRS (WGS 84 / UTM 50S), filter noise (ELM + statistical outlier), klasifikasi ground (SMRF), DTM/DSM/nDSM 0,5 m, hillshade, slope, kontur |
| B. 3D City Reconstruction | ekstraksi footprint otomatis dari nDSM + ortho (ExG) → 40 bangunan **LOD1** ber-ID & atribut; rekonstruksi **LOD2** model-driven (atap datar, bertingkat, shed, pelana, limasan) → CityJSON |
| C. Web Visualization | CesiumJS: ortho 10 cm, terrain DTM, bangunan LOD1, point cloud 3D Tiles, layer control, klik atribut |
| D. Dynamic Data & API | Open-Meteo Forecast, Open-Meteo Air Quality, TomTom Traffic Flow — pembaruan otomatis, indikator 3D, timeline 72 jam, peringatan dini |
| Analisis | simulasi genangan (bathtub + hipsometri DTM) terhubung hujan prakiraan, risiko longsor (lereng × hujan), bayangan matahari, statistik bangunan |
| Kualitas data | kerapatan point cloud, area tanpa data, statistik klasifikasi & raster |

## Struktur repositori
```
web/                      aplikasi Digital Twin (HTML/CSS/JS, data vektor kecil)
  config.js               token Cesium ion, ID aset, API key
  data/                   GeoJSON bangunan, kontur, AOI, hipsometri, overlay lereng/kerapatan
scripts/
  tahapA_olah.py          point cloud → DTM/DSM/nDSM, hillshade, slope, kontur, ortho GeoTIFF
  tahapB_bangunan.py      footprint & model LOD1
  tahapC_siapkan_data_web.py  ekspor GeoJSON WGS84 untuk web
  tahapE_hipsometri.py    kurva hipsometri DTM (simulasi genangan)
  tahapF_lereng_kualitas.py  risiko lereng per bangunan + evaluasi kualitas data
  tahapG_lod2.py          rekonstruksi bangunan LOD2 (fitting atap least-squares) → web JSON + CityJSON
hasil/                    pipeline PDAL (.json), log, atribut bangunan, ringkasan kualitas data
catatan_cek_data.md       hasil pemeriksaan CRS, referensi tinggi, konsistensi data
jalankan*.bat             peluncur script memakai PDAL + GDAL bawaan QGIS (Windows)
```

## Reproduksi
1. Unduh data (point cloud LAZ 25 cm, orthophoto ECW, shapefile AOI) dari Google Drive mata kuliah ke folder proyek
   (`data_mentah/` & root). Data besar tidak disimpan di repo.
2. Instal **QGIS ≥ 3.32** (sudah berisi PDAL & GDAL).
3. Jalankan berurutan (Windows): `jalankan_tahapA.bat` → `jalankan.bat scripts\tahapB_bangunan.py` →
   `python scripts\tahapC_siapkan_data_web.py` → `python scripts\tahapE_hipsometri.py` → `jalankan_tahapF.bat` →
   `python scripts\tahapG_lod2.py`.
4. Unggah `hasil/ortho_10cm.tif` (Imagery), `hasil/DTM_05m.tif` (Terrain, MSL), `hasil/hillshade_05m.tif` (Imagery),
   `hasil/pointcloud_terklasifikasi.laz` (Point Cloud) ke **Cesium ion**, lalu isi ID aset & token di `web/config.js`.
5. Jalankan lokal: `jalankan_web.bat` → http://localhost:8000

## Sumber data & API
- Point cloud & orthophoto KIPP IKN (dataset mata kuliah)
- [Open-Meteo Forecast API](https://open-meteo.com/en/docs) & [Air Quality API](https://open-meteo.com/en/docs/air-quality-api)
- [TomTom Traffic Flow API](https://developer.tomtom.com/traffic-api/documentation)
- Cesium ion (tiling terrain, imagery, 3D Tiles), Bing Maps Aerial, OpenStreetMap, CARTO

## Keterbatasan
- Referensi tinggi point cloud tidak tercantum di header; diasumsikan MSL.
- Terdapat area tanpa data point cloud (±4 % AOI) di sekitar kompleks bangunan pusat.
- Simulasi genangan memakai model *bathtub* (tanpa drainase/aliran) dan risiko longsor bersifat indikatif — untuk skrining, bukan prediksi.
