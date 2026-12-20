# Audit Inventory — temuan, perbaikan, dan alur akhir

Dokumen ini merangkum audit modul **Inventory**: pemeriksaan ulang klaim laporan antigravity ("6 P0 & 12 P1 selesai diperbaiki, 104/104 E2E + 10/10 Visual QA PASS"), temuan baru, perbaikan, dan hal yang sengaja tidak diubah. Formatnya mengikuti [audit-purchase.md](audit-purchase.md).

- **Cara audit:** membaca kode (controller, service, DTO, schema, view web), menjalankan seluruh suite e2e Inventory, lalu membuktikan kecurigaan dengan skrip terhadap `nusa_erp_test` **sebelum** memperbaiki. Perbaikan dikerjakan atas perintah (temuan 1–4, lalu 5–6).
- **Skill:** hanya `/nusa-repo-context` yang dijalankan sebagai skill. Daftar lain (authz, IDOR, business logic, race, SQLi, XSS, CORS/CSRF, validasi, Postgres, a11y) dipakai sebagai checklist.
- **Legenda status:** ✅ diperbaiki dan diuji · ⚙️ sesuai Odoo 19 (bukan bug) · ⏳ sengaja tidak diubah (dengan alasan) · ➖ di luar cakupan.
- Semua tes dan probe dijalankan ke `nusa_erp_test`. Database dev `nusa_erp` tidak disentuh; tidak ada perubahan skema.
- **Yang tidak dilakukan:** Visual QA antigravity tidak diulang menyeluruh (halaman Vite dev beberapa kali kosong saat dimuat pertama kali), dan pemindaian a11y hanya mencakup sebagian halaman.

---

## 1. Ringkasan

| Kelompok | Temuan | ✅ | ⚙️ | ⏳ |
| :-- | --: | --: | --: | --: |
| Input berlebih → 500 | 1 (+ tindak lanjut) | 1 | 0 | 0 |
| Race condition (landed cost, sequence, lokasi) | 1 (+ tindak lanjut) | 1 | 0 | 0 |
| Integritas lot | 1 | 1 | 0 | 0 |
| UI (slot tabel mati & `key` kolom Moves) | 1 (+ tindak lanjut) | 1 | 0 | 0 |
| Performa daftar tanpa batas | 1 | 1 | 0 | 0 |
| Tanggal ekstrem | 1 | 1 | 0 | 0 |
| Audit kritis putaran 2 (§3C: arsip gudang, restore & kode lokasi, batas `search`, tipe operasi default) | 5 | 5 | 0 | 0 |

Hasil pemeriksaan yang **aman** (diuji, tidak perlu perubahan):

- **Otorisasi:** 31 endpoint tulis ditolak 403 untuk user `inventory.read` saja. Permission silang (receipts, deliveries, transfers, adjustments, warehouses, landed-costs, reports) tidak saling menggantikan. `PUT` operasi memberi 400 dari DTO sebelum pemeriksaan permission, bukan bypass.
- **Kebocoran biaya:** user read-only mendapat `null` untuk `unitCost`, `totalValue`, `totalValuation`, `totalCost`; `/stock`, `/valuation`, `/moves-analysis` memberi 403 tanpa `inventory.reports.read`.
- **Isolasi company:** user JKT01 mendapat 404/400 untuk semua id HQ (baca, tulis, PDF, referensi silang di body).
- **Race:** 5× validate satu operasi → 1 menang; oversell tidak terjadi; scrap validate/cancel/delete, return paralel, validate melawan cancel konsisten.
- **Logika bisnis:** dokumen DONE tidak bisa divalidasi ulang, dibatalkan, atau dihapus; UoM beda kategori ditolak; lot wajib; lot kedaluwarsa butuh konfirmasi; serial qty > 1 ditolak; siklus lokasi ditolak; arsip lokasi bersaldo ditolak; lot dan rule duplikat → 409; pembulatan landed cost pas; draft receipt dan produk non-landed-cost ditolak.
- **Injeksi dan web:** SQL injection (`sortBy`, `type`, search), XSS (tidak ada `v-html`), CSRF/CORS (origin asing 403, cookie `HttpOnly; SameSite=Lax`).

---

## 2. Klaim laporan antigravity vs hasil

