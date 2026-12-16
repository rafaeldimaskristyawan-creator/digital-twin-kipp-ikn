/* =====================================================================
   Digital Twin KIPP IKN - CesiumJS
   Tahap C : ortho + terrain DTM + bangunan LOD1 + layer control + atribut
   Tahap D : Open-Meteo (cuaca & kualitas udara) + TomTom (lalu lintas),
             pembaruan otomatis, indikator 3D, timeline temporal, peringatan dini
   Analisis: simulasi genangan (bathtub + hipsometri DTM) terhubung ke curah
             hujan prakiraan, bayangan matahari, statistik & filter bangunan
   ===================================================================== */
const CFG = window.DT_CONFIG;
const PAKAI_ION = !!CFG.CESIUM_ION_TOKEN;
if (PAKAI_ION) Cesium.Ion.defaultAccessToken = CFG.CESIUM_ION_TOKEN;

const $ = (id) => document.getElementById(id);
const fmt = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? "-" : Number(v).toLocaleString("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d }));
const AMBANG = Object.assign({ HUJAN_JAM_MM: 10, HUJAN_24J_MM: 50, SUHU_MAKS: 35, ANGIN_MAKS: 10.8, AQI_MAKS: 100 }, CFG.AMBANG || {});

// ------------------------------------------------------------------ viewer
const viewer = new Cesium.Viewer("cesiumContainer", {
  baseLayer: false, baseLayerPicker: false, geocoder: false, sceneModePicker: false, animation: false, timeline: false,
  fullscreenButton: true, homeButton: false, navigationHelpButton: true, navigationInstructionsInitiallyVisible: false, infoBox: true, selectionIndicator: true,
  shadows: false, terrainShadows: Cesium.ShadowMode.RECEIVE_ONLY, msaaSamples: 1,
  requestRenderMode: true, maximumRenderTimeChange: Infinity,
});
viewer.scene.globe.depthTestAgainstTerrain = true;
viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString("#0b0f16");
viewer.scene.skyAtmosphere.show = true;
viewer.scene.fog.enabled = true;
viewer.scene.postProcessStages.fxaa.enabled = true;
viewer.scene.globe.maximumScreenSpaceError = 3;   // detail terrain sedikit diturunkan agar ringan
viewer.scene.globe.tileCacheSize = 300;

// Deteksi HP / layar kecil (tampilan & mode hemat khusus)
const MQ_HP = window.matchMedia("(max-width: 760px)");
const isHP = () => MQ_HP.matches || (window.matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 820);

// Mode grafis: "ringan" (default) atau "tinggi" (untuk rekam video di laptop kuat). HP memakai mode paling hemat.
function setGrafisTinggi(on) {
  const hp = isHP() && !on, dpr = window.devicePixelRatio || 1;
  document.body.classList.toggle("hq", on);
  viewer.scene.msaaSamples = on ? 4 : 1;
  viewer.scene.globe.maximumScreenSpaceError = on ? 1.5 : hp ? 4 : 3;
  viewer.resolutionScale = on ? 1 : hp ? Math.min(1, 1 / dpr * 1.1) : Math.min(1, 1 / dpr * 1.25);
  viewer.scene.postProcessStages.fxaa.enabled = !hp;
  viewer.scene.globe.tileCacheSize = hp ? 160 : 300;
  viewer.targetFrameRate = hp ? 30 : undefined;
  if (typeof pcTileset !== "undefined" && pcTileset) {
    pcTileset.maximumScreenSpaceError = hp ? 24 : 16;
    pcTileset.pointCloudShading.eyeDomeLighting = !hp;
  }
  viewer.scene.requestRender();
}
// Render hanya saat ada perubahan; animasi air butuh render kontinu
function renderKontinu(on) { viewer.scene.requestRenderMode = !on; viewer.scene.requestRender(); }

const STATE = {
  info: null, center: null, aoiRing: null, hips: null, terrainProv: null, ellipsoid: new Cesium.EllipsoidTerrainProvider(),
  terrainAktif: false, offsetTinggi: 0, tinggiTanahPusat: 0, bangunan: [], cuaca: null, udara: null, traffic: null,
  idxWaktu: null, jmlUpdate: 0, nextUpdate: 0, modeWarna: "jenis", lod: "lod2", genangan: null, play: null, base: null,
};

// ------------------------------------------------------------------ peta dasar & imagery ion
const BASES = {
  satelit: () => PAKAI_ION ? Cesium.ImageryLayer.fromProviderAsync(Cesium.IonImageryProvider.fromAssetId(2)) : null,
  osm: () => new Cesium.ImageryLayer(new Cesium.OpenStreetMapImageryProvider({ url: "https://tile.openstreetmap.org/" })),
  gelap: () => new Cesium.ImageryLayer(new Cesium.UrlTemplateImageryProvider({
    url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png", subdomains: "abcd",
    credit: "© OpenStreetMap contributors © CARTO" })),
};
function setBase(nama) {
  let lyr = BASES[nama]();
  if (!lyr) { nama = "osm"; lyr = BASES.osm(); }
  if (STATE.base) viewer.imageryLayers.remove(STATE.base, true);
  viewer.imageryLayers.add(lyr, 0);
  STATE.base = lyr;
  lyr.errorEvent?.addEventListener(() => setBase("osm"));
  document.querySelectorAll("#segBase button").forEach((b) => b.classList.toggle("active", b.dataset.base === nama));
}
setBase(PAKAI_ION ? "satelit" : "osm");

function tambahIon(id, opsi = {}) {
  if (!(PAKAI_ION && id)) return null;
  const l = Cesium.ImageryLayer.fromProviderAsync(Cesium.IonImageryProvider.fromAssetId(id));
  Object.assign(l, opsi);
  viewer.imageryLayers.add(l);
  l.errorEvent.addEventListener((e) => {
    console.warn("Aset ion", id, "belum bisa dimuat:", e);
    viewer.imageryLayers.remove(l, false);
    $("statusIon").textContent = `Aset ion ${id} belum siap (masih diproses?). Muat ulang nanti.`;
  });
  return l;
}
// area tanpa data di ortho (di luar AOI) berwarna putih/hitam -> dibuat transparan
const lyOrtho = tambahIon(CFG.ION_ASSET_ORTHO, { colorToAlpha: Cesium.Color.WHITE, colorToAlphaThreshold: 0.02 });
const lyHill = tambahIon(CFG.ION_ASSET_HILLSHADE, { alpha: 0.5, show: false, colorToAlpha: Cesium.Color.BLACK, colorToAlphaThreshold: 0.01 });
if (!PAKAI_ION) $("statusIon").textContent = "Token Cesium ion belum diisi (config.js): ortho & terrain DTM belum tampil";

async function aktifkanTerrain(on) {
  if (on && PAKAI_ION && CFG.ION_ASSET_DTM) {
    if (!STATE.terrainProv) STATE.terrainProv = await Cesium.CesiumTerrainProvider.fromIonAssetId(CFG.ION_ASSET_DTM);
    viewer.terrainProvider = STATE.terrainProv;
    STATE.terrainAktif = true;
  } else {
    viewer.terrainProvider = STATE.ellipsoid;
    STATE.terrainAktif = false;
  }
  await hitungOffsetTinggi();
  geserPC();
  bangunLod2();
  perbaruiBangunan();
  gambarIndikator();
  perbaruiGenangan();
}

// Tinggi bangunan (z_dasar, z_atap) mengacu ke DTM (MSL); terrain Cesium memakai tinggi ellipsoid.
// Selisihnya (≈ undulasi geoid) dihitung otomatis dari sampel terrain di titik pusat bangunan.
async function hitungOffsetTinggi() {
  if (!STATE.terrainAktif || STATE.bangunan.length === 0) { STATE.offsetTinggi = 0; STATE.tinggiTanahPusat = 0; return; }
  const pts = STATE.bangunan.map((b) => Cesium.Cartographic.fromDegrees(b.pusat[0], b.pusat[1]));
  pts.push(Cesium.Cartographic.fromDegrees(STATE.center[0], STATE.center[1]));
  const hasil = await Cesium.sampleTerrainMostDetailed(viewer.terrainProvider, pts);
  const sel = STATE.bangunan.map((b, i) => hasil[i].height - b.p.z_dasar_m).filter(Number.isFinite).sort((a, b) => a - b);
  STATE.offsetTinggi = sel.length ? sel[Math.floor(sel.length / 2)] : 0;
  STATE.tinggiTanahPusat = hasil[hasil.length - 1].height || 0;
  console.log("Offset tinggi DTM(MSL) -> ellipsoid:", STATE.offsetTinggi.toFixed(2), "m");
}

// ------------------------------------------------------------------ bangunan
const dsBangunan = new Cesium.CustomDataSource("bangunan");
const dsIndikator = new Cesium.CustomDataSource("indikator");
viewer.dataSources.add(dsBangunan);
viewer.dataSources.add(dsIndikator);
let dsKontur = null, dsAoi = null;

const WARNA_JENIS = { "Gedung tinggi": "#ef5350", "Gedung menengah": "#ffa726", "Bangunan rendah": "#ffee58", "Struktur/menara": "#ab47bc" };
const rampTinggi = (t) => Cesium.Color.fromHsl(0.6 - 0.6 * Math.min(1, t), 0.8, 0.55);

function warnaBangunan(b) {
  const p = b.p;
  const g = STATE.genangan;
  if (g && g.aktif) {
    const d = g.level - p.z_dasar_m;
    if (d > 0) return Cesium.Color.fromHsl(0.58, 0.9, Math.max(0.25, 0.6 - d / 12), 0.97);
    return Cesium.Color.fromCssColorString("#cfd8dc").withAlpha(0.75);
  }
  if (longsorAktif()) {
    const st = statusBangunanLongsor(p.id, hujanLongsor24());
    return st === null ? Cesium.Color.GRAY.withAlpha(0.7) : Cesium.Color.fromCssColorString(WARNA_L[st]).withAlpha(0.95);
  }
  if (STATE.modeWarna === "tinggi") return rampTinggi(p.tinggi_m / 50).withAlpha(0.92);
  if (STATE.modeWarna === "lantai") return rampTinggi(p.lantai_est / 14).withAlpha(0.92);
  return Cesium.Color.fromCssColorString(WARNA_JENIS[p.jenis] || "#90a4ae").withAlpha(0.92);
}

function deskripsi(p) {
  const baris = [
    ["ID", p.id], ["Nama", p.nama], ["Jenis", p.jenis], ["Tinggi (median nDSM)", `${fmt(p.tinggi_m)} m`],
    ["Tinggi (persentil 90)", `${fmt(p.tinggi_p90_m)} m`], ["Elevasi dasar (DTM, MSL)", `${fmt(p.z_dasar_m, 2)} m`],
    ["Elevasi atap (MSL)", `${fmt(p.z_atap_m, 2)} m`], ["Luas footprint", `${fmt(p.luas_m2)} m²`],
    ["Volume bangunan", `${fmt(p.luas_m2 * p.tinggi_m, 0)} m³`], ["Perkiraan lantai", p.lantai_est],
  ];
  const l2 = STATE.lod2map?.[p.id];
  if (l2) baris.push(["Bentuk atap (LOD2)", l2.bentuk_atap + (l2.kemiringan_atap_deg ? ` · ${fmt(l2.kemiringan_atap_deg)}°` : "")],
    ["Elevasi bubungan / lisplang", `${fmt(l2.z_bubungan_m, 2)} / ${fmt(l2.z_lisplang_m, 2)} m`],
    ["Akurasi atap vs DSM (RMSE)", l2.rmse_lod2_m != null ? `LOD2 ${fmt(l2.rmse_lod2_m, 2)} m · LOD1 ${fmt(l2.rmse_lod1_m, 2)} m` : "-"],
    ["Piksel atap dalam ±1 m (LOD2)", l2.persen_dalam_1m_lod2 != null ? `${fmt(l2.persen_dalam_1m_lod2, 1)} %` : "-"]);
  const rl = infoLongsor(p.id);
  if (rl) baris.push(["Lereng sekitar (P90 / maks)", `${fmt(rl.lereng_p90)}° / ${fmt(rl.lereng_maks)}°`],
    ["Area lereng > 30° (cincin 30 m)", `${fmt(rl.persen_lereng_30)} %`], ["Kerentanan lereng", rl.kerentanan],
    ["Status longsor (hujan 24 j)", STATUS_L[statusBangunanLongsor(p.id, hujanLongsor24())]]);
  const g = STATE.genangan;
  if (g && g.aktif) baris.push(["Kedalaman genangan (simulasi)", g.level > p.z_dasar_m ? `${fmt(g.level - p.z_dasar_m, 2)} m` : "tidak terdampak"]);
  return `<table class="cesium-infoBox-defaultTable"><tbody>${baris.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</tbody></table>
  <p style="font-size:11px;opacity:.7;padding:0 6px">Sumber: point cloud KIPP IKN 25 cm → DTM/DSM 0,5 m → ekstraksi footprint otomatis (LOD1).</p>`;
}

async function muatBangunan() {
  const gj = await (await fetch("data/bangunan_lod1.geojson")).json();
  for (const f of gj.features) {
    const g = f.geometry;
    const polys = g.type === "MultiPolygon" ? g.coordinates : [g.coordinates];
    polys.forEach((rings, k) => {
      const luar = rings[0];
      const pusat = luar.reduce((a, c) => [a[0] + c[0] / luar.length, a[1] + c[1] / luar.length], [0, 0]);
      const hierarchy = new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(luar.flat()),
        rings.slice(1).map((h) => new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(h.flat()))));
      const e = dsBangunan.entities.add({
        id: polys.length > 1 ? `${f.properties.id}-${k}` : f.properties.id,
        name: `${f.properties.id} · ${f.properties.nama}`,
        properties: f.properties,
        polygon: { hierarchy, height: 0, extrudedHeight: f.properties.tinggi_m, outline: true,
          outlineColor: Cesium.Color.BLACK.withAlpha(0.35), shadows: Cesium.ShadowMode.ENABLED },
      });
      STATE.bangunan.push({ e, p: f.properties, pusat });
    });
  }
  $("nBangunan").textContent = gj.features.length;
  $("minTinggi").max = Math.ceil(Math.max(...gj.features.map((f) => f.properties.tinggi_m)));
}

