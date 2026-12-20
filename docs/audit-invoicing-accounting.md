# Audit Invoicing & Accounting — temuan, perbaikan, dan alur akhir

Dokumen ini merangkum audit modul **Invoicing & Accounting** (invoice, bill, credit note, pembayaran, jurnal manual, periode dan lock date, rekonsiliasi bank, laporan): pemeriksaan ulang klaim laporan antigravity ("Gelombang 1: 3 P0 & P1 selesai, 15/15 E2E + 12/12 Visual QA PASS"), temuan baru, perbaikan, dan hal yang sengaja belum diubah.

- **Cara audit:** membaca kode (controller, service, DTO, schema, view web), menjalankan suite e2e antigravity, lalu membuktikan kecurigaan dengan skrip terhadap `nusa_erp_test` **sebelum** memperbaiki. Perbaikan hanya dikerjakan atas perintah: I1–I5, catatan dari pembacaan kode (N1–N4), dan penggantian tabel/tombol/input HTML ke Vuetify sudah dikerjakan.
- **Skill:** hanya `/nusa-repo-context` yang dijalankan sebagai skill. Daftar lain (IDOR, auth bypass, business logic, race, SQLi, XSS, CORS/CSRF, brute force, RBAC, Postgres, a11y) dipakai sebagai checklist.
- **Legenda status:** ✅ diperbaiki dan diuji · ⏳ belum diubah (menunggu perintah atau keputusan) · ⚙️ sesuai Odoo 19 / sengaja · ➖ di luar cakupan.
- Semua tes dan probe dijalankan ke `nusa_erp_test`. Database dev `nusa_erp` tidak disentuh oleh tes. **Satu perubahan skema aditif** (kolom `Payment.requestHash`, I4): di-`db push` ke `nusa_erp_test` lalu ke `nusa_erp` (nullable, tanpa kehilangan data; terverifikasi di `information_schema`).
- **Yang tidak dilakukan:** PDF dan email tidak dikirim atau dibuka (jalur email follow-up tidak diuji), rekonsiliasi akun piutang terhadap invoice terbuka tidak diselesaikan (data test DB bercampur dengan sisa banyak suite). Pemeriksaan browser **dilakukan hanya untuk penggantian Vuetify** (bagian 4), bukan untuk 12/12 Visual QA antigravity.

---

## 1. Ringkasan

| Kelompok | Temuan | ✅ | ⏳ |
| :-- | --: | --: | --: |
| I1 Jumlah di luar rentang kolom → HTTP 500 | 1 | 1 | 0 |
| I2 Credit note paralel membuat banyak draft | 1 | 1 | 0 |
| I3 Referensi vendor bill unik hanya check-then-act | 1 | 1 | 0 |
| I4 Idempotency key dipakai ulang dengan isi berbeda | 1 | 1 | 0 |
| I5 Tanggal tanpa batas wajar | 1 | 1 | 0 |
| Catatan dari pembacaan kode N1–N4 | 4 | 3 (N2–N4) | 0 (N1 ternyata bukan celah) |
| Penggantian HTML mentah ke Vuetify (bagian 4): 25 tabel, 12 `<button>`, 1 input file | 38 | 38 | 0 |
| Audit kritis putaran 2 atas §8 (bagian 9): hard lock date mundur (L1), pohon akun (A2–A4) | 4 | 4 | 0 |

Hasil pemeriksaan yang **aman** (diuji, tidak perlu perubahan):

- **Isolasi company/tenant:** user JKT01 dengan seluruh 21 izin `invoicing.*` dan `accounting.*` mencoba 36 operasi terhadap record HQ (baca, ubah, post, cancel, credit note, duplicate, delete, PDF, e-Faktur, kredit, refund, cancel payment, jurnal manual: edit/post/reverse/delete/cancel/reset, akun, jurnal, follow-up): semua 404 atau ditolak. Daftar invoice, pembayaran, dan jurnal tidak memuat baris HQ. Invoice, akun, dan jurnal HQ tidak berubah. `integrations/contacts/:id` untuk kontak asing mengembalikan 200 dengan nol semua (tidak ada data bocor).
- **Otorisasi:** user `invoicing.read` + `accounting.read` mendapat 403 untuk membuat, post, mendaftarkan pembayaran, lock date, rekonsiliasi, follow-up, laporan, dan daftar pembayaran. `payments/:id/cancel` butuh **kedua** izin (`invoicing.cancel` dan `invoicing.payments.register`): masing-masing saja 403. `accounting.entries.create` bisa membuat draft tetapi tidak bisa post.
- **Lock period:** invoice, vendor bill, credit note, pembayaran, post jurnal manual, dan reversal bertanggal di periode terkunci semuanya 400. Periode tumpang tindih 409 (juga saat 3 pembuatan paralel: hanya satu berhasil). Unlock tanpa alasan ≥5 karakter 400.
- **Integritas uang dan ledger:** alokasi di atas sisa tagihan, nol, negatif, 0,005; jumlah lebih kecil dari alokasi; write-off tanpa akun atau ke akun piutang; refund melebihi kredit: semua 400. Credit note lebih besar dari sisa yang bisa dikreditkan ditolak saat post. Jurnal manual ke akun kontrol piutang, baris debit dan kredit sekaligus, dan jurnal tak seimbang ditolak. Jurnal yang sudah diposting tidak bisa diedit, dihapus, dibatalkan, atau di-reset. Seluruh 12.009 jurnal seimbang; setiap entri jumlah barisnya seimbang; setiap invoice POSTED punya jurnal; `amountPaid` sama dengan jumlah alokasi aktif (credit note dikecualikan, karena `amountPaid`-nya memang naik oleh kredit yang diterapkan); tidak ada invoice POSTED yang kelebihan bayar.
- **Race yang aman:** 6 pembayaran paralel Rp 400 pada invoice Rp 1.000 → hanya 2 diterima, `amountPaid` 800; idempotency key sama paralel → satu pembayaran; 4 post paralel → satu berhasil (satu jurnal); 3 cancel pembayaran paralel → satu reversal; 2 reverse jurnal paralel → satu; 3 post jurnal manual paralel → satu.
- **Injeksi dan input:** seluruh SQL mentah memakai template tag terparameter, tanggal lewat `utcTimestamp()`. `search` 5000 karakter, `page=0`, `limit=1e9`, `sortBy` berbahaya, `asOf`/`dateFrom` palsu, id non-UUID: semua 400. XML Coretax di-escape, PDF dibuat lewat `PdfService` (bukan HTML), email follow-up berupa teks biasa. Import CSV bank: baris bertanda kutip raksasa, angka 20 digit, tanggal 99/99, dan body besar (413) ditolak 400/413; sel berawalan `=` diimpor sebagai teks. Jumlah baris bank di atas 9.999.999.999.999 ditolak 400.
- **Indeks:** tabel ledger dan invoice cukup terindeks (`(companyId, accountId)`, `(companyId, partnerId)`, `(tenantId, companyId, date)`, unik `(companyId, sourceKey)`, `(companyId, idempotencyKey)`, dan seterusnya).
- CORS, CSRF, dan brute-force bersifat global dan sudah diaudit pada Contacts; tidak diuji ulang di sini.

