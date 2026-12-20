# Audit Contacts & Sales — temuan, perbaikan, dan alur akhir

Dokumen ini merangkum seluruh temuan audit modul **Contacts** dan **Sales**, status tiap temuan, alur kerja yang berlaku setelah perbaikan, dan pekerjaan yang masih terbuka.

- **Cara audit:** membaca kode (backend + frontend), lalu temuan yang bisa diuji dibuktikan dengan skrip terhadap database uji `nusa_erp_test` sebelum diperbaiki. Perbaikan hanya dikerjakan atas perintah.
- **Legenda status:** ✅ diperbaiki dan diuji · ◐ diperbaiki sebagian (sisanya dijelaskan) · ⚙️ diputuskan mengikuti Odoo 19 · ⏳ belum dikerjakan (dengan alasan) · ➖ di luar cakupan.
- Semua tes e2e dijalankan ke `nusa_erp_test`; database dev `nusa_erp` tidak pernah di-reset (hanya menerima skema aditif).

---

## 1. Ringkasan

| Modul | Temuan | ✅ | ◐ | ⚙️ | ⏳ | ➖ |
| :-- | --: | --: | --: | --: | --: | --: |
| Contacts | 24 | 18 | 2 | 0 | 3 | 1 |
| Sales | 21 | 20 | 0 | 1 | 0 | 0 |

Isolasi tenant/company, otorisasi, SQL injection, mass assignment, dan XSS diperiksa dan aman. **Putaran ketiga (§7)** menemukan enam celah baru, empat di antaranya pada perbaikan putaran sebelumnya (batas kredit dan `contacts.financial`); semuanya sudah diperbaiki dan diuji. Pernyataan "tidak ada celah" pada putaran sebelumnya terlalu kuat: lihat §7.5.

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
