# Naskah Narasi Video Demonstrasi — Digital Twin KIPP IKN (±5:30)

Cara pakai: buka web, tekan **🎬 Video** (di pojok kanan atas), mulai rekam layar, lalu baca naskah di bawah mengikuti penanda waktu di kotak keterangan (contoh `02:15 / 05:30`). Setiap blok di bawah mulai tepat pada detik yang tertulis, jadi tidak perlu menebak kapan pindah. Kecepatan baca yang nyaman sekitar 2–2,5 kata per detik.

Saran rekam: layar penuh (tekan F11 di browser), resolusi 1080p, aktifkan "Grafis tinggi" di laptop yang kuat, tutup aplikasi lain. Esc menghentikan mode video.

---

## 0 · Pembuka (0:00 – 0:25)

**0:00 – 0:12**
Halo, kami kelompok Kembaran Digital, Teknik Geodesi UGM, Kelas A. Ini Digital Twin KIPP IKN, kawasan inti pusat pemerintahan Ibu Kota Nusantara, yang dibangun dari point cloud drone sekitar 364 juta titik.

**0:12 – 0:25**
Alurnya empat tahap: data statis berupa point cloud, DTM dan DSM; model tiga dimensi bangunan LOD1 dan LOD2; data dinamis dari tiga API; lalu analisis genangan, longsor, dan bayangan matahari.

## 1 · Data hasil olahan (0:25 – 1:05)

**0:25 – 0:37**
Pertama, point cloud hasil pengolahan. Disajikan sebagai Cesium 3D Tiles dengan warna RGB asli. Kerapatan rata-ratanya 63,7 titik per meter persegi, sehingga bentuk gedung dan pohon terlihat jelas.

**0:37 – 0:49**
Point cloud sudah melalui filter noise dan klasifikasi ground dengan algoritma SMRF. Hasilnya: ground 43,8 persen, non-ground 53,9 persen, dan noise 2,3 persen.

**0:49 – 0:57**
Dari titik ground kami buat DTM dan DSM resolusi setengah meter. Turunannya adalah hillshade, peta kemiringan lereng, dan kontur sepuluh meter.

**0:57 – 1:05**
DTM ini dipakai sebagai terrain tiga dimensi di Cesium, dengan koreksi geoid sekitar 53,5 meter. Relief lereng dan lembah ikut terlihat bersama orthophoto.

## 2 · Model bangunan (1:05 – 1:50)

**1:05 – 1:18**
Kedua, model bangunan. Ada 40 footprint yang diekstraksi otomatis dari nDSM dan indeks vegetasi, lalu diekstrusi menjadi LOD1 lengkap dengan atribut: ID, tinggi, jenis, luas, dan jumlah lantai.

**1:18 – 1:30**
Kami tingkatkan ke LOD2 dengan rekonstruksi atap berbasis model: datar, bertingkat, shed, pelana, dan limasan. Galat RMSE terhadap DSM turun dari 2,50 menjadi 1,25 meter, dan modelnya diekspor ke CityJSON.

**1:30 – 1:38**
Warna bangunan bisa diganti menurut jenis, tinggi, jumlah lantai, atau kelas risiko longsor.

**1:38 – 1:50**
Kalau sebuah bangunan diklik, muncul atribut lengkapnya: ID, tinggi, jenis, luas, dan tipe atap. Informasi ini yang membuat model bukan sekadar gambar tiga dimensi.

## 3 · Interaksi 3D (1:50 – 2:40)

**1:50 – 2:05**
Navigasinya bebas. Kita bisa zoom mendekat ke gedung, mengubah kemiringan kamera, lalu memutar mengelilingi kawasan, baik dengan mouse maupun sentuhan.

**2:05 – 2:20**
Peta dasar dapat diganti antara Satelit, OSM, dan Gelap tanpa memuat ulang model tiga dimensi.

**2:20 – 2:40**
Menu Lompat ke dan pencarian ID memudahkan kami menuju bangunan atau lokasi tertentu, misalnya BLD-014 atau klaster menara hunian ASN. Kalau tersesat, tombol Ke Area KIPP mengembalikan tampilan ke seluruh kawasan.