---

## 2. Klaim laporan antigravity vs hasil

| Klaim | Hasil |
| :-- | :-- |
| 15/15 E2E | **Terbukti benar.** `invoicing-accounting-audit-fixes.e2e.mjs` dijalankan ke API hasil build terbaru: 15 lulus, 0 gagal. (Suite ini gagal 1–2 test bila dijalankan antara 00:00–07:00 WIB karena memakai tanggal UTC; lihat [audit-products.md](audit-products.md) bagian 6.) |
| `ManualEntryLine.analyticDistribution` baru ada di `nusa_erp_test` | **Sudah tidak benar.** Kolom `mod_acc_manual_entry_lines.analyticDistribution` (jsonb) sudah ada juga di `nusa_erp`. Audit ini tidak mem-push apa pun. |
| 12/12 Visual QA | **Tidak diverifikasi.** Browser hanya dipakai untuk memeriksa penggantian Vuetify di bagian 4, bukan skenario antigravity. |
| Isi laporan `invoicing-accounting-odoo19-audit-report.md` | File tidak ada di repo; perbandingan hanya dengan ringkasan yang ditempel pengguna. |

Yang **lolos** dari 15 test itu: batas jumlah (I1), race credit note (I2), dan race referensi vendor (I3). Ketiganya baru muncul saat dibuktikan dengan request paralel dan angka ekstrem.

---

## 3. Temuan dan perbaikan

### I1 — Jumlah di luar rentang kolom menghasilkan 500 ✅ (sedang)

**Bukti (kode lama):** `POST /invoicing/invoices` dengan satu baris `quantity 99999999999 × unitPrice 9999999999999`, atau `1e10 × 1e9`, atau lima baris masing-masing 9e12 (total melewati 1e13), atau diskon 99,99% pada harga 5e12 × 1e10, semuanya menjawab **500**. DTO membatasi tiap field (`quantity ≤ 99999999999`, `unitPrice ≤ 9999999999999`), tetapi hasil kali dan jumlah dokumen disimpan di kolom `Decimal(15,2)` (maksimum 9.999.999.999.999,99). Pola yang sama dengan Products T1. Jurnal manual dua sisi 200 baris × 9e12 punya risiko serupa pada `totalDebit`/`totalCredit` jurnal (`Decimal(15,2)`).

**Perbaikan:**
- `invoices.service.ts`: `assertAmountsFit(lines)` memeriksa setiap angka baris (`subtotal`, `discountAmount`, `totalAmount`, `taxBase`, `taxAmount`, `withholdingTaxAmount`) dan total dokumen terhadap 9.999.999.999.999,99; dipanggil di `create` dan `update` tepat setelah baris dihitung, sebelum jadwal jatuh tempo dan insert. Jawabannya 400 dengan pesan "The amount of this document is too large…".
- `ledger.service.ts`: `LedgerService.post` menolak entri yang total debitnya melewati batas itu (400) sebelum cek keseimbangan. Ini melindungi semua pemakai ledger (jurnal manual, invoice, pembayaran, modul lain) di satu tempat.
- Nilai batas atas (satu baris Rp 9.999.999.999.999) tetap diterima.

**Belum dicakup:** dokumen yang dibuat dari sales atau purchase order (`order-invoicing.service.ts`) tidak melewati `assertAmountsFit`; jumlahnya sudah dibatasi oleh pesanan yang bersangkutan.

### I2 — Credit note paralel membuat banyak draft ✅ (rendah-sedang)

**Bukti (kode lama):** 4 request `POST /invoicing/invoices/:id/credit-note` paralel menghasilkan **4 draft berbeda**, semuanya `created: true`. Metode itu mengatakan "idempotent while a draft exists", tetapi cek draft dan insert tidak dikunci. Tidak ada kerugian uang (saat post jumlahnya divalidasi ulang di bawah lock: credit note Rp 2.000 atas invoice Rp 1.000 ditolak), hanya draft sampah dan kebingungan pengguna pada klik ganda. *(Hasil "satu draft" pada probe pertama salah karena bug skrip probe: saya membaca `data.id` padahal bentuknya `data.invoice.id`; sudah dikoreksi sebelum perbaikan.)*

**Perbaikan:** `createCreditNote` kini berjalan dalam satu transaksi yang mengunci baris invoice asal (`repo.lockInvoices`) lalu mencari draft dan membuatnya (`createCreditNoteIn`); request paralel mengantre dan yang berikutnya menemukan draft pertama (`created: false`). Audit log ditulis setelah commit, hanya bila draft dibuat.

### I3 — Referensi vendor bill unik hanya check-then-act ✅ (rendah-sedang)

**Bukti (kode lama):** 3 `POST` paralel dengan `vendorReference` yang sama membuat **3 draft**. Saat di-post, ketiganya saling dianggap bentrok dan **semuanya ditolak 409**, sehingga pengguna harus membatalkan dua draft sebelum yang ketiga bisa diposting. Database tidak punya unique index karena aturannya tidak peka huruf besar dan mengabaikan bill yang dibatalkan.

**Perbaikan:** `create` dan `update` mengunci `pg_advisory_xact_lock` berdasarkan company + vendor + referensi (huruf kecil) di dalam transaksi, lalu memeriksa ulang keunikan sebelum menulis (`lockAndCheckVendorReference`). Cek cepat di awal request tetap ada untuk pesan yang cepat. Dua draft yang diedit paralel ke referensi yang sama: satu berhasil, satu 409.

