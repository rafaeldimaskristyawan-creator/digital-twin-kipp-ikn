// =====================================================================
//  KONFIGURASI DIGITAL TWIN KIPP IKN - isi bagian ini saja
// =====================================================================
window.DT_CONFIG = {
  // Token dari https://ion.cesium.com/tokens  (kosongkan = mode tanpa ion: peta OSM, tanpa terrain DTM)
  CESIUM_ION_TOKEN: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6IlBGdzVzNlhHcW1vaXJLNlMiLCJqdGkiOiI4MzRhNzUyZi1kOTZlLTQ2NTQtODkyMi04NjNjZTQ2NjM4NzMiLCJpZCI6NTU5MjU2LCJzdWIiOiJEaW1hc3JhZmE5IiwiaXNzIjoiaHR0cHM6Ly9hcGkuY2VzaXVtLmNvbSIsImF1ZCI6IkRpZ2l0YWwgVHdpbiBJS04iLCJpYXQiOjE3OTU5NjcxMjF9.xAPuQ52BQrO0HKAvksY-kW1DaGoxVAB05MlOBkmh7hg",

  // ID aset di Cesium ion (My Assets). Isi angka, atau biarkan null kalau belum di-upload.
  ION_ASSET_ORTHO: 6224728,      // ortho_10cm.tif  -> tipe "Imagery"
  ION_ASSET_DTM: 6224724,      // DTM_05m.tif     -> tipe "Terrain" (Base terrain: none, tinggi: Mean Sea Level)
  ION_ASSET_POINTCLOUD: 6224840, // pointcloud_terklasifikasi.laz -> tipe "Point Cloud"
  ION_ASSET_HILLSHADE: 6224751,  // hillshade_05m.tif -> tipe "Imagery" (opsional)

  // API key TomTom Traffic (opsional, gratis di https://developer.tomtom.com)
  TOMTOM_KEY: "9OGjYf3OtCVBLD4RHQwQMKFFpeDVkPqt",

  // Interval pembaruan data lingkungan (menit). Open-Meteo memperbarui data "current" tiap 15 menit.
  REFRESH_MENIT: 10,

  ZONA_WAKTU: "Asia/Makassar", // WITA (UTC+8)
};