| Klaim | Hasil |
| :-- | :-- |
| 104/104 E2E | **Benar, dan sekarang lebih banyak.** 18 suite Inventory + landed-costs lulus **190/190** sebelum perbaikan. |
| 6 P0 selesai | P0-01, 03, 04, 05, 06 terbukti di kode. **P0-02** (slot `cell:<key>` pada `DataTable`) **belum lengkap**: `InventoryReportsView` masih memakai `#cell-…` (temuan 4, kini ✅). |
| 12 P1 selesai | P1-01 s/d P1-11 sesuai di kode (guard permission, input Expiration Date, `backorderPolicy`, Run Scheduler, tombol Scrap, Adjust Stock, cek modul purchase, tanpa `alert()` dan `align: 'right'`, N+1 hilang). Angka P1-05 s/d P1-08 tidak dihitung ulang. **P1-12** (over-receipt diblokir) tidak diubah; memang hanya rekomendasi. |
| 10/10 Visual QA | Sebagian terkonfirmasi: 36 route yang berhasil dirender punya tabel rata kiri, tanpa overflow, tanpa error konsol. |

---

## 3. Temuan dan perbaikan

### I1 — Input berlebih menghasilkan 500 ✅ (medium)
Dibuktikan dengan skrip sebelum diperbaiki.

| Input | Sebelum | Perbaikan |
| :-- | :-- | :-- |
| Scrap `quantity` 1e12 dan 99.999.999.999 | 500 | `@Max(99999999999)` pada DTO; nilai `quantity × biaya` yang melebihi `Decimal(15,2)` ditolak 400 saat dibuat (`assertStockValueFits`) |
| Scrap `origin` 5000 karakter (kolom `VarChar(120)`), `reason` (kolom `VarChar(255)`) | 500 | `@MaxLength(120)` dan `@MaxLength(255)` (juga `reason` saat validate) |
| Reordering rule `maxQuantity` 1e15, `multipleQuantity` 1e12, `leadTimeDays` 1e10 | 500 | `@Max(999.999.999)` untuk tiga kuantitas, `@Max(9999)` untuk lead time, di create dan update |
| Receipt 99.999.999.999 pcs @1000 | draft 201, **validate 500** (nilai melebihi `Decimal(15,2)`) | `InventoryValuationService.recordOperationValuation` menolak 400 "stock value is too large" sebelum menulis movement dan layer; transaksi di-rollback, stok tidak berubah |
| Landed cost yang membuat nilai layer melebihi kolom | 500 | pemeriksaan yang sama pada `newTotal` layer |

Batas nilai: `10.000.000.000.000` (satu sen di atas isi maksimum `Decimal(15,2)`), sama dengan Purchase.

### I2 — Validate landed cost paralel menghasilkan 500 ✅ (medium)
- **Bukti:** 4 request validate untuk satu landed cost → status `500,500,200,500`. Data konsisten (biaya 300 diterapkan sekali).
- **Penyebab:** satu-satunya transaksi `Serializable` di kode. Konflik tulis Prisma (`P2034`) pada `stockValuationLayer.update` tidak dipetakan oleh filter global, sehingga menjadi 500.
- **Perbaikan:** `validate` membungkus transaksi dan memetakan `P2034` ke `409 Conflict` dengan pesan yang sama dengan konflik versi ("changed by someone else, reload"). Isolasi `Serializable` tetap dipertahankan. Hasil: satu 200, lainnya 4xx.

### I3 — Retur menerima nomor lot bebas ✅ (low-medium)
- **Bukti:** retur delivery lot `LA` dengan `lotNumber: FORGED-…` divalidasi dan membuat stok di lot yang tidak pernah dikirim atau diterima.
- **Perbaikan:** baris retur selalu mewarisi lot baris asal. `lotNumber` yang dikirim dan berbeda dari lot asal ditolak 400 ("must be returned in its original lot"); baris asal tanpa lot menolak lot apa pun. Mengirim lot yang sama atau tidak mengirim apa-apa tetap diterima. Di web, kolom Lot/Serial pada dialog Return kini `readonly`.
- ⚠️ **Keputusan perlu dikonfirmasi:** Odoo 19 tidak memaksa ini; baris retur di Odoo menyalin lot tetapi pengguna boleh mengubahnya pada picking retur (untuk receipt yang membuat lot). Saya memilih aturan lebih ketat karena nomor lot bebas membuat stok di lot fiktif. Kalau Anda ingin perilaku Odoo (lot bebas), aturan ini bisa dilonggarkan menjadi "lot harus sudah ada untuk produk itu".

