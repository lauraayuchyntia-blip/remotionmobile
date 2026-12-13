# Remotion Mobile

1. Buka folder ini di Android Studio, tunggu Gradle sync, Run di HP (Android 10+).
2. Di aplikasi: tab Ekstensi -> "Pasang paket wajib" (versi Remotion terbaru diambil otomatis), lalu three/lottie/dll yang dipakai proyek. "Ganti versi" per paket atau "Ganti semua" untuk Remotion.
3. Di komputer: ganti versi `remotion` di package.json sesuai versi yang tampil di tab Ekstensi, lalu `cd project-template && npm i && npm run build` -> hasil `project.zip`.
   Semua paket Remotion/React ditandai --external, jadi diambil dari ekstensi.
4. Kirim project.zip ke HP, tab Render -> Pilih proyek -> Render.
   Hasil MP4 masuk ke Movies/RemotionMobile.

Aset (gambar/video/audio): taruh di dalam zip, acu dengan path `/project/<file>`.
Debug: chrome://inspect di komputer (WebView debugging aktif), log tag `RemotionWeb`.

## Dua mode proyek
- **Ekstensi** (`npm run build` -> project.zip): paket diambil dari tab Ekstensi.
- **Standalone** (`npm run build:full` -> project-full.zip): semua sudah ada di project.js,
  tidak butuh ekstensi sama sekali. Paling stabil. Butuh `src/standalone.tsx` (ada di template).

Catatan web-renderer: pakai `Audio`/`Video` dari `@remotion/media`, bukan dari `remotion`.
Filter SVG `url(#..)` hanya mendukung feColorMatrix, feGaussianBlur, feOffset.
