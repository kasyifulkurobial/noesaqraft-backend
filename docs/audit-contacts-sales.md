# Audit Contacts & Sales — temuan, perbaikan, dan alur akhir

Dokumen ini merangkum seluruh temuan audit modul **Contacts** dan **Sales**, status tiap temuan, alur kerja yang berlaku setelah perbaikan, dan pekerjaan yang masih terbuka.

- **Cara audit:** membaca kode (backend + frontend), lalu temuan yang bisa diuji dibuktikan dengan skrip terhadap database uji `nusa_erp_test` sebelum diperbaiki. Perbaikan hanya dikerjakan atas perintah.
- **Legenda status:** ✅ diperbaiki dan diuji · ◐ diperbaiki sebagian (sisanya dijelaskan) · ⚙️ diputuskan mengikuti Odoo 19 · ⏳ belum dikerjakan (dengan alasan) · ➖ di luar cakupan.
- **Status terkini setelah perbaikan P1:** lihat §10 (tabel di §8 dan §9 mencatat keadaan sebelum perbaikan).
- Semua tes e2e dijalankan ke `nusa_erp_test`; database dev `nusa_erp` tidak pernah di-reset (hanya menerima skema aditif).

---

## 1. Ringkasan

| Modul | Temuan | ✅ | ◐ | ⚙️ | ⏳ | ➖ |
| :-- | --: | --: | --: | --: | --: | --: |
| Contacts | 24 | 18 | 2 | 0 | 3 | 1 |
| Sales | 21 | 20 | 0 | 1 | 0 | 0 |

Isolasi tenant/company, otorisasi, SQL injection, mass assignment, dan XSS diperiksa dan aman. **Putaran ketiga (§7)** menemukan enam celah baru, empat di antaranya pada perbaikan putaran sebelumnya (batas kredit dan `contacts.financial`); semuanya sudah diperbaiki dan diuji. Pernyataan "tidak ada celah" pada putaran sebelumnya terlalu kuat: lihat §7.5. **Putaran keempat (§8)** menjalankan alur Sales secara manual di browser: 54 temuan UI (1 P0, banyak P1/P2) dicatat, semua kode Reporting dan tiga daftar (Variants, Price Lists, Discount & Loyalty) diperbaiki atas perintah, sisanya terbuka sampai diperintahkan. **Putaran kelima (§9)** menguji grup Configuration: 14 temuan (4 P1), tanpa perubahan kode.

---

## 2. Contacts

### 2.1 Temuan yang sudah diperbaiki

| # | Tingkat | Temuan | Bukti awal | Perbaikan | Tes |
| :-- | :-- | :-- | :-- | :-- | :-- |
| C1 | Sedang | Merge menghilangkan poin loyalty POS | Sumber 500 poin → tujuan 0 setelah merge | Poin dijumlahkan ke tujuan, sumber di-nol-kan; hasil merge menampilkan `loyalty points` | `contacts-merge-fixes` |
| C2 | Sedang | Merge tanpa kunci baris; kontak yang sudah diarsipkan bisa di-merge lagi dan menimpa catatan "Merged into" | Merge kedua pada sumber terarsip → 200 | `SELECT … FOR UPDATE` pada kedua baris (urutan id tetap); kontak terarsip ditolak 400 | `contacts-merge-fixes`, `contacts-crm-parity` |
| C3 | Sedang | Rekening bank dan `creditLimit` terbuka untuk semua pemegang `contacts.read` (juga di daftar) | Staff `employee` melihat rekening dan limit | Permission baru `contacts.financial`; daftar tidak lagi membawa `bankAccounts`/`creditLimit`; detail menyembunyikan field itu; menulisnya tanpa izin 403; UI menyembunyikan bagian itu | `contacts-merge-fixes` (9–11) |
| C4 | Sedang | Pencarian `ILIKE` tanpa batas panjang dan tanpa indeks | Search 12.000 karakter diterima; tidak ada indeks trigram | `search` maks 100 karakter (400); 5 indeks GIN trigram, indeks daftar dan duplicate-check; 2 indeks lama dibuang | `contacts-merge-fixes` (7–8); diukur pada 300.000 kontak |
| C5 | Sedang | `creditLimit` tanpa batas atas → HTTP 500 | `1e15` → 500 | `@Max(9.999.999.999.999,99)` → 400 | `contacts-merge-fixes` |
| C6 | Rendah | Pesan API berbahasa Indonesia (pajak, filter error, CORS, label alamat default) | "NPWP hanya boleh berisi angka" | Semua jadi bahasa Inggris (kedua salinan `core-manifest` tetap identik) | `contacts-merge-fixes` (6) |
| C7 | Rendah | Kontak bisa ditaruh di bawah parent yang diarsipkan | Dibuat di bawah parent terarsip → 201 | Ditolak 400 saat buat/edit; anak lama tetap bisa diedit selama parent tidak diubah | `contacts-merge-fixes` (5) |
| C8 | Rendah | Origin CORS yang ditolak menghasilkan 500 | Respons "internal server error" | Origin ditolak dengan 403 dan pesan CORS | `cors` |

### 2.2 Temuan lanjutan (putaran kedua)

| # | Temuan | Status | Perbaikan / alasan | Tes |
| :-- | :-- | :-- | :-- | :-- |
| C9 | Alamat utama / rekening utama tidak dijamin satu | ◐ | Alamat utama kini selalu `isPrimary: true` (nilai `false` dari klien diabaikan) dan `updateWithAddress` kini mengunci baris `mod_contacts` (`FOR UPDATE`) sehingga pembaruan konkuren tidak bisa melahirkan alamat/rekening utama ganda. **Belum:** constraint DB (partial unique index tidak bisa ditulis di skema Prisma dan bisa gagal pada data lama) | `contacts-open-fixes` |
| C10 | Cek siklus parent di luar transaksi | ✅ | Cek parent (diarsipkan, siklus) dipindah ke dalam transaksi tulis di bawah `pg_advisory_xact_lock` per company. Dua perubahan A→B dan B→A bersamaan: tepat satu menang (tanpa kunci, keduanya 200 dan siklus terbentuk — dibuktikan) | `contacts-open-fixes` |
| C11 | Update menghapus-buat ulang alamat tambahan dan tag; audit mencatat `creditLimit` yang tidak dikirim | ✅ | Alamat tambahan dan tag dibandingkan: yang tidak berubah tetap memakai barisnya (id dan `createdAt`), hanya yang dihapus/baru yang diubah. Audit memakai `providedFields` dari request asli, reset limit dicatat terpisah (`creditLimitCleared`) | `contacts-open-fixes` |
| C12 | Archive/restore dan `update` memakai `where: { id }` saja | ◐ | `setActiveState` dan `update` kini dibatasi `tenantId` + `companyId`. **Tidak ditambah:** pengecekan sub-kontak aktif, karena Odoo 19 tidak memblokir atau mengarsipkan anak saat induk diarsipkan | `contacts-open-fixes` |
| C13 | `website` tidak divalidasi di server | ✅ | Hanya alamat biasa atau `http(s)://`; `javascript:`, `data:`, `ftp:`, `mailto:` dan spasi ditolak 400; `example.com:8080` dan kosong tetap diterima | `contacts-open-fixes` |
| C15 | Default skema `Kantor Utama` | ✅ | Menjadi `Head office` (hanya default kolom; sudah di-push ke `nusa_erp_test` dan `nusa_erp`, data tidak berubah) | — |
| C18 | Mengosongkan alamat utama di form edit tidak menghapus alamat lama | ✅ | Form edit mengirim `address: null` bila kotak alamat dikosongkan; server menghapus alamat utama (tidak dikirim = tetap) | `contacts-open-fixes` |
| C19 | A11y daftar dan form kontak | ✅ | Kartu kontak `role="button"` + Space; tombol hapus rekening dan checkbox "Primary" punya `aria-label` berisi nomor rekening; kolom wajib (nama, bank, nomor, pemegang) `aria-required` | Browser (Chrome lewat `tools/ui-qa/shot.mjs`): kartu `role="button"` dibuka dengan Space; 4 kolom `aria-required`; label hapus/primary rekening terisi |

### 2.3 Masih terbuka (sengaja tidak dikerjakan)

| # | Temuan | Alasan |
| :-- | :-- | :-- |
| C14 ⏳ | Konsistensi skema: `ContactAddress` tanpa `companyId`, `ContactTag` tanpa `tenantId` | Menambah kolom NOT NULL butuh backfill dan migrasi data; isolasi sudah terjaga lewat kontak induk. Dikerjakan hanya bila ada kebutuhan query langsung per company |
| C16 ⏳ | `assertModuleActive` melakukan satu query DB per request | Cache akan membuat penonaktifan modul tidak langsung berlaku (tes `contacts` 18 mengandalkan itu); dampak performa kecil |
| C17 ✅ | Celah merge: dokumen yang tertahan kunci lalu lanjut setelah merge bisa menempel ke kontak yang sudah diarsipkan | Diperbaiki via `assertActiveContactLocked` (`SELECT ... WHERE isActive = true FOR KEY SHARE`) di dalam transaksi tulis Sales, Invoicing, Order Invoicing, Purchase, dan Projects (`contacts-open-fixes`) |
| C20 ⏳ | NPWP/NIK/NITKU terlihat oleh semua pemegang `contacts.read` | Disengaja (kebutuhan faktur/PPN; sama dengan Odoo). Ubah bila ingin dibatasi |
| C21 ✅ | Merge memindahkan rekening / mengambil credit limit tertinggi tanpa memeriksa `contacts.financial` | Diperbaiki: penggabungan kontak yang memiliki rekening bank atau `creditLimit > 0` kini ditolak `403` bila pemanggil tidak punya izin `contacts.financial` (`contacts-open-fixes`) |
| C22 ➖ | Limiter login disimpan di memori (`Map`): reset saat restart dan tidak dibagi antar instance | Di luar Contacts |

> `contacts.e2e` tes 17 ("JKT01 harus 0 kontak") gagal karena sisa data lama di `nusa_erp_test` (kontak "PT Cabang …" dan "PT Asing …" tertanggal 5 Desember). Itu masalah data uji, bukan kode; selesai dengan reset database uji + `_baseline.mjs`.

---

## 3. Sales

### 3.1 Temuan yang sudah diperbaiki

| # | Tingkat | Temuan | Bukti awal | Perbaikan | Tes |
| :-- | :-- | :-- | :-- | :-- | :-- |
| S1 | Tinggi | Email "terkirim" padahal hanya menulis `MailLog` (mock) | — | **SMTP sungguhan** (nodemailer); gagal → `FAILED`, 503/502, status order tidak maju | `sales-email-smtp` |
| S2 | Sedang | Status order mundur CONFIRMED → SENT saat `send-email` dan `confirm` berbarengan | 13 dari 20 order tertimpa | `updateMany` bersyarat status+versi di `sendOrderEmail`, `markAsSent`, `lockOrder`, `unlockOrder` (409 bila kalah) | `sales-race-limits` |
| S3 | Sedang | Angka besar (`quantity`, `unitPrice`, `sequence`) → HTTP 500 | qty 1e9 × harga 1e9 → 500 | `@Max` pada DTO + pengecekan batas total → 400 | `sales-input-limits` |
| S5 | Sedang | Konfirmasi order tidak memeriksa batas kredit | — | **Opsi C**: blokir (400) bila piutang + order belum ditagih + order ini > `creditLimit`; override dengan izin `sales.credit.override` | `sales-credit-limit` |
| S6 | Sedang | Pencarian tanpa batas panjang dan tanpa indeks | — | `search` maks 100; 6 indeks trigram + indeks `(tenantId, companyId, createdAt DESC)`; daftar default 83–220 ms → 0,1–0,3 ms (150k order) | `sales-input-limits` |
| S7 | Sedang | `processDueSubscriptions` memuat semua langganan sekaligus | — | Diproses per 100 dengan kursor id | `sales-subscription-batch` |
| S8 | Rendah | DTO tanpa batas panjang/format (`notes`, `subject`, `recipientEmail`, `currencyCode`, …) | — | `MaxLength`, `IsEmail`, validasi mata uang/tanggal | `sales-input-limits` |
| S9 | Rendah | Nama produk bawaan berbahasa Indonesia masuk ke data | — | Nama bawaan bahasa Inggris | `sales-audit-fixes` |
| S10 | Rendah | N+1 di `computeOrderLines` (500 baris ≈ 1000 query) | — | Pencarian produk/UoM per batch (Map); 300 baris = 42 query | `sales-lines-batch` |
| S11 | Rendah | Pengecekan izin lewat string `'*'` di `setToQuotation` | — | Memakai pengecekan role `system-admin` seperti Contacts | `sales-set-to-quotation-permission` |
| S12 | Rendah | A11y: kartu Kanban tanpa keyboard; Kanban Subscriptions tidak bisa dibuka (`@item-click`) | — | Space/Enter di `KanbanBoard`; `@open` diperbaiki | UI (typecheck) |
| S13 | Sedang | Laporan breakdown: tanggal/`groupBy` tanpa validasi → 500 | — | `groupBy` ∈ {sales, salesperson, product, customer}; tanggal valid; mulai ≤ akhir → 400 | `sales-report-templates` |
| S14 | Rendah | Template penawaran: nama duplikat → 500 | — | 409 yang jelas (create/rename), P2002 ikut ditangkap, nama kosong 400 | `sales-report-templates` |