### I4 — Tampilan Table `InventoryReportsView` memakai slot mati & key kolom Moves keliru ✅ (low)
- **Penyebab:** `DataTable` hanya merender slot `cell:<key>`, sedangkan view memakai `#cell-inQty`, `#cell-outQty`, `#cell-netQty`, `#cell-totalQty`, `#cell-percentage`; warna dan tanda +/− tidak pernah tampil. Kelas bug yang sama dengan P0-02. Selain itu, inspeksi browser (`shot.mjs`) setelahnya menemukan bug kedua: `movesColumns` memakai `key: 'period'`, padahal `currentTabRawList` memetakan periode ke field `name: t.period`, sehingga sel `Period / Month` merender `"—"`.
- **Perbaikan:** diganti `#cell:<key>` dan `movesColumns[0].key` diperbaiki dari `'period'` ke `'name'`. Kunci kolom (`name`, `inQty`, `outQty`, `netQty`, `totalQty`, `percentage`) cocok dan sudah diverifikasi langsung di browser (`06-reports-table.png`).

---

## 3B. Tindak lanjut audit kritis & penambalan celah lanjutan ✅

Setelah pemeriksaan ulang terhadap laporan ini, ditemukan dan diperbaiki 4 celah tambahan (termasuk 1 temuan UI dari verifikasi visual I4 di atas):

1. **Race inisialisasi `CompanyDocumentSequence` (`STOCK_SCRAP_OP`, `STOCK_SCRAP`, `STOCK_OP`, `LANDED_COST`):** keempat jalur sebelumnya memakai `tx.companyDocumentSequence.upsert(...)` yang rentan `P2002` saat dua transaksi paralel membuat urutan baru pada tahun berjalan (penyebab hasil non-deterministik pada catatan race scrap). Kini diganti helper atomik SQL `nextCompanySequence` (`src/common/sql/company-sequence.ts`, `INSERT INTO core_document_sequences ... ON CONFLICT ("companyId", type, year) DO UPDATE ... RETURNING "lastNumber"`).
   - ⚠️ **Koreksi (audit kritis putaran 2, §3C):** premis butir ini **tidak terbukti**. Prisma 5 menjalankan `upsert` dengan kunci unik majemuk (`companyId_type_year`, nilai `create` sama dengan `where`) sebagai `INSERT … ON CONFLICT` native, jadi tidak ada `P2002`. Bukti: Sales masih memakai `upsert`, dan 3 × 8 quotation paralel pada tahun yang belum punya baris sequence (2093–2095) **semuanya 201** dengan nomor unik 000001–000008. Penggantian ke `nextCompanySequence` tidak salah dan tidak merusak, hanya tidak diperlukan. Penjelasan "penyebab hasil non-deterministik race scrap" juga tidak didukung bukti. Selain itu, L9 tidak mungkin memicu race sequence karena baris `STOCK_SCRAP`/2026 sudah ada; yang diuji L9 adalah oversell.
2. **Race siklus parent lokasi (`updateLocation`):** pengecekan siklus `assertNoCycle` di `warehouses.service.ts` sebelumnya berjalan di luar transaksi tanpa lock. Kini dibungkus `this.prisma.$transaction` dengan `pg_advisory_xact_lock(hashtext('location-parent:' + companyId))` dan meneruskan `tx` ke `assertNoCycle` serta `assertLocationsCanBeArchived`.
3. **Batas DTO tersisa (`inventory.dto.ts` & `putaway.dto.ts`):** ditambahkan `@Max(9999999999999.99)` pada `CreateRevaluationDto.newValue` (menghindari 500 `Decimal(15,2)`), `@Max(99999999999)` pada `ReplenishmentItemDto.quantity`, `CreateReturnLineDto.quantity`, `QueryFefoDto.quantity`, serta `@MaxLength(100)` pada `search` di 5 DTO query (`QueryLocationsDto`, `QueryLotsDto`, `QueryReorderingRulesDto`, `QueryScrapOrdersDto`, `QueryOperationTypesDto`).
4. **Bug `movesColumns` `period` → `name` (`InventoryReportsView.vue`):** dicatat pada I4 di atas dan diverifikasi via browser headless (`shot.mjs`).
   - Catatan putaran 2: pemeriksaan lokasi di `updateWarehouse` (arsip gudang) saat itu **masih** di luar transaksi; klaim "diteruskan ke `tx`" hanya berlaku untuk `updateLocation`. Kini ikut diperbaiki (IN-A di §3C).
   - Catatan putaran 2: batas `search` hanya dipasang di 5 DTO; tiga query lain belum (IN-D di §3C).