function perbaruiBangunan() {
  viewer.scene.requestRender();
  const minT = Number($("minTinggi").value);
  for (const b of STATE.bangunan) {
    const pg = b.e.polygon, c = b.cache || (b.cache = {});
    const show = $("lyBangunan").checked && b.p.tinggi_m >= minT && STATE.lod === "lod1";
    const [h0, h1] = STATE.terrainAktif
      ? [b.p.z_dasar_m + STATE.offsetTinggi - 2, b.p.z_atap_m + STATE.offsetTinggi]   // tenggelam 2 m agar tidak melayang di lereng
      : [0, b.p.tinggi_m];
    if (c.h0 !== h0) { pg.height = h0; c.h0 = h0; }
    if (c.h1 !== h1) { pg.extrudedHeight = h1; c.h1 = h1; }
    if (show || c.warna === undefined) {          // LOD1 tersembunyi tidak perlu diwarnai ulang
      const w = warnaBangunan(b), key = w.toCssColorString();
      if (c.warna !== key) { pg.material = w; c.warna = key; }
    }
    const desk = deskripsi(b.p);
    if (c.desk !== desk) { b.e.description = desk; c.desk = desk; }
    if (b.e.show !== show) b.e.show = show;
  }
  if (STATE.lod === "lod2") warnaiLod2();
  perbaruiStatistik();
  perbaruiLegenda();
  gambarHistogram();
}

function stat(k, v, cls = "") { return `<div class="stat ${cls}"><div class="k">${k}</div><div class="v">${v}</div></div>`; }

function perbaruiStatistik() {
  const t = STATE.bangunan.filter((b) => $("lyBangunan").checked && b.p.tinggi_m >= Number($("minTinggi").value)).map((b) => b.p);
  const n = t.length;
  const luas = t.reduce((a, p) => a + p.luas_m2, 0);
  const rata = n ? t.reduce((a, p) => a + p.tinggi_m, 0) / n : 0;
  const maks = t.reduce((a, p) => (p.tinggi_m > (a?.tinggi_m ?? -1) ? p : a), null);
  const vol = t.reduce((a, p) => a + p.luas_m2 * p.tinggi_m, 0);
  const lantai = t.reduce((a, p) => a + p.luas_m2 * p.lantai_est, 0);
  $("statBangunan").innerHTML = stat("Tampil", n, "hl") + stat("Luas tapak", `${fmt(luas / 1e4, 2)} ha`) +
    stat("Rata tinggi", `${fmt(rata)} m`) + stat("Tertinggi", maks ? `${fmt(maks.tinggi_m)} m` : "-") +
    stat("Volume", `${fmt(vol / 1e6, 2)} jt m³`) + stat("Luas lantai*", `${fmt(lantai / 1e4, 1)} ha`);
}

function perbaruiLegenda() {
  const g = STATE.genangan;
  if (g && g.aktif) {
    $("legendaBangunan").innerHTML = `<div><i style="background:#1e88e5"></i>Terdampak genangan</div><div><i style="background:#cfd8dc"></i>Aman</div>`;
  } else if (longsorAktif()) {
    $("legendaBangunan").innerHTML = STATUS_L.map((n, i) => `<div><i style="background:${WARNA_L[i]}"></i>${n}</div>`).join("");
  } else if (STATE.modeWarna === "jenis") {
    $("legendaBangunan").innerHTML = Object.entries(WARNA_JENIS).map(([k, c]) => `<div><i style="background:${c}"></i>${k}</div>`).join("");
  } else {
    const maks = STATE.modeWarna === "tinggi" ? 50 : 14, sat = STATE.modeWarna === "tinggi" ? " m" : " lt";
    $("legendaBangunan").innerHTML = [0, 0.25, 0.5, 0.75, 1].map((f) => `<div><i style="background:${rampTinggi(f).toCssColorString()}"></i>${Math.round(f * maks)}${f === 1 ? "+" : ""}${sat}</div>`).join("");
  }
}

function gambarHistogram() {
  const cv = $("histTinggi");
  if (!cv.clientWidth) return;
  const ctx = cv.getContext("2d");
  cv.width = cv.clientWidth * devicePixelRatio; cv.height = cv.clientHeight * devicePixelRatio;
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  const W = cv.clientWidth, H = cv.clientHeight, bins = new Array(10).fill(0);
  STATE.bangunan.forEach((b) => { if ($("lyBangunan").checked && b.p.tinggi_m >= Number($("minTinggi").value)) bins[Math.min(9, Math.floor(b.p.tinggi_m / 5))]++; });
  const m = Math.max(1, ...bins), bw = (W - 10) / 10;
  ctx.clearRect(0, 0, W, H);
  ctx.font = "9px Inter"; ctx.fillStyle = "#8b9bb0";
  bins.forEach((v, i) => {
    const h = (v / m) * (H - 22);
    const gr = ctx.createLinearGradient(0, H - 14 - h, 0, H - 14);
    gr.addColorStop(0, "#4fc3f7"); gr.addColorStop(1, "#7c4dff");
    ctx.fillStyle = gr; ctx.fillRect(5 + i * bw + 2, H - 14 - h, bw - 4, h);
    ctx.fillStyle = "#e9eef5"; if (v) ctx.fillText(v, 5 + i * bw + bw / 2 - 3, H - 17 - h);
    ctx.fillStyle = "#8b9bb0"; if (i % 2 === 0) ctx.fillText(`${i * 5}`, 5 + i * bw, H - 3);
  });
  ctx.fillText("m", W - 10, H - 3);
}

async function muatKonturAoi() {
  dsKontur = await Cesium.GeoJsonDataSource.load("data/kontur_10m.geojson", { clampToGround: true });
  const t = viewer.clock.currentTime;
  dsKontur.entities.values.forEach((e) => {
    const elev = e.properties.elev.getValue(t), major = elev % 50 === 0;
    e.polyline.material = Cesium.Color.fromCssColorString(major ? "#ffcc80" : "#fff8e1").withAlpha(major ? 0.95 : 0.6);
    e.polyline.width = major ? 2.4 : 1.1;
    e.name = `Kontur ${elev} m`;
  });
  dsKontur.show = false;
  viewer.dataSources.add(dsKontur);

  dsAoi = await Cesium.GeoJsonDataSource.load("data/aoi.geojson", { clampToGround: true });
  dsAoi.entities.values.forEach((e) => {
    const pos = e.polygon.hierarchy.getValue(t).positions;
    e.polygon = undefined;
    e.name = "Batas AOI KIPP IKN";
    e.polyline = new Cesium.PolylineGraphics({ positions: [...pos, pos[0]], width: 3, clampToGround: true,
      material: new Cesium.PolylineGlowMaterialProperty({ glowPower: 0.25, color: Cesium.Color.fromCssColorString("#4fc3f7") }) });
  });
  viewer.dataSources.add(dsAoi);
  const gj = await (await fetch("data/aoi.geojson")).json();
  STATE.aoiRing = gj.features[0].geometry.coordinates[0];
}

// Bola pembatas AOI (tinggi tanah rata-rata) -> kamera membingkai seluruh kawasan di layar apa pun
function bolaAoi() {
  const h = (STATE.terrainAktif ? STATE.tinggiTanahPusat : 0) + 20;
  const ring = STATE.aoiRing || (() => { const [w, s, e, n] = STATE.info.bbox; return [[w, s], [e, s], [e, n], [w, n]]; })();
  return Cesium.BoundingSphere.fromPoints(ring.map(([x, y]) => Cesium.Cartesian3.fromDegrees(x, y, h)));
}
function terbangKeAoi(durasi = 2.5, pitch = -38) {
  viewer.camera.cancelFlight();
  const bola = bolaAoi();
  // jarak kamera dihitung dari FOV terkecil layar (lebar di HP tegak, tinggi di laptop) agar seluruh AOI masuk
  const fr = viewer.camera.frustum, aspek = viewer.canvas.clientWidth / Math.max(1, viewer.canvas.clientHeight);
  const fovMin = aspek >= 1 ? fr.fovy : 2 * Math.atan(Math.tan(fr.fov / 2) * aspek);
  const range = bola.radius / Math.sin(fovMin / 2) * 1.05;
  STATE.jarakRumah = range;
  viewer.camera.flyToBoundingSphere(bola, { duration: durasi,
    offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(pitch), range),
    easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT });
}
const LOKASI = {
  asn: { lon: 116.69933, lat: -0.97376, h: 30, heading: 35, pitch: -28, range: 950 },
  void: { lon: 116.70474, lat: -0.97755, h: 0, heading: 0, pitch: -70, range: 1100 },
};
function lompatKe(kode) {
  $("menuLompat").classList.add("hidden");
  if (kode === "aoi") return terbangKeAoi();
  if (kode === "atas") return terbangKeAoi(2.5, -89.9);
  if (kode === "bld005") return fokusBangunan("BLD-005");
  const L = LOKASI[kode]; if (!L) return;
  const t = Cesium.Cartesian3.fromDegrees(L.lon, L.lat, (STATE.terrainAktif ? STATE.tinggiTanahPusat : 0) + L.h);
  viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(t, 1), { duration: 2.2,
    offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(L.heading), Cesium.Math.toRadians(L.pitch), L.range),
    easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT });
  if (kode === "void") { $("lyVoid").checked = true; tampilOverlay("void_data", true); toast("Area merah = tidak ada data point cloud"); }
}
// Deteksi "tersesat": kamera terlalu jauh/tinggi dari AOI atau menghadap langit
function cekTersesat() {
  if (!STATE.info || STATE.tur) return $("btnKembali").classList.add("hidden");
  const cam = viewer.camera, bola = bolaAoi();
  const jarak = Cesium.Cartesian3.distance(cam.positionWC, bola.center);
  const tinggi = cam.positionCartographic.height - (STATE.terrainAktif ? STATE.tinggiTanahPusat : 0);
  const batas = Math.max(bola.radius + 6000, (STATE.jarakRumah || 0) * 1.8);   // menyesuaikan jarak tampilan awal (HP tegak lebih jauh)
  const tersesat = jarak > batas || tinggi > Math.max(9000, (STATE.jarakRumah || 0) * 1.6) || cam.pitch > Cesium.Math.toRadians(-3);
  $("btnKembali").classList.toggle("hidden", !tersesat);
}

// ------------------------------------------------------------------ API lingkungan
const KODE_CUACA = { 0: ["Cerah", "☀️"], 1: ["Cerah berawan", "🌤️"], 2: ["Berawan sebagian", "⛅"], 3: ["Berawan", "☁️"],
  45: ["Berkabut", "🌫️"], 48: ["Kabut beku", "🌫️"], 51: ["Gerimis ringan", "🌦️"], 53: ["Gerimis", "🌦️"], 55: ["Gerimis lebat", "🌧️"],
  61: ["Hujan ringan", "🌦️"], 63: ["Hujan sedang", "🌧️"], 65: ["Hujan lebat", "🌧️"], 80: ["Hujan lokal ringan", "🌦️"],
  81: ["Hujan lokal", "🌧️"], 82: ["Hujan lokal lebat", "⛈️"], 95: ["Badai petir", "⛈️"], 96: ["Badai petir + es", "⛈️"], 99: ["Badai petir + es", "⛈️"] };
const ARAH = ["U", "TL", "T", "TG", "S", "BD", "B", "BL"];
const arahMataAngin = (d) => ARAH[Math.round((d % 360) / 45) % 8];
function kategoriAqi(a) {
  if (a == null) return { teks: "-", warna: "#90a4ae" };
  if (a <= 50) return { teks: "Baik", warna: "#43a047" };
  if (a <= 100) return { teks: "Sedang", warna: "#fdd835" };
  if (a <= 150) return { teks: "Tidak sehat (sensitif)", warna: "#fb8c00" };
  if (a <= 200) return { teks: "Tidak sehat", warna: "#e53935" };
  if (a <= 300) return { teks: "Sangat tidak sehat", warna: "#8e24aa" };
  return { teks: "Berbahaya", warna: "#6d1b1b" };
}
async function ambilJson(url) { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status} ${r.statusText}`); return r.json(); }

async function perbaruiData() {
  const [lon, lat] = STATE.center, tz = encodeURIComponent(CFG.ZONA_WAKTU);
  const urlCuaca = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
    `&hourly=temperature_2m,relative_humidity_2m,precipitation,precipitation_probability,wind_speed_10m,wind_direction_10m,weather_code` +
    `&past_days=1&forecast_days=2&wind_speed_unit=ms&timezone=${tz}`;
  const urlUdara = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}` +
    `&current=us_aqi,pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,ozone&hourly=us_aqi,pm2_5,pm10&past_days=1&forecast_days=2&timezone=${tz}`;
  const tugas = [ambilJson(urlCuaca), ambilJson(urlUdara)];
  if (CFG.TOMTOM_KEY) tugas.push(ambilJson(`https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/12/json?point=${lat},${lon}&unit=KMPH&key=${CFG.TOMTOM_KEY}`));
  const h = await Promise.allSettled(tugas);
  if (h[0].status === "fulfilled") STATE.cuaca = h[0].value; else console.error("Open-Meteo cuaca:", h[0].reason);
  if (h[1].status === "fulfilled") STATE.udara = h[1].value; else console.error("Open-Meteo udara:", h[1].reason);
  if (h[2]) { if (h[2].status === "fulfilled") STATE.traffic = h[2].value.flowSegmentData; else console.error("TomTom:", h[2].reason); }
  STATE.jmlUpdate += 1;
  STATE.nextUpdate = Date.now() + CFG.REFRESH_MENIT * 60000;
  $("jmlUpdate").textContent = STATE.jmlUpdate;
  $("waktuUpdate").textContent = new Date().toLocaleTimeString("id-ID", { timeZone: CFG.ZONA_WAKTU }) + " WITA";
  if (STATE.cuaca) {
    $("sliderWaktu").max = STATE.cuaca.hourly.time.length - 1;
    if (STATE.idxWaktu === null) $("sliderWaktu").value = indeksJamSekarang();
  }
  cekPeringatan();
  if (STATE.longsor) perbaruiLongsor();
  tampilkan();
  toast(`Data lingkungan diperbarui (${STATE.jmlUpdate}×)`);
}

function indeksJamSekarang() {
  if (!STATE.cuaca) return 0;
  const i = STATE.cuaca.hourly.time.findIndex((t) => t.slice(0, 13) === STATE.cuaca.current.time.slice(0, 13));
  return i < 0 ? 24 : i;
}

function nilaiSaatIni() {
  const c = STATE.cuaca, u = STATE.udara, i = STATE.idxWaktu;
  if (!c) return null;
  if (i === null) {
    const cu = c.current, uu = u?.current || {};
    return { waktu: cu.time, suhu: cu.temperature_2m, rh: cu.relative_humidity_2m, terasa: cu.apparent_temperature,
      hujan: cu.precipitation, kode: cu.weather_code, awan: cu.cloud_cover, angin: cu.wind_speed_10m, arah: cu.wind_direction_10m,
      gust: cu.wind_gusts_10m, aqi: uu.us_aqi, pm25: uu.pm2_5, pm10: uu.pm10, co: uu.carbon_monoxide, no2: uu.nitrogen_dioxide, o3: uu.ozone };
  }
  const hh = c.hourly, hu = u?.hourly, j = hu ? hu.time.indexOf(hh.time[i]) : -1;
  return { waktu: hh.time[i], suhu: hh.temperature_2m[i], rh: hh.relative_humidity_2m[i], hujan: hh.precipitation[i],
    peluang: hh.precipitation_probability?.[i], kode: hh.weather_code[i], angin: hh.wind_speed_10m[i], arah: hh.wind_direction_10m[i],
    aqi: j >= 0 ? hu.us_aqi[j] : null, pm25: j >= 0 ? hu.pm2_5[j] : null, pm10: j >= 0 ? hu.pm10[j] : null };
}