### 3.2 Keputusan produk

| # | Temuan | Keputusan |
| :-- | :-- | :-- |
| S4 ⚙️ | `costPrice` dari klien dipercaya, biaya/margin terlihat semua `sales.read` | **Mengikuti Odoo 19 `sale_margin`.** Cost tetap bisa diedit (kolom "Auto"); bila kosong server menghitung dari biaya produk × rasio UoM; margin terlihat oleh pengguna Sales. Perubahan: Cost di-reset ketika produk atau UoM diganti sehingga dihitung ulang (seperti `_compute_purchase_price`). Penguncian `costPrice` **tidak** diterapkan karena lebih ketat dari Odoo |

### 3.3 Temuan lanjutan (putaran kedua)

| # | Temuan | Status | Perbaikan | Tes |
| :-- | :-- | :-- | :-- | :-- |
| S15 | Agregasi laporan breakdown di memori dan penjumlahan dengan `Number` | ✅ | Per salesperson dan per customer sudah memakai `groupBy` + jumlah `Decimal`. Per product dan tren bulanan (`sales`) sekarang dihitung di database (`SUM`/`COUNT`, satu baris per produk/bulan; bulan dihitung di zona waktu server seperti sebelumnya); tanggal diikat dengan `utcTimestamp()` | `sales-breakdown` (9) |
| S16 | `pause/resume/close` langganan memakai `update` tanpa syarat | ✅ | `updateMany` bersyarat (order masih CONFIRMED + state yang dibaca); kalah balapan = 409. Dua pause/close bersamaan: tepat satu menang, satu entri audit | `sales-subscription-state-race` |
| S17 ✅ | `purchase.controller.ts` memakai pola izin `'*'` seperti S11 | ✅ | Sudah memakai pengecekan role `system-admin` (`0` kemunculan `includes('*')` di `apps/api/src/`) | `purchase` |

### 3.4 Verifikasi UI di browser

Dijalankan dengan Chrome terpasang (`apps/web/tools/ui-qa/shot.mjs`) terhadap API uji dan Vite lokal, screenshot diperiksa satu per satu:

| Alur | Hasil |
| :-- | :-- |
| Form edit kontak: kosongkan alamat utama → Save | Alamat utama terhapus, alamat tambahan, rekening, dan credit limit tetap; berpindah ke halaman detail |
| Kartu kontak (`?view=grid`): fokus + Space | Membuka detail kontak |
| Konfirmasi order di atas batas kredit | Dialog "Credit limit exceeded" muncul dengan angka eksposur; "Confirm anyway" mengonfirmasi order (CONFIRMED) dan menulis audit `sales.order.credit_limit_overridden` |
| Ganti produk pada baris order (Cost diisi manual 777) | Cost kembali kosong ("Auto"), margin dihitung ulang |
| Probe tabel/overflow | Tanpa `nonLeft`, `drift`, atau overflow horizontal pada halaman yang diuji |

Temuan dari verifikasi ini: ikon dialog batas kredit (`mdi-credit-card-alert-outline`) tidak ada di MDI sehingga lingkaran ikon kosong, dan teks dialog mengulang judul. Keduanya sudah diperbaiki (ikon `mdi-credit-card-off-outline`, awalan "Credit limit exceeded:" dibuang dari isi dialog).
Dialog batas kredit juga diuji di layar 390×844 (Confirm ada di menu **More**) dan sebagai pengguna dengan `sales.confirm` tanpa `sales.credit.override`:

| Kasus | Hasil |
| :-- | :-- |
| Admin, 390 px | Dialog 342 px (24–366 dari 390), tanpa overflow horizontal; tombol "Cancel" dan "Confirm anyway" terlihat |
| Pengguna tanpa izin override, 390 px dan 1440 px | Pesan "Ask someone with the permission to override…" dan satu tombol "Close" (sebelumnya "Cancel" + "Close" yang sama-sama menutup; kini `ConfirmDialog` punya prop `hideConfirm`) |

Catatan: tombol dialog setinggi 34 px, sama dengan dialog konfirmasi lain di aplikasi (di bawah 44 px yang disarankan untuk sentuhan); tidak diubah karena berasal dari komponen bersama.

---

## 4. Alur setelah perbaikan

### 4.1 Mengirim dokumen Sales lewat email
```
POST /sales/orders/:id/send-email
  ├─ SMTP_HOST/SMTP_PORT belum diatur        → MailLog FAILED, 503
  ├─ Server menolak (penerima/otentikasi)    → MailLog FAILED, 502, order TETAP DRAFT
  └─ Terkirim                                → MailLog SENT, order DRAFT → SENT
                                               (update bersyarat: jika sudah CONFIRMED → 409, tidak ditimpa)
```
- Pengirim: `EMAIL_FROM` (bila berisi `@` dipakai apa adanya; bila hanya nama tampilan → nama + alamat `SMTP_USER`). Balasan ke `EMAIL_REPLY_TO`.
- Lampiran PDF opsional (`attachPdf`).

### 4.2 Konfirmasi order dan batas kredit
```
POST /sales/orders/:id/confirm   { overrideCreditLimit?: boolean }
  1. Klaim status (updateMany: status+versi) → kalah balapan = 409
  2. Hook 'sales-order.before-confirm' (dalam transaksi yang sama, dijalankan Invoicing)
       kunci per customer (pg_advisory_xact_lock): konfirmasi satu customer berjalan satu per satu
       eksposur = piutang terbuka (bersih kredit)
                + invoice customer yang masih DRAFT
                + order CONFIRMED lain yang masih TO_INVOICE (total − sudah ditagih)
                + order ini
       (semua dibaca lewat transaksi konfirmasi itu sendiri, bukan koneksi kedua)
       creditLimit ≤ 0 / kosong → tidak diperiksa
       eksposur ≤ limit          → lolos
       eksposur > limit:
          tanpa override          → 400 "Credit limit exceeded …"  (order tetap DRAFT)
          dengan override         → lolos + audit `sales.order.credit_limit_overridden`
  3. Override tanpa izin `sales.credit.override` (dan bukan system-admin) → 403
```
UI: dialog `CreditLimitDialog` — pengguna ber-izin melihat "Confirm anyway"; lainnya hanya "Close".

**Edit order yang sudah CONFIRMED** (`PATCH /sales/orders/:id`): bila total baru **lebih besar** dari total lama, hook yang sama dijalankan dalam transaksi edit (`isEdit`: yang sudah ditagih, draft maupun terposting, tidak dihitung dua kali). Menurunkan total tidak pernah diperiksa, jadi customer yang sudah di atas limit tetap bisa mengoreksi ke bawah. Menimpa limit saat edit memakai `overrideCreditLimit: true` dengan izin dan audit yang sama (`via: 'lines-edit'`). Form edit order (`SalesOrderFormView`) menampilkan dialog "Credit limit exceeded" dengan tombol **Save anyway** bagi pengguna ber-izin `sales.credit.override`; lainnya hanya melihat alasan dan tombol **Close**. Teks dialog dipakai bersama dengan `CreditLimitDialog` (`features/sales/credit-limit.ts`).

### 4.3 Merge kontak
```
POST /contacts/:id/merge
  1. Tolak jika sumber/tujuan sudah diarsipkan (400)
  2. Kunci baris kedua kontak (FOR UPDATE, urutan id tetap)
  3. Pindahkan semua relasi + jumlahkan loyaltyPoints (sumber → 0)
  4. Arsipkan sumber, catat "Merged into …"
```
Butuh `contacts.update` + `contacts.archive`.

### 4.4 Data keuangan kontak
- `contacts.financial` diperlukan untuk **melihat** dan **menulis** `bankAccounts` dan `creditLimit`.
- Daftar kontak tidak pernah membawa kedua field itu. Tanpa izin: field hilang dari detail, menulisnya → 403, dan form tidak mengirimnya (rekening tersimpan tidak terhapus).
- Diberikan ke `company-admin`; `system-admin` otomatis; `employee` tidak.
- Aturannya satu: `canSeeContactFinancials` (`core/commercial/contact-financials.ts`), dipakai Contacts **dan** `GET /invoicing/integrations/contacts/:id` (tanpa izin: `creditLimit` dan `availableCredit` dikembalikan `0.00`; `creditExceeded` tetap ada karena hanya ya/tidak). Pesan penolakan batas kredit saat konfirmasi memang memuat angka limit: pengguna ber-izin `sales.confirm` perlu tahu mengapa, agar dapat meminta override.

### 4.5 Margin pada baris order
```
Baris tanpa costPrice → server: biaya produk (rata-rata/harga beli) × rasio UoM
Ganti produk / UoM    → UI mengosongkan Cost → dihitung ulang server
Cost diisi manual     → dipakai apa adanya (perilaku Odoo)
```

### 4.6 Langganan jatuh tempo dan perubahan state
`processDueSubscriptions` memproses per 100 langganan dengan kursor id; faktur per periode tetap idempoten.
`pause`/`resume`/`close` mengubah state hanya jika order masih CONFIRMED dan state-nya sama dengan yang dibaca; jika tidak → 409 "The subscription was changed by someone else".

### 4.7 Menyimpan kontak
```
PATCH /contacts/:id
  address                → diperbarui (selalu alamat utama); null = alamat utama dihapus; tidak dikirim = tetap
  extraAddresses / tagIds → dibandingkan dengan yang ada: yang sama tetap, hanya selisihnya yang dihapus/ditambah
  parentContactId (ganti) → dicek DI DALAM transaksi, di bawah kunci per company (arsip, siklus)
  website                → kosong, alamat biasa, atau http(s)://
  audit                  → hanya field yang dikirim (+ creditLimitCleared bila limit di-nol-kan otomatis)
```

---

## 5. Konfigurasi dan izin yang ditambahkan

| Item | Keterangan |
| :-- | :-- |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, `EMAIL_FROM`, `EMAIL_REPLY_TO` | Lihat README bagian 6. Rahasia, jangan di-commit |
| `contacts.financial` | Lihat/tulis rekening bank dan credit limit kontak |
| `sales.credit.override` | Menimpa blokir batas kredit saat konfirmasi order |
| Ekstensi `pg_trgm` | Dibutuhkan indeks pencarian (Contacts dan Sales); sudah termasuk di `postgres:16-alpine` |

Izin baru di-seed oleh bootstrap saat API start, jadi database yang sudah ada ikut terbarui tanpa `db push`. Peran kustom yang sudah ada **tidak** otomatis mendapat izin ini.

---

## 6. Cara menjalankan tes

Suite berjalan terhadap API yang hidup dan **harus** memakai database uji. Suite yang memanggil `send-email` harus diarahkan ke SMTP uji agar tidak mengirim surat nyata:

```bash
node test/_smtp-sink.mjs &
SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_USER= SMTP_PASS= EMAIL_FROM=tests@nusa.test \
  DATABASE_URL=…/nusa_erp_test?schema=public LOGIN_RATE_LIMIT=10000 PORT=4101 node dist/main.js

API_URL=http://127.0.0.1:4101/api/v1 DATABASE_URL=…/nusa_erp_test?schema=public \
  node --test test/<suite>.e2e.mjs        # satu suite per perintah, jangan paralel
```

| Area | Suite |
| :-- | :-- |
| Contacts | `contacts-open-fixes`, `contacts-merge-fixes`, `contacts-crm-parity`, `contacts`, `cors` |
| Sales | `sales`, `sales-parity`, `sales-invoice-status`, `sales-race-limits`, `sales-input-limits`, `sales-audit-fixes`, `sales-lines-batch`, `sales-set-to-quotation-permission`, `sales-subscription`, `sales-subscription-batch`, `sales-subscription-state-race`, `sales-breakdown`, `sales-report-templates`, `sales-email-smtp`, `sales-credit-limit`, `sales-margin-crm-assignment` |
| Putaran ketiga | `sales-credit-limit-hardening` |
| Regresi terkait | `invoicing`, `commercial`, `confirmed-order-edit`, `order-cancel-return-scrap`, `vat-orders`, `crm-customers-quotations`, `analytic-followups`, `payment-credits`, `security-fixes-2`, `auth-rbac`, `pos` |

---

## 7. Putaran ketiga: audit kritis atas laporan ini

Dipicu oleh pertanyaan mengapa audit pertama menyatakan "aman" padahal putaran kedua menemukan banyak bug. Metodenya diubah: bukan membaca endpoint satu per satu, melainkan mencoba **menembus tiap penjaga dari jalur lain**, menjalankan penjaga baru **secara paralel dan di bawah beban**, dan memeriksa **siapa lagi yang membaca data yang sama**. Setiap temuan dibuktikan lebih dulu dengan skrip terhadap `nusa_erp_test`, baru diperbaiki.

### 7.1 Klaim putaran kedua yang dibuktikan benar

