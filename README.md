# BAS Kita — Mesin Pencari Kode Akun

Aplikasi web statis (PWA) siap pakai untuk **Cloudflare Pages (`.pages.dev`)** guna menelusuri Bagan Akun Standar (BAS) berbasis **Kas (Lampiran I)** dan **Akrual** secara cepat dan luring (offline).

## Struktur Proyek

```text
bas-kita/
├── update-data.bat            # Klik ganda untuk konversi CSV -> JSON otomatis
├── wrangler.toml              # Konfigurasi Cloudflare Pages
├── data-master/               # Sumber data master (siap diedit di Excel)
│   ├── kas.csv                # Master 2.805 akun Kas (lengkap Lampiran I KEP-311/PB/2021 + pemutakhiran)
│   ├── akrual.csv             # Master 3.310 akun Akrual
│   └── referensi.csv          # Master daftar regulasi di modal Referensi
├── scripts/
│   └── update-data.ps1        # Script validasi & konversi CSV -> JSON + bump cache SW
└── public/                    # Direktori statis yang di-deploy ke Cloudflare Pages
    ├── index.html             # Struktur aplikasi & modal referensi
    ├── styles.css             # Desain editorial warm-paper & slate-ink
    ├── app.js                 # Mesin pencari, hierarki dinamis, ekspor CSV, PWA
    ├── manifest.webmanifest   # Manifest PWA BAS Kita
    ├── sw.js                  # Service Worker (network-first shell + SWR data)
    ├── _headers               # Cache & security headers Cloudflare Pages
    ├── _redirects             # Redirect kompatibilitas (/bastrace.html -> /)
    ├── data/
    │   ├── akrual.json        # Hasil konversi dari data-master/akrual.csv
    │   ├── kas.json           # Hasil konversi dari data-master/kas.csv
    │   └── referensi.json     # Hasil konversi dari data-master/referensi.csv
    └── icons/                 # Ikon SVG & PNG PWA
```

## Cara Update Akun (Alur CSV / Excel)

Saat ada surat pemutakhiran atau KEPDIRJEN baru:

1. Buka file di folder `data-master/` menggunakan **Microsoft Excel** / LibreOffice / editor teks:
   - `data-master/kas.csv` untuk akun berbasis **Kas**
   - `data-master/akrual.csv` untuk akun berbasis **Akrual**
   - `data-master/referensi.csv` untuk menambah daftar regulasi di jendela **Referensi**
2. Tambah atau edit baris dengan kolom sederhana:
   - `kode` — 1 sampai 6 digit angka (level digit dihitung otomatis)
   - `uraian` — nama akun
   - `grup` — nama grup akun (boleh kosong untuk level 1)
   - `penjelasan` — penjelasan penggunaan akun (boleh kosong)
   - `status` — isi `aktif` (atau kosong), `baru`, `ubah`, atau `nonaktif`
   - `budget_control` — *(opsional, akun 51)* isi `advisory`, `absolut`, atau kosong
3. Simpan file CSV tersebut (script otomatis mengenali pemisah koma `,` maupun titik koma `;` bawaan Excel Indonesia).
4. Klik ganda **`update-data.bat`** (atau jalankan `.\scripts\update-data.ps1`). Script akan:
   - Memvalidasi format kode, mendeteksi kode duplikat, dan memeriksa nilai `status`,
   - Membangun ulang `public/data/kas.json`, `akrual.json`, dan `referensi.json`,
   - Otomatis menaikkan versi cache di `public/sw.js` agar perangkat pengguna menerima pembaruan.
5. Deploy ulang folder `public/` ke Cloudflare Pages.

## Peningkatan Utama

- **Ukuran data ~47% lebih ringkas:** Hierarki breadcrumb dibangun dinamis di memori (`Map`), memotong ~1,06 MB duplikasi sekaligus memperbaiki 195 akun yang sebelumnya kehilangan jejak induk.
- **Pencarian lebih akurat:** Mendukung kode bertitik (`521.211`), multi-kata acak urutan, filter status (`Baru 2025`, `Diperbarui 2025`, `Nonaktif`), serta sorotan kata kunci aman pada uraian & penjelasan (penjelasan otomatis terbuka saat kecocokan berada di dalamnya).
- **Navigasi & Produktivitas:** Klik kode untuk salin (`Shift+Klik` salin kode + uraian), klik breadcrumb untuk menelusuri kode induk, tautan URL (*deep link*), dan ekspor CSV (UTF-8 BOM untuk Excel).
- **Siap Cloudflare Pages & PWA:** Tanpa build step, tanpa server backend, dan Service Worker otomatis memuat pembaruan deploy baru.

## Cara Deploy ke Cloudflare Pages

### Opsi 1 — Wrangler CLI (Tercepat)
```bash
npx wrangler pages deploy public --project-name bas-kita
```

### Opsi 2 — Direct Upload di Dashboard Cloudflare
1. Buka **Cloudflare Dashboard → Workers & Pages → Create → Pages → Direct Upload**.
2. Beri nama proyek `bas-kita`, lalu unggah folder `public/`.

### Opsi 3 — Git Integration (GitHub / GitLab)
1. Hubungkan repositori ini di **Cloudflare Pages**.
2. Set **Framework preset:** `None`, **Build command:** *(kosong)*, **Build output directory:** `public`.

## Preview Lokal

```bash
npx wrangler pages dev public
# atau menggunakan server statis apa pun, mis.:
npx serve public
```

---
**2026 - PEERMAN**