// ---------- peringatan dini (monitoring ambang batas 48 jam ke depan)
function cekPeringatan() {
  const c = STATE.cuaca, u = STATE.udara, out = [];
  if (c) {
    const i0 = indeksJamSekarang(), h = c.hourly;
    let maksHujan = { v: 0 }, maksSuhu = { v: -99 }, maksAngin = { v: 0 };
    for (let i = i0; i < h.time.length; i++) {
      if (h.precipitation[i] > maksHujan.v) maksHujan = { v: h.precipitation[i], t: h.time[i] };
      if (h.temperature_2m[i] > maksSuhu.v) maksSuhu = { v: h.temperature_2m[i], t: h.time[i] };
      if (h.wind_speed_10m[i] > maksAngin.v) maksAngin = { v: h.wind_speed_10m[i], t: h.time[i] };
    }
    const sum24 = h.precipitation.slice(i0, i0 + 24).reduce((a, b) => a + b, 0);
    if (maksHujan.v >= AMBANG.HUJAN_JAM_MM) out.push(["🌧️", `Hujan lebat ${fmt(maksHujan.v)} mm/jam`, maksHujan.t]);
    if (sum24 >= AMBANG.HUJAN_24J_MM) out.push(["🌊", `Akumulasi hujan 24 jam ${fmt(sum24)} mm — cek simulasi genangan`, null]);
    if (maksSuhu.v >= AMBANG.SUHU_MAKS) out.push(["🌡️", `Suhu tinggi ${fmt(maksSuhu.v)} °C`, maksSuhu.t]);
    if (maksAngin.v >= AMBANG.ANGIN_MAKS) out.push(["💨", `Angin kencang ${fmt(maksAngin.v)} m/s`, maksAngin.t]);
  }
  if (u) {
    const i0 = u.hourly.time.findIndex((t) => t.slice(0, 13) === (STATE.cuaca?.current.time || "").slice(0, 13));
    let m = { v: 0 };
    for (let i = Math.max(0, i0); i < u.hourly.time.length; i++) if (u.hourly.us_aqi[i] > m.v) m = { v: u.hourly.us_aqi[i], t: u.hourly.time[i] };
    if (m.v > AMBANG.AQI_MAKS) out.push(["😷", `AQI ${fmt(m.v, 0)} (${kategoriAqi(m.v).teks})`, m.t]);
  }
  if (STATE.longsor && c) {
    const i0 = indeksJamSekarang(), mm = c.hourly.precipitation.slice(i0, i0 + 24).reduce((a, b) => a + b, 0);
    const n = STATE.bangunan.filter((b) => (statusBangunanLongsor(b.p.id, mm) ?? 0) >= 2).length;
    if (n) out.push(["⛰️", `${n} bangunan berstatus Siaga/Bahaya longsor (hujan 24 j ${fmt(mm)} mm)`, null]);
  }
  STATE.peringatan = out;
  $("jmlAlert").textContent = out.length;
  $("btnAlert").className = "chip " + (out.length ? "chip-warn" : "chip-ok");
  const k = $("kartuAlert");
  if (!out.length) { k.classList.add("hidden"); return; }
  k.classList.remove("hidden");
  k.innerHTML = `<div class="kicker">Peringatan dini · 48 jam ke depan</div>` + out.map(([ic, teks, t]) =>
    `<div class="alert-item"><span>${ic}</span><div><b>${teks}</b>${t ? `<br><span class="muted">${t.replace("T", " ")} WITA</span>` : ""}</div></div>`).join("");
}

function tampilkan() {
  viewer.scene.requestRender();
  const v = nilaiSaatIni();
  if (!v) return;
  const terkini = STATE.idxWaktu === null;
  $("modeWaktu").textContent = terkini ? "terkini" : "per jam";
  $("labelWaktu").textContent = `${v.waktu.replace("T", " ")} WITA${terkini ? " · terkini" : ""}`;
  const [teks, ikon] = KODE_CUACA[v.kode] || ["kode " + v.kode, "🌡️"];
  $("kartuCuaca").innerHTML = `<div class="kicker">Cuaca · Open-Meteo</div>
    <div class="big">${ikon} ${fmt(v.suhu)}°<small>${teks}</small></div>
    <div class="kv">
      ${v.terasa !== undefined ? `<span>Terasa seperti</span><span>${fmt(v.terasa)} °C</span>` : ""}
      <span>Kelembapan</span><span>${fmt(v.rh, 0)} %</span>
      <span>Curah hujan</span><span>${fmt(v.hujan)} mm</span>
      ${v.peluang !== undefined ? `<span>Peluang hujan</span><span>${fmt(v.peluang, 0)} %</span>` : ""}
      <span>Angin</span><span><span class="wind" style="transform:rotate(${(v.arah + 180) % 360}deg)">↑</span> ${fmt(v.angin)} m/s ${arahMataAngin(v.arah)}</span>
      ${v.gust !== undefined ? `<span>Hembusan maks.</span><span>${fmt(v.gust)} m/s</span>` : ""}
      ${v.awan !== undefined ? `<span>Tutupan awan</span><span>${fmt(v.awan, 0)} %</span>` : ""}
    </div>`;
  const k = kategoriAqi(v.aqi);
  $("kartuUdara").innerHTML = `<div class="kicker">Kualitas udara · Open-Meteo</div>
    <div class="big">${fmt(v.aqi, 0)}<small>US AQI</small> <span class="badge" style="background:${k.warna}">${k.teks}</span></div>
    <div class="gauge"><i style="left:${Math.min(100, ((v.aqi || 0) / 300) * 100)}%"></i></div>
    <div class="kv">
      <span>PM2.5</span><span>${fmt(v.pm25)} µg/m³</span><span>PM10</span><span>${fmt(v.pm10)} µg/m³</span>
      ${v.co !== undefined ? `<span>CO</span><span>${fmt(v.co, 0)} µg/m³</span>` : ""}
      ${v.no2 !== undefined ? `<span>NO₂</span><span>${fmt(v.no2)} µg/m³</span>` : ""}
      ${v.o3 !== undefined ? `<span>O₃</span><span>${fmt(v.o3)} µg/m³</span>` : ""}
    </div>`;
  const t = STATE.traffic;
  if (CFG.TOMTOM_KEY && t) {
    const r = t.currentSpeed / t.freeFlowSpeed, w = r > 0.8 ? "#43d17a" : r > 0.5 ? "#ffb74d" : "#ff5370";
    $("kartuTraffic").innerHTML = `<div class="kicker">Lalu lintas · TomTom (real-time)</div>
      <div class="big">${t.currentSpeed}<small>km/j dari ${t.freeFlowSpeed} km/j normal</small></div>
      <div class="progress"><i style="width:${Math.min(100, r * 100)}%;background:${w}"></i></div>
      <div class="kv"><span>Kelancaran</span><span style="color:${w}">${fmt(r * 100, 0)} %</span>
      <span>Waktu tempuh segmen</span><span>${Math.round(t.currentTravelTime / 60)} mnt</span>
      <span>Keyakinan data</span><span>${fmt(t.confidence * 100, 0)} %</span></div>`;
    $("kartuTraffic").classList.remove("hidden");
  } else $("kartuTraffic").classList.add("hidden");
  gambarIndikator();
  gambarGrafik();
  if (STATE.genangan?.aktif && $("skenarioHujan").value === "timeline") perbaruiGenangan();
}

// ------------------------------------------------------------------ indikator 3D
const titik = (lon, lat, h) => Cesium.Cartesian3.fromDegrees(lon, lat, h);
function geser(lon, lat, m, az) {
  const R = 6378137, a = Cesium.Math.toRadians(az);
  return [lon + (m * Math.sin(a)) / (R * Math.cos(Cesium.Math.toRadians(lat))) * (180 / Math.PI), lat + (m * Math.cos(a)) / R * (180 / Math.PI)];
}

function gambarIndikator() {
  dsIndikator.entities.removeAll();
  const v = nilaiSaatIni();
  if (!v || !STATE.center) return;
  const [lon, lat] = STATE.center;
  const g0 = STATE.terrainAktif ? STATE.tinggiTanahPusat : 0, h0 = g0 + 170;
  const k = kategoriAqi(v.aqi), on = $("lyIndikator").checked;
  dsIndikator.entities.add({
    name: "Stasiun virtual lingkungan", show: on, position: titik(lon, lat, h0),
    point: { pixelSize: 14, color: Cesium.Color.fromCssColorString(k.warna), outlineColor: Cesium.Color.WHITE, outlineWidth: 3,
      disableDepthTestDistance: Number.POSITIVE_INFINITY },
    label: { text: `${fmt(v.suhu)}°C  ·  RH ${fmt(v.rh, 0)}%  ·  ${fmt(v.hujan)} mm\nAngin ${fmt(v.angin)} m/s ${arahMataAngin(v.arah)}  ·  AQI ${fmt(v.aqi, 0)} ${k.teks}\n${v.waktu.replace("T", " ")} WITA`,
      font: "600 13px Inter, sans-serif", fillColor: Cesium.Color.WHITE, showBackground: true,
      backgroundColor: Cesium.Color.fromCssColorString("#0e141e").withAlpha(0.85), backgroundPadding: new Cesium.Cartesian2(12, 8),
      pixelOffset: new Cesium.Cartesian2(0, -24), verticalOrigin: Cesium.VerticalOrigin.BOTTOM, disableDepthTestDistance: Number.POSITIVE_INFINITY },
    description: `<p style="padding:6px">Titik pusat AOI (${lon.toFixed(5)}, ${lat.toFixed(5)}). Data Open-Meteo, ${v.waktu} WITA.</p>`,
  });
  dsIndikator.entities.add({ show: on, polyline: { positions: [titik(lon, lat, g0), titik(lon, lat, h0)], width: 2,
    material: new Cesium.PolylineGlowMaterialProperty({ glowPower: 0.3, color: Cesium.Color.WHITE.withAlpha(0.8) }) } });
  // panah angin (arah meteorologis = asal; panah menunjuk arah tiupan)
  const L = Math.max(180, Math.min(1300, 130 * (v.angin || 0)));
  const ujung = geser(lon, lat, L, (v.arah + 180) % 360), pangkal = geser(lon, lat, L * 0.2, v.arah);
  dsIndikator.entities.add({ name: "Arah & kecepatan angin", show: on,
    polyline: { positions: [titik(pangkal[0], pangkal[1], h0 - 40), titik(ujung[0], ujung[1], h0 - 40)], width: 24,
      material: new Cesium.PolylineArrowMaterialProperty(Cesium.Color.fromCssColorString("#4fc3f7").withAlpha(0.95)) },
    description: `<p style="padding:6px">Angin ${fmt(v.angin)} m/s dari ${arahMataAngin(v.arah)} (${fmt(v.arah, 0)}°). Panjang panah ∝ kecepatan.</p>` });
  // tirai hujan
  if (v.hujan > 0 && on) {
    const n = Math.min(90, 15 + Math.round(v.hujan * 20));
    for (let i = 0; i < n; i++) {
      const p = geser(lon, lat, 150 + Math.random() * 1100, Math.random() * 360);
      dsIndikator.entities.add({ polyline: { positions: [titik(p[0], p[1], h0 + 60), titik(p[0], p[1], h0 - 80)], width: 1.5,
        material: Cesium.Color.fromCssColorString("#90caf9").withAlpha(0.55) } });
    }
  }
  // kubah kualitas udara
  dsIndikator.entities.add({ name: `Kualitas udara: ${k.teks} (AQI ${fmt(v.aqi, 0)})`, show: $("lyAqi").checked, position: titik(lon, lat, g0),
    ellipsoid: { radii: new Cesium.Cartesian3(1700, 1700, 450), maximumCone: Cesium.Math.PI_OVER_TWO,
      material: Cesium.Color.fromCssColorString(k.warna).withAlpha(0.22), outline: true,
      outlineColor: Cesium.Color.fromCssColorString(k.warna).withAlpha(0.6), slicePartitions: 24, stackPartitions: 12 } });
  // segmen jalan TomTom
  const t = STATE.traffic;
  if (t?.coordinates && $("lyTraffic").checked) {
    const r = t.currentSpeed / t.freeFlowSpeed, w = r > 0.8 ? "#43d17a" : r > 0.5 ? "#ffb74d" : "#ff5370";
    dsIndikator.entities.add({ name: `Lalu lintas: ${t.currentSpeed}/${t.freeFlowSpeed} km/j (${fmt(r * 100, 0)}%)`,
      polyline: { positions: t.coordinates.coordinate.map((c) => Cesium.Cartesian3.fromDegrees(c.longitude, c.latitude)), width: 7,
        clampToGround: true, material: new Cesium.PolylineGlowMaterialProperty({ glowPower: 0.3, color: Cesium.Color.fromCssColorString(w) }) } });
  }
}

// ------------------------------------------------------------------ simulasi genangan
// S(h) = h * luas_bawah(h) - zsum_bawah(h), interpolasi dari tabel hipsometri DTM
function interp(arr, h) {
  const H = STATE.hips, f = (h - H.z[0]) / H.bin_m;
  if (f <= 0) return arr[0];
  if (f >= arr.length - 1) return arr[arr.length - 1];
  const i = Math.floor(f);
  return arr[i] + (arr[i + 1] - arr[i]) * (f - i);
}
const luasBawah = (h) => interp(STATE.hips.luas_bawah, h);
const tampungan = (h) => h * luasBawah(h) - interp(STATE.hips.zsum_bawah, h);