- 18 suite Contacts/Sales lulus penuh (satu kegagalan: `contacts` tes 17, data sisa di JKT01 sejak 5 Des, bukan kode).
- Penulis tanpa `contacts.financial` ditolak 403 untuk `bankAccounts: []`, `creditLimit: 0`, dan `creditLimit` saat create; `companyId`/`isActive` di body ditolak 400.
- Isolasi company: order, kontak, customer, parent, dan salesperson lintas company ditolak (produk lintas company tidak teruji: JKT01 tidak punya produk di database uji).
- 66 kombinasi nilai query aneh di 6 endpoint daftar tidak menghasilkan satu pun 500.
- Order yang sudah punya invoice tidak dapat dikembalikan ke quotation.
- Merge: seluruh 22 kolom skema yang menunjuk ke `Contact` dipindahkan atau diblokir (dicocokkan dengan `schema.prisma`).

### 7.2 Temuan baru dan perbaikannya

| # | Temuan | Bukti sebelum perbaikan | Perbaikan | Tes |
| :-- | :-- | :-- | :-- | :-- |
| S18 ✅ | **Edit order CONFIRMED melewati batas kredit.** Hook hanya dijalankan saat konfirmasi | Limit 1.000, order 500 dikonfirmasi lalu diedit menjadi 5.000.000: 200 | `updateConfirmedOrder` menjalankan hook yang sama bila total naik; `overrideCreditLimit` di `UpdateSalesOrderDto` dengan izin `sales.credit.override`; audit | `sales-credit-limit-hardening` 1, 2 |
| S19 ✅ | **Balapan batas kredit.** Hook membaca data yang sudah commit dan `FOR KEY SHARE` tidak saling menunggu, jadi konfirmasi paralel melihat eksposur yang sama | 8 order @300 dikonfirmasi paralel terhadap limit 1.000: seluruh 8 lolos (2.400) pada 4 dari 6 ronde | Hook mengambil `pg_advisory_xact_lock` per customer (hanya bila customer punya limit) sebelum menghitung eksposur | `…-hardening` 3 (3 ronde × 8: tepat 3 lolos) |
| S20 ✅ | **Konfirmasi paralel dengan limit menjadi 500.** Hook memanggil `contactSummary` lewat `this.prisma`: satu konfirmasi memakai dua koneksi, pool (8 core: 17) habis dan transaksi kedaluwarsa | 12 paralel: 11 gagal 500; 40 paralel: 40 gagal 500. Tanpa limit, 40 paralel semuanya lolos | `contactSummary(actor, id, db)` menerima transaksi; hook melewatkan `tx`. Transaksi konfirmasi dan edit diberi `maxWait` 15 dtk dan `timeout` 30 dtk | `…-hardening` 4 (30 paralel: semua 201) |
| S21 ✅ | **Draft invoice tidak dihitung dalam eksposur.** Order yang ditagih berstatus INVOICED (keluar dari daftar "masih ditagih") dan piutang hanya menghitung invoice terposting | Order 800 dengan invoice draft, lalu order 500 pada limit 1.000: lolos | Invoice customer berstatus DRAFT dijumlahkan; pesan penolakan menyebut "draft invoices" | `…-hardening` 5 |
| C23 ✅ | **`creditLimit` bocor lewat Invoicing.** `GET /invoicing/integrations/contacts/:id` hanya meminta `invoicing.read` | Pengguna `invoicing.read` tanpa `contacts.financial` menerima `creditLimit=7777000.00` | Satu aturan bersama `canSeeContactFinancials` dipindah ke `core/commercial`; endpoint mengembalikan `0.00` untuk `creditLimit` dan `availableCredit` tanpa izin. Rekening bank tidak bocor: hanya modul Contacts yang membacanya | `…-hardening` 6 |
| C24 ✅ | **Restore anak di bawah parent yang diarsipkan** diizinkan, bertentangan dengan C7 | Restore anak dari parent terarsip: 200 | `restore` ditolak 400 bila parent masih terarsip | `…-hardening` 7 |

### 7.3 Catatan yang tidak diubah

- **Order CONFIRMED milik customer yang diarsipkan masih dapat diedit.** Customer, mata uang, dan data tetap order tidak berubah, dan perilaku Odoo di titik ini belum diperiksa (dugaan: diizinkan). Kunci C17 melindungi **pembuatan** dan **perpindahan** dokumen ke kontak, bukan setiap penyuntingan dokumen lama.
- **S4 (`costPrice` dari klien, margin terlihat oleh semua pengguna `sales.read`)** tetap keputusan produk. Dibuktikan: `costPrice: 0` diterima dan margin menjadi 100%. Bila staf sales tidak boleh melihat biaya, dibutuhkan izin tersendiri (misalnya `sales.margin.read`).
- **Throughput:** 40 konfirmasi paralel untuk satu customer ber-limit selesai dalam ±17 detik karena sengaja berurutan. Customer lain tidak terpengaruh.
- Spanduk "Credit limit warning" di form order membaca limit dari ringkasan kontak Invoicing; setelah C23 ia tidak tampil bagi pengguna tanpa `contacts.financial` (limit terbaca 0). Alasan penolakan saat menyimpan tetap memuat angka limit.

### 7.4 Verifikasi

- Suite baru `sales-credit-limit-hardening`: 9 dari 9 lulus. Skrip bukti yang sama diulang setelah perbaikan: seluruh skenario S18–S21, C23, C24 berbalik hijau.
- Regresi (28 suite: Contacts, Sales, `invoicing`, `commercial`, `confirmed-order-edit`, `order-cancel-return-scrap`, `vat-orders`, `crm-customers-quotations`, `payment-credits`, `security-fixes-2`, `auth-rbac`, `pos`, `sales-invoice-status`, `sales-email-smtp`): lulus semua, kecuali `contacts` tes 17 (data sisa). Surel uji masuk ke SMTP sink (35 pesan, pengirim `tests@nusa.test`); tidak ada surel nyata. `analytic-followups` tidak dijalankan ulang (ikut mengirim surel).
- `tsc --noEmit` bersih; `pnpm build` berhasil.
- Browser (Chrome headless lewat `tools/ui-qa/shot.mjs`, 1440 dan 390 px): menyimpan order terkonfirmasi 500 → 5.000.000 pada limit 1.000 memunculkan dialog; **Save anyway** menyimpan (total 5.000.000, pindah ke halaman detail, audit `sales.order.credit_limit_overridden` dan `sales.order.lines-edited`). Pengguna tanpa izin override hanya melihat tombol **Close**. `vue-tsc --noEmit` bersih; `UpdateSalesOrderInput.overrideCreditLimit` ditambahkan di kedua salinan core-manifest (identik, sudah di-build).

### 7.5 Mengapa audit pertama menyatakan aman

1. Audit pertama menguji tiap endpoint pada jalur normalnya dan tidak bertanya "jalur lain mana yang mengubah atau membaca data yang sama?". S18 dan C23 persis itu: konfirmasi dijaga tetapi edit tidak; modul Contacts dijaga tetapi Invoicing yang membaca angka yang sama tidak.
2. Penjaga baru tidak diuji secara paralel dan di bawah beban. S19 dan S20 lahir dari perbaikan putaran kedua, yang tesnya hanya melewati jalur tunggal. "Suite lulus" membuktikan fitur bekerja, bukan bahwa ia aman saat dua pengguna menekan tombol bersamaan.
3. Daftar periksa untuk setiap penjaga baru: (a) semua jalur tulis yang mengubah angka yang dijaga, (b) semua pembaca data yang dijaga, (c) dua pemanggil bersamaan, (d) pemanggil lebih banyak dari ukuran pool koneksi.

---

## 8. Putaran keempat: uji alur manual di browser (modul Sales)

Putaran ini menjalankan alur Sales **sebagai pengguna**: mengklik dan mengisi form di jendela Chrome yang terlihat, sebagai admin di layar desktop (±1426 px), terhadap `nusa_erp_test` (API uji port 4101, Vite port 3100, SMTP sink; tidak ada surel nyata). Pembanding: Odoo 19 lokal (`sale`, `sale_stock`, `sale_subscription`, `sale_loyalty`, `account_3way_match`, `purchase`). Temuan lalu dibuktikan dengan angka di database atau lewat probe API sebelum dicatat.

**Legenda tambahan:** ↩ dicabut (klaim awal tidak terbukti) · ⬜ terbuka (belum diperintahkan untuk diperbaiki).

### 8.1 Cakupan

| Kelompok | Yang dijalankan |
| :-- | :-- |
| Alur P2P dan O2C (lintas modul) | RFQ → receipt sebagian + backorder → bill → Bill Matching → bayar sebagian; Quotation → Confirm → Delivery → down payment 30% → invoice reguler → credit note sebagian |
| Quotations dan Sales Orders | Daftar, pencarian, filter, Kanban; form (customer, produk panjang, section/note, diskon, PPN 12% DPP 11/12, analytic, Other Info); Save, email, WhatsApp, PDF, Cancel, Set to quotation, Confirm, Lock/Unlock, edit order terkonfirmasi |
| Penagihan dan pengiriman dari order | Kebijakan Delivered, delivery sebagian + backorder, invoice reguler, retur, Orders to Invoice (aksi massal), Orders to Upsell, pembatalan order yang sudah punya invoice |
| Subscriptions dan Customers | State, Invoice Now, Pause/Resume, Close, Renew; daftar Customers, tombol Quotation/Orders |
| Price Lists dan Discount & Loyalty | Harga bertingkat, periode bentrok, pilihan di quotation, validasi API; pembuatan program, kode promo |
| Reporting | Empat laporan (Sales, Salespersons, Products, Customers) dibandingkan dengan SQL langsung |

**Belum diuji:** tampilan ponsel 390 px (emulasi driver tidak bertahan antarperintah, jadi hasil awal dibuang), pengguna non-admin, Configuration (Sales Teams, Tags, Quotation Templates, Payment Terms, Subscription Plans, Close Reasons), down payment nominal tetap, upselling dari awal, produk opsional, quotation kedaluwarsa, Compare dengan banyak entitas sebelum perbaikan.

### 8.2 Ringkasan

| Kelompok | P0 | P1 | P2 | Sudah diperbaiki di putaran ini |
| :-- | --: | --: | --: | --: |
| Alur P2P/O2C | 1 | 7 | banyak | 0 |
| Quotations dan Sales Orders | 0 | 9 | 17 | 1 (salesperson default) |
| Penagihan dan pengiriman | 0 | 3 | 8 | 0 |
| Subscriptions | 0 | 2 | 7 | 0 |
| Customers | 0 | 3 | 6 | 0 |
| Price Lists | 0 | 3 | 6 | 0 |
| Discount & Loyalty | 0 | 3 | 5 | 0 (teks Indonesia → English) |
| Reporting | 0 | 5 | 6 | semua P1 dan sebagian besar P2 |

P0 yang sama muncul di tiga kelompok (U1); ia dihitung sekali.

**Koreksi yang harus diketahui pembaca:** laporan awal menyatakan "salesperson tampil di layar tetapi tidak tersimpan" (tiga tempat: P2P, Quotations, Reporting). Itu **tidak terbukti** dan dicabut (↩). Salesperson tersimpan normal. Yang terjadi: (1) laporan Salespersons "Unassigned 100%" berasal dari data uji yang dibuat lewat API tanpa salesperson, dan (2) form dokumen baru memang tidak punya default. Poin (2) sudah diperbaiki (U12).

### 8.3 Temuan terbuka dan yang sudah diperbaiki

#### Lintas modul: P2P dan O2C

| # | Tingkat | Temuan | Status |
| :-- | :-- | :-- | :-- |
| U1 | P0 | **Dropdown Customer/Vendor bergantung pada halaman yang dibuka sebelumnya.** Form Quotation, RFQ, CRM, dan harga vendor mengambil partner dari penyimpanan bersama di browser, hanya bila masih kosong (maks 100), dan pencarian hanya menyaring daftar itu, tidak bertanya ke server. Hanya 100 dari 481 vendor aktif bisa dipilih; setelah membuka Contacts hanya 20 kontak; dari tombol Quotation di daftar Customers, field menampilkan **ID mentah** untuk customer yang belum termuat. Odoo selalu mencari ke server. (`SalesOrderFormView.vue:132`) | ⬜ |
| U2 | P1 | Field kuantitas baris Sales: dikosongkan menjadi `0.0001`, jadi mengetik "5" menghasilkan `0.00015`. Field yang sama di PO dan invoice tidak bermasalah | ⬜ |
| U3 | P1 | Bill Matching memblokir posting bill yang dibuat sistem sendiri: produk berkebijakan "ordered quantities", **Create bill** menyarankan 10, posting ditolak karena diterima baru 6. Di Odoo 3-way match tidak pernah memblokir posting untuk kebijakan itu | ⬜ |
| U4 | P1 | Credit note sebagian salah hitung bila invoice punya potongan DP (baris DP terkunci): retur 1 kursi Rp 1.250.000 menghasilkan kredit Rp 125.000 | ⬜ |
| U5 | P1 | Halaman PO basi setelah validasi receipt lalu kembali lewat breadcrumb (Received 0, "Waiting for the goods") sampai di-refresh | ⬜ |
| U6 | P1 | Validasi receipt satu baris 14,9 detik di API (DB uji besar); penyebab perlu diprofil | ⬜ |
| U7 | P1 | Purchase tidak punya **Send RFQ** (email + PDF); tombol utamanya hanya "Mark as sent" | ⬜ |
| U8 | P2 | Dialog konfirmasi tetap terbuka setelah server menolak (Post bill, Validate delivery, dan 3 kali di Sales); Smart button **Blocked** membuka Bill Matching tanpa memilih bill; receipt dari PO berstatus Draft (Odoo: Ready); penomoran receipt/backorder tidak konsisten; galat `404 GET /purchase/orders/<id invoice>` di konsol setelah Create bill; teks sistem berbahasa Indonesia ("Dibuat otomatis dari…", "Ditagih dari…", "Koreksi atas…"); deskripsi baris diawali koma; Create bill masih tampil pada PO yang sudah ditagih penuh | ⬜ |