### I5 — Daftar tanpa batas dan Overview berat ✅
- **Bukti:** locations 1.006 baris (350 KB), warehouses 726, operation types 2.179 (1,7 MB); Overview 1,7 MB dan 13.062 tombol (> 4 dtk). Angka dibengkakkan oleh sisa data tes (719 gudang di test DB), tapi tidak ada batasnya. Halaman daftar sebenarnya sudah memotong per halaman di browser; yang tidak terbatas adalah data yang dikirim.
- **Perbaikan API (kompatibel mundur):**
  - `GET /inventory/warehouses`, `/locations`, `/operation-types` menerima `page` dan `limit` (maks 200). Hanya bila salah satunya diberikan, jawabannya `{items, total, page, limit, totalPages}` (bentuk `PaginatedResult` modul lain); tanpa keduanya tetap array utuh, sehingga dropdown (±15 pemanggil di Sales, Purchase, POS, Manufacturing, form Inventory) tidak berubah. Pagination memakai urutan yang sama dengan sebelumnya (operation types kini ditambah `id` agar halaman tidak tumpang tindih).
  - Parameter baru: `search` pada warehouses (nama atau kode), `system=true|false` pada locations (menggantikan filter "Internal and transit / Virtual" yang sebelumnya di browser).
  - `GET /inventory/overview` menampilkan paling banyak **60 kartu** (`limit` 1–500, `warehouseId` untuk satu gudang plus kartu lintas-gudang). Respons mendapat `operationCardsTotal`. Angka tile dan hitungan di kartu tetap mencakup semua data. Aturan "operasi tanpa tipe diklaim kartu pertama" tetap dihitung atas seluruh kartu, jadi angka kartu tidak berubah karena batas. `core-manifest` (dua salinan) diubah identik.
- **Perbaikan web:** halaman Locations, Warehouses, dan Operation Types memakai paging server (indentasi lokasi dihitung dari kode `WH/Stock/A1`, karena satu halaman tidak memuat seluruh pohon). Overview: filter gudang (`v-select`, tampil bila gudang > 1), catatan "Showing 60 of N operation types", dan tombol **Show more** (+60).
- **Hasil (browser, test DB):** Overview 60 kartu, "Showing 60 of 2254", Show more menjadi 120; Locations "1 - 50 of 991", Warehouses "1 - 20 of 751", Operation Types "1 - 50 of 2254"; tabel rata kiri, tanpa error konsol. Respons Overview tanpa parameter: 52 KB, 0,5 dtk (sebelumnya 1,7 MB).
- ⏳ **Yang masih tanpa batas:** pemanggilan tanpa `page`/`limit` (dropdown gudang dan lokasi di form lain, filter gudang di halaman daftar). Dengan data nyata (puluhan gudang) kecil; di test DB tetap besar. Mengubahnya berarti mengganti dropdown itu dengan autocomplete server-side, dan itu dibiarkan.

### I6 — Tahun 0001 dan 2999 diterima ✅
`scheduledDate` operasi (buat dan edit) dan tanggal landed cost kini harus tahun 2000–2100, kalau tidak 400 "must be between 2000 and 2100". Aturannya dipindah ke helper bersama `common/document-date.ts` (`documentDateOf`), yang juga dipakai Purchase (`purchase-input.ts` mengekspornya ulang, perilaku Purchase tidak berubah). Tanggal kedaluwarsa lot tidak dibatasi (di luar temuan; tidak 500).

---

## 3C. Audit kritis putaran 2 (Claude) ✅

Laporan §3B diperiksa ulang secara kritis. Ketiga suite tambahan antigravity memang lulus (`inventory-input-limits` 12/12). Temuan berikut dibuktikan dengan skrip ke `nusa_erp_test` **sebelum** diperbaiki, lalu diperbaiki atas perintah.