**Data lama:** draft duplikat yang sudah ada sebelum perbaikan tidak dibersihkan; pengguna tetap harus membatalkan salah satunya.

### I4 — Idempotency key dipakai ulang dengan isi berbeda ✅ (rendah)

**Bukti (kode lama):** `POST /invoicing/payments` dengan key yang sudah dipakai, tetapi `amount: 99999` alih-alih 10, menjawab **201 dengan pembayaran lama** (`amount: 10.00`). Klien yang salah memakai ulang key mengira Rp 99.999 sudah tercatat.

**Perbaikan:**
- **Skema (aditif):** `Payment.requestHash String? @db.VarChar(64)`, sidik jari SHA-256 dari isi request. Nullable agar pembayaran lama tetap valid.
- `payments.service.ts`: `fingerprint(kind, parts)` menghitung hash dari jenis (`payment`/`refund`) dan isi yang menentukan hasilnya. Pembayaran: jurnal, metode, tanggal, referensi (di-trim), jumlah, partner, tipe partner, penanganan selisih, akun dan label write-off, serta alokasi (urutan tidak berpengaruh). Refund: pembayaran asal, jurnal, metode, tanggal, referensi, jumlah.
- Hash disimpan saat pembayaran atau refund dibuat. Replay (sebelum transaksi, di dalam transaksi setelah menunggu lock, dan di jalur P2002 untuk request paralel) memanggil `assertSameRequest`: key sama dengan isi berbeda → **409** "This idempotency key was already used for a different payment request…". Key sama dengan isi sama tetap mengembalikan pembayaran yang sama.
- **Pembayaran lama** (hash `null`) dijawab seperti sebelumnya, tanpa pembandingan; tidak ada backfill.

### I5 — Tanggal tanpa batas wajar ✅ (rendah)

**Bukti (kode lama):** invoice bertanggal `0001-01-01` dan `9999-12-31` diterima (201); pembayaran bertanggal 2099 diterima.

**Perbaikan:** memakai helper yang sudah dipakai Inventory dan Purchase, `common/document-date.ts` `documentDateOf` (tahun 2000–2100, 400 "The … must be between 2000 and 2100"). Dipasang di: tanggal invoice dan jatuh tempo (`create`, `update`), tanggal pembayaran dan refund (di awal `register`/`refund`, sebelum apa pun dicatat), tanggal jurnal manual (`create`, `update`), tanggal reversal, tanggal transaksi baris bank (`create`, juga untuk import CSV karena lewat jalur yang sama), dan awal/akhir periode.

**Yang sengaja tidak berubah:** pembayaran bertanggal 2099 **tetap diterima**, karena rentang 2000–2100 mengikuti helper bersama proyek (Odoo juga membolehkan tanggal mendatang). Yang kini ditolak adalah tanggal yang jelas salah ketik (0001, 1900, 9999). Tanggal sertifikat PPh dan filter laporan tidak diubah.

### Catatan dari pembacaan kode (N1–N4)

1. **N1 — CSV ekspor cash flow: ✅ bukan celah, kode tidak diubah.** Dugaan awal (rumus Excel lewat nama akun) salah setelah dibaca ulang: label baris adalah konstanta tetap dan sel akun selalu diawali kode akun numerik, jadi tidak ada sel yang bisa berawalan `=`, `+`, `-`, atau `@` dari input pengguna. Perubahan sempat ditulis lalu dikembalikan; tidak ada yang tersisa di repo.
2. **N2 — `entries.service.ts` `duplicate`: ✅ diperbaiki.** Salinan jurnal kini bertanggal `jakartaDay()` (sebelumnya tanggal UTC, sehari lebih awal antara 00:00–07:00 WIB). Diuji: tanggal salinan sama dengan hari ini di Jakarta.
3. **N3 — `cancel` pembayaran dan invoice: ✅ diselaraskan.** Tanggal reversal kini `jakartaDay()` eksplisit (`payments.service.ts`, `invoices.service.ts`, dan reversal bank di `bank.service.ts`); perilaku tidak berubah karena `LedgerService.post` sudah menormalkan ke hari Jakarta, tetapi sekarang tidak bergantung pada normalisasi itu.
4. **N4 — Follow-up `send`: ✅ diperbaiki (jalur email tidak diuji).** Sebelumnya email dikirim dulu, log ditulis sesudahnya, dan cek "sudah dikirim dalam 7 hari" check-then-act, sehingga dua klik cepat bisa mengirim dua email. Kini: pesan disusun dulu, email tanpa alamat ditolak 400 sebelum apa pun; lalu dalam satu transaksi dengan `pg_advisory_xact_lock(hashtext('dunning:<company>:<partner>:<level>'))` dicek 7 hari dan log "klaim" ditulis; baru email dikirim. Bila pengiriman gagal, log klaim dihapus agar bisa dicoba lagi dan error diteruskan. Diuji lewat `recordOnly` (tanpa email): dua permintaan paralel → satu log; kirim ulang dengan `sendAgain`; pelanggan tak dikenal 400. **Jalur pengiriman email sungguhan tidak dijalankan** (akan memakai SMTP di `.env`); logikanya dibaca, bukan diuji.

---

## 4. Audit UI: "pakai Vuetify semua" ✅

Cakupan: `apps/web/src/views/invoicing`, `views/accounting`, dan `features/invoicing/components`.

- **Kontrol form sudah Vuetify** sejak awal (`v-text-field`, `v-select`, `v-autocomplete`, `v-checkbox`, `v-switch`, `v-textarea`, `v-btn`, `v-alert`); tidak ada `<select>`/`<textarea>` biasa; tidak ada `confirm()`, `alert()`, `prompt()` bawaan browser.
- **Diganti ke Vuetify (25 tabel, 12 `<button>` dalam 6 kelompok, 1 input file):**
  - **25 `<table>` → `<v-table>`**: `FinancialReportsView` (6), `InvoiceDetailView` (3), `BankStatementsView` (2), `BillMatchingView` (2), `CashFlowPanel` (2), dan satu di `AccountDetailView`, `EntryDetailView`, `EntryFormView`, `ReconcileModelFormView`, `InvoicingReportingView`, `PaymentDetailView`, `PaymentFormView`, `InvoiceLinesEditor`, `JournalEntriesPanel`, `OutstandingCreditsPanel`.
  - **6 jenis `<button>` → `<v-btn>`**: ubin statistik (`AccountingOverviewView`, `InvoicingOverviewView`, kelas bantu `wp-btn-tile`), "Clear filter" (`InvoicesListView`, `PaymentsListView`), tautan mitra/produk/pembayaran asal (`InvoicesListView`, `PaymentsListView`, `InvoiceDetailView`, `PaymentDetailView`, kelas `link-btn`), dan tombol rename jurnal (`AccountingConfigurationView`).
  - **1 `<input type="file">` → `<v-file-input>`** (`BankStatementsView`); handler menerima `File | File[] | null`.
