# Audit Purchase — temuan, perbaikan, dan alur akhir

Dokumen ini merangkum audit modul **Purchase**: pemeriksaan ulang klaim laporan antigravity ("P0 & P1 selesai diperbaiki, E2E + Visual QA PASS"), temuan baru, perbaikannya, dan alur yang berlaku sesudahnya. Formatnya mengikuti [audit-contacts-sales.md](audit-contacts-sales.md).

- **Cara audit:** membaca kode (controller, service, repository, DTO, schema, modul lintas-modul yang menjawab hook Purchase, view web), menjalankan seluruh suite e2e Purchase yang ada, lalu membuktikan kecurigaan dengan skrip terhadap `nusa_erp_test` **sebelum** memperbaiki. Perbaikan baru dikerjakan atas perintah.
- **Skill:** hanya `/nusa-repo-context` yang dijalankan sebagai skill. Daftar lain (authz, IDOR, business logic, race, SQLi, XSS, CORS/CSRF, validasi, Postgres, a11y) dipakai sebagai checklist.
- **Legenda status:** ✅ diperbaiki dan diuji · ⚙️ sesuai Odoo 19 (bukan bug) · ⏳ sengaja tidak diubah (dengan alasan) · ➖ di luar cakupan.
- Semua tes dijalankan ke `nusa_erp_test`. Database dev `nusa_erp` tidak di-reset; ia hanya menerima tiga indeks aditif (lihat §5).
- **Yang tidak dilakukan:** Visual QA antigravity tidak diulang secara menyeluruh. Satu-satunya pengecekan browser adalah keyboard dan fokus kartu Kanban (P6-e).

---

## 1. Ringkasan

| Kelompok | Temuan | ✅ | ⚙️ | ⏳ |
| :-- | --: | --: | --: | --: |
| Otorisasi | 1 | 1 | 0 | 0 |
| Validasi input / 500 | 8 | 8 | 0 | 0 |
| Race condition | 1 | 1 | 0 | 0 |
| Laporan analisis | 3 | 3 | 0 | 0 |
| Validasi data master | 5 | 4 | 1 | 0 |
| Arsitektur, performa, a11y | 7 | 6 | 0 | 1 |
| Audit kritis putaran 2 (P7: race harga vendor manual, tanggal filter, tile Overview) | 3 | 3 | 0 | 0 |

Hasil pemeriksaan yang **aman** (diuji, tidak perlu perubahan): isolasi company/tenant (user JKT01 mendapat 404 untuk order dan harga HQ, tidak bisa memakai vendor, produk, atau gudang company lain), kode pajak salah scope/nonaktif/milik company lain, ID baris milik order lain pada edit order terkonfirmasi, origin asing (403 CORS), SQL injection (`search`, `sortBy`), XSS (tidak ada `v-html`; PDF memakai pdfkit, bukan HTML), race confirm/cancel/update, penomoran dokumen paralel, optimistic lock `version`, kunci order (`isLocked`), ambang double validation termasuk edit order terkonfirmasi.

---

## 2. Klaim laporan antigravity vs hasil

| Klaim | Hasil |
| :-- | :-- |
| E2E PASS | **Benar.** 54/54 test di 6 suite Purchase lulus sebelum perbaikan apa pun. |
| P0: status/`invoiceStatus` setelah confirm, PPh tampil di UI, URL PDF, DELETE order, metadata paginasi | **Benar** (kode dan probe). |
| P1: lock/unlock, reset-to-draft, duplicate, `paymentTermId`, optimistic lock, `_add_supplier_to_product`, opsi `cancelAlternatives` | **Benar.** |
| P1: ambang double validation | **Benar.** |
| P1: SQL lintas modul di `PurchaseRepository.findById` | **Belum diperbaiki** saat audit; sekarang selesai (P6-b). |
| P1: permission mismatch | **Sebagian.** Rute tunggal konsisten, tapi jalur bulk bolong (P1). |
| P1: validation gaps | **Sebagian.** Banyak sudah 400, tetapi masih ada 500 (P2). |

---

## 3. Temuan dan perbaikan