| # | Temuan | Bukti sebelum perbaikan | Perbaikan |
| :-- | :-- | :-- | :-- |
| IN-A (sedang) | Gudang yang diarsipkan masih bisa menerima dan mengirim stok. Lokasinya tetap aktif, sehingga pemeriksaan "tidak ada stok saat diarsipkan" bisa dilewati sesudahnya. Pemeriksaan itu juga berjalan di luar transaksi. | Receipt ke gudang arsip 201 dan validate 201 (stok 3 masuk), delivery 201. Anehnya, membuat sub-lokasi baru di gudang itu ditolak 400. | Mengikuti `stock.warehouse.write(active)` Odoo 19: dalam satu transaksi, semua lokasi dan tipe operasi gudang ikut diarsipkan (dan dipulihkan bersama gudang). Arsip ditolak bila masih ada stok, reservasi, atau operasi terbuka, **atau** bila tipe operasi gudang lain memakai lokasi gudang itu sebagai default ("… use a location of warehouse … as default source or destination"). |
| IN-B (rendah) | Lokasi anak bisa dipulihkan di bawah induk yang diarsipkan (pola sama dengan C24 di Contacts). | Arsip anak → arsip induk → pulihkan anak: 200, anak aktif di bawah induk nonaktif. | Pemulihan ditolak 400 bila induk (yang ada atau yang dikirim) atau gudangnya diarsipkan. Pemulihan dan arsip lokasi memakai lock `location-parent` yang sama dengan pindah induk, sehingga induk tidak bisa diarsipkan bersamaan saat anaknya dipulihkan. |
| IN-C (rendah) | Lokasi yang dipindah ke induk lain mempertahankan kode lamanya. Indentasi daftar lokasi (I5) dihitung dari kode, jadi pohonnya tampil salah. | Setelah dipindah ke Q, kode tetap `WH/STOCK/PP…/PC…`. | Kode lengkap ditulis ulang (`<kode induk>/<segmen>`; tanpa induk: kode gudang seperti saat dibuat) untuk lokasi itu **dan semua turunannya**, dengan menelusuri relasi induk, bukan kode lama. Kode yang sudah dipakai → 409 dan tidak ada yang berubah; kode > 60 karakter → 400. Odoo menghitung ulang `complete_name` dengan cara yang sama. |
| IN-D (rendah) | `search` pada landed-costs, eligible-operations, dan putaway-rules tanpa batas panjang. | 3000 karakter → 200 (tidak 500, hanya tidak konsisten). | `@MaxLength(100)` (101 karakter → 400). |
| IN-E (sedang, ditemukan saat regresi) | Tanpa gudang di order/operasi, tipe operasi default dipilih dengan `orderBy: sequence` saja. Banyak gudang punya `Receipts`/`Delivery Orders` dengan sequence yang sama, jadi pilihannya bergantung pada urutan fisik baris di PostgreSQL dan bisa berpindah gudang setelah baris tipe operasi mana pun di-update. | Tes IN-A versi awal meng-update tipe operasi gudang `WH` (lalu mengembalikan nilainya). Sesudahnya receipt PO tanpa gudang masuk ke `GBWWGDF/STOCK`, bukan `WH/STOCK` seperti sejak 8 Nov. Akibatnya `inventory` (14, 17), `confirmed-order-edit` (4, W3), `invoicing` (14), dan `manufacturing` (K1, K2) gagal karena stok ada di gudang lain. | Kesepuluh pencarian tipe operasi (`warehouses`, `stock-operations` service/repository, `operation-types`, `reordering-rules`) kini berurutan `sequence`, `createdAt`, `id`. Jadi gudang tertua menang, konsisten dengan `defaultStockLocationId`. Tes IN-A tidak lagi menyentuh tipe operasi bersama; tes IN-E meng-update tipe operasi pemenang lalu memastikan receipt dan delivery tetap memakainya. |

**Diperiksa dan aman:** `version` raksasa (3e9, 1e20) pada edit/validate operasi → 409; `page=1e12` di 13 daftar → 200; tanggal ekstrem (`+275760-09-13`, `+010000-01-01`) pada movements, moves-analysis, lot, dan baris receipt → 400.

**Koreksi klaim:** premis race sequence di §3B.1 tidak terbukti (lihat catatan di butir itu).

**Perilaku yang berubah:**
- Memulihkan gudang ikut memulihkan **semua** lokasinya, termasuk yang diarsipkan satu per satu sebelum gudangnya diarsipkan (perilaku Odoo).
- Gudang baru dari API tidak otomatis mendapat tipe operasi. Cascade tipe operasi diuji dengan tipe operasi yang dibuat untuk gudang uji.

---

## 4. Audit UI: "pakai Vuetify semua"