- **Cara penggantian tabel.** Satu gaya bersama di `styles/workspace-pages.css` (`.v-table.wp-table`) menggantikan CSS tabel yang diulang di tiap halaman. Selektor Vuetify untuk tinggi, padding, dan border sel panjang, jadi aturan bersama memakai `:root` plus jalur lengkap tanpa `!important`; halaman menyetel lewat custom property (`--wp-min-width`, `--wp-th-pad`, `--wp-td-pad`, `--wp-td-valign`, `--wp-th-bg`, `--wp-foot-weight`, `--wp-foot-bg`). Berat/warna/isi baris total dan group ditaruh di `<tr>` supaya aturan sel halaman (`.total-label`, dll.) tetap menang. Aturan lama `.wp-table` dipersempit menjadi `table.wp-table` agar tidak ikut mengenai `v-table`; tabel mentah di modul lain tidak berubah. Dua aturan sel khusus (`.detail-row` di `BillMatchingView`, `.error-row` di `EntryFormView`) memakai `:root .v-table.<kelas> … > td`.
- **Perubahan tampilan yang disengaja:** tabel buku besar rekan di `InvoicingReportingView` kini memakai tampilan `wp-table` yang sama dengan laporan lain (header tidak lagi huruf kapital kecil; total di footer berlatar). Baris total editor baris invoice/jurnal tetap tidak tebal (`--wp-foot-weight: 400`).
- **Verifikasi (sungguhan, bukan hanya kode):** `vue-tsc --noEmit` bersih; `tools/ui-qa/shot.mjs` terhadap API test (port 4101) dan Vite (port 3100) pada 21 halaman terdampak: probe `tables` melaporkan nol sel tidak rata kiri dan nol drift header pada semua tabel yang termuat (satu drift 4px pada kolom "Analytic" di `/accounting/entries/new` hanya muncul pada satu putaran dan tidak pada putaran lain), probe `overflow` nol di halaman dan `main`. Screenshot dilihat langsung untuk detail invoice, neraca, Bank & Cash, Bill Matching, Overview Accounting dan Invoicing, Configuration. Gaya komputasi di detail invoice cocok dengan rancangan (padding 10/12 dan 8/12, border atas 1px tanpa border bawah, latar header `rgb(228,238,250)`, bobot 600, min-width 620/560). Interaksi: klik ubin membuka tab dokumen, klik tombol rename memunculkan input, dialog impor CSV memuat tepat satu `v-file-input` dan nol `<input type="file">` mentah.
- **Keterbatasan:** baseline "sebelum" tidak bisa dibandingkan piksel demi piksel (putaran baseline pertama kosong karena Vite belum menghangat; saya tidak mengembalikan kode lama untuk mengulanginya). Halaman `/accounting/matching` dan `/accounting/entries/new` kadang termuat lambat di harness sehingga probe numeriknya tidak lengkap; tampilannya dilihat pada screenshot. Ekspor CSV, unggah file CSV sungguhan lewat pemilih file, dan tab di viewport sempit tidak diuji. Tabel di modul lain (Inventory, Manufacturing, POS, Sales, Purchase, Garment, Restaurant, Retail, License, Analytics, `PivotTable`) sudah diganti dengan pola yang sama pada tahap lanjutan (di luar audit ini); satu-satunya `<table>` tersisa adalah tabel data khusus pembaca layar di `ErpChart`.

---

## 5. Konfigurasi dan perubahan

- **Skema:** hanya `Payment.requestHash` (I4), kolom nullable, sudah di-`db push` ke `nusa_erp_test` lalu `nusa_erp`. **Permission/env baru:** tidak ada.
- **Kode diubah (I1–I3):**
  - `modules/invoicing/invoices.service.ts`: `assertAmountsFit` (diekspor), pemanggilan di `create` dan `update`; `createCreditNote` dibungkus transaksi dengan `createCreditNoteIn(tx, …)`; `create` membungkus insert dalam transaksi dan `update` memanggil `lockAndCheckVendorReference` di awal transaksi.
  - `modules/invoicing/ledger.service.ts`: `MAX_ENTRY_TOTAL` dan penolakan total entri di luar rentang.
- **Kode diubah (I4):** `modules/invoicing/payments.service.ts` (`fingerprint`, `assertSameRequest`, `byKey` dengan hash, `register`, `refund`), `prisma/schema.prisma`.
- **Kode diubah (I5):** `invoices.service.ts`, `payments.service.ts`, `accounting/entries.service.ts`, `accounting/bank.service.ts`, `accounting/accounts.service.ts` (memanggil `documentDateOf`).
- **Kode diubah (N2–N4):** `accounting/entries.service.ts` (`duplicate`, tanggal reversal), `accounting/bank.service.ts` (reversal unmatch), `invoicing/invoices.service.ts` dan `payments.service.ts` (reversal cancel), `accounting/follow-ups.service.ts` (`send`: klaim sebelum kirim).
- **Web diubah (bagian 4):** `styles/workspace-pages.css` (gaya `.v-table.wp-table`, `.v-btn.link-btn`, `.v-btn.wp-btn-tile`), 20 view/komponen di `views/invoicing`, `views/accounting`, dan `features/invoicing/components`.
- **Tes baru:** `test/invoicing-accounting-limits-races.e2e.mjs` (I1–I3), `test/invoicing-accounting-idempotency-dates.e2e.mjs` (I4–I5), dan `test/invoicing-accounting-followups-dates.e2e.mjs` (N2, N4); lihat bagian 6.
- **Tes diubah:** `test/accounting.e2e.mjs` memilih tahun laporan dari 2040–2099 yang belum terpakai (sebelumnya 2100–2899, kini di luar rentang I5); lihat bagian 6.
- `tsc --noEmit` untuk API lulus; `pnpm build` berhasil (`BUILD_EXIT=0`).