### P1 — Bulk action melewati permission ✅ (tinggi)
- **Bukti:** role dengan `purchase.read` + `purchase.manage` saja mendapat 403 pada `confirm`/`cancel`/`send` tunggal, tetapi `POST orders-bulk/{send|confirm|cancel}` memberi 201 dan order benar-benar berubah.
- **Penyebab:** `hasPermission()` di controller menganggap `purchase.manage` dan `*` setara dengan `update`/`confirm`/`cancel`, padahal `PermissionsGuard` pada rute tunggal memakai permission persis. Role bawaan aman; yang terkena role kustom.
- **Perbaikan:** `hasPermission()` memakai aturan yang sama dengan guard: permission persis atau role `system-admin`. `canApprove` memakai aturan yang sama. Permission `*` tidak lagi diterima (tidak dipakai di tempat lain).

### P2 — Input yang menghasilkan 500 ✅
Semuanya dibuktikan sebelum diperbaiki.

| Input | Perbaikan |
| :-- | :-- |
| `quantity`/`minQuantity` 1e12, `unitPrice`/harga vendor 1e14, `leadTimeDays` 3e9, `doubleValidationAmount` 1e20 | `@Max` pada DTO (kuantitas 999.999.999, harga dan ambang 9.999.999.999.999, lead time 9999, `sequence` 1.000.000) |
| `quantity × price` melebihi `Decimal(15,2)` meski tiap angka lolos | Service menolak dengan 400 "too large" untuk jumlah per baris dan total dokumen (`totalsOf`, `assertFitsMoney`) di buat, edit, edit order terkonfirmasi, dan alternatif |
| `vendorReference` > 100, `currencyCode` > 10 karakter (kolom `VarChar`) | `@MaxLength(100)`; `currencyCode` 3-10 huruf |
| Teks tanpa batas | notes dan syarat 20.000, deskripsi baris 10.000, alasan cancel (tunggal dan bulk) 255 sesuai counter di UI |
| `PUT pricelists/:id` dengan `unitPrice: null` dst. | `@ValidateIf(value !== undefined)` pada field wajib; `validFrom`/`validTo` tetap boleh `null` |
| `reports/analysis?startDate=abc`, `groupBy` tidak dikenal | Validasi di controller (400) |
| Body > ±100 KB dan JSON rusak mengembalikan 500 | Filter global ([http-exception.filter.ts](../src/common/filters/http-exception.filter.ts)) memetakan error 4xx body-parser: 413 dan 400. **Berlaku untuk semua modul**, termasuk Sales. |

Web: `maxlength` pada vendor reference (100) dan alasan cancel (255).

### P3 — Race pembuatan alternatif RFQ ✅
- **Bukti:** 3 request alternatif paralel dari RFQ yang belum punya grup menghasilkan 3 `alternativeGroupId` berbeda; perbandingan harga hanya menampilkan sebagian dokumen.
- **Penyebab:** backfill grup ke RFQ sumber memakai `update` tanpa syarat, sehingga tiap request menulis UUID-nya sendiri.
- **Perbaikan:** `updateMany` dengan syarat `alternativeGroupId IS NULL` (dibatasi tenant dan company), lalu grup yang berlaku dibaca ulang. Request pertama mengklaim grup, yang lain bergabung.
- ⚙️ Alternatif ganda ke vendor yang sama tidak diblokir, karena wizard Odoo membolehkannya.

### P4 — Laporan analisis ✅
- **Bucket bulan:** memakai `toISOString()` (UTC) sementara filter tanggal memakai hari Jakarta. Order 1 Jan 2037 03:00 WIB, difilter Januari, muncul di baris `2036-12`. Sekarang bulan Jakarta (`orderDate + interval '7 hours'`).
- **Skala:** semua order CONFIRMED dimuat ke memori. Sekarang satu query SQL per `groupBy` (satu baris per grup), tanggal di-bind dengan `utcTimestamp()`.
- **Presisi:** penjumlahan uang tidak lagi memakai float JavaScript; `Decimal` di database.
- **Paritas:** 12 hasil analisis (4 `groupBy` × 3 rentang, ±870 order) direkam sebelum dan sesudah. Rentang Jan-Nov 2026 identik; satu-satunya selisih angka adalah satu order yang ditambahkan suite lain di antara dua rekaman. Urutan baris bernilai sama kini ditentukan oleh id.