function levelDariVolume(V) {
  const H = STATE.hips, h0 = H.z_p01, target = tampungan(h0) + V;
  let lo = h0, hi = H.z_max;
  for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (tampungan(m) < target) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

function curahHujanSkenario() {
  const s = $("skenarioHujan").value, c = STATE.cuaca;
  if (s === "100" || s === "200") return { mm: Number(s), ket: `skenario ekstrem ${s} mm` };
  if (s === "kustom") return { mm: Number($("hujanKustom").value), ket: "skenario kustom" };
  if (!c) return { mm: 0, ket: "data prakiraan belum ada" };
  const p = c.hourly.precipitation, i0 = indeksJamSekarang();
  if (s === "f24") return { mm: p.slice(i0, i0 + 24).reduce((a, b) => a + b, 0), ket: "prakiraan 24 jam ke depan" };
  if (s === "f48") return { mm: p.slice(i0).reduce((a, b) => a + b, 0), ket: "prakiraan 48 jam ke depan" };
  const iSel = STATE.idxWaktu ?? i0;
  return { mm: p.slice(0, iSel + 1).reduce((a, b) => a + b, 0), ket: `akumulasi s.d. ${c.hourly.time[iSel].replace("T", " ")}` };
}

let airPrim = null;
let airDasar = null;   // tinggi (ellipsoid) saat primitive air dibangun
function gambarAir(level) {
  renderKontinu((level !== null && !!STATE.aoiRing) || !!STATE.tur);
  if (level === null || !STATE.aoiRing) { if (airPrim) airPrim.show = false; return; }
  const hTarget = level + STATE.offsetTinggi;
  if (airPrim && airDasar !== null) {
    // geser vertikal sepanjang normal permukaan di pusat AOI (AOI kecil -> cukup akurat)
    const c = Cesium.Cartesian3.fromDegrees(STATE.center[0], STATE.center[1], 0);
    const n = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(c, new Cesium.Cartesian3());
    Cesium.Cartesian3.multiplyByScalar(n, hTarget - airDasar, n);
    airPrim.modelMatrix = Cesium.Matrix4.fromTranslation(n, airPrim.modelMatrix);
    airPrim.show = true; viewer.scene.requestRender();
    return;
  }
  airDasar = hTarget;
  airPrim = viewer.scene.primitives.add(new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({ geometry: new Cesium.PolygonGeometry({
      polygonHierarchy: new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(STATE.aoiRing.flat())),
      height: level + STATE.offsetTinggi, vertexFormat: Cesium.EllipsoidSurfaceAppearance.VERTEX_FORMAT }) }),
    appearance: new Cesium.EllipsoidSurfaceAppearance({ aboveGround: true, material: Cesium.Material.fromType("Water", {
      baseWaterColor: new Cesium.Color(0.12, 0.45, 0.75, 0.72), blendColor: new Cesium.Color(0.0, 0.9, 0.8, 0.5),
      normalMap: Cesium.buildModuleUrl("Assets/Textures/waterNormals.jpg"), frequency: 1500.0, animationSpeed: 0.015, amplitude: 8.0 }) }),
    asynchronous: false,
  }));
}

function perbaruiGenangan() {
  const on = $("genanganOn").checked && STATE.hips;
  if (!on) {
    STATE.genangan = null; gambarAir(null);
    $("hasilGenangan").innerHTML = ""; $("daftarTerdampak").innerHTML = `<div class="empty">Aktifkan simulasi untuk melihat bangunan terdampak.</div>`;
    perbaruiBangunan(); return;
  }
  if (!STATE.terrainAktif) { toast("Simulasi genangan butuh Terrain 3D aktif"); $("genanganOn").checked = false; return perbaruiGenangan(); }
  const H = STATE.hips, mode = document.querySelector("#segGenangan .active").dataset.mode;
  let level, info = "";
  if (mode === "manual") {
    level = Number($("mukaAir").value);
    $("valMuka").textContent = `${fmt(level, 1)} m MSL`;
  } else {
    const { mm, ket } = curahHujanSkenario(), C = Number($("koefC").value);
    const V = (mm / 1000) * C * H.luas_total_m2;
    level = levelDariVolume(V);
    info = stat("Curah hujan", `${fmt(mm)} mm`) + stat("Volume limpasan", `${fmt(V / 1e3, 1)} rb m³`);
    $("hasilGenangan").title = ket;
  }
  const terdampak = STATE.bangunan.filter((b) => b.p.z_dasar_m < level).map((b) => ({ b, d: level - b.p.z_dasar_m })).sort((a, b) => b.d - a.d);
  const luasBaru = Math.max(0, luasBawah(level) - luasBawah(H.z_p01));
  // freeboard = jarak vertikal muka air ke elevasi dasar bangunan terendah (positif = aman)
  const zTerendah = Math.min(...STATE.bangunan.map((b) => b.p.z_dasar_m));
  const freeboard = zTerendah - level;
  // hujan pemicu = curah hujan (dengan C saat ini) yang membuat air mencapai bangunan terendah
  const Ck = Number($("koefC").value);
  const hujanKritis = zTerendah > H.z_p01 ? ((tampungan(zTerendah) - tampungan(H.z_p01)) / (Ck * H.luas_total_m2)) * 1000 : null;
  STATE.genangan = { aktif: true, level, terdampak };
  $("hasilGenangan").innerHTML = info + stat("Muka air", `${fmt(level, 2)} m`, "hl") + stat("Kenaikan", `+${fmt(level - H.z_p01, 2)} m`) +
    stat("Luas genangan baru", `${fmt(luasBaru / 1e4, 1)} ha`) + stat("Bangunan terdampak", terdampak.length, terdampak.length ? "bad" : "hl") +
    stat("Freeboard terendah", `${fmt(freeboard, 2)} m`, freeboard < 0 ? "bad" : freeboard < 2 ? "" : "hl") +
    stat("Hujan pemicu*", hujanKritis === null ? "-" : `${fmt(hujanKritis, 0)} mm`, "");
  $("daftarTerdampak").innerHTML = terdampak.length ? terdampak.map(({ b, d }) =>
    `<div class="row" data-id="${b.e.id}"><span>${b.p.id} · ${b.p.jenis}</span><b>${fmt(d, 2)} m</b></div>`).join("")
    : `<div class="empty">Tidak ada bangunan terdampak pada muka air ${fmt(level, 2)} m MSL.</div>`;
  document.querySelectorAll("#daftarTerdampak .row").forEach((r) => r.onclick = () => fokusBangunan(r.dataset.id));
  gambarAir(level);
  perbaruiBangunan();
}

function fokusBangunan(id) {
  const b = STATE.bangunan.find((x) => x.e.id === id || x.p.id === id);
  if (!b) return toast("Bangunan tidak ditemukan");
  $("menuLompat").classList.add("hidden");
  if (isHP()) tutupSheet();
  viewer.selectedEntity = b.e;
  viewer.flyTo(b.e, { duration: 1.5, offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(30), Cesium.Math.toRadians(-30), 380) });
}

// ------------------------------------------------------------------ grafik timeline
function gambarGrafik() {
  const c = STATE.cuaca;
  if (!c) return;
  const cv = $("grafik"), ctx = cv.getContext("2d");
  if (!cv.clientWidth) return;
  cv.width = cv.clientWidth * devicePixelRatio; cv.height = cv.clientHeight * devicePixelRatio;
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  const W = cv.clientWidth, Hh = cv.clientHeight, pad = { l: 30, r: 30, t: 6, b: 14 };
  const h = c.hourly, n = h.time.length, x = (i) => pad.l + (i / (n - 1)) * (W - pad.l - pad.r);
  const suhu = h.temperature_2m, hujan = h.precipitation;
  const pm = STATE.udara ? h.time.map((t) => { const j = STATE.udara.hourly.time.indexOf(t); return j >= 0 ? STATE.udara.hourly.pm2_5[j] : null; }) : [];
  const sMin = Math.floor(Math.min(...suhu) - 1), sMax = Math.ceil(Math.max(...suhu) + 1);
  const yS = (v) => pad.t + (1 - (v - sMin) / (sMax - sMin)) * (Hh - pad.t - pad.b);
  const hMax = Math.max(3, ...hujan), pmMax = Math.max(10, ...pm.filter((v) => v !== null));
  const yP = (v) => pad.t + (1 - v / pmMax) * (Hh - pad.t - pad.b);
  ctx.clearRect(0, 0, W, Hh);
  ctx.font = "10px Inter";
  const iNow = indeksJamSekarang();
  ctx.fillStyle = "rgba(255,255,255,.035)"; ctx.fillRect(pad.l, pad.t, x(iNow) - pad.l, Hh - pad.t - pad.b);
  ctx.strokeStyle = "rgba(255,255,255,.08)"; ctx.fillStyle = "#8b9bb0";
  h.time.forEach((t, i) => { if (t.endsWith("T00:00")) { ctx.beginPath(); ctx.moveTo(x(i), pad.t); ctx.lineTo(x(i), Hh - pad.b); ctx.stroke(); ctx.fillText(t.slice(5, 10), x(i) + 3, Hh - 2); } });
  hujan.forEach((v, i) => { const bh = (v / hMax) * (Hh - pad.t - pad.b); const g = ctx.createLinearGradient(0, Hh - pad.b - bh, 0, Hh - pad.b);
    g.addColorStop(0, "rgba(79,195,247,.95)"); g.addColorStop(1, "rgba(79,195,247,.2)"); ctx.fillStyle = g; ctx.fillRect(x(i) - 2.5, Hh - pad.b - bh, 5, bh); });
  const garis = (arr, yf, warna, isi) => {
    ctx.beginPath(); let mulai = false;
    arr.forEach((v, i) => { if (v === null) return; if (!mulai) { ctx.moveTo(x(i), yf(v)); mulai = true; } else ctx.lineTo(x(i), yf(v)); });
    ctx.strokeStyle = warna; ctx.lineWidth = 2; ctx.stroke();
    if (isi) { ctx.lineTo(x(n - 1), Hh - pad.b); ctx.lineTo(x(0), Hh - pad.b); ctx.closePath(); const g = ctx.createLinearGradient(0, pad.t, 0, Hh);
      g.addColorStop(0, isi); g.addColorStop(1, "rgba(0,0,0,0)"); ctx.fillStyle = g; ctx.fill(); }
  };
  garis(suhu, yS, "#ff8a65", "rgba(255,138,101,.25)");
  if (pm.length) garis(pm, yP, "#ce93d8");
  ctx.fillStyle = "#ff8a65"; ctx.fillText(`${sMax}°`, 4, pad.t + 9); ctx.fillText(`${sMin}°`, 4, Hh - pad.b);
  ctx.fillStyle = "#ce93d8"; ctx.fillText(`${Math.round(pmMax)}`, W - pad.r + 4, pad.t + 9);
  ctx.strokeStyle = "rgba(255,255,255,.7)"; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(x(iNow), pad.t); ctx.lineTo(x(iNow), Hh - pad.b); ctx.stroke();
  ctx.setLineDash([]); ctx.fillStyle = "#fff"; ctx.fillText("sekarang", x(iNow) + 4, pad.t + 9);
  const iSel = STATE.idxWaktu ?? iNow;
  ctx.strokeStyle = "#ffe082"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x(iSel), pad.t); ctx.lineTo(x(iSel), Hh - pad.b); ctx.stroke();
  ctx.fillStyle = "#ffe082"; ctx.beginPath(); ctx.arc(x(iSel), yS(suhu[iSel]), 4, 0, 7); ctx.fill();
}

function setWaktu(i) {
  STATE.idxWaktu = i;
  $("sliderWaktu").value = i ?? indeksJamSekarang();
  tampilkan();
}
function togglePlay() {
  if (STATE.play) { clearInterval(STATE.play); STATE.play = null; $("btnPlay").innerHTML = "&#9654;"; return; }
  $("btnPlay").innerHTML = "&#10074;&#10074;";
  let i = 0;
  STATE.play = setInterval(() => {
    const max = Number($("sliderWaktu").max);
    setWaktu(i);
    i += 1;
    if (i > max) togglePlay();
  }, 350);
}

// ------------------------------------------------------------------ bayangan & utilitas
function aturJam() {
  const jam = Number($("jam").value), hh = Math.floor(jam), mm = Math.round((jam - hh) * 60);
  $("valJam").textContent = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  const now = new Date();
  viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hh - 8, mm)));
  viewer.clock.shouldAnimate = false;
  viewer.scene.requestRender();
}
let toastT = null;
function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add("hidden"), 2600); }
function simpanFoto() {
  const rm = viewer.scene.postRender.addEventListener(() => {
    rm();
    const a = document.createElement("a");
    a.href = viewer.scene.canvas.toDataURL("image/png");
    a.download = `digital-twin-ikn-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`;
    a.click();
    toast("Tangkapan layar disimpan");
  });
  viewer.scene.requestRender();
}