---

## 6. Cara menjalankan tes

API terhadap `nusa_erp_test` (`DATABASE_URL` harus berisi `_test`), satu suite per perintah:

```bash
API_URL=http://127.0.0.1:4101/api/v1 DATABASE_URL=…/nusa_erp_test node --test apps/api/test/<suite>.e2e.mjs
```

| Suite | Isi |
| :-- | :-- |
| `invoicing-accounting-limits-races` (baru, 8 sub-test; runner melaporkan 9 termasuk induknya) | I1: empat jumlah di luar rentang di create → 400 "too large"; satu baris Rp 9.999.999.999.999 tetap 201 dan `totalAmount` utuh; edit draft ke jumlah raksasa → 400 dan draft tidak berubah (versi sama); jurnal manual 20 pasang baris × 9e12 → draft 201, post 400 (bukan 500). I2: 5 request credit note paralel → semuanya 201, satu id, tepat satu `created: true`, satu baris di database; credit note untuk id asing tetap 404. I3: 4 `POST` paralel dengan referensi sama (termasuk huruf kecil) → satu 201 dan lainnya 409, draft yang menang masih bisa diposting; dua draft yang diedit paralel ke referensi yang sama → satu 200, satu 409. |
| `invoicing-accounting-idempotency-dates` (baru, 7 sub-test; runner melaporkan 8 termasuk induknya) | I4: key sama + isi sama mengembalikan pembayaran yang sama (juga paralel, dan dengan urutan alokasi atau spasi referensi berbeda); key sama + jumlah, dokumen, metode, tanggal, atau referensi berbeda → 409 dan tidak ada yang berubah (satu pembayaran, `amountPaid` sekali); 3 request paralel beda isi → semua 409; pembayaran lama tanpa hash tetap dijawab seperti dulu; refund sama → replay, jumlah berbeda → 409. I5: tanggal invoice dan jatuh tempo 0001/1999/2101/9999 → 400 (batas 2000-01-01 dan 2100-12-31 diterima), update ke 0001 ditolak dan versi tidak naik; tanggal pembayaran dan refund di luar rentang → 400 dan tidak ada pembayaran tersisa; tanggal jurnal manual (create dan update), reversal, baris bank, dan periode → 400. Pembayaran uji dibatalkan lagi di akhir agar ledger test DB tidak tercemar kredit tak teralokasi. |
| `invoicing-accounting-followups-dates` (baru, 5 sub-test; runner melaporkan 6 termasuk induknya) | N4: pelanggan tanpa email dengan `channel: EMAIL` → 400 dan tidak ada log; dua `recordOnly` paralel → satu log; kirim ulang hanya dengan `sendAgain`; pelanggan tak dikenal 400. N2: salinan jurnal bertanggal hari ini di Jakarta. Invoice uji dilunasi dan log follow-up dihapus di akhir. Jalur email tidak dijalankan. |
| `invoicing-accounting-audit-fixes` | suite antigravity, 15/15 lulus |
| Suite terkait lain | hasil di bawah |

**Catatan jujur tentang bukti "gagal pada kode lama":** untuk I4 dan I5 bukti kode lama hanya dari probe awal (201 dengan pembayaran lama; tanggal 0001/9999 diterima); suite barunya juga tidak dijalankan ke kode lama. Untuk I1–I3, pembuktian bug dilakukan dengan skrip probe di scratchpad sebelum perbaikan (500 pada tiga kombinasi angka; 4 draft credit note berbeda; 3 draft referensi sama yang semuanya gagal diposting). Suite baru ini **tidak** dijalankan ke kode lama (build lama sudah diganti), jadi kemampuan test mendeteksi kode lama berasal dari probe yang sama, bukan dari pelarian terpisah.

**Hasil regresi sesudah I1–I3** (23 suite terkait Invoicing, Accounting, Sales, Purchase, POS, dijalankan satu per satu ke API hasil build terbaru):

- **21 suite lulus penuh:** `invoicing` 20, `invoicing-accounting-fixes` 17, `invoicing-accounting-audit-fixes` 15, `invoicing-accounting-limits-races` 9 (8 sub-test + induk), `accounting-integrity-fixes` 7, `accounting-locks-automatch` 8, `aged-ledger-bank-csv` 7, `reconcile-models` 7, `efaktur` 11, `payment-credits` 12, `withholding-tax` 11, `tax-identity` 11, `vat-pos` 10, `purchase-policy-partner-bank-credit` 5, `purchase-status` 8, `sales` 19, `purchase` 13, `pos` 23, `sales-credit-limit` 7, `sales-race-limits` 6, `purchase-audit-fixes` 8.
- `accounting`: **gagal 2 test pada putaran pertama (18/20), lulus 20/20 setelah pembersihan.** Test 11 ("Receivable and payable ledgers equal the invoice subledger") mengandaikan tidak ada kredit pembayaran yang belum dialokasikan. Penyebabnya **data uji dari probe audit ini sendiri**: dua advance payment Rp 9.999.999.999.999 dan tujuh advance kecil (Rp 6.620 total) yang saya buat saat membuktikan batas. Selisih pertama (≈ 2 × 10¹³) persis dua pembayaran raksasa; selisih sisanya (Rp 6.620) persis jumlah advance kecil. Semuanya dibatalkan lewat API (`payments/:id/cancel`, reversal resmi), lalu suite diulang: 20/20. Ini bukan regresi kode, tetapi menunjukkan test itu rapuh terhadap kredit tak teralokasi di test DB bersama.
- `sales-invoice-status`: **8/10**, test 5 "Outbound Email — send quotation PDF" menerima 502 dari SMTP sungguhan di `.env` (kegagalan yang sama dengan `sales-email-smtp` dan `analytic-followups` di audit sebelumnya; tidak terkait perubahan ini). Tidak dijalankan pada kode sebelum perbaikan.
- `analytic-followups` dan `sales-email-smtp` sengaja **tidak** dijalankan (mengirim email sungguhan lewat SMTP).
- Tidak dijalankan ulang: seluruh 90 suite e2e dan unit penuh (hanya 23 suite terkait di atas).