### P5 — Validasi data master ✅
| Aturan | Status |
| :-- | :-- |
| `validFrom` > `validTo` → 400 (juga pada edit, dinilai atas nilai akhir) | ✅ |
| Harga identik (vendor, produk, UoM, `minQuantity`, mata uang, periode) → 409; tier/periode/mata uang lain boleh; menyimpan di atas diri sendiri bukan duplikat | ✅ |
| Kode mata uang harus ISO 4217 (`Intl.supportedValuesOf('currency')`), disimpan kapital. Sebelumnya harga `idr` tidak pernah ditemukan untuk order IDR | ✅ |
| Tanggal order, estimasi tiba, dan masa berlaku harus tahun 2000-2100 | ✅ |
| Estimasi tiba sebelum tanggal order tetap diterima | ⚙️ Odoo tidak membatasinya |

Catatan: harga satu-pcs bisa sudah ada karena dibuat otomatis saat konfirmasi PO (`addSupplierToProducts`). Membuatnya manual lagi memberi 409; pengguna diminta mengedit harga yang ada.

### P6 — Arsitektur, performa, a11y & tindak lanjut celah lanjutan
| Butir | Status |
| :-- | :-- |
| a. Pencarian daftar: tiga indeks trigram (`documentNumber`, `vendorNameSnapshot`, `vendorReference`) dan batas 100 karakter (400 bila lebih) | ✅ |
| b. SQL lintas modul: raw SQL ke `mod_inventory_*` di `findById` dan `prisma.stockOperation`/`prisma.invoice` di `deleteOrder`. Kini lewat registry inti `OrderFulfilmentService` (Invoicing mendaftarkan jumlah diterima dan ditagih) dan hook baru `purchase-order.before-delete` (dijawab Inventory dan Invoicing, dalam transaksi yang sama dengan penghapusan) | ✅ |
| c. Metode repository tanpa tenant/company (`update`, `updateStatus`, `updateVendorPrice`, `deleteVendorPrice`, hapus baris, update baris) | ✅ kini `{ id, tenantId, companyId }` |
| d. Perbandingan harga membandingkan harga per satuan baris dan lintas mata uang | ✅ harga dibawa ke satuan dasar dan hanya dibandingkan dalam mata uang yang sama |
| e. Kartu Kanban daftar order hanya `div` dengan klik | ✅ diuji di Chrome. Perbaikan pertama (menambah `role="button"` + `tabindex` di dalam kartu) **salah**: `KanbanBoard` sudah membungkus tiap kartu dengan `listitem` yang bisa difokus dan terbuka dengan Enter/Spasi, sehingga tiap kartu punya dua tab stop (20 kartu = 40 Tab). Atribut tambahan itu dicabut; keyboard kini sepenuhnya dari wrapper bersama. Hasil: 20 kartu = 20 tab stop, Tab pindah ke kartu berikutnya, cincin fokus terlihat (outline 2 px), Enter, Spasi, dan klik membuka detail order |
| e2. `KanbanBoard` memakai `role="list"` pada `div` yang membungkus `section` kolom, dan `listitem` ada di dalam `section`, jadi struktur ARIA list > listitem tidak langsung | ✅ diperbaiki atas perintah di komponen bersama `KanbanBoard.vue` (dipakai 9 view). `role="list"` dicabut dari pembungkus luar. Tiap kolom adalah `section` berlabel, dan `div.cards` menjadi `list` hanya bila kolom punya kartu; teks "Empty" tidak lagi berada di dalam list. Diuji di Chrome pada Purchase Orders, Sales Orders, Quotations, dan Customer Invoices: `listitem` selalu anak langsung `list`, tidak ada anak list selain `listitem`, kolom kosong tanpa list, tab stop tetap satu per kartu, Enter membuka detail. Halaman Activities, CRM Forecast, Garment, Project, dan Subscriptions memakai komponen yang sama tetapi tidak dibuka di browser |
| f. Draft hasil reset dari CANCELLED tidak bisa dihapus bila punya receipt CANCELLED | ⏳ relasi `Restrict`, dokumen milik Inventory; Purchase tidak menghapusnya. Jalurnya: batalkan lagi |
| g. `findById` dipanggil berulang (bulk, confirm) | ⏳ tidak dioptimalkan; jumlah query hampir sama setelah pembacaan pindah ke registry |
| h. Tindak lanjut — `generateDocumentNumber` masih memakai `companyDocumentSequence.upsert` (`P2002` race pada tahun/company baru) | ✅ diganti helper atomik SQL `nextCompanySequence` (`src/common/sql/company-sequence.ts`). ⚠️ Koreksi putaran 2: race ini **tidak terbukti**. Prisma 5 menjalankan `upsert` kunci unik majemuk sebagai `INSERT … ON CONFLICT` native; Sales yang masih memakai `upsert` lulus 3 × 8 quotation paralel pada tahun baru (semua 201, nomor unik). Penggantian tidak merusak, hanya tidak diperlukan. |
| i. Tindak lanjut — query UUID `vendorId`/`productId` tidak divalidasi di `GET /orders`, `/pricelists`, `/pricelists/suggest` dan `type` di `/orders/:id/pdf` (menyebabkan 500 `P2023`) | ✅ validasi UUID & tipe PDF mengembalikan 400 |
| j. Tindak lanjut — `ConfirmPurchaseOrderDto.version` diabaikan di controller & `addSupplierToProducts` bisa membuat duplikat harga vendor saat konfirmasi paralel | ✅ `version` dicek sebelum transisi (409) dan `addSupplierToProducts` diserialkan per produk dengan `pg_advisory_xact_lock` + `Decimal` murni |