#### Quotations dan Sales Orders

| # | Tingkat | Temuan | Status |
| :-- | :-- | :-- | :-- |
| U9 | P1 | Margin total dihitung dari harga **sebelum** diskon: Rp 600.000 (40%), padahal margin baris Rp 450.000 (33%) | ⬜ |
| U10 | P1 | Baris order sulit dibaca di ±1426 px: Unit price tampil "15000" atau "15" untuk Rp 1.500.000, kolom Unit "P..", nama produk "[UI-LONG-14095" tanpa tooltip, scrollbar horizontal | ⬜ |
| U11 | P1 | PDF quotation memotong dan menimpa nama produk panjang | ⬜ |
| U12 | P1 → ✅ | Salesperson tidak terisi pada dokumen baru. **Diperbaiki:** form dokumen baru mengisi salesperson dengan pengguna yang membuat (bila ia ada di daftar pengguna company), seperti Odoo. Diverifikasi: SO/2026/005488 tersimpan dengan salesperson di database; form kosong tanpa perubahan tidak memicu dialog "Discard changes?". Sales Team dan Warehouse masih kosong | ✅ (salesperson) · ⬜ (team) |
| U13 | P1 | **Share via WhatsApp rusak:** API mengembalikan `messageText` dan `whatsappUrl`, dialog membaca `message` dan `shareUrl`; pratinjau kosong dan tombol tidak berbuat apa-apa | ⬜ |
| U14 | P1 | Quotation tidak punya Duplicate maupun Delete (API dan UI). Odoo dan Purchase punya | ⬜ |
| U15 | P1 | Email terkirim tidak tercatat di chatter (riwayat tetap "(0)") | ⬜ |
| U16 | P1 | Pencarian produk mengirim teks pilihan sendiri ke server; nama panjang ditolak 400 ("search must be ≤ 100 characters") | ⬜ |
| U17 | P1 | Baris kosong otomatis (muncul setelah memilih produk) tersimpan sebagai **"Sales item, 1 Hour, Rp 0"** dan ikut ke PDF dan invoice; produk Goods baru juga default satuan Hour | ⬜ |
| U18 | P2 | Tombol **Add** Analytic setinggi 28 px (kontrol lain 40); chip analytic pucat seperti nonaktif; pratinjau margin 100% sebelum disimpan; kolom Amount terpotong; nama produk diulang di deskripsi | ⬜ |
| U19 | P2 | "Set to quotation" ditawarkan pada order terkunci (ditolak API) dan terkonfirmasi (Odoo 19 hanya dari Cancel/Sent); tombol "Save draft" pada quotation Sent; quotation batal disebut "Sales order for…" / "Print order (PDF)"; tombol utama Draft "Mark as sent" (Odoo: Send) | ⬜ |
| U20 | P2 | PDF: section/note tercetak sebagai baris barang (0, Rp 0); payment terms tidak tercetak; "Petugas" memakai pembuat dokumen | ⬜ |
| U21 | P2 | Daftar: hitungan kolom Kanban hanya dari halaman aktif ("Draft 19" padahal 453); tanpa aksi massal, filter "My Quotations", group by, pivot/graph/calendar, kolom Salesperson/Untaxed/Taxes/Tags; default Sales Orders adalah "All" (termasuk batal) | ⬜ |
| U22 | P2 | Label breadcrumb dan tab terlalu generik ("Document", "Draft"); tab produk memakai SKU, bukan nama | ⬜ |

#### Penagihan dan pengiriman dari order

| # | Tingkat | Temuan | Status |
| :-- | :-- | :-- | :-- |
| U23 | P1 | SO tidak menampilkan kuantitas Delivered dan Invoiced per baris, juga tidak ada status pengiriman (Odoo dan Purchase punya) | ⬜ |
| U24 | P1 | **Kelebihan tagihan dan retur tidak terdeteksi:** tertagih 8, terkirim 6, diretur 2 → status tetap "Nothing to invoice", Create invoice menolak, tidak ada jalan otomatis ke credit note. Odoo: kembali "To Invoice" dan Create Invoice menghasilkan credit note | ⬜ |
| U25 | P2 | Wizard invoice menawarkan "Ordered quantity" pada produk berkebijakan Delivered padahal server memakai kebijakan produk; banner "Quantity limits are checked again when posting" menyesatkan (invoice 8 dari 6 terkirim tetap bisa diposting; Odoo pun tidak memblokir) | ⬜ |
| U26 | P2 | Create Invoices massal tanpa umpan balik (tanpa notifikasi atau tautan; Odoo membuka daftar invoice yang dibuat) | ⬜ |
| U27 | P2 | Picking retur berstatus Draft, field kuantitas retur tanpa label; halaman produk tanpa info stok (tidak ada Update Quantity / On Hand); default lokasi form Adjustment memilih gudang uji lain, field lokasi tanpa label; klik di tengah baris daftar Deliveries mengenai link customer | ⬜ |

Cancel order yang sudah punya invoice terposting dan delivery selesai berperilaku sama dengan Odoo (backorder terbuka dibatalkan; delivery selesai, retur, dan invoice terposting tetap): PASS.

#### Subscriptions

| # | Tingkat | Temuan | Status |
| :-- | :-- | :-- | :-- |
| U28 | P1 | **Periode pertama tidak pernah ditagih.** Konfirmasi 20 Des (Next Invoice 20 Jan), Invoice Now menagih "periode 2027-01-20" dan memajukan ke 20 Feb; 20 Des – 19 Jan tidak ditagih. Odoo menagih periode pertama dari tanggal mulai | ⬜ |
| U29 | P1 | Dialog tetap terbuka setelah Invoice Now/Pause/Resume berhasil; menekan Proceed lagi menagih siklus berikutnya, jadi klik ganda membuat dua invoice | ⬜ |
| U30 | P2 | Kolom State menampilkan kode mentah (`IN_PROGRESS`); kontrak ditutup masih menampilkan MRR dan Next Invoice; Close Contract memilih alasan pertama otomatis; halaman Renew basi sampai di-reload; rekaman yang sama terbuka dua kali sebagai tab terpisah; teks plan ("Billed every 3 month") dan nama plan berbahasa Indonesia; tidak ada peringatan bila langganan berisi barang bergudang | ⬜ |

#### Customers (Orders › Customers)

| # | Tingkat | Temuan | Status |
| :-- | :-- | :-- | :-- |
| U31 | P1 | Field customer menampilkan ID mentah untuk customer yang belum termuat (akar sama dengan U1) | ⬜ |
| U32 | P1 | **Total Sales memakai total dengan PPN**, bertentangan dengan aturan proyek (omzet tanpa PPN) dan dengan Reporting: Mitra Aged Rp 8.495.500 di daftar vs Rp 8.050.000 tanpa PPN (`sales.repository.ts:563` vs `:715`) | ⬜ |
| U33 | P1 | Tidak ada jalan membuka rekaman customer: nama bukan link, baris berkursor tangan tetapi klik tidak melakukan apa-apa, tidak ada tombol New. Odoo membuka kanban/form partner dengan smart button Sales | ⬜ |
| U34 | P2 | Tombol Orders memakai filter `customerId` tersembunyi (tanpa indikator, tanpa cara menghapus; default "All" menampilkan 124 order, 61 batal, bertentangan dengan "63 confirmed" di daftar); Last Order menghitung order batal; dialog "Discard changes?" palsu pada quotation yang dibuka dari customer; tanggal berbahasa Indonesia; placeholder pencarian terpotong; memuat semua order tiap customer hanya untuk menghitung | ⬜ |

#### Price Lists

Menu Sales › Price Lists membuka `/retail/price-lists`: daftar milik Retail/POS ("Applied automatically by Point of Sale"). Quotation tetap memakainya lewat field Pricelist.

| # | Tingkat | Temuan | Status |
| :-- | :-- | :-- | :-- |
| U35 | P1 | **Price list nonaktif dan kedaluwarsa bisa dipilih dan dipakai.** Dropdown menampilkan 242 daftar padahal hanya 4 aktif; memilih daftar Inactive pada qty 10 menurunkan harga 10.000 → 8.000 dan draft SO/2026/005487 tersimpan Rp 8.000. `computeOrderLines` mengabaikan daftar nonaktif, tetapi penyimpanan memakai harga klien tanpa memeriksa ulang (`sales.service.ts:1093-1108`) | ⬜ |
| U36 | P1 | Satu produk hanya boleh satu baris, jadi price list "bulk" hanya bisa punya satu tier. API menolak qty 5 dan qty 10 untuk produk yang sama (`retail.service.ts:161-163`). Odoo mendukung banyak aturan min qty | ⬜ |
| U37 | P1 | Nama price list duplikat menghasilkan **HTTP 500**: `return tx.priceList.create(...)` di dalam `try` tanpa `await`, sehingga `catch` untuk `P2002` tidak jalan (`retail.service.ts:147-150`) | ⬜ |
| U38 | P2 | Form hanya menampilkan 100 produk pertama; kolom Rule terpotong ("Fixed p..."); "Applies to register" (istilah POS); dropdown Pricelist di quotation tanpa filter aktif/tanggal; tab "New quotation" yang dibuka ulang mempertahankan Pricelist draf lama | ⬜ |
| U39 | P2 → ✅ | Daftar tanpa pencarian, filter, atau pagination (242 baris sekaligus) | ✅ lihat §8.4 |

PASS: harga mengikuti daftar (qty 1 → 100.000, qty 5 → 80.000); periode aktif yang bentrok dengan scope dan prioritas sama ditolak dengan pesan jelas; validasi API (diskon 150%, harga negatif, tanggal akhir < awal, 3 desimal, nama kosong) menjawab 400.

#### Discount & Loyalty

| # | Tingkat | Temuan | Status |
| :-- | :-- | :-- | :-- |
| U40 | P1 | **Tidak berefek pada Sales Order.** Program hanya dipakai POS; tidak ada Promo Code/Reward di form atau API order Sales. Odoo `sale_loyalty` menerapkannya | ✅ Promo code dan promosi PROMOTION/COUPON (persen/nominal) diterapkan eksplisit lewat tombol Promotions (`POST /sales/orders/:id/promo-code`, `/rewards`, `GET eligible-programs`, `DELETE /rewards/:lineId`); reward menjadi baris order negatif terpisah per kelompok pajak (`SalesOrderLine.lineType=REWARD`, `loyaltyProgramId`), dihitung ulang tiap baris berubah dan dicek lagi (batas pakai, tanggal, minimal belanja) saat konfirmasi. Deviasi dari Odoo: tidak ada auto-apply; LOYALTY_CARD/EWALLET/POINTS tetap khusus POS. Test: `sales-promo-rewards.e2e.mjs` |
| U41 | P1 | Galat disembunyikan: program diskon 150% ditolak 400 oleh API, tetapi dialog tetap terbuka tanpa pesan (hanya `console.error`, `DiscountLoyaltyListView.vue`) | ⬜ |
| U42 | P1 | Kode promo tidak dicek unik di jalur Sales (`UIDUP1` dua kali, `uidup1`, dan nama sama semuanya 201); COUPON tanpa kode, kode berisi spasi atau `/` juga lolos. Jalur POS memeriksanya (`pos-loyalty-admin.service.ts:58`) dan Odoo mewajibkannya | ⬜ |
| U43 | P2 | Program tidak bisa diedit, diaktif/nonaktifkan, atau dihapus dari UI (API hapus ada, tak dipakai); dialog pembuatan hanya 5 field (tanpa tanggal berlaku, batas pemakaian per program/customer padahal skema punya) dan aturan proyek meminta form halaman penuh; program baru langsung Active tanpa pilihan | ⬜ |
| U44 | P2 → ✅ | Teks Indonesia di UI Inggris ("Diskon", "Potongan Rp", "Poin Loyalitas", "Min. Belanja"); Kanban dan List memuat semua 384 program tanpa pagination | ✅ lihat §8.4 |

#### Reporting

Angka cocok dengan database (PASS): Sales Rp 97.362.242 dari 1.189 order = jumlah total dikurangi PPN, rincian bulanan cocok; Products Rp 90.604.742 = jumlah baris order; Customers (Mitra Aged Rp 8.050.000, PT Pelanggan Audit Rp 6.202.000) tanpa PPN. Selisih Rp 6,76 juta antara Sales dan Products berasal dari 12 order terkonfirmasi data uji yang punya total di header tetapi tanpa baris, bukan bug aplikasi.