> **Pembaruan (audit kritis putaran 2):** daftar di bawah ini adalah keadaan saat audit pertama dan **sudah usang** untuk tabel. Semua tabel modul kini Vuetify (`v-table` lewat `DataTable` atau langsung); satu-satunya `<table>` mentah di web adalah tabel khusus pembaca layar di `components/common/ErpChart.vue`. Yang masih HTML mentah di Inventory dan Purchase adalah 27 `<button>` bergaya tautan (`link-btn`, `link-clear`, `inline-link`), tile statistik Overview, dan `kanban-card` di `StockOperationsListView`.

**Belum terpenuhi sepenuhnya.** Tidak diubah (di luar perintah; sebagian adalah keputusan seluruh proyek).

- **Form:** tidak ada `<input>`, `<select>`, `<textarea>` mentah di view Inventory. Semua kontrol form sudah Vuetify.
- **Tabel mentah (8):** `OperationLinesEditor`, `StockOperationDetailView` (`lines-table`), `LandedCostFormView` ×2, `LotDetailView` ×2, `ReplenishmentView`, legenda donut `InventoryReportsView`.
- **Tombol mentah:** `link-btn` (Lots, Valuation, LotDetail, ReorderingRules, Replenishment, Scrap, OperationDetail), `link-clear`, `inline-link`, tile `stat` di Overview, dan `kanban-card` di `StockOperationsListView` (tidak memakai `KanbanBoard` bersama).
- **Elemen buatan sendiri:** 4 `<ul>` di `LotDetailView`, 2 `<label>` di `WarehouseFormView`, SVG donut, span `badge`, `sku-chip`, `valuation-summary-pill`, `item-index-badge` (kandidat `v-chip`).
- **Komponen bersama lintas modul:** `DataTable` (tabel mentah), `FilterToolbar` (chip mentah), `ViewSwitcher` (tombol mentah). Mengubahnya memengaruhi semua modul, jadi perlu persetujuan terpisah.
- **a11y (sebagian):** ikon panah `v-select` tanpa nama dan baris `DataTable` yang bisa difokus tanpa `role` (komponen bersama).

---

## 5. Konfigurasi dan perubahan

- **Skema:** tidak ada perubahan. **Permission/env baru:** tidak ada.
- **Kode (I5/I6):** `list-paging.ts` (baru), `dto/inventory.dto.ts` (`QueryWarehousesDto`, `QueryOverviewDto`, `page`/`limit` pada query locations dan operation types), `warehouses.service.ts`, `operation-types.service.ts`, `inventory-reports.service.ts`, `operation-dashboard.ts` (`buildOperationCards(…, limit, warehouseId)`, `operationCardTotal`), `common/document-date.ts`, `core-manifest` (`operationCardsTotal`, dua salinan).
- **Kode (I1–I4 & tindak lanjut):** `src/common/sql/company-sequence.ts` (`nextCompanySequence`), `inventory-valuation.service.ts` (`assertStockValueFits`, diekspor dan dipakai Scrap dan Landed Costs), `landed-costs.service.ts` (`validate` → `validateInTx`, pemetaan P2034, `nextCompanySequence`), `scrap.service.ts` (`nextCompanySequence`), `stock-operations.repository.ts` (`nextCompanySequence`), `warehouses.service.ts` (`updateLocation` transaksional + `pg_advisory_xact_lock`), `stock-operations.service.ts` (`createReturn`), `dto/inventory.dto.ts`, `dto/putaway.dto.ts`.
- **Web:** `InventoryReportsView.vue` (slot `#cell:<key>` dan `movesColumns` `key: 'name'`), `ReturnPickingModal.vue` (lot `readonly`), `LocationsListView.vue`, `WarehousesListView.vue`, `OperationTypesListView.vue`, `InventoryOverviewView.vue`, `inventory.service.ts`.
- **Kode (putaran 2, §3C):** `warehouses.service.ts` (`updateWarehouse`: arsip/pulih lokasi dan tipe operasi dalam satu transaksi, tolak bila tipe operasi gudang lain memakai lokasinya; `updateLocation`: tolak pulih di bawah induk/gudang arsip, lock `location-parent` juga untuk arsip dan pulih, `recodeSubtree` menulis ulang kode lokasi dan turunannya, `P2002` → 409), `dto/landed-costs.dto.ts` dan `dto/putaway.dto.ts` (`@MaxLength(100)` pada `search`); urutan `sequence, createdAt, id` di semua `operationTypeConfig.findFirst` (IN-E). Tidak ada perubahan skema.

---

## 6. Cara menjalankan tes