### P7 — Audit kritis putaran 2 ✅
`purchase-authz-validation` memang lulus 9/9 dan P6-i/P6-j terbukti di kode. Tiga celah ditemukan dan dibuktikan dengan skrip ke `nusa_erp_test` sebelum diperbaiki.

| # | Temuan | Bukti sebelum perbaikan | Perbaikan |
| :-- | :-- | :-- | :-- |
| PU-A (sedang) | Harga vendor yang identik bisa tersimpan ganda bila dikirim bersamaan. P6-j hanya mengunci harga otomatis saat konfirmasi PO; pemeriksaan duplikat P5 pada create/edit manual tidak dikunci. | 6 request paralel → `201,201,201,201,409,201`: **5 baris kembar**. Berurutan → 409. | Pemeriksaan duplikat dan penulisan (create **dan** edit) dalam satu transaksi di bawah kunci `vendor-price:<company>:<product>`, kunci yang sama dengan harga otomatis (`lockVendorPrices`). Hasil: 3 putaran × 6 request → tepat satu 201, sisanya 409; dua edit yang membuat dua harga menjadi identik → satu 200, satu 409. |
| PU-B (sedang-rendah) | Tanggal filter dengan tahun di luar 4 digit menghasilkan 500. `Date.parse` menerima `99999` dan `+010000-01-01`, lalu PostgreSQL menolaknya (`22009 time zone displacement out of range`). Inventory sudah menolak dengan `@IsDateString` (400). | `GET /purchase/orders?startDate=`/`endDate=`, `/reports/analysis`, `/pricelists/suggest?date=` → **500**. | Helper bersama `assertFilterDate` (`common/document-date.ts`): tanggal harus terbaca dan bertahun 1–9999, selain itu 400 `Invalid <param>`. Dipakai di kelima parameter itu. |
| PU-C (rendah, UI) | Tile Draft RFQs, RFQs sent, dan To approve di Purchase Overview membuka daftar RFQ yang sama tanpa filter. | Ketiganya memanggil `navigateToRfqs()` tanpa parameter. | Tiap tile membuka `/purchase/rfqs?status=` dengan `DRAFT`, `RFQ_SENT`, atau `TO_APPROVE` sebagai tab sendiri (pola `?status=` yang sudah dipakai Accounting dan POS). Daftar membaca `status` dari URL dan memberi chip filter **Draft** dan **RFQ sent** (Odoo punya filter Draft RFQs dan Waiting RFQs). |

**Diperiksa dan aman:** `version` raksasa (3e9, 1e20) pada edit dan confirm → 409; `version: -1` → 400.

Cancel PO yang barangnya sudah diterima diperiksa terhadap Odoo 19 (`purchase_stock.button_cancel`): receipt DONE dibiarkan dengan catatan, jadi perilaku Nusa ⚙️ sesuai, bukan bug.