| # | Tingkat | Temuan | Status |
| :-- | :-- | :-- | :-- |
| U45 | P1 | Tanpa filter periode (API menerima `startDate`/`endDate`, halaman tak pernah mengirim) | ✅ |
| U46 | P1 | Laporan Salespersons "Unassigned 100%" (0 dari 1.961 order punya salesperson) | ↩ bukan bug penyimpanan; default form diperbaiki (U12) |
| U47 | P1 | Chart Customers/Products tidak terbaca: 520 (478) entri sekaligus, bar menumpuk dan label menimpa | ✅ |
| U48 | P1 | Tabel "Detailed data breakdown" salah ("2 records" berisi 5 order terbaru berstatus campur, total dengan PPN, tombol Table menampilkan tabel yang sama) | ✅ |
| U49 | P1 | Tanpa drill-down (baris berkursor tangan tetapi klik tak berbuat apa-apa) | ✅ kecuali produk (⬜: API order belum punya filter produk) |
| U50 | P2 | Konversi (72%) dan pembatalan (15%) memakai penyebut berbeda | ✅ keduanya dari semua dokumen: konversi 61%, pembatalan 15% |
| U51 | P2 | Pindah antartab laporan menumpuk breadcrumb dan mengganti judul tab | ✅ sub-tab dihapus (menu Reporting sudah memuat keempat laporan) |
| U52 | P2 | Tabel 520 baris tanpa pagination; customer tanpa order terkonfirmasi dihitung "520 items plotted" padahal hanya 298 berpendapatan | ✅ |
| U53 | P2 | Format: "20 Des 2026", "-(-)", periode "2026-11", tick sumbu tidak bulat | ✅ |
| U54 | P2 | Tanpa ekspor CSV/Excel; tanpa filter status (hanya order terkonfirmasi dihitung) | ⬜ (measure dan sort sudah ada, lihat §8.4) |

### 8.4 Perubahan kode pada putaran ini

Hanya dikerjakan atas perintah eksplisit pengguna: ① Reporting, ② visual dan UX chart/toolbar/filter, ③ penyelarasan tiga daftar dengan Products.

**Reporting (`SalesReportsView.vue`, `GET /sales/dashboard`)**
- Filter periode From/To memakai `AppDatePicker` (kalender Vuetify yang terbuka dari klik di mana saja pada input); berlaku untuk KPI, chart, dan tabel. API `GET /sales/dashboard` kini menerima `startDate`/`endDate` (`QuerySalesDashboardDto`) dan menolak rentang terbalik atau tanggal tidak valid dengan 400. November 2026: 326 order dan Rp 39.237.270, sama dengan database dan laporan breakdown.
- Drill-down: baris customer, salesperson, atau periode (dan klik bar) membuka `/sales/orders` yang sudah terfilter Confirmed, ditambah `customerId`, `salespersonId`, atau tanggal; daftar order membaca `status`, `customerId`, `salespersonId`, `startDate`, `endDate` dari route dan memuat ulang saat berganti.
- **Satu tampilan per waktu** seperti Odoo: Bar, Line, Donut, atau Table. Pagination (10/20/50) hanya di Table. Sub-tab Sales analysis/Salespersons/Products/Customers dihapus (judul halaman mengikuti laporan yang dibuka dari menu Reporting).
- **Kontrol chart** (komponen baru `ChartControls.vue`): **Measures** (Sales: revenue, confirmed orders, open quotations; Salespersons: total revenue, confirmed orders, avg deal size; Products: total sales, units sold, orders count; Customers: total spent, confirmed orders, quotations), urutan terbesar/terkecil dulu (default terbesar, tombol aktif berwarna), dan **Show** All/5/10/20/50/100 (default 10). Pilihan Compare selalu tampil lengkap. Plot Bar/Line bisa digeser ke samping dengan sumbu nilai tetap di kiri; Donut menampilkan N irisan plus "Others (n)" untuk ukuran yang bisa dijumlahkan. Measure rata-rata (avg deal size) tidak menampilkan share dan total.
- Compare yang dipilih banyak tetap satu baris (2 chip pertama + "+N") sehingga toolbar tidak membengkak. Label Compare/Period diperbesar sesuai tinggi input. Sumbu memakai angka bulat; periode "Nov 2026"; tanggal "20 Dec 2026".
- `SalesOrderFormView.vue`: dokumen baru mengisi salesperson dengan pengguna pembuat (U12).

**Komponen bersama**
- `ViewSwitcher.vue` dan `FilterToolbar.vue`: tombol aktif kini memenuhi seluruh grup berborder (sebelumnya ada celah beberapa piksel di bawah warna aktif).
- **Token border kontrol `--erp-border-control`** (navy 38%, 1 px; sama dengan garis input Vuetify). Dipakai oleh grup filter, View Switcher, tombol outlined global (sebelumnya 1,5 px biru pucat), tombol aksi dan tahapan Record Header, smart button, tombol dan kotak tulis chatter, dialog aktivitas, `wp-btn--secondary`, dan kontrol chart. Kontainer (kartu, tabel, pemisah) tetap pucat 1 px; garis atas/bawah Record Header dan satu kartu Workspace Home yang 1,5 px menjadi 1 px.
- Kelas bersama baru di `workspace-pages.css`: `wp-list-page` (padding daftar), `wp-card-grid` dan `wp-record*` (tampilan Cards). Composable baru `useClientPage` (paginasi atas daftar yang sudah termuat penuh).

**Product Variants, Price Lists, Discount & Loyalty** diselaraskan dengan daftar Products: tombol "New …" di header halaman; filter cepat di kiri (Variants: All/Archived; Price Lists: All/Active/Inactive + pilihan "Applies to"; Discount & Loyalty: All/Promotions/Discount codes/Loyalty cards/eWallet & gift + pilihan status); search dan View Switcher di kanan; paginasi 10/20/50 (default 20) pada List **dan** Cards; Price Lists kini punya List/Cards; "Kanban" diganti "Cards" di Variants dan Discount & Loyalty; status memakai `ErpStatusChip`; teks Indonesia di Discount & Loyalty menjadi English (U44). Paginasi dilakukan di klien karena API ketiganya mengembalikan semua baris; untuk puluhan ribu baris dibutuhkan paginasi server.

### 8.5 Verifikasi

- `vue-tsc --noEmit` bersih setelah setiap perubahan; `tsc --noEmit` API bersih; build API (`nest build`) berhasil dan `dist` memuat `QuerySalesDashboardDto`.
- `sales.e2e.mjs`: **19 dari 19 lulus** terhadap API uji yang dibangun ulang. Probe `GET /sales/dashboard`: semua waktu 1.189 order / Rp 97.362.242; November 326 / Rp 39.237.270; `startDate` > `endDate` → 400; `startDate=abc` → 400.
- Browser (Chrome terlihat): laporan Sales, Products, Customers (Bar, Line, Donut, Table; urutan terkecil dulu menghasilkan Rp 1.000, 2.000, …; Show 10 menampilkan 10 dari 478; 5 pilihan Compare menjadi 2 chip + "+3" setinggi 40 px; memilih tanggal di kalender memfilter 520 → 232 customer); tiga daftar yang diselaraskan (20 baris per halaman; total 384, 243, 78; filter "Active" Price Lists menyisakan 5, "Discount codes" 335; Cards 20 kartu per halaman); halaman Products dan form order untuk memeriksa border. Detektor `avoid-ai-design` 0 temuan pada `SalesReportsView.vue`.
- Pengukuran border: semua kontrol 1 px, warna navy 38%; tinggi kontrol chart 38 px (sama dengan grup filter).
- **Tidak terverifikasi:** laporan Salespersons dicek lewat data salesperson di database, bukan lewat layar laporannya; sekali muncul galat konsol "Maximum recursive updates exceeded in component WorkspaceTabs" tepat setelah `localStorage` dibersihkan di tengah sesi dan tidak muncul lagi pada percobaan berulang (tidak dikaitkan dengan perubahan di atas).

### 8.6 Data uji yang tertinggal di `nusa_erp_test`

Produk `UI-LONG-140956` dan `UI-DLV-143758`; penyesuaian ADJ/2026/000268; SO/2026/005482–005489 (sebagian terkonfirmasi atau dibatalkan, beserta delivery, backorder, retur, dan invoice terkait: DP/2026/002806, INV/2026/002807, INV/2026/002808, satu credit note draft, satu draft invoice Rp 250.000 untuk langganan); PO/2026/003529 beserta receipt IN/2026/005512–005513, BILL/2026/001162, dan PAY/OUT/2026/000251; price list `UI-PL-Test`; program `UI-Promo-150`. Database dev `nusa_erp` tidak disentuh.

### 8.7 Urutan perbaikan yang disarankan (belum diperintahkan)

1. **U1** (pemilih partner mencari ke server) dan **U31**: menutup P0 dan kegagalan "ID mentah"; satu akar.
2. **U28, U29** (langganan menagih periode pertama, dialog menahan klik ganda), **U35, U37** (price list nonaktif terpakai, 500 pada nama duplikat), **U2** (kuantitas 0.0001), **U13** (WhatsApp), **U17** (baris kosong tersimpan).
3. **U9** (margin sebelum diskon), **U32** (Total Sales dengan PPN), **U23, U24** (Delivered/Invoiced per baris dan retur-setelah-invoice), **U3, U4** (Bill Matching dan credit note DP).
4. **U40, U42, U41** (loyalty di Sales Order, keunikan kode, galat tersembunyi), **U33** (membuka rekaman customer), **U14, U15**.
5. P2 sisanya, lalu uji ulang bagian yang belum tercakup (ponsel 390 px, pengguna non-admin, Configuration).

---

## 9. Putaran kelima: grup Configuration (Sales)

Menu Sales › Configuration: Sales Teams, Tags, Quotation Templates, Payment Terms, Subscription Plans, Close Reasons. Diuji di browser (admin, desktop) dan dengan probe API ke `nusa_erp_test`; pembanding Odoo 19 `sale`, `sales_team`, `account`. Tidak ada surel nyata dan tidak ada perubahan kode untuk temuan di bawah (menunggu perintah).

### 9.1 Temuan

| # | Tingkat | Temuan | Status |
| :-- | :-- | :-- | :-- |
| C1 | P1 | **Galat 500 untuk input panjang atau besar** (Prisma menolak nilai, tidak ada validasi DTO): nama Sales Team 300 karakter, target tagihan `99999999999999999`, nama Tag 300 karakter, warna Tag yang panjang (`#fff;background:url(x)`), validity Quotation Template `99999999999` hari. Pesan yang benar seharusnya 400 | ⬜ |
| C2 | P1 | **Quotation Template menyimpan baris kosong:** produk tanpa produk dan section tanpa judul tersimpan, bahkan terhitung "2 lines"; saat template dipakai di quotation baru, kedua baris kosong itu ikut disalin. Satuan baris default "Hour" (akar sama dengan U17) | ⬜ |
| C3 | P1 | **Payment Term tanpa validasi jumlah:** syarat dengan dua baris persen 100% + 50% (=150%), satu baris 40% tanpa Balance, dan Balance yang bukan baris terakhir diterima. Odoo menolak kecuali jumlah persen tepat 100% (`account_payment_term._check_lines`). Nusa hanya memakai tanggal jatuh tempo baris terakhir saat membuat invoice, sehingga jadwal angsuran bisa tidak masuk akal | ⬜ |
| C4 | P1 | **Galat server disembunyikan di dialog:** membuat Subscription Plan atau Close Reason dengan nama yang sudah ada (API 409) membiarkan dialog terbuka tanpa pesan apa pun. Pola sama dengan U41 (Discount & Loyalty) | ⬜ |
| C5 | P2 | Warna Tag tidak divalidasi: `colorHex: "red"` tersimpan dan daftar menampilkan teks "red" sebagai kode warna | ⬜ |
| C6 | P2 | Target tagihan dan urutan Sales Team boleh negatif (daftar menampilkan "Rp -5"); target default 100.000.000 terisi otomatis dan kolomnya tanpa pemisah ribuan | ⬜ |
| C7 | P2 | Subscription Plan: 99.999 tahun diterima (tanpa batas atas); nama dengan huruf besar-kecil berbeda lolos sebagai duplikat (juga di Sales Team, Tag) | ⬜ |
| C8 | P2 | Daftar **Sales Teams** memuat 134 baris sekaligus tanpa paginasi dan tanpa filter Archived; mengklik tim langsung membuka form edit "Edit: nama" (tanpa tampilan baca); judul halaman "Edit: …" mengikuti kolom nama yang sedang diketik | ⬜ |
| C9 | P2 | Pemilih produk di Quotation Template hanya memuat ±100 produk pertama dan tidak mencari ke server (produk `UI-LONG-…` tidak bisa dipilih). Akar sama dengan U1 dan U16 | ⬜ |
| C10 | P2 | Template baru terisi otomatis dengan Terms & Conditions berbahasa Inggris yang tertanam di kode ("Payment is due within 30 days…"), padahal tidak diminta pengguna | ⬜ |
| C11 | P2 | Form Tag, Subscription Plan, dan Close Reason berupa dialog, bukan halaman penuh seperti aturan proyek (Odoo: baris yang dapat diedit di daftar atau form) | ⬜ |
| C12 | P2 | Data bawaan berbahasa Indonesia di UI Inggris: plan "Bulanan (1 Bulan)", "Triwulanan", "Tahunan"; close reason "Terlalu mahal / Penghematan anggaran", "Fitur kurang lengkap", "Pindah ke kompetitor", dan seterusnya; tag "Demo - Korporat/Pemerintah/Prioritas" | ⬜ |
| C13 | P2 | Menu Configuration tidak memuat **Activities** (Activity Types dan Activity Plans) yang ada di Odoo Sales › Configuration; halamannya ada (`/sales/activity-types`, dan di menu CRM) tetapi tidak terhubung ke menu Sales. Tidak ada halaman Settings Sales | ⬜ |
| C14 | P2 | Field yang tidak ada dibanding Odoo: Sales Team (email alias, company, warna), Quotation Template (konfirmasi online, plan berulang), Tag (tanpa jumlah pemakaian) | ⬜ |