// hover tooltip bangunan
const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
let hoverE = null;
let pickTerakhir = 0;
handler.setInputAction((m) => {
  const now = performance.now();
  if (now - pickTerakhir < 120) return;          // batasi pick (mahal) maks ~8x per detik
  pickTerakhir = now;
  const p = viewer.scene.pick(m.endPosition), tt = $("tooltip");
  if (Cesium.defined(p) && p.id && p.id.bid) {          // LOD2 (primitive)
    const bb = STATE.bangunan.find((x) => x.p.id === p.id.bid);
    if (STATE.hoverLod2 !== bb.p.id) { STATE.hoverLod2 = bb.p.id; warnaiLod2(bb.p.id); }
    const a = STATE.lod2map[bb.p.id];
    tt.innerHTML = `<b>${bb.p.id}</b> · ${bb.p.jenis}<br>${fmt(bb.p.tinggi_m)} m · atap ${a.bentuk_atap.split(" (")[0].toLowerCase()}`;
    tt.style.left = m.endPosition.x + "px"; tt.style.top = m.endPosition.y + "px";
    tt.classList.remove("hidden"); viewer.scene.canvas.style.cursor = "pointer";
    return;
  }
  if (STATE.hoverLod2) { STATE.hoverLod2 = null; warnaiLod2(); }
  const e = Cesium.defined(p) && p.id instanceof Cesium.Entity && dsBangunan.entities.contains(p.id) ? p.id : null;
  if (hoverE && hoverE !== e) { const b = STATE.bangunan.find((x) => x.e === hoverE); if (b) hoverE.polygon.material = warnaBangunan(b); }
  hoverE = e;
  viewer.scene.requestRender();
  if (!e) { tt.classList.add("hidden"); viewer.scene.canvas.style.cursor = ""; return; }
  const pr = e.properties;
  e.polygon.material = Cesium.Color.fromCssColorString("#4fc3f7").withAlpha(0.95);
  tt.innerHTML = `<b>${pr.id.getValue()}</b> · ${pr.jenis.getValue()}<br>${fmt(pr.tinggi_m.getValue())} m · ±${pr.lantai_est.getValue()} lantai`;
  tt.style.left = m.endPosition.x + "px"; tt.style.top = m.endPosition.y + "px";
  tt.classList.remove("hidden"); viewer.scene.canvas.style.cursor = "pointer";
}, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
handler.setInputAction((c) => {
  const p = viewer.scene.pick(c.position);
  if (Cesium.defined(p) && p.id && p.id.bid) {
    const bb = STATE.bangunan.find((x) => x.p.id === p.id.bid);
    setTimeout(() => { viewer.selectedEntity = bb.e; }, 0);
  }
}, Cesium.ScreenSpaceEventType.LEFT_CLICK);

// ------------------------------------------------------------------ point cloud 3D Tiles (ion)
let pcTileset = null;
async function muatPointCloud() {
  if (!(PAKAI_ION && CFG.ION_ASSET_POINTCLOUD)) { $("lyPC").disabled = true; return; }
  try {
    pcTileset = await Cesium.Cesium3DTileset.fromIonAssetId(CFG.ION_ASSET_POINTCLOUD, {
      maximumScreenSpaceError: 16,
      pointCloudShading: { attenuation: true, maximumAttenuation: 3, eyeDomeLighting: true, eyeDomeLightingStrength: 0.8 },
    });
    pcTileset.show = false;
    viewer.scene.primitives.add(pcTileset);
    geserPC();
    gayaPC("kelas");
  } catch (e) {
    console.warn("Point cloud ion belum bisa dimuat:", e);
    $("lyPC").disabled = true;
    $("statusIon").textContent = "Point cloud di Cesium ion belum siap (masih diproses?). Muat ulang nanti.";
  }
}
// LAZ memakai tinggi MSL, Cesium memakai tinggi ellipsoid -> geser sebesar offset geoid
function offsetPC() { return CFG.PC_OFFSET_M ?? STATE.offsetTinggi; }
function geserPC() {
  if (!pcTileset) return;
  pcTileset.modelMatrix = Cesium.Matrix4.IDENTITY.clone();
  const c = pcTileset.boundingSphere.center;
  const n = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(c, new Cesium.Cartesian3());
  pcTileset.modelMatrix = Cesium.Matrix4.fromTranslation(Cesium.Cartesian3.multiplyByScalar(n, offsetPC(), new Cesium.Cartesian3()));
  viewer.scene.requestRender();
}
function gayaPC(mode) {
  if (!pcTileset) return;
  if (mode === "kelas") {
    pcTileset.style = new Cesium.Cesium3DTileStyle({ pointSize: 2.5, color: { conditions: [
      ["${Classification} === 2", "color('#bcaaa4')"], ["${Classification} === 7", "color('#ff1744')"], ["true", "color('#4fc3f7')"]] } });
  } else if (mode === "tinggi") {
    // elevasi MSL ≈ |posisi ECEF| - jari-jari ellipsoid di lintang AOI - offset geoid
    const R = 6378137 - 21384.7 * Math.sin(Cesium.Math.toRadians(STATE.center[1])) ** 2 + offsetPC();
    pcTileset.style = new Cesium.Cesium3DTileStyle({ pointSize: 2.5, defines: { h: `length(\${POSITION_ABSOLUTE}) - ${R.toFixed(2)}` },
      color: { conditions: [["${h} < 10", "color('#0d47a1')"], ["${h} < 20", "color('#1e88e5')"], ["${h} < 30", "color('#26c6da')"],
        ["${h} < 40", "color('#66bb6a')"], ["${h} < 55", "color('#d4e157')"], ["${h} < 70", "color('#ffca28')"],
        ["${h} < 85", "color('#ff7043')"], ["true", "color('#e53935')"]] } });
  } else {
    pcTileset.style = new Cesium.Cesium3DTileStyle({ pointSize: 2.5 });
  }
  document.querySelectorAll("#segPC button").forEach((b) => b.classList.toggle("active", b.dataset.pc === mode));
  viewer.scene.requestRender();
}

// ------------------------------------------------------------------ overlay raster (PNG WGS84)
const OVERLAY = {}, OVERLAY_INFO = {};
// hanya baca batas (JSON kecil) saat start; PNG dimuat saat layer pertama kali dinyalakan (hemat bandwidth)
async function muatOverlay(nama, alpha = 1) {
  try {
    const r = await fetch(`data/${nama}.json`);
    if (!r.ok) throw new Error(r.status);
    OVERLAY_INFO[nama] = { b: await r.json(), alpha };
    return true;
  } catch (e) { console.warn("Overlay", nama, "belum ada:", e.message); return false; }
}
async function tampilOverlay(nama, on) {
  if (on && !OVERLAY[nama] && OVERLAY_INFO[nama]) {
    const { b, alpha } = OVERLAY_INFO[nama];
    toast("Memuat overlay…");
    const prov = await Cesium.SingleTileImageryProvider.fromUrl(`data/${nama}.png`,
      { rectangle: Cesium.Rectangle.fromDegrees(b.west, b.south, b.east, b.north) });
    OVERLAY[nama] = viewer.imageryLayers.add(new Cesium.ImageryLayer(prov, { alpha }));
  }
  if (OVERLAY[nama]) OVERLAY[nama].show = on;
  viewer.scene.requestRender();
}

// ------------------------------------------------------------------ risiko longsor (lereng x hujan)
const STATUS_L = ["Aman", "Waspada", "Siaga", "Bahaya"];
const WARNA_L = ["#43d17a", "#ffee58", "#ffa726", "#ff1744"];
const TINGKAT_H = ["Normal", "Waspada", "Siaga"];
function hujanLongsor24() {
  const s = $("hujanLongsor").value;
  if (s !== "f24") return Number(s);
  const c = STATE.cuaca;
  if (!c) return 0;
  const i0 = indeksJamSekarang();
  return c.hourly.precipitation.slice(i0, i0 + 24).reduce((a, b) => a + b, 0);
}
const tingkatHujan = (mm) => (mm >= 100 ? 2 : mm >= 50 ? 1 : 0);
// matriks: Rendah(0)/Sedang(1)/Tinggi(2) x Normal(0)/Waspada(1)/Siaga(2) -> Aman..Bahaya
const statusLongsor = (ker, th) => Math.max(0, Math.min(3, ({ Rendah: 0, Sedang: 1, Tinggi: 2 }[ker] ?? 0) + th - 1));
function infoLongsor(id) { return STATE.longsor?.bangunan?.[id] || null; }
function statusBangunanLongsor(id, mm) { const r = infoLongsor(id); return r ? statusLongsor(r.kerentanan, tingkatHujan(mm)) : null; }
const longsorAktif = () => !!STATE.longsor && ($("longsorOn").checked || STATE.modeWarna === "longsor");

function perbaruiLongsor() {
  if (!STATE.longsor) {
    $("hasilLongsor").innerHTML = ""; $("daftarLongsor").innerHTML = `<div class="empty">Jalankan jalankan_tahapF.bat untuk menghitung kerentanan lereng.</div>`;
    return;
  }
  const mm = hujanLongsor24(), th = tingkatHujan(mm);
  const hit = [0, 0, 0, 0];
  STATE.bangunan.forEach((b) => { const s = statusBangunanLongsor(b.p.id, mm); if (s !== null) hit[s]++; });
  $("hasilLongsor").innerHTML = stat("Hujan 24 jam", `${fmt(mm)} mm`) + stat("Tingkat hujan", TINGKAT_H[th], th ? "bad" : "hl") +
    STATUS_L.map((n, i) => stat(n, hit[i], i >= 2 && hit[i] ? "bad" : "")).join("");
  $("legendaLongsor").innerHTML = STATUS_L.map((n, i) => `<div><i style="background:${WARNA_L[i]}"></i>${n}</div>`).join("");
  const rentan = STATE.bangunan.map((b) => ({ b, r: infoLongsor(b.p.id) })).filter((x) => x.r && x.r.kerentanan !== "Rendah")
    .sort((a, b) => b.r.lereng_p90 - a.r.lereng_p90);
  $("daftarLongsor").innerHTML = rentan.length ? rentan.map(({ b, r }) => {
    const s = statusLongsor(r.kerentanan, th);
    return `<div class="row" data-id="${b.e.id}"><span>${b.p.id} · ${r.kerentanan} · P90 ${fmt(r.lereng_p90, 0)}°</span><b style="color:${WARNA_L[s]}">${STATUS_L[s]}</b></div>`;
  }).join("") : `<div class="empty">Tidak ada bangunan dengan kerentanan lereng sedang/tinggi.</div>`;
  document.querySelectorAll("#daftarLongsor .row").forEach((r) => r.onclick = () => fokusBangunan(r.dataset.id));
  perbaruiBangunan();
}

// ------------------------------------------------------------------ tab Data: kualitas data
function tampilKualitas() {
  const q = STATE.kualitas, el = $("kartuKualitas");
  if (!q) { el.innerHTML = `<p class="note">Ringkasan kualitas data muncul setelah jalankan_tahapF.bat dijalankan.</p>`; return; }
  const pc = q.point_cloud_mentah, kl = q.point_cloud_terklasifikasi, r = q.raster;
  const warnaK = { Ground: "#bcaaa4", Noise: "#ff1744" };
  const baris = (arr) => `<table class="tbl">${arr.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</table>`;
  el.innerHTML = `
    <div class="group-title">Point cloud mentah (25 cm)</div>
    ${baris([["Jumlah titik", Number(pc.jumlah_titik).toLocaleString("id-ID")], ["CRS", "UTM 50S"],
      ["Kerapatan rata-rata", `${fmt(pc.rata2_titik_per_m2)} titik/m²`], ["Kerapatan median", `${fmt(pc.median_titik_per_m2)} titik/m²`],
      ["P5 – P95", `${fmt(pc.p05_titik_per_m2)} – ${fmt(pc.p95_titik_per_m2)}`], ["Luas AOI", `${fmt(pc.luas_aoi_ha)} ha`],
      ["Area tanpa data", `${fmt(pc.luas_tanpa_data_ha)} ha (${fmt(pc.persen_tanpa_data, 2)}%)`],
      ["Sel < 4 titik/m²", `${fmt(pc.persen_sel_kurang_4_titik, 2)}%`], ["Referensi tinggi", pc.referensi_tinggi]])}
    <div class="group-title">Klasifikasi (${kl.decimasi})</div>
    ${Object.entries(kl.persen_per_kelas).map(([k, v]) => `<div style="margin:4px 0"><div style="display:flex;justify-content:space-between"><span>${k}</span><b>${fmt(v, 1)}%</b></div>
      <div class="bar"><i style="width:${v}%;background:${warnaK[k] || "#4fc3f7"}"></i></div></div>`).join("")}
    <div class="group-title">Model elevasi (0,5 m)</div>
    ${baris(Object.entries(r).map(([k, s]) => [k, `${fmt(s.min)} … ${fmt(s.maks)} m (μ ${fmt(s.rata2)})`]))}
    ${STATE.lod2Val ? `<div class="group-title">Validasi model atap vs DSM</div>
    ${baris([["RMSE median LOD1 → LOD2", `${fmt(STATE.lod2Val.rmse_lod1_median_m, 2)} → <b style="color:#43d17a">${fmt(STATE.lod2Val.rmse_lod2_median_m, 2)} m</b>`],
      ["RMSE tertimbang LOD1 → LOD2", `${fmt(STATE.lod2Val.rmse_lod1_tertimbang_m, 2)} → ${fmt(STATE.lod2Val.rmse_lod2_tertimbang_m, 2)} m`],
      ["Piksel atap dalam ±1 m", `${fmt(STATE.lod2Val.persen_piksel_dalam_1m_lod1, 1)}% → ${fmt(STATE.lod2Val.persen_piksel_dalam_1m_lod2, 1)}%`],
      ["Bangunan lebih akurat (LOD2)", `${fmt(STATE.lod2Val.persen_bangunan_lod2_lebih_baik, 1)}%`]])}` : ""}
    <div class="group-title">Luas kelas lereng</div>
    ${baris(Object.entries(q.lereng_luas_ha).map(([k, v]) => [`${k}°`, `${fmt(v)} ha`]))}`;
}

// ------------------------------------------------------------------ bangunan LOD2 (primitive ter-batch)
let lod2Prim = null;
const LOD2_IDS = {};          // id bangunan -> daftar id instance permukaan
async function muatLod2() {
  try {
    const r = await fetch("data/bangunan_lod2.json");
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    STATE.lod2 = j.bangunan;
    STATE.lod2Val = j.validasi || null;
    STATE.lod2map = Object.fromEntries(STATE.lod2.map((b) => [b.id, b.atribut]));
    return true;
  } catch (e) { console.warn("LOD2 belum ada:", e.message); STATE.lod2 = null; return false; }
}
function warnaAtap(c) { return Cesium.Color.lerp(c, Cesium.Color.fromCssColorString("#37474f"), 0.45, new Cesium.Color()).withAlpha(c.alpha); }
function bangunLod2() {
  if (lod2Prim) { viewer.scene.primitives.remove(lod2Prim); lod2Prim = null; }
  if (!STATE.lod2 || STATE.lod !== "lod2") return;
  const inst = [];
  Object.keys(LOD2_IDS).forEach((k) => delete LOD2_IDS[k]);
  for (const b of STATE.lod2) {
    const bb = STATE.bangunan.find((x) => x.p.id === b.id);
    if (!bb) continue;
    const base = bb.p.z_dasar_m;
    const tinggi = (z) => (STATE.terrainAktif ? z + STATE.offsetTinggi - (Math.abs(z - base) < 0.01 ? 2 : 0) : z - base);
    const cDinding = warnaBangunan(bb), cAtap = warnaAtap(cDinding);
    LOD2_IDS[b.id] = [];
    b.permukaan.forEach((s, i) => {
      if (s.jenis === "GroundSurface") return;
      const id = { bid: b.id, jenis: s.jenis, i };
      LOD2_IDS[b.id].push(id);
      inst.push(new Cesium.GeometryInstance({
        id,
        geometry: new Cesium.CoplanarPolygonGeometry({
          polygonHierarchy: new Cesium.PolygonHierarchy(s.titik.map(([lo, la, z]) => Cesium.Cartesian3.fromDegrees(lo, la, tinggi(z)))),
          vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
        }),
        attributes: {
          color: Cesium.ColorGeometryInstanceAttribute.fromColor(s.jenis === "RoofSurface" ? cAtap : cDinding),
          show: new Cesium.ShowGeometryInstanceAttribute(true),
        },
      }));
    });
  }
  lod2Prim = viewer.scene.primitives.add(new Cesium.Primitive({
    geometryInstances: inst, releaseGeometryInstances: false,
    appearance: new Cesium.PerInstanceColorAppearance({ flat: false, translucent: false, closed: false }),
    shadows: Cesium.ShadowMode.ENABLED, asynchronous: true,
  }));
  viewer.scene.requestRender();
}
// ubah warna/visibilitas tanpa membangun ulang geometri
function warnaiLod2(highlightId = null) {
  if (!lod2Prim || !lod2Prim.ready) { if (lod2Prim) setTimeout(() => warnaiLod2(highlightId), 300); return; }
  const minT = Number($("minTinggi").value), tampil = $("lyBangunan").checked;
  for (const bb of STATE.bangunan) {
    const ids = LOD2_IDS[bb.p.id];
    if (!ids) continue;
    const c = bb.p.id === highlightId ? Cesium.Color.fromCssColorString("#4fc3f7") : warnaBangunan(bb);
    const show = tampil && bb.p.tinggi_m >= minT;
    ids.forEach((id) => {
      const a = lod2Prim.getGeometryInstanceAttributes(id);
      a.color = Cesium.ColorGeometryInstanceAttribute.toValue(id.jenis === "RoofSurface" ? warnaAtap(c) : c, a.color);
      a.show = Cesium.ShowGeometryInstanceAttribute.toValue(show, a.show);
    });
  }
  viewer.scene.requestRender();
}
function setLod(lod) {
  STATE.lod = lod === "lod2" && STATE.lod2 ? "lod2" : "lod1";
  document.querySelectorAll("#segLod button").forEach((b) => b.classList.toggle("active", b.dataset.lod === STATE.lod));
  bangunLod2();
  perbaruiBangunan();
}

// ------------------------------------------------------------------ MODE TUR OTOMATIS (untuk presentasi / rekam video)
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));
const halus = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;   // cubic ease-in-out
function setCek(id, val) { const el = $(id); if (el && !el.disabled && el.checked !== val) { el.checked = val; el.dispatchEvent(new Event("change")); } }
function klikTab(id) { document.querySelector(`.tab[data-tab="${id}"]`)?.click(); }

// Terbang dengan percepatan/perlambatan halus, tanpa "lompatan" naik-turun untuk jarak dekat,
// durasi otomatis menyesuaikan jarak tempuh.
function terbang(lon, lat, tinggiDiAtasTanah, heading, pitch, durasi) {
  const tujuan = Cesium.Cartesian3.fromDegrees(lon, lat, tinggiDiAtasTanah + (STATE.terrainAktif ? STATE.tinggiTanahPusat : 0));
  const jarak = Cesium.Cartesian3.distance(viewer.camera.positionWC, tujuan);
  const dur = durasi ?? Math.min(6, Math.max(3, 2.2 + jarak / 1200));
  const hNow = viewer.camera.positionCartographic.height, hTo = Cesium.Cartographic.fromCartesian(tujuan).height;
  return new Promise((res) => viewer.camera.flyTo({
    destination: tujuan,
    orientation: { heading: Cesium.Math.toRadians(heading), pitch: Cesium.Math.toRadians(pitch), roll: 0 },
    duration: dur, maximumHeight: Math.max(hNow, hTo) + jarak * 0.15,
    easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT,
    complete: res, cancel: res }));
}
function pusatBangunan(id) { return STATE.bangunan.find((b) => b.p.id === id); }
function titikBangunan(b) {
  return Cesium.Cartesian3.fromDegrees(b.pusat[0], b.pusat[1], b.p.z_atap_m * 0.6 + b.p.z_dasar_m * 0.4 + STATE.offsetTinggi);
}
// Orbit: masuk ke posisi awal orbit dengan mulus, lalu berputar dengan kecepatan yang naik-turun halus
async function orbit(id, jarak, derajat, detik, pitch = -28) {
  const b = pusatBangunan(id);
  if (!b || !STATE.tur) return;
  const target = titikBangunan(b);
  const h0 = viewer.camera.heading;
  await new Promise((res) => viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, 1), {
    offset: new Cesium.HeadingPitchRange(h0, Cesium.Math.toRadians(pitch), jarak),
    duration: 2.2, easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT, complete: res, cancel: res }));
  if (!STATE.tur) return;
  const hMulai = viewer.camera.heading, t0 = performance.now();
  await new Promise((res) => {
    const langkah = () => {
      if (!STATE.tur) return res();
      const f = Math.min(1, (performance.now() - t0) / (detik * 1000));
      // gabungan linear + ease agar tidak berhenti total di awal/akhir tetapi tetap lembut
      const g = 0.35 * f + 0.65 * halus(f);
      viewer.camera.lookAt(target, new Cesium.HeadingPitchRange(hMulai + Cesium.Math.toRadians(derajat * g), Cesium.Math.toRadians(pitch), jarak));
      if (f < 1) requestAnimationFrame(langkah); else res();
    };
    langkah();
  });
  viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
}
// Animasi nilai slider berbasis frame (bukan lompatan diskret); event input dibatasi ±20x/detik
function animasiNilai(id, dari, ke, detik) {
  const el = $(id), t0 = performance.now();
  let terakhir = 0;
  return new Promise((res) => {
    const langkah = (t) => {
      if (!STATE.tur) return res();
      const f = Math.min(1, (t - t0) / (detik * 1000));
      el.value = dari + (ke - dari) * halus(f);
      if (t - terakhir > 50 || f === 1) { terakhir = t; el.dispatchEvent(new Event("input")); }
      if (f < 1) requestAnimationFrame(langkah); else res();
    };
    requestAnimationFrame(langkah);
  });
}
// Layer imagery muncul/hilang dengan efek pudar (fade) alih-alih langsung "pop"
function layerImagery(id) {
  return { lyOrtho, lyHillshade: typeof lyHill !== "undefined" ? lyHill : null, lyDensitas: OVERLAY.kerapatan_pc,
    lyVoid: OVERLAY.void_data, lyLereng: OVERLAY.lereng_curam }[id] || null;
}
function pudar(id, on, ms = 900) {
  const el = $(id);
  if (!el || el.disabled || el.checked === on) return;
  const ly = layerImagery(id);
  if (!ly) return setCek(id, on);
  const alphaPenuh = ly._alphaPenuh ?? (ly._alphaPenuh = id === "lyOrtho" ? Number($("alphaOrtho").value) : ly.alpha);
  if (on) { ly.alpha = 0; setCek(id, true); }
  const a0 = ly.alpha, a1 = on ? alphaPenuh : 0, t0 = performance.now();
  const langkah = (t) => {
    const f = Math.min(1, (t - t0) / ms);
    ly.alpha = a0 + (a1 - a0) * halus(f);
    if (f < 1) requestAnimationFrame(langkah);
    else if (!on) { setCek(id, false); ly.alpha = alphaPenuh; }
  };
  requestAnimationFrame(langkah);
}
// Muat overlay & point cloud di awal tur agar tidak ada jeda unduh di tengah presentasi
async function pramuatTur() {
  for (const nama of ["kerapatan_pc", "void_data", "lereng_curam"]) {
    if (!OVERLAY[nama] && OVERLAY_INFO[nama]) {
      const { b, alpha } = OVERLAY_INFO[nama];
      try {
        const prov = await Cesium.SingleTileImageryProvider.fromUrl(`data/${nama}.png`,
          { rectangle: Cesium.Rectangle.fromDegrees(b.west, b.south, b.east, b.north) });
        OVERLAY[nama] = viewer.imageryLayers.add(new Cesium.ImageryLayer(prov, { alpha, show: false }));
      } catch (e) { console.warn("pramuat", nama, e); }
    }
  }
  if (pcTileset) { pcTileset.preloadWhenHidden = true; pcTileset.preloadFlightDestinations = true; }
  viewer.scene.globe.tileCacheSize = 1000;     // simpan lebih banyak tile agar kembali ke lokasi lama tidak memuat ulang
  viewer.scene.globe.preloadAncestors = true;
}
function caption(judul, teks, i, n) {
  const box = $("tur");
  box.classList.add("ganti");
  setTimeout(() => {
    $("turJudul").textContent = judul;
    $("turTeks").innerHTML = teks;
    $("turLangkah").textContent = `${i} / ${n}`;
    box.classList.remove("ganti");
  }, 220);
  $("turBar").style.width = `${(i / n) * 100}%`;
}
function resetTampilan() {
  ["lyPC", "lyHillshade", "lyKontur", "lyLereng", "lyDensitas", "lyVoid", "lyAqi", "genanganOn", "longsorOn", "bayangan"].forEach((x) => setCek(x, false));
  ["lyOrtho", "lyBangunan", "lyAoi", "lyIndikator", "lyTerrain"].forEach((x) => setCek(x, true));
  if (STATE.modeWarna !== "jenis") document.querySelector('#segWarna [data-warna="jenis"]').click();
  setWaktu(null);
}

const LANGKAH_TUR = [
  ["Digital Twin KIPP IKN", "Kawasan Inti Pusat Pemerintahan Ibu Kota Nusantara — dibangun dari <b>point cloud drone 364 juta titik</b> dan orthophoto 5 cm, terhubung data lingkungan <b>real-time</b>.", async () => {
    resetTampilan(); setLod("lod2"); klikTab("tLayer");
    $("dockKanan").classList.add("folded");
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2, s - 0.02, 2000, 0, -38, 4); await tunggu(3500);
  }],
  ["1 · Data point cloud", "Point cloud hasil pengolahan (Cesium 3D Tiles) dengan <b>warna RGB asli</b>. Kerapatan rata-rata 63,7 titik/m².", async () => {
    gayaPC("rgb"); setCek("lyPC", true); pudar("lyOrtho", false); setCek("lyBangunan", false);
    const b = pusatBangunan("BLD-018");
    await terbang(b.pusat[0] - 0.004, b.pusat[1] - 0.005, 420, 30, -25, 5); await tunggu(3000);
  }],
  ["2 · Klasifikasi point cloud", "Filter noise (ELM + statistical outlier) dan klasifikasi ground dengan <b>SMRF</b>: <span style='color:#bcaaa4'>ground 43,8%</span>, <span style='color:#4fc3f7'>non-ground 53,9%</span>, <span style='color:#ff1744'>noise 2,3%</span>.", async () => {
    gayaPC("kelas"); await orbit("BLD-018", 380, 60, 7);
  }],
  ["3 · Terrain DTM, hillshade & kontur", "DTM 0,5 m dari titik ground menjadi <b>terrain 3D</b> Cesium (koreksi geoid otomatis ±53,5 m), dilengkapi hillshade & kontur 10 m.", async () => {
    setCek("lyPC", false); pudar("lyHillshade", true); setCek("lyKontur", true);
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2 + 0.004, s - 0.012, 1300, 340, -30, 4); await tunggu(4500);
  }],
  ["4 · Model bangunan LOD1", "40 footprint diekstraksi otomatis dari nDSM + indeks vegetasi ortho, diekstrusi menjadi <b>LOD1</b> beratribut (ID, tinggi, jenis, luas, lantai).", async () => {
    pudar("lyHillshade", false); setCek("lyKontur", false); pudar("lyOrtho", true); setCek("lyBangunan", true); setLod("lod1");
    await orbit("BLD-018", 420, 50, 6);
  }],
  ["5 · Model bangunan LOD2", "Rekonstruksi atap <b>model-driven</b> (datar, bertingkat, shed, pelana, limasan). RMSE terhadap DSM turun <b>2,50 → 1,25 m</b>; diekspor ke CityJSON.", async () => {
    setLod("lod2"); await orbit("BLD-018", 420, 70, 7);
    const b = pusatBangunan("BLD-014");
    await terbang(b.pusat[0] - 0.0008, b.pusat[1] - 0.001, 70 + b.p.z_dasar_m + STATE.offsetTinggi - STATE.tinggiTanahPusat, 35, -28, 3); await tunggu(2500);
    viewer.selectedEntity = b.e; await tunggu(3500); viewer.selectedEntity = undefined;
  }],
  ["6 · Data lingkungan real-time", "Open-Meteo (cuaca & kualitas udara) dan TomTom (lalu lintas) diperbarui <b>otomatis tiap 10 menit</b>, divisualkan sebagai stasiun virtual, panah angin & kubah AQI.", async () => {
    $("dockKanan").classList.remove("folded"); setCek("lyAqi", true);
    const [lon, lat] = STATE.center;
    await terbang(lon - 0.003, lat - 0.0085, 520, 18, -20, 4); await tunggu(5000);
  }],
  ["7 · Visualisasi temporal", "Timeline 72 jam (24 jam lalu → 48 jam ke depan): indikator 3D, kartu & grafik ikut berubah setiap jam.", async () => {
    setCek("lyAqi", false); $("dockBawah").classList.remove("folded");
    const max = Number($("sliderWaktu").max);
    await new Promise((res) => {           // jalan per jam, ±9 detik, berbasis frame
      const t0 = performance.now(); let akhir = -1;
      const langkah = (t) => {
        if (!STATE.tur) return res();
        const i = Math.min(max, Math.floor(((t - t0) / 9000) * (max + 1)));
        if (i !== akhir) { akhir = i; setWaktu(i); }
        if (i < max) requestAnimationFrame(langkah); else res();
      };
      requestAnimationFrame(langkah);
    });
    await tunggu(600); setWaktu(null); await tunggu(800);
  }],
  ["8 · Simulasi genangan", "Model bathtub dari kurva hipsometri DTM: muka air dinaikkan, bangunan terdampak berubah <b>biru</b>. Hujan ekstrem 200 mm hanya mencapai 8,4 m MSL — KIPP aman.", async () => {
    $("dockKanan").classList.add("folded"); klikTab("tAnalisis");
    document.querySelector('#segGenangan [data-mode="manual"]').click(); setCek("genanganOn", true);
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2 - 0.003, s - 0.014, 1250, 10, -32, 3);
    await animasiNilai("mukaAir", Math.ceil(STATE.hips.z_p01), 26, 7); await tunggu(2500);
  }],
  ["9 · Risiko longsor", "Kerentanan lereng di sekitar tiap bangunan × hujan 24 jam. Skenario 100 mm: <b>10 bangunan Siaga</b>, 24 Waspada.", async () => {
    setCek("genanganOn", false); document.querySelector('#segGenangan [data-mode="hujan"]').click();
    $("hujanLongsor").value = "100"; $("hujanLongsor").dispatchEvent(new Event("change")); setCek("longsorOn", true);
    const siaga = STATE.bangunan.filter((b) => infoLongsor(b.p.id)?.kerentanan === "Tinggi");
    const t = siaga[0] || STATE.bangunan[0];
    await terbang(t.pusat[0] - 0.0025, t.pusat[1] - 0.0035, 330 + t.p.z_dasar_m + STATE.offsetTinggi - STATE.tinggiTanahPusat, 30, -30, 3);
    await tunggu(2500); viewer.selectedEntity = t.e; await tunggu(3500); viewer.selectedEntity = undefined;
  }],
  ["10 · Evaluasi kualitas data", "Peta kerapatan point cloud (jalur terbang terlihat) dan <span style='color:#ff1744'>area tanpa data</span> ±4% AOI — dasar evaluasi keterbatasan model.", async () => {
    setCek("longsorOn", false); pudar("lyLereng", false); $("hujanLongsor").value = "f24"; $("hujanLongsor").dispatchEvent(new Event("change"));
    klikTab("tData"); pudar("lyOrtho", false); pudar("lyDensitas", true); pudar("lyVoid", true);
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2, s - 0.008, 2600, 0, -60, 3); await tunggu(5000);
  }],
  ["Digital Twin KIPP IKN", "Data statis → model 3D → data dinamis → analisis untuk <b>pengambilan keputusan</b>. Terima kasih!", async () => {
    pudar("lyDensitas", false); pudar("lyVoid", false); pudar("lyOrtho", true);
    await tunggu(950); resetTampilan(); klikTab("tLayer"); $("dockKanan").classList.remove("folded");
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2, s - 0.02, 2000, 0, -38, 4); await tunggu(3000);
  }],
];

async function mulaiTur() {
  if (STATE.tur) return hentikanTur();
  STATE.tur = true;
  $("btnTur").innerHTML = "&#9632; Stop";
  $("tur").classList.remove("hidden");
  renderKontinu(true);
  await pramuatTur();
  const n = LANGKAH_TUR.length;
  for (let i = 0; i < n && STATE.tur; i++) {
    const [judul, teks, aksi] = LANGKAH_TUR[i];
    caption(judul, teks, i + 1, n);
    try { await aksi(); } catch (e) { console.warn("Langkah tur", i, e); }
  }
  hentikanTur();
}
function hentikanTur() {
  STATE.tur = false;
  if (STATE.video) { STATE.video = false; clearInterval(STATE.videoTimer); $("btnVideo").innerHTML = "&#127916; <span class=\"lbl-panjang\">Video</span>"; $("turBar").style.transition = ""; }
  viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
  $("btnTur").innerHTML = "&#9654; Tur";
  $("tur").classList.add("hidden");
  viewer.scene.globe.tileCacheSize = 300;
  if (pcTileset) pcTileset.preloadWhenHidden = false;
  renderKontinu(!!STATE.genangan?.aktif);
}


// ------------------------------------------------------------------ MODE VIDEO (±5:30, untuk rekam layar deliverable #5)
// Berbeda dari tur singkat: setiap langkah punya WAKTU MULAI tetap (detik sejak awal), sehingga
// durasi total tetap 5:30 dan cocok dengan naskah narasi (laporan/naskah_video_5m30.md).
const VIDEO_DETIK = 330;
const fmtMenit = (d) => `${String(Math.floor(d / 60)).padStart(2, "0")}:${String(Math.floor(d % 60)).padStart(2, "0")}`;
const jeda = async (ms) => { const a = performance.now(); while (STATE.tur && performance.now() - a < ms) await tunggu(80); };
function captionVideo(judul, teks) {
  const box = $("tur");
  box.classList.add("ganti");
  setTimeout(() => { $("turJudul").textContent = judul; $("turTeks").innerHTML = teks; box.classList.remove("ganti"); }, 220);
}
// Timeline 72 jam berjalan per jam (berbasis frame) selama `ms` milidetik
function putarTimeline(ms) {
  const max = Number($("sliderWaktu").max);
  return new Promise((res) => {
    const t0 = performance.now(); let akhir = -1;
    const langkah = (t) => {
      if (!STATE.tur) return res();
      const i = Math.min(max, Math.floor(((t - t0) / ms) * (max + 1)));
      if (i !== akhir) { akhir = i; setWaktu(i); }
      if (i < max) requestAnimationFrame(langkah); else res();
    };
    requestAnimationFrame(langkah);
  });
}
function gulirKe(id) { $(id)?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }

const LANGKAH_VIDEO = [
  // ---------------- 0 · PEMBUKA (0:00–0:25)
  [0, "Digital Twin KIPP IKN", "Kawasan Inti Pusat Pemerintahan Ibu Kota Nusantara — dari <b>point cloud drone 364 juta titik</b> menjadi model 3D yang terhubung data lingkungan <b>real-time</b>.", async () => {
    resetTampilan(); setLod("lod2"); klikTab("tLayer");
    $("dockKanan").classList.add("folded"); $("dockBawah").classList.add("folded");
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2, s - 0.02, 2000, 0, -38, 5);
  }],
  [12, "Alur pekerjaan", "Data statis (point cloud, DTM/DSM) → model 3D (LOD1 &amp; LOD2) → data dinamis (3 API) → analisis genangan, longsor &amp; bayangan.", async () => {
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2 + 0.002, s - 0.019, 1900, 28, -36, 12);
  }],
  // ---------------- 1 · DATA HASIL OLAHAN (0:25–1:05)
  [25, "1 · Point cloud warna RGB", "Hasil pengolahan disajikan sebagai <b>Cesium 3D Tiles</b>. Kerapatan rata-rata <b>63,7 titik/m²</b> — struktur gedung dan pohon terlihat jelas.", async () => {
    gayaPC("rgb"); setCek("lyPC", true); pudar("lyOrtho", false); setCek("lyBangunan", false);
    const b = pusatBangunan("BLD-018");
    await terbang(b.pusat[0] - 0.004, b.pusat[1] - 0.005, 420, 30, -25, 6);
  }],
  [37, "1 · Klasifikasi point cloud", "Filter noise (ELM + statistical outlier) dan klasifikasi ground <b>SMRF</b>: <span style='color:#bcaaa4'>ground 43,8%</span>, <span style='color:#4fc3f7'>non-ground 53,9%</span>, <span style='color:#ff1744'>noise 2,3%</span>.", async () => {
    gayaPC("kelas"); await orbit("BLD-018", 380, 70, 9.5);
  }],
  [49, "1 · Hillshade &amp; kontur", "Dari titik ground dibuat <b>DTM &amp; DSM 0,5 m</b>; turunannya hillshade, kemiringan lereng, dan kontur 10 m.", async () => {
    setCek("lyPC", false); pudar("lyHillshade", true); setCek("lyKontur", true);
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2 + 0.004, s - 0.012, 1300, 340, -30, 5);
  }],
  [57, "1 · Terrain 3D dari DTM", "DTM menjadi <b>terrain 3D</b> Cesium (koreksi geoid ±53,5 m) — relief lereng dan lembah ikut terlihat dengan orthophoto.", async () => {
    pudar("lyHillshade", false); setCek("lyKontur", false); pudar("lyOrtho", true);
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2 + 0.004, s - 0.01, 750, 320, -22, 7);
  }],
  // ---------------- 2 · MODEL BANGUNAN (1:05–1:50)
  [65, "2 · Bangunan LOD1", "40 footprint diekstraksi otomatis dari nDSM + indeks vegetasi, lalu diekstrusi menjadi <b>LOD1</b> beratribut: ID, tinggi, jenis, luas, lantai.", async () => {
    setCek("lyBangunan", true); setLod("lod1");
    await orbit("BLD-018", 420, 60, 10);
  }],
  [78, "2 · Bangunan LOD2", "Atap direkonstruksi <b>model-driven</b>: datar, bertingkat, shed, pelana, limasan. RMSE terhadap DSM turun <b>2,50 → 1,25 m</b>; diekspor ke CityJSON.", async () => {
    setLod("lod2"); await orbit("BLD-018", 420, 80, 10);
  }],
  [90, "2 · Warna menurut tinggi", "Mode warna bisa diganti: jenis, <b>tinggi</b>, jumlah lantai, atau kelas risiko longsor. Filter tinggi minimum juga tersedia.", async () => {
    klikTab("tBangunan"); $("dockKiri").classList.remove("folded");
    document.querySelector('#segWarna [data-warna="tinggi"]').click();
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2 - 0.002, s - 0.016, 1100, 15, -34, 6);
  }],
  [98, "2 · Klik bangunan → atribut", "Klik sebuah bangunan untuk melihat <b>ID, tinggi, jenis, luas, dan tipe atap</b> dari atribut model.", async () => {
    const b = pusatBangunan("BLD-014");
    await terbang(b.pusat[0] - 0.0008, b.pusat[1] - 0.001, 70 + b.p.z_dasar_m + STATE.offsetTinggi - STATE.tinggiTanahPusat, 35, -28, 3.5);
    await jeda(1200); viewer.selectedEntity = b.e; await jeda(4500); viewer.selectedEntity = undefined;
  }],
  // ---------------- 3 · INTERAKSI 3D (1:50–2:40)
  [110, "3 · Zoom, geser, miring &amp; putar", "Navigasi 3D bebas: <b>zoom</b> ke dekat gedung, ubah <b>kemiringan</b> kamera, lalu <b>putar</b> mengelilingi kawasan (mouse atau sentuhan).", async () => {
    document.querySelector('#segWarna [data-warna="jenis"]').click(); $("dockKiri").classList.remove("folded"); klikTab("tLayer");
    const b = pusatBangunan("BLD-018"), zt = b.p.z_dasar_m + STATE.offsetTinggi - STATE.tinggiTanahPusat;
    await terbang(b.pusat[0] - 0.0012, b.pusat[1] - 0.0016, 150 + zt, 20, -16, 4);
    await terbang(b.pusat[0] - 0.0012, b.pusat[1] - 0.0016, 280 + zt, 20, -48, 4);
    await terbang(b.pusat[0] + 0.0014, b.pusat[1] - 0.0016, 420 + zt, 140, -34, 5);
  }],
  [125, "3 · Ganti peta dasar", "Peta dasar dapat diganti <b>Satelit / OSM / Gelap</b> tanpa memuat ulang model 3D.", async () => {
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2, s - 0.03, 3400, 0, -30, 3);
    await jeda(600); setBase("osm"); await jeda(3200); setBase("gelap"); await jeda(3200); setBase("satelit"); await jeda(1000);
  }],
  [140, "3 · Navigasi cepat: Lompat ke &amp; cari ID", "Menu <b>Lompat ke</b> dan pencarian ID bangunan memudahkan menemukan lokasi; tombol <b>Ke Area KIPP</b> mengembalikan tampilan jika tersesat.", async () => {
    $("btnLompat").click(); await jeda(1500);
    $("lompatId").value = "BLD-014"; await jeda(900); $("lompatGo").click(); await jeda(4500);
    viewer.selectedEntity = undefined;
    $("btnLompat").click(); await jeda(800); lompatKe("asn"); await jeda(4500);
    $("btnHome").click(); await jeda(2500);
  }],
  // ---------------- 4 · PEMBARUAN API (2:40–3:40)
  [160, "4 · API cuaca — Open-Meteo", "Suhu, kelembapan, <b>curah hujan</b>, kecepatan &amp; arah angin, serta tutupan awan. Stasiun virtual 3D menampilkan <b>panah angin</b>.", async () => {
    $("dockKiri").classList.add("folded"); $("dockKanan").classList.remove("folded");
    const [lon, lat] = STATE.center;
    await terbang(lon - 0.003, lat - 0.0085, 520, 18, -20, 4);
    gulirKe("kartuCuaca");
  }],
  [172, "4 · API kualitas udara — Open-Meteo", "<b>AQI (US)</b>, PM2.5, PM10, CO, NO₂, dan O₃. Kubah 3D berubah warna menurut kategori AQI.", async () => {
    setCek("lyAqi", true); gulirKe("kartuUdara"); await jeda(6000);
  }],
  [184, "4 · API lalu lintas — TomTom", "Kecepatan aktual vs kecepatan bebas hambatan, tingkat kemacetan, dan waktu tempuh dari <b>TomTom Traffic Flow</b>.", async () => {
    setCek("lyAqi", false); setCek("lyTraffic", true);
    gulirKe($("kartuTraffic").classList.contains("hidden") ? "kartuUdara" : "kartuTraffic"); await jeda(7000);
  }],
  [194, "4 · Pembaruan otomatis", "Ketiga API diperbarui <b>otomatis tiap 10 menit</b>. Tekan <b>Perbarui sekarang</b> — waktu pembaruan &amp; jumlah pembaruan ikut berubah.", async () => {
    gulirKe("btnRefresh"); await jeda(1500);
    $("btnRefresh").click(); await jeda(4500);
    $("turTeks").innerHTML = `Pembaruan ke-<b>${$("jmlUpdate").textContent}</b> · diperbarui pukul <b>${$("waktuUpdate").textContent}</b> WITA. Indikator 3D, kartu, grafik &amp; peringatan ikut disegarkan.`;
    await jeda(4000);
  }],
  [206, "4 · Timeline 72 jam &amp; peringatan dini", "Geser waktu dari 24 jam lalu → 48 jam ke depan: <b>indikator 3D, kartu &amp; grafik</b> berubah per jam. Peringatan dini muncul bila ambang terlampaui.", async () => {
    $("dockBawah").classList.remove("folded");
    await putarTimeline(9000);
    await jeda(500); setWaktu(null); await jeda(500);
    $("btnAlert").click(); await jeda(2000);
  }],
  // ---------------- 5 · ANALISIS (3:40–4:50)
  [220, "5 · Simulasi genangan — muka air naik", "Model <i>bathtub</i> dari kurva hipsometri DTM: muka air dinaikkan, bangunan yang terendam berubah <b>biru</b>.", async () => {
    $("dockKanan").classList.add("folded"); $("dockBawah").classList.add("folded"); $("dockKiri").classList.remove("folded"); klikTab("tAnalisis");
    document.querySelector('#segGenangan [data-mode="manual"]').click(); setCek("genanganOn", true);
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2 - 0.003, s - 0.014, 1250, 10, -32, 3);
    await animasiNilai("mukaAir", Math.ceil(STATE.hips.z_p01), 26, 11);
  }],
  [238, "5 · Genangan dari skenario hujan", "Hujan ekstrem <b>200 mm</b> hanya menaikkan muka air ±<b>8,4 m MSL</b> — tidak ada bangunan KIPP yang terdampak. Bangunan pertama baru terendam di ±2.080 mm.", async () => {
    document.querySelector('#segGenangan [data-mode="hujan"]').click();
    $("skenarioHujan").value = "200"; $("skenarioHujan").dispatchEvent(new Event("change"));
    await jeda(9000);
  }],
  [248, "5 · Risiko longsor", "Kerentanan lereng di sekitar tiap bangunan × hujan 24 jam. Skenario 100 mm: <b>10 bangunan Siaga</b>, 24 Waspada.", async () => {
    setCek("genanganOn", false);
    $("hujanLongsor").value = "100"; $("hujanLongsor").dispatchEvent(new Event("change")); setCek("longsorOn", true);
    const siaga = STATE.bangunan.filter((b) => infoLongsor(b.p.id)?.kerentanan === "Tinggi");
    const t = siaga[0] || STATE.bangunan[0];
    await terbang(t.pusat[0] - 0.0025, t.pusat[1] - 0.0035, 330 + t.p.z_dasar_m + STATE.offsetTinggi - STATE.tinggiTanahPusat, 30, -30, 3.5);
    await jeda(2000); viewer.selectedEntity = t.e; await jeda(4500); viewer.selectedEntity = undefined;
  }],
  [262, "5 · Bayangan matahari", "Posisi matahari dihitung dari tanggal &amp; jam: geser dari <b>pagi → sore</b> untuk melihat bayangan gedung di atas terrain.", async () => {
    setCek("longsorOn", false); $("hujanLongsor").value = "f24"; $("hujanLongsor").dispatchEvent(new Event("change"));
    $("jam").value = "7"; setCek("bayangan", true);
    const L = LOKASI.asn;
    await terbang(L.lon, L.lat - 0.004, 350, 0, -30, 4);
    await animasiNilai("jam", 7, 17, 15);
  }],
  // ---------------- 6 · KUALITAS DATA (4:50–5:15)
  [290, "6 · Evaluasi kualitas data", "Peta kerapatan point cloud (jalur terbang terlihat) dan <span style='color:#ff1744'>area tanpa data</span> ±4% AOI — dasar membaca keterbatasan model.", async () => {
    setCek("bayangan", false); $("jam").value = "12"; aturJam();
    klikTab("tData"); pudar("lyOrtho", false); pudar("lyDensitas", true); pudar("lyVoid", true);
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2, s - 0.008, 2600, 0, -60, 4);
  }],
  [302, "6 · Validasi LOD2 terhadap DSM", "LOD2 lebih baik daripada LOD1 pada <b>82,5%</b> bangunan; piksel dalam ±1 m naik <b>39,2% → 66,5%</b>.", async () => {
    pudar("lyDensitas", false); pudar("lyVoid", false); pudar("lyOrtho", true); await jeda(1000);
    setLod("lod2"); await orbit("BLD-018", 450, 55, 8);
  }],
  // ---------------- 7 · PENUTUP (5:15–5:30)
  [315, "Digital Twin KIPP IKN — Terima kasih", "Data statis → model 3D → data dinamis → analisis untuk <b>pengambilan keputusan</b>.<br><span style='font-size:12px;opacity:.85'>rafaeldimaskristyawan-creator.github.io/digital-twin-kipp-ikn</span>", async () => {
    resetTampilan(); klikTab("tLayer"); $("dockKiri").classList.remove("folded"); $("dockKanan").classList.remove("folded"); $("dockBawah").classList.remove("folded");
    const [w, s, e] = STATE.info.bbox;
    await terbang((w + e) / 2, s - 0.02, 2000, 0, -38, 5);
  }],
];

async function mulaiVideo() {
  if (STATE.tur) return hentikanTur();
  STATE.tur = true; STATE.video = true;
  $("btnVideo").innerHTML = "&#9632; <span class=\"lbl-panjang\">Stop</span>";
  $("tur").classList.remove("hidden");
  $("turJudul").textContent = "Menyiapkan data…"; $("turTeks").textContent = "Memuat overlay &amp; point cloud agar rekaman tidak tersendat.";
  renderKontinu(true);
  await pramuatTur();
  const t0 = performance.now(), detik = () => (performance.now() - t0) / 1000;
  const perbaruiJam = () => { const d = Math.min(VIDEO_DETIK, detik()); $("turLangkah").textContent = `${fmtMenit(d)} / ${fmtMenit(VIDEO_DETIK)}`; $("turBar").style.width = `${(d / VIDEO_DETIK) * 100}%`; };
  $("turBar").style.transition = "none";
  perbaruiJam(); STATE.videoTimer = setInterval(perbaruiJam, 250);
  for (let i = 0; i < LANGKAH_VIDEO.length && STATE.tur; i++) {
    const [mulai, judul, teks, aksi] = LANGKAH_VIDEO[i];
    while (STATE.tur && detik() < mulai) await tunggu(80);
    if (!STATE.tur) break;
    captionVideo(judul, teks);
    const terlambat = detik() - mulai;
    if (terlambat > 1.5) console.warn(`Video: langkah ${i} terlambat ${terlambat.toFixed(1)} dtk`);
    try { await Promise.race([aksi(), tunggu(Math.max(1, (LANGKAH_VIDEO[i + 1]?.[0] ?? VIDEO_DETIK) - detik() + 3) * 1000)]); } catch (e) { console.warn("Langkah video", i, e); }
  }
  while (STATE.tur && detik() < VIDEO_DETIK) await tunggu(100);
  if (STATE.tur) hentikanTur();
}

// ------------------------------------------------------------------ lembar panel (HP)
function tutupSheet() {
  ["dockKiri", "dockKanan", "dockBawah"].forEach((id) => $(id).classList.add("folded"));
  document.body.classList.remove("sheet-buka");
  document.querySelectorAll("#navHp button").forEach((b) => b.classList.remove("aktif"));
}
function bukaSheet(target) {
  const tombol = document.querySelector(`#navHp [data-buka="${target}"]`);
  const sudahAktif = tombol?.classList.contains("aktif");
  tutupSheet();
  if (sudahAktif) return;                      // tekan lagi = tutup
  tombol?.classList.add("aktif");
  document.body.classList.add("sheet-buka");
  if (target === "kanan") $("dockKanan").classList.remove("folded");
  else if (target === "timeline") { $("dockBawah").classList.remove("folded"); setTimeout(gambarGrafik, 320); }
  else { $("dockKiri").classList.remove("folded"); document.querySelector(`.tab[data-tab="${target}"]`)?.click(); }
  viewer.scene.requestRender();
}
function aturTampilanAwal() {
  if (isHP()) tutupSheet();
  else if (window.innerWidth < 1100) $("dockKanan").classList.add("folded");
}

// ------------------------------------------------------------------ event UI
function pasangEvent() {
  document.querySelectorAll(".tab").forEach((t) => t.onclick = () => {
    document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === t));
    document.querySelectorAll(".tabpane").forEach((p) => p.classList.toggle("active", p.id === t.dataset.tab));
    if (t.dataset.tab === "tBangunan") gambarHistogram();
    if (t.dataset.tab === "tData") tampilKualitas();
  });
  document.querySelectorAll(".collapse").forEach((b) => b.onclick = () => {
    if (isHP()) return tutupSheet();
    $(b.dataset.target).classList.toggle("folded"); setTimeout(gambarGrafik, 350);
  });
  document.querySelectorAll("#segBase button").forEach((b) => b.onclick = () => setBase(b.dataset.base));
  document.querySelectorAll("#segWarna button").forEach((b) => b.onclick = () => {
    STATE.modeWarna = b.dataset.warna;
    document.querySelectorAll("#segWarna button").forEach((x) => x.classList.toggle("active", x === b));
    perbaruiBangunan();
  });
  document.querySelectorAll("#segGenangan button").forEach((b) => b.onclick = () => {
    document.querySelectorAll("#segGenangan button").forEach((x) => x.classList.toggle("active", x === b));
    $("boxHujan").classList.toggle("hidden", b.dataset.mode !== "hujan");
    $("boxManual").classList.toggle("hidden", b.dataset.mode !== "manual");
    perbaruiGenangan();
  });
  $("lyOrtho").onchange = (e) => { if (lyOrtho) lyOrtho.show = e.target.checked; viewer.scene.requestRender(); };
  $("grafisTinggi").onchange = (e) => setGrafisTinggi(e.target.checked);
  document.querySelectorAll("#segLod button").forEach((b) => b.onclick = () => setLod(b.dataset.lod));
  $("btnTur").onclick = mulaiTur;
  $("btnVideo").onclick = mulaiVideo;
  $("turStop").onclick = hentikanTur;
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && STATE.tur) hentikanTur(); });
  $("lyPC").onchange = (e) => { if (pcTileset) pcTileset.show = e.target.checked; $("segPC").classList.toggle("hidden", !e.target.checked); viewer.scene.requestRender(); };
  document.querySelectorAll("#segPC button").forEach((b) => b.onclick = () => gayaPC(b.dataset.pc));
  $("lyLereng").onchange = (e) => tampilOverlay("lereng_curam", e.target.checked);
  $("lyDensitas").onchange = (e) => { tampilOverlay("kerapatan_pc", e.target.checked); $("legendaDensitas").classList.toggle("hidden", !e.target.checked); };
  $("lyVoid").onchange = (e) => tampilOverlay("void_data", e.target.checked);
  $("longsorOn").onchange = (e) => { if (e.target.checked && OVERLAY_INFO.lereng_curam) { $("lyLereng").checked = true; tampilOverlay("lereng_curam", true); } perbaruiLongsor(); };
  $("hujanLongsor").onchange = perbaruiLongsor;
  document.querySelectorAll(".dock input, .dock select, .dock button").forEach((el) => el.addEventListener("input", () => viewer.scene.requestRender()));
  document.querySelectorAll(".dock input, .dock button").forEach((el) => el.addEventListener("click", () => setTimeout(() => viewer.scene.requestRender(), 50)));
  $("alphaOrtho").oninput = (e) => { if (lyOrtho) lyOrtho.alpha = Number(e.target.value); };
  $("lyHillshade").onchange = (e) => { if (lyHill) lyHill.show = e.target.checked; };
  $("lyTerrain").onchange = (e) => aktifkanTerrain(e.target.checked);
  $("lyBangunan").onchange = perbaruiBangunan;
  $("lyKontur").onchange = (e) => { if (dsKontur) dsKontur.show = e.target.checked; };
  $("lyAoi").onchange = (e) => { if (dsAoi) dsAoi.show = e.target.checked; };
  ["lyIndikator", "lyAqi", "lyTraffic"].forEach((id) => $(id).onchange = gambarIndikator);
  $("minTinggi").oninput = (e) => { $("valMinTinggi").textContent = `${e.target.value} m`; perbaruiBangunan(); };
  $("cariBangunan").onchange = (e) => fokusBangunan(e.target.value.trim().toUpperCase());
  $("genanganOn").onchange = perbaruiGenangan;
  $("skenarioHujan").onchange = (e) => { $("boxKustom").classList.toggle("hidden", e.target.value !== "kustom"); perbaruiGenangan(); };
  $("hujanKustom").oninput = (e) => { $("valKustom").textContent = `${e.target.value} mm`; perbaruiGenangan(); };
  $("koefC").oninput = (e) => { $("valC").textContent = Number(e.target.value).toFixed(2).replace(".", ","); perbaruiGenangan(); };
  $("mukaAir").oninput = perbaruiGenangan;
  $("bayangan").onchange = (e) => { viewer.shadows = e.target.checked; viewer.scene.globe.enableLighting = e.target.checked; if (e.target.checked) aturJam(); };
  $("jam").oninput = aturJam;
  $("btnHome").onclick = () => { $("menuLompat").classList.add("hidden"); terbangKeAoi(); };
  $("btnKembali").onclick = () => terbangKeAoi();
  $("btnLompat").onclick = (e) => { e.stopPropagation(); $("menuLompat").classList.toggle("hidden"); };
  document.querySelectorAll("#menuLompat [data-lompat]").forEach((b) => b.onclick = () => lompatKe(b.dataset.lompat));
  const cariId = () => { const v = $("lompatId").value.trim().toUpperCase(); if (v) fokusBangunan(/^\d+$/.test(v) ? `BLD-${v.padStart(3, "0")}` : v); };
  $("lompatGo").onclick = cariId;
  $("lompatId").onkeydown = (e) => { if (e.key === "Enter") cariId(); };
  document.addEventListener("click", (e) => { if (!e.target.closest(".dropdown")) $("menuLompat").classList.add("hidden"); });
  window.addEventListener("keydown", (e) => {
    if (e.target.closest("input, select, textarea")) return;
    if (e.key === "h" || e.key === "H") terbangKeAoi();
  });
  viewer.camera.percentageChanged = 0.05;
  viewer.camera.changed.addEventListener(cekTersesat);
  viewer.camera.moveEnd.addEventListener(cekTersesat);
  document.querySelectorAll("#navHp button").forEach((b) => b.onclick = () => bukaSheet(b.dataset.buka));
  // HP: sentuh peta menutup lembar panel supaya peta leluasa digeser
  viewer.canvas.addEventListener("pointerdown", () => { if (isHP()) tutupSheet(); });
  MQ_HP.addEventListener?.("change", () => { setGrafisTinggi($("grafisTinggi").checked); aturTampilanAwal(); });
  $("btnFoto").onclick = simpanFoto;
  $("btnAlert").onclick = () => { $("dockKanan").classList.remove("folded"); $("kartuAlert").scrollIntoView({ behavior: "smooth" }); if (!STATE.peringatan?.length) toast("Tidak ada peringatan dalam 48 jam ke depan"); };
  $("btnRefresh").onclick = perbaruiData;
  $("btnPlay").onclick = togglePlay;
  $("sliderWaktu").oninput = (e) => setWaktu(Number(e.target.value));
  $("btnSekarang").onclick = () => setWaktu(null);
  window.addEventListener("resize", () => { gambarGrafik(); gambarHistogram(); });
  if (!CFG.TOMTOM_KEY) $("lblTraffic").classList.add("hidden"); else $("sumberApi").textContent += " · TomTom Traffic Flow API";
  if (!lyHill) $("lyHillshade").disabled = true;
  if (!lyOrtho) { $("lyOrtho").disabled = true; $("alphaOrtho").disabled = true; }
  if (!(PAKAI_ION && CFG.ION_ASSET_DTM)) { $("lyTerrain").checked = false; $("lyTerrain").disabled = true; }

  setInterval(() => {
    $("jamWita").textContent = new Date().toLocaleTimeString("id-ID", { timeZone: CFG.ZONA_WAKTU, hour12: false });
    const tot = CFG.REFRESH_MENIT * 60, s = Math.max(0, Math.round((STATE.nextUpdate - Date.now()) / 1000));
    $("hitungMundur").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    $("barRefresh").style.width = `${100 - (s / tot) * 100}%`;
  }, 1000);
}