**Hasil regresi sesudah I4–I5** (22 suite yang sama ditambah `invoicing-accounting-idempotency-dates`, API hasil build terbaru, kolom `requestHash` sudah ada):

- **Suite baru dan 21 suite lain lulus penuh**: `invoicing-accounting-idempotency-dates` 8, `invoicing` 20, `invoicing-accounting-fixes` 17, `invoicing-accounting-audit-fixes` 15, `invoicing-accounting-limits-races` 9, `accounting-integrity-fixes` 7, `accounting-locks-automatch` 8, `aged-ledger-bank-csv` 7, `reconcile-models` 7, `efaktur` 11, `payment-credits` 12, `withholding-tax` 11, `tax-identity` 11, `vat-pos` 10, `purchase-policy-partner-bank-credit` 5, `purchase-status` 8, `sales` 19, `purchase` 13, `pos` 23, `sales-credit-limit` 7, `sales-race-limits` 6, `purchase-audit-fixes` 8. `sales-invoice-status` kali ini 12/12 (test email SMTP yang gagal 502 pada putaran sebelumnya lulus; kegagalan itu bergantung pada SMTP sungguhan, jadi hasilnya tidak deterministik).
- **`accounting` gagal 10 test pada putaran pertama (akibat I5), lalu diperbaiki di test, bukan di kode.** Suite ini memilih "tahun laporan terisolasi" 2100–2899 agar total laporan eksak di test DB yang berisi banyak data. Tanggal di atas 2100 kini ditolak oleh aturan I5 (400 "must be between 2000 and 2100"), sehingga pembuatan jurnal dan periode gagal dan test berikutnya ikut gagal. Perbaikan: tahun diambil dari kumpulan **2040–2099** yang belum dipakai jurnal atau periode mana pun (tahun yang sudah dipakai putaran sebelumnya dilewati; suite lain memakai 2031–2038). Konsekuensinya kumpulan itu terbatas: setelah 60 putaran di test DB yang sama suite berhenti dengan pesan yang meminta test DB dibangun ulang. Setelah perubahan: 20/20.
- Tidak dijalankan ulang: seluruh 90 suite dan unit penuh. Suite lain yang memakai tanggal di luar 2000–2100 untuk invoice, pembayaran, jurnal, baris bank, atau periode tidak ditemukan lewat pencarian di folder `test/` (hanya Inventory dan Purchase, yang memakai helper yang sama), tetapi itu pencarian teks, bukan pelarian.

**Hasil regresi sesudah N2–N4 dan perubahan web** (26 suite: yang sama plus `invoicing-accounting-followups-dates`, API hasil build terbaru, satu per satu): **semuanya lulus** — `invoicing-accounting-followups-dates` 6, `invoicing-accounting-idempotency-dates` 8, `invoicing` 20, `accounting` 20, `invoicing-accounting-fixes` 17, `invoicing-accounting-audit-fixes` 15, `invoicing-accounting-limits-races` 9, `accounting-integrity-fixes` 7, `accounting-locks-automatch` 8, `aged-ledger-bank-csv` 7, `reconcile-models` 7, `efaktur` 11, `payment-credits` 12, `withholding-tax` 11, `tax-identity` 11, `vat-pos` 10, `purchase-policy-partner-bank-credit` 5, `purchase-status` 8, `sales` 19, `purchase` 13, `pos` 23, `sales-credit-limit` 7, `sales-race-limits` 6, `purchase-audit-fixes` 8, `sales-invoice-status` 12. Suite berbasis SMTP (`analytic-followups`, `sales-email-smtp`) sengaja tidak dijalankan. Perubahan web tidak punya suite otomatis; verifikasinya ada di bagian 4.

---

## 7. Lingkungan dan hal yang belum dilakukan

- Selama audit, PostgreSQL di port 5432 diambil alih proyek lain (kostcraft) yang dijalankan pengguna; cluster Nusa dijalankan di **port 5433** untuk audit ini dan dihentikan setelah selesai. Skrip probe memakai `DATABASE_URL` sehingga tidak bergantung pada port.
- Probe pembuktian (`ia-lib.mjs`, `ia-probe1..7.mjs`) ada di folder scratchpad sesi, bukan di repo; kasus pentingnya dipindahkan ke `invoicing-accounting-limits-races`.
- Saat verifikasi UI, harness QA bentrok dengan suite regresi yang login sebagai admin yang sama (sesi 401 di tengah putaran); screenshot final diambil setelah regresi selesai. Browser headless sisa harness dihentikan.
- **Belum diperiksa:** 12/12 Visual QA klaim antigravity, rekonsiliasi akun piutang terhadap invoice terbuka, performa laporan buku besar (fungsi window `SUM() OVER` menghitung seluruh rentang per halaman), pengiriman email follow-up sungguhan, dan tabel HTML mentah di modul lain.

---

## 8. Tindak lanjut dan verifikasi Antigravity (putaran lanjutan)

Setelah meninjau ulang temuan I1–I5, N1–N4, dan audit UI pada laporan ini:

### Tambahan perbaikan yang diterapkan
1. **Atomic sequence generation (`invoicing.repository.ts`, `ledger.service.ts`)**: mengganti `tx.companyDocumentSequence.upsert` di `InvoicingRepository.generateNumber` dan `LedgerService.nextEntryNumber` dengan `nextCompanySequence` (`INSERT ... ON CONFLICT`) guna mencegah race `P2002` saat inisialisasi urutan tahunan perusahaan/jurnal baru secara paralel.
2. **Serialisasi hierarki akun (`accounting/accounts.service.ts`)**: membungkus `AccountsService.update` dalam `$transaction` dengan `pg_advisory_xact_lock(hashtext('account-parent:' + companyId))` serta pengecekan parent-type konsisten ketika `type` berubah, mencegah circular parent-account (`A <-> B`) pada pembaruan paralel.
3. **Validasi tanggal lock dates (`accounting/accounts.service.ts`)**: `setLockDates` kini memvalidasi `fiscalLockDate`, `taxLockDate`, `saleLockDate`, `purchaseLockDate`, dan `hardLockDate` melalui `documentDateOf(..., key)` (rentang 2000–2100 konsisten dengan I5).
4. **Batas panjang query analytic (`accounting/dto/analytic.dto.ts`)**: menambahkan `@MaxLength(100)` pada `QueryAnalyticAccountsDto.search`.
5. **Overflow horizontal mobile di Bill Matching (`apps/web/src/views/accounting/BillMatchingView.vue`)**: menambahkan `.workspace > * { min-width: 0; }` dan `grid-template-columns: minmax(0, 1fr);` pada breakpoint `@media (max-width: 1100px)` sehingga tabel tidak mendorong kontainer `<main>` melebar `45px` pada viewport `390×844`.