### 9.2 Yang lulus (PASS)

- Menu dan konteks: dari menu Sales › Configuration, halaman Payment Terms (milik Invoicing) tetap di app Sales; Sales Teams membuka rute CRM tetapi topbar tetap Sales.
- Duplikat nama persis ditolak 409 dengan pesan jelas di Team, Tag, Template, Plan, Payment Term, dan Close Reason; nama kosong atau hanya spasi ditolak 400; spasi pinggir dipangkas.
- Team: anggota harus pengguna aktif company; hapus lewat konfirmasi dan berhasil; edit dengan nama duplikat menampilkan pesan.
- Payment Term: hari 0 sampai 3650, wajib punya minimal satu baris.
- Plan: nilai interval minimal 1, satuan hanya WEEK/MONTH/YEAR, batas auto-close tidak negatif; menghapus plan yang dipakai 2 langganan ditolak dengan saran mengarsipkan.
- Quotation Template: dipilih di form quotation baru dan baris disalin; kuantitas negatif dan produk yang bukan milik company ditolak.
- RBAC: akun `staff@nusa.erp` dapat membaca tetapi semua penulisan (Tag, Team, Plan, Payment Term, Close Reason, Template) dijawab 403 dengan pesan izin yang jelas.
- Judul tab dan browser mengikuti halaman ("Sales Teams", "Edit UI-Cfg-Seq", "Quotation Templates").

### 9.3 Belum diuji

Tampilan menu Configuration untuk akun non-admin di UI (hanya API yang diuji), edit/arsip lewat UI untuk Tag, Plan, dan Close Reason (hanya buat dan hapus diuji), tampilan ponsel, dan penggunaan Close Reason di dialog Close Contract (preselect sudah tercatat di §8, U30).

### 9.4 Catatan jujur

- Saat probe, saya menghapus tag bawaan **Demo** di `nusa_erp_test` untuk melihat apakah tag yang dipakai bisa dihapus (bisa, tanpa peringatan). Tag itu saya buat ulang dengan nama dan warna yang sama (`#8FAF9D`) tetapi dengan id baru; relasi lama ke lead atau order, bila ada, hilang. Database dev `nusa_erp` tidak disentuh.
- Perbaikan pada pekerjaan saya sendiri di sesi ini: judul tab form edit pada `useRecordTitle` semula ikut berubah saat nama diketik; sekarang judul tetap nama yang dimuat. `vue-tsc` bersih.

### 9.5 Data uji yang tertinggal di `nusa_erp_test`

Team `UI-Cfg-Seq`, `ui-cfg-team`, `UI-Cfg-Huge` (tidak terbuat), tag `UI-Tag-1`, `ui-tag-1`, `UI-Tag-BadColor`, `UI-Tag-NoColor`, `UI-Tag-BadHex`, `UI-Tag-Hex`, `UI-Tag-Form`, `<script>alert(1)</script>`, template `UI-Tpl-Basic` dan `UI-Tpl-NoLines`, payment term `UI-PT-150`, `UI-PT-NoBal`, `UI-PT-BNL`, `UI-PT-OK`, plan `UI-Plan-H`, `UI-Plan-OK`, `bulanan (1 bulan)`, close reason `UI-Reason-1`, `UI-Reason-2`.


---

## 10. Putaran keenam: perbaikan semua temuan P1 (§8 dan §9)

Perbaikan dikerjakan atas perintah, per kelompok (Configuration UI, Configuration API, Sales API, Purchase/Invoicing, Sales web, lalu U40). Status per baris di §8 dan §9 di atas ditulis sebelum perbaikan; tabel ini adalah status terkini.

### 10.1 Status temuan P1

| Temuan | Status | Ringkasan perbaikan |
| :-- | :-- | :-- |
| U1, U31 | ✅ | `ContactSelect.vue` (cari ke server, nama tampil, tanpa ID mentah) dipakai di Sales, CRM, Convert Lead, form RFQ, harga vendor, dialog alternative RFQ, dan filter vendor |
| U2 | ✅ | Kuantitas tidak lagi menjadi `0.0001`; field kosong ditandai tidak valid dan kembali ke nilai terakhir saat blur |
| U3 | ✅ | Batas kuantitas diterima hanya berlaku untuk kebijakan RECEIVED |
| U4 | ✅ | Credit note sebagian menangani potongan DP; flag opsional `reverseDownPayment` ("Give back") |
| U5 | ✅ | Halaman PO tidak basi lagi setelah kembali lewat breadcrumb |
| U6 | ◐ | `assignWaiting` dioptimalkan (1,5–2,1 dtk → ±0,4 dtk pada kasus terkendali); angka 14,9 dtk tidak bisa direproduksi |
| U7 | ✅ | `POST /purchase/orders/:id/send-email` dan dialog "Send RFQ by email" (diuji dengan SMTP sink) |
| U9 | ✅ | Margin dihitung setelah diskon di API dan pratinjau web |
| U10 | ✅ | Baris order terbaca di 1280–1440 px; kolom Cost dan Margin disembunyikan secara default |
| U11 | ✅ | PDF membungkus nama panjang, mencetak section/note dan payment terms |
| U13 | ✅ | Dialog WhatsApp memakai `messageText` dan `whatsappUrl` |
| U14 | ✅ | Duplicate dan Delete pada quotation/order draft atau batal tanpa tautan |
| U15 | ✅ | Email tercatat di chatter |
| U16 | ✅ | Kata pencarian produk dibatasi 100 karakter tanpa galat |
| U17 | ✅ | Tidak ada baris kosong otomatis; baris tanpa produk ditolak 400 (kecuali baris reward buatan server) |
| U23 | ✅ | Kolom Delivered/Invoiced/Returned per baris dan status pengiriman |
| U24 | ✅ | Kelebihan tagihan dan retur mengembalikan order ke To Invoice; Create Invoice membuat credit note |
| U28, U29 | ✅ | Periode pertama ditagih di tanggal mulai; Invoice Now/Pause/Resume/Close idempoten dan dialog tertutup |
| U32 | ✅ | Total Sales di daftar Customers tanpa PPN |
| U33 | ✅ | Daftar Customers membuka rekaman kontak di tab Sales dan punya tombol New customer |
| U35 | ✅ | Price list nonaktif/kedaluwarsa ditolak 400; `GET /sales/price-lists?date=` untuk dropdown |
| U36 | ✅ | Tier `minQuantity` per produk (skema, resolver, form) |
| U37 | ✅ | Nama price list duplikat menghasilkan 409 |
| U40 | ✅ | Reward program Discount & Loyalty sebagai baris order negatif (`REWARD`); diterapkan eksplisit lewat kode promo atau promosi tanpa kode, dihitung ulang setiap baris berubah, mengalir ke invoice dan PDF. LOYALTY_CARD tetap hanya untuk POS. Tidak ada auto-apply (sengaja berbeda dari Odoo) |
| U41 | ✅ | Galat server tampil di dialog |
| U42 | ✅ | Kode promo dinormalisasi dan dicek unik di jalur Sales dan POS (`common/loyalty-promo-code.ts`) |
| U43 | ✅ | Program Discount & Loyalty menjadi halaman penuh `/sales/loyalty-programs/new` dan `/:id` (RecordHeader, Save/Discard, Delete di More dengan konfirmasi, leave guard, galat server inline, filter Active/Archived/All, kolom Actions dan dialog 5 field dihapus); field baru: tanggal berlaku, batas total dan per customer, toggle Active. API `GET` dan `PATCH /sales/loyalty-programs/:id` dengan validasi seperti create (kode unik tanpa peduli huruf, kecuali dirinya); program kartu/eWallet/poin tetap hanya untuk POS (dibaca saja di Sales, ditolak 400 saat diubah). Hapus program yang dipakai order tetap ditolak dengan alasannya. Suite `sales-config-p2` |
| C1 | ✅ | Validasi DTO dan guard layanan (panjang, rentang, hex) |
| C2 | ✅ | Baris template tanpa produk ditolak |
| C3 | ✅ | Aturan persen Payment Term seperti Odoo (`core/payment-terms/payment-term-rules.ts`) |
| C4 | ✅ | Galat 409 tampil pada halaman Plan dan Close Reason |
| C5, C6, C10 | ✅ | Hex warna Tag divalidasi; target dan urutan tidak boleh negatif; teks default Terms dan target 100 juta dihapus |
| C7 | ✅ | Nama Sales Team, Tag, Subscription Plan, Close Reason, Quotation Template, dan Payment Term unik tanpa peduli huruf besar-kecil atau spasi tepi: cek `mode: 'insensitive'` di dalam transaksi tulis di bawah `pg_advisory_xact_lock` (`common/unique-name.ts`), pengecualian diri sendiri saat update, 409 dengan pesan lama. `%` dan `_` pada nama diperlakukan harfiah (juga untuk kode promo dan price list yang sudah case-insensitive). Tanpa perubahan skema |
| C9 | ✅ | Pemilih produk di form Quotation Template memakai komponen baru `components/common/ProductSelect.vue` (pencarian ke server dengan debounce, batas 100 karakter, produk terpilih dibaca lewat id atau label baris tersimpan, id tidak pernah tampil); efek pemilihan (deskripsi, harga jual, satuan) tetap. Komponen order lines (`useProductSearch`) tidak diubah |
| C11 | ✅ | Tag, Subscription Plan, dan Close Reason menjadi halaman penuh; semua daftar Configuration tanpa kolom Actions, baris/nama membuka rekaman |

Permintaan tambahan pada putaran ini: border kartu form kini abu pucat dengan bayangan (`workspace-pages.css`), border jelas hanya pada input, tombol, dan filter; nomor baris di samping Sequence pada form Activity Plan dihapus; judul browser mengikuti halaman ("Sales Orders", nomor dokumen pada form rekaman) dengan nama aplikasi Noesa Craft.

### 10.2 Bukti

- Suite baru: `config-validation` (10), `sales-p1-fixes` (11), `purchase-p1-fixes` (9), `sales-promo-rewards` (20), plus kasus 04c di `umkm`.
- Regresi penuh e2e (±100 suite) ke `nusa_erp_test`: semua lulus kecuali yang dijelaskan di 10.4. `vue-tsc --noEmit` dan `tsc --noEmit -p tsconfig.build.json` bersih.
- Tampilan diperiksa di Chrome (1426 px dan sebagian 1280/820/390 px) oleh agen masing-masing dan sebagian oleh saya (Purchase: pemilih vendor).

### 10.3 Masih terbuka

- **U6** sebagian (lihat atas dan §10.5): diprofil ulang tanpa menemukan N+1 atau scan; 14,9 dtk tetap tidak bisa direproduksi.
- **U40:** reward belum tersedia pada order langganan (keputusan, lihat §10.5); reward order terkonfirmasi dibekukan; voucher berkode baru tampil di "eligible programs" setelah diterapkan lewat kode. (Duplicate dan ekspor e-Faktur sudah ditangani di §10.5.)
- ~~Form edit order terkonfirmasi tanpa kolom Delivered/Invoiced; deskripsi baris terisi "[SKU] Nama"; breadcrumb akar "Document"~~ ✅ ditangani di §10.6.
- P2 lain di §8/§9 yang tidak disebut di 10.1.

### 10.4 Temuan baru dan catatan pengujian