// ------------------------------------------------------------------ mulai
(async function mulai() {
  STATE.info = await (await fetch("data/info_aoi.json")).json();
  STATE.center = STATE.info.center;
  STATE.hips = await (await fetch("data/hipsometri.json")).json();
  $("mukaAir").min = Math.floor(STATE.hips.z_p01); $("mukaAir").max = 60; $("mukaAir").value = 10;
  pasangEvent();
  setGrafisTinggi(false);
  aturTampilanAwal();   // HP: semua panel tertutup; layar sempit: panel kanan dilipat
  await muatBangunan();
  await muatKonturAoi();
  try { STATE.longsor = await (await fetch("data/risiko_longsor.json")).json(); } catch { STATE.longsor = null; }
  try { STATE.kualitas = await (await fetch("data/kualitas_data.json")).json(); } catch { STATE.kualitas = null; }
  const ok = await Promise.all([muatOverlay("lereng_curam", 0.85), muatOverlay("kerapatan_pc", 0.9), muatOverlay("void_data", 1)]);
  $("lyLereng").disabled = !ok[0]; $("lyDensitas").disabled = !ok[1]; $("lyVoid").disabled = !ok[2];
  if (!STATE.longsor) { $("longsorOn").disabled = true; }
  if (!(await muatLod2())) { STATE.lod = "lod1"; document.querySelector('#segLod [data-lod="lod2"]').disabled = true; }
  document.querySelectorAll("#segLod button").forEach((b) => b.classList.toggle("active", b.dataset.lod === STATE.lod));
  await muatPointCloud();
  setGrafisTinggi($("grafisTinggi").checked);   // terapkan setelan hemat ke point cloud juga
  await aktifkanTerrain($("lyTerrain").checked);
  perbaruiLongsor();
  terbangKeAoi(3);
  $("daftarIdBangunan").innerHTML = STATE.bangunan.map((b) => `<option value="${b.p.id}">${b.p.jenis}</option>`).join("");
  await perbaruiData();
  perbaruiGenangan();
  setInterval(perbaruiData, CFG.REFRESH_MENIT * 60000);
  setInterval(() => viewer.scene.requestRender(), 2000);   // pengaman: render ringan tiap 2 dtk (tile yang baru termuat)
})().catch((err) => { console.error(err); $("statusIon").textContent = "Error: " + err.message; });