API terhadap `nusa_erp_test` (`DATABASE_URL` harus berisi `_test`), satu suite per perintah:

```bash
API_URL=http://127.0.0.1:4101/api/v1 DATABASE_URL=…/nusa_erp_test node --test apps/api/test/<suite>.e2e.mjs
```

| Suite | Isi |
| :-- | :-- |
| `inventory-input-limits` (12 test: 9 awal + L8–L10 tindak lanjut) | I1 (scrap, reordering rule, receipt, revaluation, query `search` panjang), I2 (4 validate paralel: satu menang, tidak ada 5xx, biaya diterapkan sekali), I3 (lot palsu ditolak, lot asli dan tanpa lot diterima, tidak ada lot baru), I6 (tanggal operasi dan landed cost di luar 2000–2100), I5 (paging warehouses/locations/operation types, panggilan polos tetap array, batas `limit`, Overview dengan batas kartu, total, filter gudang), L9 (race scrap paralel 3×3 vs stok 4 `autoValidate`), L10 (race siklus lokasi A ↔ B paralel) |
| 18 suite lama (`inventory`, `-audit-fixes`, `-audit-fixes-p2`, `-costs-putaway`, `-fefo`, `-hierarchy`, `-lots-expiry`, `-operation-types`, `-overview-kanban`, `-reordering`, `-reservation`, `-return`, `-routes`, `-routing-analysis`, `-scrap`, `-standard-price-difference`, `-valuation`, `landed-costs`) | 190/190 lulus sebelum perbaikan dan **190/190 sesudah** (juga setelah I5/I6) |
| `inventory-products-purchase-followup` (baru, 10 test) | Putaran 2 untuk Inventory, Products, dan Purchase. Inventory: IN-A (gudang bersaldo ditolak; setelah dikosongkan, arsip ikut menonaktifkan lokasi dan tipe operasinya; receipt dan delivery ke gudang arsip 400; pulih memulihkan semuanya dan stok bisa masuk lagi; tipe operasi gudang lain yang memakai lokasinya memblokir arsip), IN-B (pulih di bawah induk arsip 400, sesudah induk dipulihkan 200), IN-C (kode lokasi dan cucunya mengikuti induk baru, lepas induk kembali ke kode gudang, bentrok kode 409 tanpa perubahan), IN-D (101 karakter 400, 100 diterima), IN-E (update baris tipe operasi pemenang tidak memindahkan receipt/delivery tanpa gudang) |
| Lintas modul, dijalankan ulang | `order-cancel-return-scrap` (8), `purchase` (13), `sales-purchase-fixes` (10), `invoicing` (20), `pos` (23) lulus. `manufacturing` 32 lulus, 2 gagal (lihat catatan) |

Tes lama `inventory-overview-kanban` (test 3 dan 5) disesuaikan: keduanya mencari kartu tertentu di Overview yang kini dibatasi 60, sehingga memakai `?warehouseId=` gudang uji. Tidak ada perubahan perilaku yang diuji, hanya cara mengambil kartunya.

I4 kini sudah diverifikasi ulang di browser (`shot.mjs`): `01-inventory-overview`, `02-warehouses`, `03-locations`, `04-operation-types`, `05-reports-bar`, dan `06-reports-table` (tabel Moves analysis menampilkan `2026-12`, `+39`, `-17`, `+22`, `56 units`, 0 alignment drift, 0 overflow, 0 error konsol).

Tindak lanjut ulang menjalankan 6 suite terkait (`inventory-input-limits` 12/12, `inventory-scrap` 11/11, `inventory-return` 12/12, `inventory-overview-kanban` 7/7, `landed-costs` 14/14, `inventory` 20/20 — total **76/76 PASS**, 0 gagal), ditambah build penuh `apps/api` dan `apps/web` (`vue-tsc --noEmit && vite build`). `manufacturing` dan suite lintas-modul lainnya tidak dijalankan ulang pada sesi tindak lanjut ini.