## 4 · Pembaruan data dari API (2:40 – 3:40)

**2:40 – 2:52**
Ketiga, data dinamis. API pertama, Open-Meteo Forecast, menyediakan suhu, kelembapan, curah hujan, kecepatan dan arah angin, serta tutupan awan. Panah angin di stasiun virtual mengikuti arah angin sebenarnya.

**2:52 – 3:04**
API kedua, Open-Meteo Air Quality, memberi AQI, PM2,5, PM10, karbon monoksida, nitrogen dioksida, dan ozon. Kubah tiga dimensi berubah warna sesuai kategori AQI.

**3:04 – 3:14**
API ketiga, TomTom Traffic Flow, memberi kecepatan aktual dibanding kecepatan bebas hambatan, tingkat kemacetan, dan waktu tempuh.

**3:14 – 3:26**
Ketiganya diperbarui otomatis setiap sepuluh menit. Saya tekan Perbarui sekarang, dan terlihat waktu pembaruan serta jumlah pembaruan ikut bertambah, lalu indikator tiga dimensi disegarkan.

**3:26 – 3:40**
Ada juga timeline 72 jam, dari 24 jam lalu sampai 48 jam ke depan. Saat digeser, indikator, kartu, dan grafik berubah per jam. Bila ambang terlampaui, peringatan dini muncul seperti ini.

## 5 · Fungsi analisis (3:40 – 4:50)

**3:40 – 3:58**
Keempat, analisis. Pertama simulasi genangan model bathtub dari kurva hipsometri DTM. Saat muka air dinaikkan, bangunan yang terendam berubah menjadi biru.

**3:58 – 4:08**
Dengan skenario hujan ekstrem 200 milimeter, muka air hanya naik sekitar 8,4 meter di atas permukaan laut. Tidak ada bangunan terdampak; bangunan pertama baru terendam pada kira-kira 2.080 milimeter.

**4:08 – 4:22**
Analisis kedua adalah risiko longsor. Kemiringan lereng di sekitar tiap bangunan digabung dengan hujan 24 jam. Pada skenario 100 milimeter ada 10 bangunan berstatus Siaga dan 24 Waspada.

**4:22 – 4:50**
Analisis ketiga adalah bayangan matahari. Posisi matahari dihitung dari tanggal dan jam, jadi kita bisa menggeser waktu dari pagi ke sore dan melihat bayangan gedung jatuh di atas terrain. Ini berguna untuk menilai penyinaran dan kenyamanan kawasan.

## 6 · Kualitas data (4:50 – 5:15)

**4:50 – 5:02**
Terakhir, kualitas data. Peta kerapatan menunjukkan jalur terbang drone, dan area merah adalah bagian tanpa data point cloud, sekitar 4 persen dari kawasan. Ini keterbatasan yang kami catat di laporan.

**5:02 – 5:15**
Validasi LOD2 terhadap DSM menunjukkan LOD2 lebih baik daripada LOD1 pada 82,5 persen bangunan, dan piksel dalam rentang plus minus satu meter naik dari 39,2 menjadi 66,5 persen.

## 7 · Penutup (5:15 – 5:30)

**5:15 – 5:30**
Jadi, data statis, model tiga dimensi, data dinamis, dan analisis digabung untuk mendukung pengambilan keputusan. Web, kode, dan laporan lengkap ada di GitHub kami. Terima kasih.

---

### Catatan untuk yang merekam
- Angka di naskah sama dengan yang tampil di web dan laporan (364.687.326 titik; 40 bangunan; RMSE median 2,50 → 1,25 m; void 4,0%; 100 mm → 10 Siaga + 24 Waspada).
- Bagian API memakai data langsung dari internet. Pastikan koneksi hidup sebelum merekam; kalau salah satu API gagal, kartunya tampil kosong dan cukup dijelaskan "API sedang tidak merespons, sistem mencoba lagi otomatis".
- Hasil rekaman bisa dipotong di editor bila ada bagian yang tersendat. Waktu mulai tiap langkah tetap, sehingga potongan tidak menggeser narasi bagian lain.
- Link video isi di Lampiran laporan setelah diunggah.
