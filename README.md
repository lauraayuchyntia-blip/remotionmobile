# Tebak Kata Live

## Build APK (GitHub Actions)
1. Buat repo baru di GitHub (sebaiknya private).
2. Ekstrak zip, upload SEMUA isi folder `TebakKataLive` ke root repo, termasuk folder tersembunyi `.github`.
   Lewat terminal:
   ```
   git init && git add . && git commit -m "init"
   git branch -M main
   git remote add origin https://github.com/USERNAME/REPO.git
   git push -u origin main
   ```
3. Buka tab **Actions** → run "Build APK" → unduh artifact **TebakKataLive-apk** → ekstrak → instal `app-debug.apk`.

Upload lewat browser HP kadang melewatkan folder `.github`. Kalau tab Actions kosong, buat file
`.github/workflows/build.yml` manual lewat "Add file → Create new file" lalu tempel isinya.

## Cara pakai
- Mulai live YouTube (publik / unlisted, chat aktif), salin link, tempel, tekan **Mulai Live**.
- Siarkan layar HP (screen share) atau pakai scrcpy + OBS di PC.
- Pengaturan tersembunyi: tahan nama Host 1 detik (suara, rasio 9:16, lewati kata, reset leaderboard).
- Mode tes: tombol di layar awal. Skor mode tes tidak disimpan.

## TikTok Live
- Pilih tab **TikTok Live**, isi username tanpa @, saat siaran sudah berjalan.
- Halaman live TikTok dibuka di WebView tersembunyi (tanpa server eksternal). Kalau status jadi
  **Buka halaman TikTok ▸**, ketuk status itu: selesaikan captcha atau login (pakai username/nomor HP,
  login Google tidak bisa di WebView), lalu **Kembali ke game**.
- Gift: buka 1 huruf hijau (huruf terakhir tidak pernah dibuka, diganti +20 poin). Bisa diubah
  di pengaturan jadi selalu +20 poin. Gift beruntun dihitung sekali.
- Kalau data protokol tidak terbaca, komentar dibaca dari tampilan halaman (gift/like tidak ikut).
- TikTok sering mengubah halamannya. File yang relevan: `tiktok_hook.js`, `TikTokProto.kt`.

## Arcade (YouTube / TikTok)
Pilih platform di menu. Gift terbaca di TikTok dan YouTube (termasuk Super Chat/Sticker).
Like per orang hanya ada di TikTok; YouTube cuma punya total like.
Di YouTube, teks dan status gift baru aktif setelah gift pertama masuk. Channel tanpa gift tidak menampilkan apa pun.
Buka dari tombol **Game lain** di layar awal. Pengaturan: tahan judul game 1 detik.
- **Balap Lagu**: `!req judul - artis`. Mulai 30 detik setelah ada 2 lagu (5 detik kalau penuh). Yang tidak
  kebagian slot ketik lagi di babak berikutnya. Jeda per orang bisa diatur 5 menit sampai 3 jam.
  Musik = cuplikan 30 detik dari iTunes, mengikuti bola terdepan. Lagu yang tidak ada di iTunes tidak bisa.
- **Balap Bola**: `!play`, langsung masuk (maks 300 bola). Juara 1/2/3 dapat 10/6/3 poin.
- **Tarik Tambang**: ketik `a` atau `b`. Komentar, like, dan gift menarik tali.
- Teks kecil di bawah judul menampilkan komentar terakhir yang diterima, buat cek apakah chat masuk.
- Lagu berhak cipta bisa membuat TikTok membisukan atau menegur live kamu.

## Ubah sendiri
- Daftar kata: `app/src/main/assets/words.js`
- Cooldown, bonus, durasi timer: bagian atas `app/src/main/assets/core.js`
- Tampilan: `app/src/main/assets/style.css`

## Catatan
- Live chat dibaca dari halaman web YouTube (InnerTube), bukan API resmi. Kalau YouTube mengubah
  strukturnya, yang perlu disesuaikan hanya `YouTubeParser.kt`.
- Poin: +1 tiap huruf kuning/hijau yang baru terungkap di babak itu, +15 untuk penebak kata.
- "Pemain aktif" = penonton yang menebak dalam 3 menit terakhir. Kalau makin ramai, sisa waktu
  dipotong ke durasi baru (tidak pernah ditambah di tengah babak).
- `keystore/debug.keystore` hanya untuk APK pribadi, jangan dipakai rilis ke Play Store.