---

## 4. Alur setelah perbaikan

### 4.1 Aksi massal dari daftar order
`send` memerlukan `purchase.update`, `confirm` memerlukan `purchase.confirm`, `cancel` memerlukan `purchase.cancel` (alasan wajib, 3-255 karakter), `approve` memerlukan `purchase.approve`. `purchase.manage` tidak menggantikan satu pun. Maksimal 100 order per permintaan; tiap order diproses sendiri dan hasilnya dilaporkan per order.

### 4.2 Alternatif RFQ dan perbandingan harga
Alternatif dibuat dari RFQ terbuka (Draft, RFQ_SENT, To approve). RFQ sumber mendapat grup sekali; alternatif yang dibuat bersamaan bergabung ke grup yang sama. Perbandingan hanya memuat dokumen tidak-CANCELLED di grup itu. "Harga terendah" dihitung per produk dan per mata uang, setelah harga dibawa ke satuan dasar.

### 4.3 Harga vendor
Harga baru: kode mata uang ISO (dikapitalkan), periode tidak terbalik, tidak identik dengan harga yang ada. Konfirmasi PO menambahkan harga satu-pcs untuk vendor yang belum punya harga produk itu (maksimal 10 harga aktif per produk).

### 4.4 Menghapus order
Hanya Draft atau Cancelled. Inventory menolak bila ada receipt (status apa pun) dan Invoicing menolak bila ada vendor bill (status apa pun), keduanya di dalam transaksi penghapusan.

### 4.5 Laporan analisis
Order CONFIRMED saja; PPN dikeluarkan dari `untaxedTotal` (order: `total − PPN + PPh`; baris: PPN hanya dikeluarkan bila termasuk di harga). Bulan = bulan Jakarta. Pengelompokan: purchase (bulanan), vendor, product, buyer.

---

## 5. Konfigurasi dan perubahan skema

- **Skema (aditif, `prisma db push`):** tiga indeks GIN pada `mod_purchase_orders`: `mod_purchase_orders_number_trgm_idx`, `mod_purchase_orders_vendor_name_trgm_idx`, `mod_purchase_orders_vendor_ref_trgm_idx`. Sudah di `nusa_erp_test` dan `nusa_erp`.
- **Tidak ada permission atau env baru.**
- **Hook baru:** `purchase-order.before-delete` (daftar di `PostingHookMap`). **Registry baru:** `OrderFulfilmentService` di `core/events`, diekspor oleh `DomainEventsModule`.

---

## 6. Cara menjalankan tes

Seperti suite lain: API terhadap `nusa_erp_test` (`DATABASE_URL` harus berisi `_test`), lalu satu suite per perintah:

```bash
API_URL=http://127.0.0.1:4101/api/v1 DATABASE_URL=…/nusa_erp_test node --test apps/api/test/<suite>.e2e.mjs
```

| Suite | Isi |
| :-- | :-- |
| `purchase-authz-validation` (9) | P1 dan P2 + P6-h/i/j: bulk dengan role `manage`-only ditolak, role dengan permission persis tetap jalan, 12 kasus input berlebih, harga vendor dan `null`, settings, filter analisis, 413 dan 400, invalid `vendorId`/`productId`/PDF type (400), confirm stale version (409), 3× konfirmasi PO paralel membuat tepat 1 auto-vendor price |
| `purchase-alternatives-analysis` (5) | P3 dan P4: alternatif paralel satu grup, batas bulan Jakarta, angka vendor/produk/buyer dengan PPN di dalam harga, rentang kosong (kini menyimpan/memulihkan status `isPkp` HQ agar deterministik) |
| `purchase-master-data-search` (8) | P5 dan P6: masa berlaku, duplikat, mata uang, tanggal, pencarian dan indeks, hapus lewat hook, jumlah diterima dan ditagih lewat registry, perbandingan harga per satuan dan mata uang |
| `inventory-products-purchase-followup` (baru, 10 test; bagian Purchase) | PU-A: 3 putaran × 6 harga identik paralel → tepat satu 201, sisanya 409, satu baris di DB; dua edit menuju harga yang sama → 200 dan 409. PU-B: `99999`, `+010000-01-01`, `+275760-09-13`, `abc` pada lima parameter tanggal → 400; `2026-01-01`, `9999-12-31`, ISO dengan jam → 200. |
| `purchase`, `purchase-audit-fixes`, `purchase-approval-bulk-analysis`, `purchase-policy-partner-bank-credit`, `purchase-status`, `sales-purchase-fixes`, `confirmed-order-edit` | Suite yang sudah ada (`purchase-audit-fixes` kini juga menyimpan/memulihkan `isPkp` HQ); seluruh 10 suite Purchase (85/85 test) lulus pada putaran verifikasi tindak lanjut |