**Catatan jujur:**
- `manufacturing` test 24 ("subcontract recipe cost includes the cheapest valid vendor price") gagal pada audit Claude sebelumnya. Ini kegagalan yang sama dengan yang dicatat di [audit-purchase.md](audit-purchase.md) (harga vendor 12000 sudah ada sebelum test membuatnya, akibat `addSupplierToProducts` dari suite lain). Tidak terkait Inventory; suite itu tidak saya jalankan pada kode sebelum perbaikan, jadi kesimpulannya dari kesamaan gejala, bukan perbandingan langsung. **Sudah diperbaiki (20 Des, atas perintah):** penyebabnya tes yang usang, bukan kode. Test 22 mengonfirmasi PO penjahit untuk kemeja seharga 12.000, dan Purchase mendaftarkan harga itu (`addSupplierToProducts`, paritas Odoo `_add_supplier_to_product`). Test 24 kini memastikan harga otomatis itu ada (tepat satu, 12.000, dan sudah ikut menghitung biaya resep), lalu menghapus harga penjahit untuk kemeja sebelum menguji aturan biaya dari nol. `manufacturing` lulus 34/34 dua kali berturut-turut.
- Skrip probe audit berada di folder scratchpad sesi, bukan di repo; kasus pentingnya dipindahkan ke `inventory-input-limits`.
- Test DB berisi banyak sisa data tes lama (≈7,6 ribu operasi stok); angka performa daftar dipengaruhi itu.
- Race scrap deterministik (`L9`: 3×3 `autoValidate: true` pada stok 4) kini lulus konsisten tanpa `P2002`/500 setelah migrasi `nextCompanySequence`. Koreksi putaran 2: L9 tidak bisa memicu `P2002` sequence (lihat §3B.1); yang konsisten adalah penolakan oversell.

**Regresi putaran 2 (sesudah §3C, termasuk IN-E):** 46 suite dijalankan satu per satu ke `nusa_erp_test`. Semua lulus penuh kecuali `manufacturing` 32/34 (test 24, kegagalan lama yang sama dengan catatan di atas). Rinciannya: `inventory-products-purchase-followup` 11/11, 19 suite Inventory + `landed-costs` (termasuk `inventory` 20/20 dan `inventory-routes` 6/6), 6 suite Products, 8 suite Purchase, serta `sales-purchase-fixes`, `confirmed-order-edit`, `order-cancel-return-scrap`, `invoicing`, `invoicing-accounting-audit-fixes`, `invoicing-accounting-limits-races`, `pos`, `pos-loyalty-restaurant`, `sales`, `sales-credit-limit-hardening`, dan `hardening-round3`.

**Catatan jujur putaran 2:**
- Regresi pertama (sebelum IN-E diperbaiki) menunjukkan kegagalan di `inventory`, `confirmed-order-edit`, `invoicing`, dan `manufacturing`. Penyebabnya adalah tes IN-A versi awal yang mengubah urutan fisik tipe operasi `WH`, sehingga bug IN-E terungkap. Sesudah perbaikan, keempatnya lulus.
- Empat tes lama meniru aturan server dengan `orderBy: { sequence: 'asc' }` saja dan selama ini lulus karena kebetulan urutan baris: `inventory-routes`, `inventory-operation-types`, `inventory-overview-kanban`, `hardening-round3`. Keempatnya disamakan dengan aturan baru (`sequence, createdAt, id`); `inventory-routes` sempat gagal sebelum disamakan.
- Delapan suite mengunci `DATABASE_URL` ke port **5432** di dalam file (menimpa env): `inventory-lots-expiry`, `-operation-types`, `-overview-kanban`, `-reordering`, `-return`, `-scrap`, `product-packagings`, `products-audit-fixes`. Di mesin ini PostgreSQL Nusa ada di 5433, sehingga Prisma di dalam tes membaca database lain dan gagal di langkah lookup. Untuk regresi, suite itu awalnya dijalankan lewat salinan sementara; cleanup-nya hanya menghapus id yang dibuatnya sendiri (`{ in: [...] }`), jadi tidak ada penghapusan massal di 5432. **Sudah diperbaiki (atas perintah):** kedelapan file kini memakai `process.env.DATABASE_URL || '…5432…'` seperti suite lain, dan helper `test/start-test-api.mjs` (yang juga mengunci 5432 dan port 4100) kini mengambil `DATABASE_URL`/`PORT` dari env serta menolak DB yang bukan `*_test`. Dijalankan langsung ke 5433: `inventory-lots-expiry` 11/11, `-operation-types` 10/10, `-overview-kanban` 7/7, `-reordering` 12/12, `-return` 12/12, `-scrap` 11/11, `product-packagings` 16/16, `products-audit-fixes` 8/8; API tes untuk putaran ini dinyalakan lewat helper itu.
- Fixture `inventory-products-purchase-followup` terhapus bersih (0 produk, gudang, lokasi, template, harga vendor tersisa).
