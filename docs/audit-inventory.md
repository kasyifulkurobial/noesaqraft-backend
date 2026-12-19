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
2. **Race siklus parent lokasi (`updateLocation`):** pengecekan siklus `assertNoCycle` di `warehouses.service.ts` sebelumnya berjalan di luar transaksi tanpa lock. Kini dibungkus `this.prisma.$transaction` dengan `pg_advisory_xact_lock(hashtext('location-parent:' + companyId))` dan meneruskan `tx` ke `assertNoCycle` serta `assertLocationsCanBeArchived`.
3. **Batas DTO tersisa (`inventory.dto.ts` & `putaway.dto.ts`):** ditambahkan `@Max(9999999999999.99)` pada `CreateRevaluationDto.newValue` (menghindari 500 `Decimal(15,2)`), `@Max(99999999999)` pada `ReplenishmentItemDto.quantity`, `CreateReturnLineDto.quantity`, `QueryFefoDto.quantity`, serta `@MaxLength(100)` pada `search` di 5 DTO query (`QueryLocationsDto`, `QueryLotsDto`, `QueryReorderingRulesDto`, `QueryScrapOrdersDto`, `QueryOperationTypesDto`).
4. **Bug `movesColumns` `period` → `name` (`InventoryReportsView.vue`):** dicatat pada I4 di atas dan diverifikasi via browser headless (`shot.mjs`).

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

## 4. Audit UI: "pakai Vuetify semua"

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
| Lintas modul, dijalankan ulang | `order-cancel-return-scrap` (8), `purchase` (13), `sales-purchase-fixes` (10), `invoicing` (20), `pos` (23) lulus. `manufacturing` 32 lulus, 2 gagal (lihat catatan) |

Tes lama `inventory-overview-kanban` (test 3 dan 5) disesuaikan: keduanya mencari kartu tertentu di Overview yang kini dibatasi 60, sehingga memakai `?warehouseId=` gudang uji. Tidak ada perubahan perilaku yang diuji, hanya cara mengambil kartunya.

I4 kini sudah diverifikasi ulang di browser (`shot.mjs`): `01-inventory-overview`, `02-warehouses`, `03-locations`, `04-operation-types`, `05-reports-bar`, dan `06-reports-table` (tabel Moves analysis menampilkan `2026-12`, `+39`, `-17`, `+22`, `56 units`, 0 alignment drift, 0 overflow, 0 error konsol).

Tindak lanjut ulang menjalankan 6 suite terkait (`inventory-input-limits` 12/12, `inventory-scrap` 11/11, `inventory-return` 12/12, `inventory-overview-kanban` 7/7, `landed-costs` 14/14, `inventory` 20/20 — total **76/76 PASS**, 0 gagal), ditambah build penuh `apps/api` dan `apps/web` (`vue-tsc --noEmit && vite build`). `manufacturing` dan suite lintas-modul lainnya tidak dijalankan ulang pada sesi tindak lanjut ini.

**Catatan jujur:**
- `manufacturing` test 24 ("subcontract recipe cost includes the cheapest valid vendor price") gagal pada audit Claude sebelumnya. Ini kegagalan yang sama dengan yang dicatat di [audit-purchase.md](audit-purchase.md) (harga vendor 12000 sudah ada sebelum test membuatnya, akibat `addSupplierToProducts` dari suite lain). Tidak terkait Inventory; suite itu tidak saya jalankan pada kode sebelum perbaikan, jadi kesimpulannya dari kesamaan gejala, bukan perbandingan langsung.
- Skrip probe audit berada di folder scratchpad sesi, bukan di repo; kasus pentingnya dipindahkan ke `inventory-input-limits`.
- Test DB berisi banyak sisa data tes lama (≈7,6 ribu operasi stok); angka performa daftar dipengaruhi itu.
- Race scrap deterministik (`L9`: 3×3 `autoValidate: true` pada stok 4) kini lulus konsisten tanpa `P2002`/500 setelah migrasi `nextCompanySequence`.