- **Tanggal default memakai tanggal UTC** (`toISOString().slice(0, 10)`) di ±15 form: antara 00.00 dan 07.00 WIB tanggal default menjadi kemarin. ✅ Diperbaiki: semua tanggal default (hari ini, +N hari, awal/akhir bulan) kini memakai zona waktu perangkat pengguna lewat `todayIso`, `addDaysIso`, `monthStartIso`, `monthEndIso`, `yearStartIso` di `apps/web/src/lib/date.ts`, seperti Odoo yang mengikuti zona waktu pengguna. Diperiksa di Chrome (form RFQ, Quotation, Invoice menampilkan 21 Des dengan UTC masih 20 Des; +14/+30 hari benar) dan helper diuji pada zona Asia/Jakarta, America/Los_Angeles, dan Pacific/Auckland.
- Kegagalan tersisa pada regresi bukan regresi kode: `purchase-audit-fixes` (tes memakai tanggal UTC, gagal setelah 17.00 UTC), `security-fixes-2` subtes O,P (lockout login, gagal karena API uji dijalankan dengan `LOGIN_RATE_LIMIT=10000`).
- Beberapa suite gagal karena sisa state di `nusa_erp_test`: gudang `WH` tertinggal `two_steps`, identitas pajak perusahaan HQ terisi, kontak sisa 5 Des di JKT01, dan satu run `cash-flow` yang terputus meninggalkan 3 entri jurnal tanpa baris (selisih Rp 1.000.000 pada tes akuntansi). Semuanya dibersihkan lewat API atau SQL pada `nusa_erp_test`; suite terkait lulus ulang. Tes U32 di `sales-p1-fixes` dibuat tidak bergantung pada status PKP perusahaan.
- **Skema:** `PriceListItem` (unique tier `minQuantity`), enum `REWARD` dan `SalesOrderLine.loyaltyProgramId` sudah didorong ke `nusa_erp_test` dan ke database dev `nusa_erp` (server PostgreSQL port 5433, 21 Des 2026; `migrate diff` sesudahnya kosong, 47 order dan 89 baris order utuh). `prisma db push` meminta `--accept-data-loss` hanya karena peringatan unique index baru; tabel price list item di database itu kosong dan constraint lama lebih ketat, sehingga duplikat mustahil.

### 10.5 Celah backend yang tersisa (putaran ketujuh)

Hanya sisi API, data bawaan, dan tes (`apps/api`); tampilan ditangani agen web. Setiap baris diverifikasi terhadap kode dan perilaku yang berjalan sebelum diubah. Suite baru: `sales-backend-gaps` (10 sub-tes). Verifikasi: `tsc --noEmit -p tsconfig.build.json` bersih; suite `sales*`, `pos*`, `commercial`, `config-validation`, `invoicing*`, `efaktur`, `vat*`, `umkm`, `confirmed-order-edit`, `order-cancel-return-scrap`, `payment-credits`, dan suite unit lulus terhadap `nusa_erp_test`.

| Temuan | Status | Ringkasan |
| :-- | :-- | :-- |
| U40 Duplicate | ✅ | `POST /sales/orders/:id/duplicate` menghitung ulang reward lewat program (`SalesRewardsService.carryOver`), bukan menyalin angka: salinan hanya memuat reward yang masih boleh dipakai (aktif, tanggal, minimal belanja, batas pemakaian, bukan langganan). Respons: order detail ditambah `skippedRewards: string[]` (nama program yang dilewati; `[]` bila tidak ada) |
| U40 order langganan | ➖ | Tetap ditolak 400 ("Promotions cannot be applied to a subscription order"). Bukan perubahan kecil: harus diputuskan apakah diskon berlaku tiap periode atau periode pertama saja (Odoo `sale_subscription` tidak mengaitkan loyalty), cara menghitung batas pemakaian untuk N periode, dan perilaku renew; menyentuh mesin tagihan berulang dan MRR. Tagihan berulang saat ini hanya menagih baris produk |
| U40 e-Faktur | ✅ | Coretax menyatakan diskon per baris barang (`TotalDiscount`), jadi baris diskon invoice (reward) dibagi ke baris barang berkode pajak sama menurut proporsi nilai tanpa pajak; sisa pembulatan masuk baris terakhir. DPP nilai lain dan PPN dikurangi dengan porsi dari snapshot baris reward (tidak dihitung ulang), sehingga jumlah file sama dengan buku besar. Ditolak (pesan yang bisa ditindaklanjuti) hanya bila tidak ada baris barang berpajak sama atau diskon melebihi barangnya (invoice parsial) |
| Guard tipe program | ✅ | `POST /sales/loyalty-programs` menolak LOYALTY_CARD, EWALLET, dan reward POINTS dengan 400 ("...managed in the Point of Sale"), sama dengan PATCH |
| Tanggal program POS vs Sales | ✅ | Satu aturan (`common/loyalty-program-days.ts`): tanggal program adalah hari kalender di waktu perusahaan (Jakarta), kedua ujung termasuk. Disimpan sebagai UTC midnight hari itu; instan dari klien (tengah malam lokal, akhir hari) dikurangi ke hari Jakarta-nya; baris lama (tengah malam lokal, jam penutupan) terbaca sebagai hari yang sama. API Sales dan POS admin mengembalikan `startDate`/`endDate` ber-tanggal-bagian-hari yang benar. Berlaku/kedaluwarsa dihitung per hari Jakarta di Sales (`problemOf`), POS (daftar program, `validate-coupon`). Tes batas: 23.59 dan 00.00 Jakarta di kedua ujung |
| U20 PDF | ✅ (sudah) | Section/note, payment terms, dan nama baris panjang sudah benar (U11); "Petugas" memakai salesperson order, pembuat hanya bila kosong. Diverifikasi dengan membaca teks PDF di tes |
| U21 (API) | ✅ | `GET /sales/quotations/status-counts` dan `GET /sales/orders/status-counts` menghitung per status untuk seluruh himpunan terfilter (semua halaman) dengan filter daftar yang sama (`customerId`, `opportunityId`, `fromOpportunity`, `salespersonId`, `teamId`, `invoiceStatus`, `search`, `startDate`, `endDate`); filter `status` diabaikan agar tiap kolom Kanban punya hitungan. Klien bertipe: `salesApiService.getQuotationStatusCounts/getOrderStatusCounts` |
| C12 | ✅ | Default bawaan kini English ("Monthly (1 Month)", "Quarterly (3 Months)", "Yearly (12 Months)"; "Too expensive / Budget savings", "Missing features", "Moved to a competitor", "Business closed / Stopped operating", "No longer needed") di `common/subscription-defaults.ts`. `BootstrapService` mengganti nama baris lama secara idempoten hanya bila nama dan nilai bawaannya (periode, batas auto-close, urutan) masih sama dan nama baru belum dipakai di perusahaan itu; baris yang diedit tidak disentuh. Di `nusa_erp_test`: 16 baris diganti. Payment terms dan activity types sudah berbahasa Inggris; tag "Demo - ..." hanya berasal dari skrip tes `_seed-crm-demo.mjs`, bukan data bawaan |
| U6 | ◐ | Diprofil dengan log query Prisma di `nusa_erp_test` (1.762 order, 10,7 ribu pergerakan, 11 ribu operasi): validasi receipt satu baris 370–680 ms, 95–97 query dengan jumlah tetap (bukan N+1), waktu DB 50–240 ms, query terlama 75 ms pada eksekusi pertama (waktu perencanaan dingin; 2 ms sesudahnya) dan memakai indeks (`EXPLAIN`). Tidak ada kode diubah; 14,9 dtk kemungkinan berasal dari beban bersamaan (kunci produk, suite paralel) dan tidak bisa direproduksi |
| U27 | ⬜ | Picking retur berstatus Draft: tidak diubah (modul Inventory, di luar lingkup putaran ini) |
| C14 | ➖ | Field Odoo yang tidak ada (email alias Sales Team, warna tim, konfirmasi online dan plan berulang pada Quotation Template, jumlah pemakaian Tag) membutuhkan perubahan skema; tidak dikerjakan pada putaran ini |

### 10.6 Celah tampilan (web) yang tersisa (putaran ketujuh, sisi web)

Hanya `apps/web/src` (plus satu entri menu di `sales.manifest.ts`). Status per baris diverifikasi di aplikasi yang berjalan (API `.dist-ux` dibangun ulang dari sumber terbaru ke `nusa_erp_test`, Chrome 1426 px dan 390 px) sebelum diubah; "kode saja" berarti belum bisa dicoba di browser.

| Temuan | Status | Ringkasan |
| :-- | :-- | :-- |
| Form edit order terkonfirmasi | ✅ | Kolom Delivered dan Invoiced tampil (baca saja) di form edit; kolom Tax/Analytic/Unit sedikit dipersempit agar produk tetap terbaca tanpa scroll di 1426 px. Catatan Returned: tidak ada kolom sendiri di form (hanya di halaman detail) |
| Deskripsi baris | ✅ | Baris tersimpan menampilkan persis yang tersimpan; deskripsi yang sama dengan nama produk atau "[SKU] Nama" dianggap kosong (`features/sales/line-description.ts`), baris baru kosong (tampilan memakai nama produk), simpan tidak pernah menulis "[SKU] Nama" kecuali diketik pengguna |
| U22 judul tab/breadcrumb | ✅ | `titleFor` tidak lagi mengembalikan "Document"; tab rekaman yang dipulihkan dari sesi memakai label netral ("Order") sampai dikunjungi, judul sesungguhnya tidak disimpan di sessionStorage (rekaman); invoice draft berjudul "Draft customer invoice", tab produk memakai nama produk; judul tab Sales Team memakai nama polos. Diperiksa: URL langsung order, invoice draft, produk |
| U18 | ✅ | Tombol Analytic 40 px (sama dengan input) dan hanya baca bila order terkunci (teks biasa), catatan "before discount" membungkus di kolom Amount tanpa menimpa tombol hapus; pratinjau margin menampilkan "Calculating…" sampai biaya produk terbaca (tidak 100%) — kode saja untuk keadaan transisi |
| U19 | ✅ | "Send" (email) tombol utama pada draft, "Mark as sent" sekunder; "Set to quotation" hanya pada order Batal (sama dengan Odoo); label Print "Print order" vs "Print quotation" menurut dokumen; alasan Close Contract tidak terpilih sebelumnya (diperiksa di dialog); "Save draft" vs "Save changes" diperiksa di form draft dan order terkonfirmasi |
| U21 (web) | ✅/➖ | Badge hitungan status server di filter dan hitungan kolom Kanban (`KanbanBoard counts`, "N more on other pages"); Kanban Quotations tanpa kolom Cancelled (selalu kosong), Orders ditambah kolom Upselling; filter "My quotations/My orders"; seleksi baris dengan aksi massal: Quotations = Mark as sent, Cancel (satu alasan), Delete drafts; Orders = Cancel; hasil dan alasan penolakan per dokumen ditampilkan (`useBulkAction`); Confirm massal sengaja tidak ada (dialog batas kredit per dokumen). ➖ Group by status/customer/salesperson (DataTable belum mendukung pengelompokan), pivot, graph, calendar |
| U34 | ✅ | Tombol Orders di daftar Customers kini membuka daftar dengan facet terlihat "Customer: nama" yang bisa dihapus (juga Salesperson, Opportunity, Date dari laporan); daftar Orders default Confirmed (seperti Odoo) sehingga cocok dengan hitungan "N confirmed"; Quotations ikut memuat ulang saat filter berubah |
| U25, U26 | ✅ | Dasar tagihan di Create Invoice hanya menawarkan yang berlaku (tanpa Inventory: "Ordered quantity" saja, dengan teks bantuan; dengan Inventory: "As set on each product" dan "Delivered quantity of all goods"); hasil Create Invoices massal tetap tampil (jumlah dibuat, daftar gagal dengan alasan, tombol "Open invoice"/"View invoices" ke invoice draft). Diperiksa dengan 1 order |
| U8 sisa | ◐ | Dialog konfirmasi Sales, Post/Cancel invoice, Validate/Cancel/Delete operasi stok kini selalu menutup dan menampilkan pesan server di halaman (`useConfirmAction`); tombol "Blocked" PO membuka Bill Matching dengan tagihan terpilih (sudah ada). Kode saja: Post bill dan Validate delivery tidak dicoba di browser (menulis ke buku besar/stok) |
| U30 | ✅ | Daftar langganan memakai chip state yang terbaca (Draft, In progress, Paused, Closed); kontrak Closed tanpa MRR dan Next Invoice; dialog Close tanpa alasan terpilih (diperiksa di browser). Banner detail: kode saja |
| U38 | ◐ | Form price list memakai `ProductSelect` (cari ke server, tanpa batas 100 produk; diperiksa dengan Retail dipasang sementara, lalu dinonaktifkan lagi), kolom Rule tidak terpotong (170 px); "Applies to register" (kolom, filter, field) hanya bila Point of Sale terpasang; petunjuk pada dropdown Pricelist quotation. **Catatan:** menu Sales > Price Lists membuka layar Retail dan API menolak 403 bila Retail tidak terpasang (`ModuleActiveGuard`); itu keputusan arsitektur backend, belum diubah |
| C8 | ✅ | Daftar Sales Teams: pagination (157 tim, 20 per halaman) dan filter Archived berfungsi; klik tim membuka halaman dengan judul nama polos |
| C13 | ✅ | Configuration > Activities (Activity Types, Activity Plans) di menu Sales; topbar tetap Sales; `modules.e2e` dan `modules-dependency.unit` lulus. Activity Plans memakai layar dan API CRM (butuh CRM terpasang dan izin `crm.manage`) |
| U54/U52 | ◐ | Sales Reporting punya tombol Export CSV (semua baris laporan aktif dan periode/pembanding, bukan hanya halaman; diperiksa isi CSV untuk laporan Customers). Filter status: ⏳ API `reports/breakdown` tidak menerima `status` (laporan memang hanya pesanan terkonfirmasi); perlu perubahan API bila diinginkan |
| Duplicate (U40) | ✅ | Setelah Duplicate, halaman salinan menampilkan "Not copied: …" bila `skippedRewards` tidak kosong (kode saja; tidak ada data reward untuk dicoba) |
| POS Loyalty | ✅ | Form admin mengirim `YYYY-MM-DD` polos (tanpa `toISOString`/`T23:59:59`); daftar menampilkan tanggal saja ("31 Dec 2026", `formatCalendarDate` di `lib/date.ts`). Diperiksa: buat via API, edit via form (tanggal tidak bergeser), daftar. Sekaligus memperbaiki galat lama: menyimpan program yang diedit selalu 400 ("property id should not exist") karena `id` ikut terkirim |
| Bug laporan | ✅ | `salesApiService.getOrders/getQuotations` membuang `salespersonId` (drill-down laporan per salesperson tidak terfilter); kini lewat `listQuery` bersama |
| C14, U27, pivot/graph/calendar | ➖ | Di luar lingkup: butuh perubahan skema (C14), modul Inventory (U27), tampilan yang tidak dimiliki komponen daftar |