### Sinkronisasi skema & verifikasi E2E (`nusa_erp_test`, port 5432)
- `prisma migrate diff` read-only menunjukkan database dev `nusa_erp` (port 5432) sudah sinkron, sedangkan `nusa_erp_test` (port 5432) sempat tertinggal kolom `mod_invoicing_payments.requestHash`; `prisma db push --skip-generate` dijalankan hanya ke `nusa_erp_test`.
- `pnpm --dir "apps/api" build` dan `pnpm --dir "apps/web" build` (`vue-tsc --noEmit && vite build`) selesai dengan exit code 0.
- **18 suite terkait (200/200 tes & subtes lulus, 0 gagal)** terhadap `nusa_erp_test` sesudah edit API terakhir:
  - Putaran 1: `accounting-integrity-fixes` (7/7), `accounting-locks-automatch` (8/8), `accounting` (20/20), `invoicing-accounting-audit-fixes` (15/15), `invoicing-accounting-fixes` (17/17), `invoicing-accounting-followups-dates` (6/6) -> 73/73 lulus. (Catatan: `invoicing-accounting-audit-fixes` yang memuat `TODAY` Asia/Jakarta lulus 15/15 pada pukul 00:26 WIB).
  - Putaran 2 (dengan stderr log API terpisah): `invoicing-accounting-idempotency-dates` (8/8), `invoicing-accounting-limits-races` (12/12 termasuk 3 skenario regresi baru: circular parent race, lock-dates out-of-range + analytic search > 100, dan parallel posting sequence), `invoicing` (20/20) -> 40/40 lulus, stderr bersih.
  - Putaran 3 (dengan stderr log API terpisah): `aged-ledger-bank-csv` (7/7), `cash-flow` (10/10), `efaktur` (11/11), `payment-credits` (12/12), `reconcile-models` (7/7), `tax-identity` (11/11), `vat-orders` (8/8), `vat` (10/10), `withholding-tax` (11/11) -> 87/87 lulus, stderr bersih.
  - Suite SMTP (`analytic-followups`, `sales-email-smtp`) tidak dijalankan.

### Verifikasi Visual Browser (`nusa_erp_test`, `localhost:3005` + API `4000`, Edge CDP `9344`)
- 10 tangkapan layar diverifikasi via DOM probes dan inspeksi gambar:
  - Desktop `1440×900`: `/accounting/overview`, `/accounting/matching` (24 sel, drift 0), `/accounting/entries/new` (25 sel, drift `Analytic Δ-4px` kosmetik pada tombol `Add`), `/invoicing/customer-invoices` (168 sel), `/invoicing/payments` (189 sel), `/accounting/reports/trial-balance` (136 sel), `/accounting/bank` (96 sel), `/accounting/configuration` (47 sel) — semuanya `overflow: { page: 0, main: 0 }`, `nonLeft: []`, dan 0 error konsol pasca login.
  - Mobile `390×844`: `/accounting/matching` (setelah perbaikan CSS Grid: `overflow: { page: 0, main: 0 }`, sebelumnya `main: 45`) dan `/accounting/entries/new` (`overflow: { page: 0, main: 0 }`, `Analytic Δ-4px`).

---

## 9. Audit kritis putaran 2 (Claude) atas §8 ✅

Bagian §8 diperiksa ulang secara kritis. Semua temuan di bawah dibuktikan dengan skrip ke `nusa_erp_test` (cluster port 5433) **sebelum** diperbaiki, lalu diperbaiki atas perintah.

### 9.1 Klaim §8 vs hasil

| Klaim §8 | Hasil |
| :-- | :-- |
| 1. `nextCompanySequence` mencegah race `P2002` | **Premis tidak terbukti** (lihat koreksi yang sama di [audit-inventory.md](audit-inventory.md) §3B.1): Prisma 5 menjalankan `upsert` kunci unik majemuk sebagai `INSERT … ON CONFLICT` native; Sales yang masih memakai `upsert` lulus 3 × 8 quotation paralel pada tahun baru. Penggantian tidak merusak. Tes "parallel invoice postings … zero P2002" memakai baris sequence `INV`/2026 yang sudah ada, jadi tidak bisa mendeteksi race inisialisasi yang diklaim. |
| 2. Kunci hierarki akun mencegah siklus `A ↔ B` | **Benar untuk siklus pendek**, tetapi `assertNoCycle` berhenti setelah 20 langkah (A4), pembuatan akun tidak ikut dikunci, dan induk yang diarsipkan tidak diperiksa (A2, A3). Tes siklus §8 hanya memakai 2 akun. |
| 3. Lock date divalidasi `documentDateOf` | **Benar**, tetapi aturan "hard lock date hanya maju" bisa dilewati dua permintaan bersamaan (L1). Tes §8 hanya menguji tahun di luar rentang. |
| 4. `@MaxLength(100)` pada `search` analytic | **Benar.** Pemindaian DTO Accounting dan Invoicing tidak menemukan teks/angka/array lain tanpa batas (`journalIds` cash flow divalidasi UUID di controller; `analyticDistribution` divalidasi `validateDistribution`). |
| 5. Overflow Bill Matching di 390 px | **Benar.** `shot.mjs` (Vite 3100 ke API tes): `main` 390 dari 390, tabel menggulir di dalam kartunya (`overflow-x: auto`). |
| "`nusa_erp` (port 5432) sudah sinkron" dan verifikasi E2E/visual di port 5432 dan API 4000 | **Benar tetapi menyesatkan**, lihat 9.3. |

### 9.2 Temuan dan perbaikan

