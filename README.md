# githubCache

> 🇬🇧 English version: [README.en.md](README.en.md)

Ekstensi browser lintas platform (**Safari macOS**, **Chrome / Chromium**, & **Firefox Linux/Desktop**) untuk mengambil struktur direktori repositori GitHub apa pun dan menyuntikkan URL file mentah (`raw github`) secara terstruktur ke antarmuka Google AI / Gemini dalam satu klik.

## Fitur Utama

- **Auto-Detect Repositori**: Mendeteksi `REPO_URL` dan branch secara otomatis dari tab GitHub yang sedang terbuka.
- **Batching Otomatis (Maks. 10 File)**: Membagi seluruh file repositori ke dalam paket `Part 1/N`, `Part 2/N`, serta pengelompokan otomatis berdasarkan folder/kategori.
- **Konteks Kerja Dinamis**: Template *prompt* awal dapat diedit langsung dari UI ekstensi dengan variabel otomatis (`{REPO_URL}`, `{BLOB_BASE}`, `{NAME}`, `{PROJECT}`, `{BRANCH}`).
- **Antarmuka Dwibahasa**: UI popup dalam Bahasa Indonesia atau English; bahasa default ikut bahasa browser, dapat diganti di Konfigurasi. Pilihan disimpan.
- **Bebas Rate Limit GitHub API**: Struktur file repo publik diambil **berurutan** lewat jsDelivr Data API, lalu ungh.cc (keduanya 0 kuota GitHub API). Berurutan, bukan race: cache edge yang stale menjawab paling cepat, jadi race selalu memilih data lama. Bila `GITHUB_TOKEN` diisi, GitHub API menjadi sumber utama (5.000 req/jam + cache ETag) dan hanya turun ke jsDelivr/ungh bila gagal; tanpa token GitHub API adalah cadangan terakhir. Semua request tree memakai `cache: no-store` agar listing lama tidak disajikan dari cache HTTP browser.

> Repo privat? Isi `GITHUB_TOKEN` di Konfigurasi. Centang "Sesi ini saja" bila token tidak boleh tersimpan permanen (token hanya hidup di sesi popup ini). Tanpa token, kuota `api.github.com` hanya 60 req/jam per IP tetapi hampir tidak pernah tersentuh karena dua sumber gratis di atas menangani repo publik (termasuk repo besar seperti `torvalds/linux`).

---

## Cara Build & Instalasi

### 1. Google Chrome / Brave / Edge (Chromium)

Buat paket Chrome yang bersih dan dapat dimuat di `build/chrome/` dari file sumber popup, skrip root, dan `locale/` (tanpa file Objective-C/xmake maupun peringatan manifest Firefox):

```bash
./build_chrome.sh
```

Cara memasang (cukup **sekali saja**, permanen meskipun browser ditutup):
1. Buka `chrome://extensions` dan aktifkan **Developer mode** di pojok kanan atas.
2. Klik **Load unpacked** lalu pilih folder **`build/chrome`**.
3. Setiap kali memperbarui kode, cukup jalankan `./build_chrome.sh` dan klik ikon **Reload (↻)** pada kartu ekstensi.

### 2. macOS (Safari Web Extension)

Membutuhkan `xmake` dan Xcode Command Line Tools:

```bash
./build_safari.sh
```

Setelah build selesai:
1. Buka **Safari → Settings → Extensions** (aktifkan *Develop → Allow Unsigned Extensions* jika diperlukan).
   Catatan: "Allow Unsigned Extensions" reset setiap Safari diluncurkan ulang — aktifkan lagi di menu Develop bila tombol ekstensi hilang dari toolbar.
2. Centang **githubCache** dan pilih **Always Allow on Every Website** agar injeksi ke tab Google AI berjalan lancar.
Hasil build juga menghasilkan `build/githubCache-safari.dmg` (DMG drag-to-Applications: seret `githubCache.app` hasil build ke folder Applications) untuk distribusi. DMG berisi salinan paket hasil build di bawah `Contents/Resources/`; edit file sumber di root repo dan `locale/`, lalu build ulang, jangan edit bundle hasil build tersebut.

### 3. Linux / Ubuntu (Firefox Reguler)

Kemas paket ekstensi menggunakan skrip build Firefox:

```bash
./build_firefox.sh
```

Arsip akan dihasilkan di `build/firefox/githubCache-firefox.zip`:
- **Uji Coba Sementara**: Ekstrak `build/firefox/githubCache-firefox.zip`, buka `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on...** → pilih `manifest.json` di dalam folder hasil ekstrak.
- **Instalasi Permanen (Self-Distribution)**: Upload `build/firefox/githubCache-firefox.zip` ke **addons.mozilla.org (AMO Developer Hub)** dengan opsi **"On your own"** (*unlisted*), lalu pasang file `.xpi` hasil tanda tangan Mozilla melalui `about:addons` → **Install Add-on From File...**.


## Pengembangan & Pengujian

Prasyarat: Node >= 22 (lihat `engines` di `package.json`).

```bash
npm run check          # pemeriksaan sintaks semua file JS
npm test                # unit test (node --test)
npm run smoke:browser   # smoke Chromium headless (perlu ./build_chrome.sh + Chromium; set CHROME_BIN bila perlu)
```

Hasil smoke per browser tercatat di `docs/smoke-checklist.md`.
---

## Struktur Proyek

```text
githubCache/
├── app/                  # Sumber wrapper aplikasi host macOS (Cocoa)
├── extension/            # Sumber handler Safari Web Extension (Objective-C)
├── manifest.json         # Manifest sumber; builder Chrome/Firefox/Windows menulis salinan khusus paket, Safari menyalin apa adanya
├── popup.html            # Antarmuka popup ekstensi
├── popup.js              # Entry point popup: auto-detect repo, fetch struktur, inisialisasi UI
├── locale/               # Sumber string UI: en.js (kanonik), id.js (overlay opsional)
├── lib-config.js         # Konstanta, konfigurasi, cache localStorage (quota-safe)
├── lib-fetch.js          # Fetch struktur repo (jsDelivr / ungh / GitHub API)
├── lib-google.js         # Injeksi pesan ke tab Google / Gemini
├── lib-render.js         # Render daftar file, Part & kategori
├── tests/                # node --test (npm test)
├── build/                # Salinan paket hasil build (gitignored; jangan edit)
├── build_chrome.sh       # Folder build bersih untuk Chrome/Chromium
├── build_firefox.sh      # Paket Firefox (.zip), manifest sumber tidak diubah
├── build_safari.sh       # Build & registrasi appex macOS (xmake)
├── build_windows.ps1     # Padanan build Chrome/Firefox untuk Windows (PowerShell)
└── xmake.lua             # Konfigurasi build native macOS