Verifikasi: `vue-tsc --noEmit` bersih, `vite build` berhasil, `detect.mjs` hanya K7 (positif palsu pada `.link-btn`). Data uji `UX-` dibersihkan (quotation, order, invoice draft); program loyalty `UX-LOY-2` tertinggal nonaktif (API tidak punya hapus).

## 11. Putaran ketujuh: input angka (modul Sales)

Laporan pemilik produk: kolom Quantity di Sales Order dan Quotation bisa diisi huruf ("abc"). Putaran ini hanya mencakup modul Sales; modul lain (Inventory, Purchase, Invoicing, Accounting, POS, Products, Manufacturing, dst.) belum disentuh dan menunggu giliran.

**Penyebab.** `NumberField` membersihkan huruf di event `input`, tetapi hanya mengubah state. Bila hasil bersihnya sama dengan draf sebelumnya ("5" lalu "a"), Vue tidak merender ulang sehingga `<input>` tetap menampilkan "5a". Di browser: "a", "abc", "12abc", "5a" tampil apa adanya. Di API, `@Type(() => Number)` mengubah `''`, `[]` dan `true` menjadi 0 atau 1 tanpa pesan.

| Area | Perubahan |
|---|---|
| `components/common/NumberField.vue` | Ditulis ulang. Hasil penyaringan ditulis langsung ke `<input>` (huruf tidak pernah terlihat). Menyaring ketikan, paste, drop, autofill, undo dan keyboard ponsel: hanya angka, satu pemisah desimal ("," dianggap "."), tanda minus hanya bila `min` < 0. Paste "1.500,50" dan "1,500.50" sama-sama 1500,5. Prop `min`, `max`, `decimals`, `integer`, `step` (panah atas/bawah), `nullable`, `emptyValue`; atribut lain (label, density, hint, error-messages...) diteruskan ke `v-text-field`. Nilai yang dikirim selalu number atau null; ketikan di luar rentang ditolak dan field ditandai tidak valid |
| `components/common/MoneyField.vue` | Paste dan drop ikut disaring ("1.500,50" menjadi 1.500; huruf dibuang) |
| `number-limits.ts`, `number-input.ts` (baru) | Batas yang sama dengan API (`QUANTITY_MAX`, `AMOUNT_MAX`, `INT_MAX`) dan pembaca teks paste, dipakai kedua komponen |
| `features/products/uom-precision.ts` (baru) | Jumlah desimal quantity mengikuti `Uom.roundingPrecision` ("1.0000" berarti bilangan bulat, "0.0100" dua desimal), tidak pernah kurang dari desimal yang sudah ada pada baris |
| Input Sales yang dialihkan | `SalesOrderLines` (Quantity memakai presisi UoM, Unit price, Discount %, Cost price); `QuotationTemplateFormView` (validity days, Quantity, Unit price, Discount %); `LoyaltyProgramFormView` (reward persen/poin, Total uses, Uses per customer); `SubscriptionPlanFormView` (Interval, Auto-close limit); `SubscriptionCloseReasonFormView` dan `SalesTeamFormView` (Sequence). `MoneyField` yang sudah ada tetap dipakai untuk nominal rupiah |
| API `common/numeric.ts` (baru) | `ToNumber` ketat (angka lolos, teks desimal polos "5" atau "5.25" diubah, selain itu dibiarkan agar ditolak: `''`, `' '`, "abc", "12abc", "1e5", "NaN", `[]`, `{}`, `true`; `1e999` menjadi Infinity dan ditolak) dan `NumericField(label, {min, max, int, decimals})` dengan preset `IsQuantity` (Decimal(15,4), maksimal 4 desimal), `IsMoney` (Decimal(15,2)), `IsPercent`, `IsWholeNumber`. Pesan: "Quantity must be a number", "Quantity cannot be negative", "Quantity can have at most 4 decimals", "Quantity is too large (at most 99999999999.9999)" |
| DTO Sales yang memakainya | `sales.dto.ts` (baris order dan quotation: sequence, quantity, unitPrice, costPrice, discountPercent; version; page, limit; baris template quotation, validityDays, sequence), `loyalty-program.dto.ts` (rewardValue, minPurchase, usageLimit, perCustomerLimit), `subscriptions.dto.ts` (billingPeriodValue, autoCloseLimit, sequence, page, limit), `core/commercial/dto/commercial.dto.ts` (Sales Teams: invoicingTarget, sequence, assignmentMax). Konstanta `SALES_AMOUNT_MAX` dan `SALES_QUANTITY_MAX` dihapus (sekarang di `numeric.ts`) |
| Tes | `test/quantity-validation.e2e.mjs` (baru, 9 tes): nilai sampah ("abc", "", "12abc", "1e5", "NaN", "Infinity", `[]`, `{}`, `true`, `1e999`, terlalu besar, negatif, terlalu banyak desimal) ke baris order/quotation, edit order, daftar (page/limit), baris template, program loyalitas, rencana langganan, alasan penutupan, Sales Teams: harus 400 dengan pesan yang menyebut field, bukan 500; desimal valid (2,5; "0.0001"; 3,1415) tetap bisa; batas kolom persis diterima, satu di atasnya 400. Data `QTY-` dibersihkan |

Verifikasi di browser (Chrome headless, ketikan nyata lewat DevTools): pada Quantity, Unit price dan Discount % quotation, kolom template, program loyalitas, rencana langganan, alasan penutupan dan Sales Team, "a", "abc", "12abc", "1e5", "--5", "+5", "5" lalu "a", "1.5.5", "1,5", paste "12abc", "abc", "1.500,50", "-7" dan sisipan keyboard ponsel "8x9" menghasilkan angka saja (misalnya "12", "15", "5", "1.55", "1.5", "1500.50", "89"); empat desimal dipertahankan, nol pada Quantity ditandai tidak valid, panah atas/bawah menambah dan mengurangi 1, setelah blur tampil "1.234,5678" dan field kosong kembali ke nilai valid terakhir.

Belum (menunggu giliran): semua input angka modul lain, termasuk Create Invoice dari Sales Order (`CreateOrderInvoiceDialog`), Activity Types, Lost Reasons CRM, Products, Purchase, Inventory, POS, Manufacturing, Restaurant, Garment dan Retail. `NumberField` dan `numeric.ts` dibuat agar bisa dipakai modul-modul itu tanpa perubahan.

## 12. Putaran ketujuh: form read-only + tombol Edit (Sales)

Lingkup hanya layar yang terjangkau dari menu Sales. Modul lain (Inventory, Purchase, Accounting, Invoicing selain Payment Terms, Contacts, CRM, Retail, POS, Restaurant, Garment, Manufacturing, Settings) tidak diubah.

### 12.1 Mekanisme bersama (sekali, di kode bersama)

| Bagian | Perubahan |
|---|---|
| `useRecordForm` | Rekaman lama dibuka read-only; tombol utama Edit (hanya jika boleh kelola). Mode edit: Save (utama) dan Discard. Rekaman baru langsung mode edit. Setelah Save kembali read-only dengan notifikasi "Saved". Discard dengan perubahan menampilkan konfirmasi lalu mengembalikan nilai awal; rekaman baru keluar dari form. Leave guard hanya aktif saat mengedit. Archive/Delete tetap di More dan hanya saat read-only |
| `RecordFormBody.vue` (baru) | `v-form` read-only yang diteruskan ke semua input, dengan tampilan read-only |
| Aturan modul tidak aktif | `NavigationItem.requiresModule` (manifest + `modules.service.ts prune`): menu disembunyikan bila modul yang dituju tidak aktif. URL langsung ke modul yang tidak terpasang membuka `/module-not-installed` (pesan jelas, bukan diam-diam ke `/`) |

### 12.2 Layar Sales

| Layar | Sebelum | Sesudah |
|---|---|---|
| Products > Price Lists | Menu mengarah ke `/retail/price-lists` (modul Retail); saat Retail nonaktif jatuh ke `/` | Menu hanya muncul bila Retail aktif; URL langsung ke Retail nonaktif membuka halaman "Retail is not installed" |
| Products > Product Variants | Edit lewat popup; halaman buat terpisah | Edit di halaman rekaman (tab, breadcrumb, `RecordHeader`) read-only dulu; halaman baru memakai `useRecordForm`; popup dan dialog hapus dibuang |
| Sales Teams, Tags, Quotation Templates, Payment Terms, Subscription Plans, Close Reasons, Discount & Loyalty | Halaman rekaman sudah ada, langsung mode edit | Read-only dulu + Edit |
| Activity Types | Daftar dengan popup dan kolom Actions; tidak ada halaman rekaman | Daftar tanpa Actions; halaman `/sales/activity-types/new` dan `/:id` (read-only dulu) |
| Activity Plans | Daftar dengan kolom Actions | Tanpa Actions; rekaman `/crm/activity-plans/:id` (route lama `/:id/edit` dialihkan) |
| Menu Payment Terms dan Activity Plans | Dapat mengarah ke modul yang tidak terpasang | `requiresModule` (invoicing, crm) |

### 12.3 Temuan

- Bug lama: update Activity Plan selalu 400 ("templates.0.property id should not exist") karena payload mengirim `id` baris. Diperbaiki di `CrmActivityPlanFormView.vue`.
- Perubahan di luar lingkup (accounting, admin, CRM selain plan, inventory, invoicing selain Payment Terms, manufacturing, POS, products kategori/UoM, purchase, restaurant, retail) sempat dibuat sub-agen dan sudah dikembalikan dengan git. Reordering Rules dan Product Attributes tidak disentuh.
- Dead link lintas modul di luar Sales tidak diaudit dan tidak diperbaiki; entri Retail `retail-pricelists` ada di manifest Retail sendiri (aman).

### 12.4 Bukti

`vue-tsc` bersih, `vite build` berhasil. E2E: `modules-dependency.unit` 8/8, `modules.e2e` 12/12, `sales-config-p2.e2e` 11/11, `commercial.e2e` 10/10. Browser (Chrome headless, admin): buka read-only, Edit, Save ("Saved", kembali read-only), Discard (konfirmasi, nilai dipulihkan), buat baru, Delete di More, untuk setiap layar Sales Configuration dan Product Variants. Price Lists dengan Retail off: menu tidak ada, URL langsung ke halaman pesan. Lebar 390px: tanpa overflow di `/sales/teams/new` dan halaman Product Variants. Staff: tanpa izin kelola tidak ada tombol Edit/Save.

Belum: halaman rekaman pada layar ponsel (hanya halaman baru), staff pada halaman rekaman dengan `sales.read` saja (tidak ada data JKT01), `detect.mjs`, regresi penuh. Data uji `CFG-` sudah dihapus.

## 13. Uji ulang UI Configuration oleh pengulas (setelah §11 dan §12)

Dijalankan di Chrome (admin, desktop) terhadap `nusa_erp_test`, plus 27 suite Sales dan terkait (semua lulus, 0 gagal: quantity-validation 9, commercial 10, config-validation 11, sales* , confirmed-order-edit, crm-customers-quotations, vat-orders, modules 12). `vue-tsc`, `tsc` dan `nest build` bersih.

| Pemeriksaan | Hasil |
|---|---|
| Sales Teams: daftar | Nama = link ke halaman form, tidak ada kolom Actions |
| Sales Team: buka record | Read-only dengan tombol **Edit** + More (sebelumnya langsung mode edit) |
| Klik Edit | Header berganti ke Save / Discard |
| Product Variants: daftar | Kolom Actions hilang (Template, SKU prefix, Attributes, Base price, Variants) |
| Product Variants: buka record + Edit | Halaman penuh, read-only dulu, Edit -> Save/Discard, tanpa dialog |
| Quotation baru: Quantity | `inputmode=decimal`; ketik "5abc" -> nilai "5" |
| Retail dimatikan | Entri Price Lists tidak muncul; URL langsung menampilkan halaman "Retail is not installed" (laporan agen, tidak diulang) |

Belum diuji oleh pengulas: user staff pada halaman record, layar mobile 390 px untuk halaman record, edit/arsip Tag, Subscription Plan dan Close Reason (diuji agen di §12), halaman edit Sales Order untuk huruf di Quantity.