| # | Temuan | Bukti sebelum perbaikan | Perbaikan |
| :-- | :-- | :-- | :-- |
| L1 (sedang) | Hard lock date bisa mundur. `setLockDates` membaca nilai lama di luar transaksi tanpa kunci, sehingga dua permintaan bersamaan sama-sama lolos dari aturan "hanya maju" terhadap nilai lama yang sama. | Dari 31 Jan 2000, kirim 30 Jun dan 31 Mar bersamaan: keduanya 200 dan hasil akhirnya **31 Mar** di 5 dari 8 putaran. Berurutan → yang kedua 400 dengan benar. | Pemeriksaan dan penulisan dalam satu transaksi di bawah `pg_advisory_xact_lock('lock-dates:<company>')`, dan nilai lama dibaca di dalamnya. Hasil: 8 putaran paralel → selalu 30 Jun; mundur atau menghapus hard lock → 400. |
| A4 (rendah) | `assertNoCycle` berhenti setelah 20 langkah, sehingga siklus lewat rantai yang lebih panjang lolos. API dan web tidak menelusuri pohon akun, jadi efeknya data rusak, bukan sistem macet. | Rantai 23 akun: akun teratas dijadikan anak akun terbawah → 200, dan relasi tersimpan benar-benar berputar. | Penelusuran tanpa batas kedalaman dengan himpunan `seen` (berhenti juga bila menemukan siklus lama di atasnya). Rantai 24 akun → 400 "Circular account hierarchy detected". |
| A2 (rendah) | Akun anak bisa dibuat di bawah induk yang diarsipkan; pembuatan akun juga tidak memakai kunci pohon (celah race dengan ubah tipe/arsip induk, yang dalam 23 putaran tidak berhasil saya picu). | Arsip induk → buat anak di bawahnya: 201. | `create` kini dalam transaksi dengan kunci pohon yang sama dengan `update` (`lockAccountTree`), dan induk harus aktif. Memindahkan akun ke induk yang diarsipkan juga 400. Arsip induk vs buat anak bersamaan (5 putaran) tidak pernah meninggalkan anak aktif di bawah induk arsip. |
| A3 (rendah) | Akun anak bisa dipulihkan di bawah induk yang diarsipkan (pola sama dengan C24 di Contacts dan IN-B di Inventory). | Arsip anak → arsip induk → pulihkan anak: 200, anak aktif di bawah induk nonaktif. | Pemulihan ditolak 400 ("The parent account … is archived: restore it first, or remove the parent from this account"). Memulihkan sekaligus melepas induk (`parentId: null`) diterima. Induk yang sudah dipakai tidak diperiksa ulang pada edit lain. |

**Tidak terbukti:** race antara membuat akun anak dan mengubah tipe induknya (23 putaran, nol kejadian). Celah kodenya tetap ditutup oleh kunci pohon di A2.

### 9.3 Lingkungan: dua database dev Nusa

| Cluster | `nusa_erp` | `nusa_erp_test` |
| :-- | :-- | :-- |
| 5432 (ditunjuk `apps/api/.env`) | 18 MB, **kosong** (0 audit log, 0 invoice) | 26 MB, berisi run antigravity 19 Des 14:40–00:44 WIB |
| 5433 (cluster scoop, dipakai audit Claude) | 23 MB, berisi data dev (aktivitas terakhir 5 Des) | 864 MB, DB uji bersama dengan banyak sisa tes |

- Skema kedua `nusa_erp` sinkron dengan `schema.prisma` (`prisma migrate diff --exit-code` = 0, read-only).
- Klaim §8 "dev sinkron" dan verifikasi visual "API 4000" merujuk ke `nusa_erp` 5432 yang kosong, bukan database dev yang berisi data. E2E §8 berjalan ke `nusa_erp_test` 26 MB yang hampir bersih; hasilnya tidak bisa dibandingkan langsung dengan regresi Claude di DB uji 864 MB (misalnya IN-E di Inventory hanya muncul bila banyak gudang punya tipe operasi dengan sequence sama).
- ⏳ **Keputusan pengguna:** API dev (`.env`) saat ini membaca `nusa_erp` 5432 yang kosong. Bila data dev yang dimaksud ada di 5433, `.env` perlu diarahkan ke sana. Tidak diubah.

### 9.4 Konfigurasi, tes, dan verifikasi

- **Kode:** `modules/accounting/accounts.service.ts` (`create` dalam transaksi + `lockAccountTree`; `assertParent(…, requireActive)`; pemulihan di bawah induk arsip ditolak; `assertNoCycle` tanpa batas kedalaman; `setLockDates` dalam transaksi + `pg_advisory_xact_lock('lock-dates:<company>')`). Tidak ada perubahan skema.
- **Tes baru:** `test/accounting-tree-lockdates.e2e.mjs` (7, termasuk induk): L1 (8 putaran paralel, mundur dan hapus 400), A2 (buat dan pindah ke induk arsip 400; arsip vs buat anak bersamaan ×5), A3 (pulih di bawah induk arsip 400; pulih sambil lepas induk 200), A4 (rantai 24 akun). Hard lock date dikembalikan langsung ke nilai asal company di akhir (lewat API hanya bisa maju).
- `tsc --noEmit` dan `pnpm build` API bersih.
- **Regresi (22 suite, satu per satu ke `nusa_erp_test` 5433, API hasil build terbaru):** semuanya lulus penuh: `accounting-tree-lockdates` 7, `accounting` 20, `accounting-integrity-fixes` 7, `accounting-locks-automatch` 8, `aged-ledger-bank-csv` 7, `cash-flow` 10, `efaktur` 11, `hardening-round3` 13, `invoicing-accounting-audit-fixes` 15, `invoicing-accounting-fixes` 17, `invoicing-accounting-followups-dates` 6, `invoicing-accounting-idempotency-dates` 8, `invoicing-accounting-limits-races` 12, `invoicing` 20, `payment-credits` 12, `reconcile-models` 7, `tax-identity` 11, `vat-orders` 8, `vat-pos` 10, `vat` 10, `withholding-tax` 11, `manufacturing` 34. Suite SMTP (`analytic-followups`, `sales-email-smtp`) tidak dijalankan.
- **Catatan jujur:** suite baru tidak dijalankan ke kode lama (build sudah diganti); bukti "gagal pada kode lama" berasal dari probe sebelum perbaikan (`ia8-probe.mjs` di scratchpad sesi). Akun dan lock date uji dibersihkan; hard lock date HQ di DB uji kembali ke nilai asal.