Suite lintas modul (`invoicing`, `accounting`, `inventory`, `manufacturing`) tidak dijalankan ulang penuh pada putaran tindak lanjut akhir. Browser QA (`shot.mjs`): `PurchaseOrdersListView`, `VendorPriceListsView`, dan `PurchaseReportsView` terverifikasi tampil bersih tanpa alignment drift, tanpa overflow horizontal, dan 0 error konsol.

**Catatan jujur:**
- `manufacturing` test 24 gagal ("no price yet": harga 12000 sudah ada sebelum test membuat harganya). Harga itu dibuat otomatis saat konfirmasi PO di subtest sebelumnya lewat `addSupplierToProducts`, kode yang tidak diubah audit ini. Suite itu tidak dijalankan pada kode sebelum perubahan; kesimpulan ini dari timestamp data, bukan perbandingan langsung. **Sudah diperbaiki (20 Des, atas perintah):** penyebabnya tes yang usang, bukan kode. Test 22 mengonfirmasi PO penjahit untuk kemeja seharga 12.000, dan Purchase mendaftarkan harga itu (`addSupplierToProducts`, paritas Odoo `_add_supplier_to_product`). Test 24 kini memastikan harga otomatis itu ada (tepat satu, 12.000, dan sudah ikut menghitung biaya resep), lalu menghapus harga penjahit untuk kemeja sebelum menguji aturan biaya dari nol. `manufacturing` lulus 34/34 dua kali berturut-turut.
- Tiga test lama (`purchase`, Z11 di `purchase-approval-bulk-analysis`, dan test baru `purchase-authz-validation`) disesuaikan agar tidak bentrok dengan aturan duplikat: dua yang pertama menghapus harga identik sebelum membuat, yang ketiga memakai tier sendiri.
- Beberapa suite lama meninggalkan data (mis. order 900.000 dan harga vendor identik) di `nusa_erp_test`; itu kebiasaan test lama, bukan dari perubahan ini.

**Regresi putaran 2 (sesudah P7):** kedelapan suite Purchase lulus penuh (`purchase` 13/13, `purchase-audit-fixes` 8/8, `purchase-approval-bulk-analysis` 10/10, `purchase-policy-partner-bank-credit` 5/5, `purchase-status` 8/8, `purchase-authz-validation` 9/9, `purchase-alternatives-analysis` 5/5, `purchase-master-data-search` 8/8), juga `sales-purchase-fixes` 10/10, `confirmed-order-edit` 9/9, `invoicing` 20/20, dan `inventory-products-purchase-followup` 11/11. `manufacturing` tetap 32/34 (test 24, catatan di atas).

**Browser (PU-C, `shot.mjs`, Vite 3100 ke API tes, 1440 dan 390 px):** tile Draft RFQs, RFQs sent, dan To approve membuka `/purchase/rfqs?status=…` dengan chip Draft / RFQ sent / To approve aktif. Daftar Draft hanya berisi "Draft RFQ", To approve kosong ("No matching documents", sesuai data), tab bernama "Draft RFQs" / "RFQs to approve", breadcrumb "Overview", dan menu RFQ biasa tetap memakai chip "RFQ". Tidak ada error konsol atau overflow. Pada sesi browser yang dipakai ulang untuk beberapa URL, breadcrumb sempat terbaca "Document › Document"; pada sesi bersih breadcrumb benar dan perilakunya sama dengan tile Accounting Overview, jadi saya anggap itu sisa state workspace antar-shot, bukan perubahan ini. `vue-tsc --noEmit` bersih.
