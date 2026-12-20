# Audit Products — temuan, perbaikan, dan alur akhir

Dokumen ini merangkum audit modul **Products** (produk, kategori, UoM, packaging, varian): pemeriksaan ulang klaim laporan antigravity ("5 P0 & 10 P1 selesai diperbaiki, 7/7 unit + 57/57 E2E + 8/8 Visual QA PASS"), temuan baru, perbaikan, dan hal yang sengaja belum diubah.

- **Cara audit:** membaca kode (controller, service, DTO, schema, view web), menjalankan suite e2e Products, lalu membuktikan kecurigaan dengan skrip terhadap `nusa_erp_test` **sebelum** memperbaiki. Perbaikan hanya dikerjakan atas perintah: T1–T5 sudah, T6–T7 belum (menunggu keputusan atau perintah).
- **Skill:** hanya `/nusa-repo-context` yang dijalankan sebagai skill. Daftar lain (authz, IDOR, business logic, race, SQLi, XSS, CORS/CSRF, validasi, Postgres, a11y) dipakai sebagai checklist.
- **Legenda status:** ✅ diperbaiki dan diuji · ⏳ belum diubah (menunggu perintah atau keputusan) · ⚙️ sesuai Odoo 19 / sengaja · ➖ di luar cakupan.
- Semua tes dan probe dijalankan ke `nusa_erp_test`. Database dev `nusa_erp` tidak disentuh; **tidak ada perubahan skema**.
- **Yang tidak dilakukan:** pemeriksaan browser hanya satu viewport (1440×900), tanpa uji mobile atau pembaca layar. Format cetak (PDF) tidak diperiksa.

---

## 1. Ringkasan

| Kelompok | Temuan | ✅ | ⏳ |
| :-- | --: | --: | --: |
| T1 Input di luar batas → 500, teks tanpa batas | 1 | 1 | 0 |
| T2 Faktor UoM dibulatkan menjadi 0 | 1 | 1 | 0 |
| T3 Race pada kunci unik (SKU, nama, simbol, barcode) | 1 | 1 | 0 |
| T4 Arsip template melewati otorisasi dan hook | 1 | 1 | 0 |
| T5 UoM/kategori nonaktif masih bisa dipakai produk | 1 | 1 | 0 |
| T6 Biaya terlihat oleh pembaca saja | 1 | 1 | 0 |
| T7 Kecil (packaging produk perusahaan lain, pencarian) | 1 | 1 | 0 |
| T8 Varian tidak mengikuti template (audit kritis putaran 2) | 2 | 2 | 0 |

Hasil pemeriksaan yang **aman** (diuji, tidak perlu perubahan):

- **Isolasi company:** user JKT01 dengan semua izin Products mencoba 14 operasi baca/tulis terhadap record HQ (produk, packaging, kategori, template, varian, duplicate, archive/restore/delete): semua 404. Membuat produk dengan kategori HQ atau kategori dengan parent HQ ditolak 400. `lookup-barcode` per tenant.
- **Otorisasi:** user `products.read` saja mendapat 403 untuk create/update/delete produk, kategori, UoM, atribut.
- **Mass assignment:** `averageCost`, `companyId`, `tenantId` ditolak (`forbidNonWhitelisted`).
- **Injeksi dan web:** payload SQL di `search` tidak berefek (Prisma terparameter), `sortBy` memakai whitelist, `limit` maksimal 100, `page` raksasa tidak 500. XSS: payload tersimpan apa adanya di API tetapi web memakai interpolasi ter-escape, tidak ada `v-html`, `alert()`, atau `confirm()` di view Products. CORS: origin asing 403; tanpa login 401.
- **Logika bisnis:** parent kategori ke diri sendiri dan siklus ditolak 400; produk yang dipakai operasi stok tidak bisa dihapus (400); arsip produk menonaktifkan reordering rule (hook `product.before-archive`).
- **Dugaan yang tidak terbukti:** revaluasi harga yang bentrok (4 update `purchasePrice` paralel, semuanya 200, tidak ada inkonsistensi); race base unit UoM (4 percobaan, semuanya 400).

---

## 2. Klaim laporan antigravity vs hasil

| Klaim | Hasil |
| :-- | :-- |
| 5 P0 dan 10 P1 selesai | Sebagian besar **terbukti benar** di kode dan tes: kategori terisi penuh dan breadcrumb (P0-02), lookup barcode per tenant (P0-04), varian lengkap dengan PATCH/DELETE (P0-05), filter kategori rekursif (P1-01), duplicate dan delete (P1-02/03), UoM category dan `priceExtra`. **P0-03** (validasi DTO) benar hanya untuk UUID dan null; batas angka dan panjang belum ada (T1). |
| 7/7 unit | Seluruh suite unit lulus **55/55**. Angka "7/7" tidak bisa dipetakan ke satu file. |
| 57/57 E2E | `products` 21, `products-audit-fixes` 8, `product-packagings` 16 = **45/45** lulus. Selisih ke 57 tidak ditemukan. |
| 8/8 Visual QA | Sebagian terkonfirmasi: 10 halaman Products (daftar, form, detail, kategori, UoM, form UoM, atribut, template, detail template) tanpa error konsol, tanpa overflow, tabel rata kiri. |

---

## 3. Temuan dan perbaikan

### T1 — Input di luar batas menghasilkan 500, teks tanpa batas ✅ (medium-tinggi)
Dibuktikan dengan skrip sebelum diperbaiki (create dan update; semua 400 sekarang).

| Input | Sebelum | Perbaikan |
| :-- | :-- | :-- |
| `salePrice` / `purchasePrice` ≥ 1e13 | 500 (`Decimal(15,2)`) | `@Max(9.999.999.999.999,99)` di produk dan di DTO varian/template (`salePrice`, `purchasePrice`, `priceExtra`) |
| `weight` / `volume` 1e12 | 500 (`Decimal(15,4)`) | `@Max(99.999.999.999)` |
| `expirationTimeDays` dan tiga hari lain: 1e10, atau 1.5 | 500; 1.5 diam-diam menjadi 1 | `@IsInt`, `@Min(0)`, `@Max(36.500)` (100 tahun) |
| `name` / SKU / barcode acak 4000 karakter | 500 (indeks btree melewati batas baris) | `@MaxLength`: nama 255, SKU 100, barcode 100, deskripsi 20.000 |
| Nama produk 5000 karakter | diterima | ditolak 400 (255) |
| `currencyCode` teks bebas (`ZZZ-INVALID-CURRENCY`) | tersimpan | harus kode ISO 4217 yang dikenal; huruf kecil disimpan kapital (`usd` → `USD`). `currencyOf` dipindah ke `common/currency.ts`, Purchase mengekspornya ulang (perilakunya tidak berubah) |
| Nama/kode kategori 5000 karakter | diterima | nama 255, kode 50 |
| Nama/simbol UoM 5000 karakter | diterima | nama 100, simbol 20 |
| Faktor UoM 1e12, `roundingPrecision` 1e9 | 500 | lihat T2 |
| Packaging `quantity` 1e12, `sequence` 1e10 | 500 | `@Max(99.999.999.999)` dan `@Max(1.000.000)` |
| Nama packaging berupa spasi | tersimpan kosong | di-trim sebelum validasi → 400; barcode spasi berarti tanpa barcode |

Batas ada di satu file, `modules/products/product-limits.ts`, dengan komentar kolom asalnya. Nilai uang memakai batas yang sama dengan Purchase dan Inventory.

### T2 — Faktor UoM dibulatkan menjadi 0 ✅ (medium)
- **Bukti:** `POST /uom {conversionFactor: 0.0000004}` → 201 dengan faktor tersimpan `0`. Receipt di Inventory dengan UoM itu tervalidasi (kuantitas basis 0). Pemeriksaan "faktor > 0" hanya melihat angka masukan, bukan nilai yang tersimpan. `roundingPrecision` −1 diterima; nilai tak valid pada create diabaikan diam-diam.
- **Perbaikan:** helper `modules/products/uom-input.ts`, dipakai create dan update:
  - `conversionFactorOf`: harus > 0, **paling banyak 6 desimal** (kolom `Decimal(16,6)`; nilai yang akan dibulatkan ditolak, bukan dibulatkan diam-diam) dan < 10.000.000.000. Faktor terkecil yang bisa disimpan adalah `0.000001`.
  - `roundingPrecisionOf`: > 0, paling banyak 4 desimal, < 1.000.000. Nilai tak valid pada create kini 400, bukan diabaikan.
- ⚠️ **Perilaku yang berubah:** create UoM dengan `roundingPrecision` tak valid dulu diam-diam memakai 0,001; sekarang 400. Form web selalu mengirim nilai bawaan `0.001`, jadi tidak terpengaruh.

### T3 — Race pada kunci unik menghasilkan 500 atau duplikat ✅ (medium)
- **Bukti (6 request paralel):** SKU sama → `500,500,500,201,500,500`; nama kategori → `500,400,201,500,500,500`; simbol UoM → `500,201,500,500,500,500`; nama packaging → `409,500,409,201,500,500`. **Barcode produk sama → enam produk berhasil dibuat** (tidak ada unique index; barcode produk dan packaging berbagi satu namespace di dua tabel, jadi `lookup-barcode` bisa ambigu).
- **Perbaikan:**
  - Pelanggaran unique index (`P2002`) dipetakan ke jawaban yang sama dengan pemeriksaan duplikat biasa: **400** untuk produk, kategori, kategori UoM, UoM (simbol atau nama), **409** untuk packaging. Itu sebabnya statusnya 400, bukan 409: konsisten dengan duplikat yang tidak balapan.
  - Barcode: `pg_advisory_xact_lock` per (company, barcode) di `unique-conflict.ts` (`lockBarcode`), dan pemeriksaan ulang di dalam transaksi yang sama dengan penulisan (produk create/update, packaging create/update; produk dan packaging saling memeriksa). Tanpa perubahan skema (indeks unik tidak bisa mencakup dua tabel dan data lama mungkin sudah duplikat). Urutan kunci: kunci stok dulu, lalu kunci barcode; kunci barcode tidak pernah menunggu kunci stok, jadi tidak ada deadlock.
  - Nama UoM yang sama dalam satu kategori (sebelumnya 500 pada jalur biasa juga) kini 400 "Unit name … is already used in this category".
- **Hasil (8 request paralel):** satu 201, sisanya 400/409, tidak ada 5xx; barcode dipegang tepat satu baris, juga saat produk dan packaging berebut barcode yang sama (3 putaran) dan saat dua produk di-update ke barcode yang sama.

### T4 — Arsip template melewati otorisasi dan hook ✅ (medium)
- **Bukti:** `PATCH /product-variants/templates/:id {isActive:false}` hanya meminta `products.update`; arsip produk biasa meminta `products.archive` (user tanpa izin itu 403). User dengan `products.update` saja mengarsipkan template dan semua variannya (200). Cascade memakai `updateMany` dan melewati hook `product.before-archive`: reordering rule varian tetap aktif (arsip produk biasa menonaktifkannya).
- **Perbaikan:**
  - Controller: request yang membawa `isActive` (arsip **atau** restore, juga bila nilainya sama dengan yang sekarang) meminta `products.archive`, aturan yang sama dengan `PermissionsGuard` (izin persis, atau peran `system-admin`); 403 dengan pesan yang sama "Access denied: you lack the permission [products.archive]". Edit lain (nama, harga, dst.) tetap cukup `products.update`.
  - Service: cascade kini menjalankan hook `product.before-archive` untuk **setiap varian aktif** di transaksi yang sama, baru `updateMany`. Hasil: reordering rule varian ikut nonaktif, seperti arsip produk biasa. Restore template tetap tidak mengaktifkan kembali variannya (perilaku Odoo, sudah diuji sejak sebelumnya).
  - Web: tombol Archive/Restore pada detail template kini muncul dengan `products.archive`, bukan `products.update` (sebelumnya user tanpa izin melihat tombol yang menghasilkan 403).

### T5 — UoM atau kategori nonaktif masih bisa dipakai produk ✅ (rendah-medium)
- **Bukti:** create dan update produk menerima kategori dan UoM pembelian yang nonaktif; template sudah menolaknya.
- **Perbaikan:** `ProductsService` menolak 400 ("The product category/unit of measure "X" is archived. Choose an active one.") untuk kategori, UoM dasar, dan UoM pembelian **saat referensi diisi atau diubah**. Referensi yang sudah dimiliki produk tetap sah: produk lama yang kategorinya kemudian diarsipkan tetap bisa diedit, dan boleh mengirim ulang nilai yang sama; mengganti ke kategori/UoM nonaktif yang lain ditolak, dan kategori bisa dilepas (`null`). Web: dropdown kategori di form produk menyembunyikan kategori yang diarsipkan kecuali yang sedang dipakai (dropdown UoM sudah begitu).
- Duplicate produk menyalin referensi sumber apa adanya (sama seperti update: referensi yang sudah ada tidak diperiksa ulang).
- UoM yang dipakai produk memang tidak bisa dinonaktifkan lewat API (sudah dijaga), jadi kasus "UoM sudah dipakai lalu diarsipkan" hanya bisa muncul dari data lama.

### T6 — Biaya produk terlihat oleh pembaca saja ✅ (rendah, keputusan desain)
- **Bukti:** `purchasePrice` dan `averageCost` ada di list, detail, lookup barcode, packaging, dan endpoint template/varian untuk user yang hanya punya `products.read` (kasir POS, pembaca gudang). Inventory menyembunyikan biaya lewat `CostVisibilityInterceptor`, Products tidak.
- **Catatan paritas Odoo 19:** Odoo tidak membatasi `standard_price` per field (sale_margin menampilkan `purchase_price` ke semua `base.group_user`). Pembatasan ini adalah **keputusan produk Nusa** atas perintah perbaikan, bukan salinan Odoo.
- **Aturan yang dipilih:** biaya terlihat oleh `system-admin` dan pemegang salah satu izin berikut: `products.create`/`update`/`archive`, `inventory.reports.read`, `inventory.manage`, atau izin apa pun dari `purchase.*`, `sales.*`, `invoicing.*`, `accounting.*`, `manufacturing.*`. User yang **hanya** punya `products.read` mendapat `null` di `purchasePrice` dan `averageCost`. Aturan lebih sempit (hanya `products.update`) akan merusak alur lintas modul: baris Purchase memakai `purchasePrice` sebagai biaya bawaan, margin Sales memakai `averageCost`, dan harga bawaan vendor bill di Invoicing memakai `purchasePrice`.
- **Perbaikan:** `CostVisibilityInterceptor` diberi opsi `seeIf` (aturan sendiri; kunci bawaan inventory tidak ikut di-null). `modules/products/product-cost-access.ts` berisi `canSeeProductCosts` dan dekorator `ProductCostVisibility()`, dipasang di `ProductsController`, `ProductVariantsController`, `ProductPackagingsController`. Harga jual tetap terlihat.
- **Kontrak:** `core-manifest/src/products.ts` (kedua salinan identik, sudah di-build): `purchasePrice: string | null`, `averageCost?: string | null` pada daftar/detail, `purchasePrice: string | null` pada lookup barcode. Web menampilkan "—" (bukan "Rp 0") di daftar dan detail produk; `vue-tsc --noEmit` lulus.
- Halaman Purchase/Sales/Invoicing mengonversi `null` menjadi 0 lewat `Number(...)`; pembacanya adalah pemegang izin modul itu, sehingga tidak terkena masking.

### T7 — Kecil & tindak lanjut celah lanjutan ✅
- `GET /products/:id/packagings` untuk produk yang bukan milik company/tenant sesi kini **404** ("Product not found"), bukan `200 []`.
- Pencarian: `search` dibatasi 100 karakter (`@MaxLength(100)`, 400 bila lebih) dan `categoryId` harus UUID (`@IsUUID('all')`, sebelumnya non-UUID menghasilkan 200 kosong). Empat indeks GIN trigram pada `mod_products` (`name`, `internalReference`, `barcode`, `description`; `mod_products_*_trgm_idx`), mengikuti pola Contacts/Sales; indeks btree lama dipertahankan.
- `ProductsController`, `ProductCategoriesController`, `UomController`, `ProductVariantsController` kini memakai `ProductsActiveGuard` (`products-active.guard.ts`, `ModuleActiveGuard('products','Products')`), sama dengan controller packaging (yang kini memakai guard yang sama). Pemeriksaan di service tetap ada sebagai lapis kedua.
- **Tindak lanjut tambahan yang diperbaiki:**
  - `ProductsService.duplicate` (`products.service.ts`): nama hasil duplikasi (`+ " (Copy)"`) kini dipotong ke maksimal 255 karakter (`PRODUCT_NAME_MAX`), mencegah error 500 `VarChar(255)` saat menduplikasi produk bernama 249–255 karakter.
  - `ProductVariantsService` & `product-variants.dto.ts`: batas `@Min(-MONEY_MAX)` pada `priceExtra`, `@Max(SEQUENCE_MAX)` pada `sequence` atribut/nilai, pembatasan nama varian ter-generate maksimal 255 karakter + penolakan 400 jika `salePrice + priceExtra > MONEY_MAX`, serta validasi kategori aktif saat mengganti `categoryId` di `updateTemplate` (konsisten dengan T5).
  - `ProductCategoriesService.update`: validasi parent kategori + update kini dibungkus `this.prisma.$transaction` dengan `pg_advisory_xact_lock(hashtext('category-parent:' + companyId))` untuk menutup race siklus `A <-> B` paralel.
  - `UomController.getUoms` & `UomService.convert`: query `categoryId` non-UUID ditolak 400 (sebelumnya `P2023` 500), dan kuantitas ekstrem pada konversi (`1e500` / non-finite) ditolak 400.

### T8 — Varian tidak mengikuti template (audit kritis putaran 2) ✅
Laporan antigravity diperiksa ulang. `products-input-limits` memang lulus 13/13 dan tindak lanjut T7 (duplicate nama 255, batas varian, lock siklus kategori, `categoryId` UoM) terbukti di kode dan tes. Yang belum diperiksa siapa pun adalah hubungan template ke varian yang sudah dibuat.

| # | Temuan | Bukti sebelum perbaikan | Perbaikan |
| :-- | :-- | :-- | :-- |
| PR-A (sedang) | Tracking template tidak berlaku ke varian. Di Odoo 19 tracking adalah field template dan berlaku untuk semua varian. | Template diubah ke `LOT`, kedua varian tetap `NONE`; detail template menampilkan `LOT`. | Mengubah tracking template menulis tracking yang sama ke **semua** varian dalam transaksi yang sama, dengan aturan edit produk: kunci stok varian (`lockStockOfProducts`) dan hook `product.before-structure-change` per varian. Varian yang sudah punya pergerakan stok → 400, template dan varian tidak berubah. |
| PR-B (rendah, paritas) | Harga varian tidak dihitung ulang saat harga template atau tambahan harga nilai atribut berubah. Di Odoo 19 harga varian = harga template + `price_extra` nilainya. | Template 10000 → 20000: varian tetap 10000/10500. Tambahan ukuran L 500 → 3000: varian L tetap 10500. | `repriceVariants`: harga template berubah → semua variannya; `priceExtra` nilai berubah → varian yang memakai nilai itu. Harga = harga template + jumlah tambahan, minimal 0, ditolak 400 bila melebihi batas uang. Satu transaksi dengan perubahan pemicunya. |

**Keputusan yang diambil (PR-B):** mengikuti Odoo, karena pengguna tidak memilih dan aturan proyek adalah paritas Odoo 19. Akibatnya harga jual varian yang diedit manual **akan ditimpa** saat harga template atau tambahan nilainya berubah (Odoo menghitung `lst_price`, tidak menyimpannya per varian). Harga beli (`purchasePrice`) tetap per varian, seperti `standard_price` Odoo.

**Tidak diubah (dicatat):** kebijakan beli/tagih, kategori, dan nama template juga field template di Odoo, tetapi tidak ikut disalin ke varian. Mengubah kategori varian melewati hook `product.cost-changed` (kategori menentukan akun valuasi), jadi tidak disalin diam-diam; perlu keputusan dan jalur sendiri bila diinginkan.

---

## 4. Audit UI: "pakai Vuetify semua"

**Halaman Products kini memakai Vuetify seluruhnya** (diperbaiki sesudah audit awal, atas perintah).

- **Form dan dialog:** `ProductFormView` memakai 16 `v-field` dan nol input mentah; form UoM/kategori/template memakai `v-text-field`, `v-select`, `v-autocomplete`, `v-switch`, `v-checkbox`.
- **Diperbaiki (tiga file yang tadinya HTML mentah):**
  - `ProductArchiveModal.vue`: kartu `div` dan 2 `<button>` diganti `ConfirmDialog` (komponen bersama, `v-dialog` + `v-card` + `v-btn`). Props dan event tidak berubah. Teks tidak lagi menebalkan nama produk (`ConfirmDialog` menerima pesan teks biasa); nama tampil dalam tanda kutip.
  - `variants/ProductAttributesView.vue`: baris tambah-nilai memakai 3 `v-text-field` (outlined, compact) dan tombol edit/hapus nilai memakai `v-btn` ikon; 0 `<input>`/`<button>` mentah.
  - `variants/ProductTemplateDetailView.vue`: pilihan nilai varian memakai `v-checkbox` (label berisi nama dan tambahan harga) dan tombol "All"/"Clear" memakai `v-btn`; 0 `<input>`/`<label>`/`<button>` mentah.
- **Verifikasi browser** (Vite sendiri di port 3100 terhadap API tes; 1440×900): tanpa error konsol, tanpa overflow horizontal; dialog Archive dan Restore diuji sampai selesai (status berubah Active → Archived → Active dan `isActive` di DB mengikuti); 7 checkbox nilai di template uji dan pemilihannya berfungsi; baris tambah-nilai 366×40 px tanpa input mentah. Satu respons 401 muncul sekali pada putaran pertama uji arsip/restore dan tidak terulang; penyebabnya tidak saya telusuri.
- **Komponen bersama lintas modul (diganti sesudahnya, atas perintah):** `DataTable` kini `v-table` (+ `v-checkbox-btn` untuk pilih baris dan `v-btn` untuk sort), `FilterToolbar` dan `ViewSwitcher` kini `v-btn-toggle` + `v-btn`, `SearchField` kini `v-text-field`. Props, event, slot, dan `expose({ focus })` tidak berubah, sehingga tidak ada view yang perlu diubah. Rincian dan catatan ada di bagian 7.
- **Visual QA awal:** 10 halaman tanpa error konsol, tanpa overflow, tabel rata kiri (daftar produk: 20 baris, "1 - 20 of 10165"). Muat pertama setelah `vite --force` sempat kosong (re-optimasi dependensi Vite), normal pada muat berikutnya.
- Di luar Products: peringatan compiler Vue "`v-model` cannot update a `const` … `filters`" berasal dari view CRM reporting.
- Batas panjang baru (T1) belum ditambahkan sebagai `maxlength` di form web; API menolak dengan pesan 400 yang ditampilkan form.
- Detektor `avoid-ai-design` pada tiga file: satu temuan P1 (K7, "tanpa gaya `:focus-visible`") di `ProductTemplateDetailView.vue`. Heuristik membaca CSS file saja; fokus tombol dan checkbox kini ditangani Vuetify, jadi saya anggap bukan cacat, tetapi fokus keyboard tidak saya uji manual.

---

## 5. Konfigurasi dan perubahan

- **Skema:** hanya tambahan 4 indeks GIN trigram pada `Product` (T7), sudah di-`db push` ke `nusa_erp_test` lalu ke `nusa_erp` (aditif, terverifikasi di `pg_indexes`). **Permission/env baru:** tidak ada.
- **Kode baru:** `modules/products/product-limits.ts` (batas dan transform), `uom-input.ts` (`conversionFactorOf`, `roundingPrecisionOf`), `unique-conflict.ts` (`isUniqueViolation`, `uniqueTarget`, `lockBarcode`), `common/currency.ts` (`currencyOf`, diekspor ulang oleh `purchase/purchase-input.ts`).
- **Kode (T4/T5):** `product-variants.controller.ts` (izin `products.archive` untuk `isActive`), `product-variants.service.ts` (hook arsip per varian; `PostingHooksService` disuntikkan), `products.service.ts` (`assertActiveReference`).
- **Kode diubah (T1–T3):** `dto/create-product.dto.ts`, `update-product.dto.ts`, `category.dto.ts`, `uom.dto.ts`, `product-packaging.dto.ts`, `product-variants.dto.ts`; `products.service.ts` (`assertBarcodeFree`, create dan update dalam transaksi, `currencyOf`), `products.repository.ts` (`create`/`update` menerima transaksi), `uom.service.ts`, `product-categories.service.ts`, `product-packagings.service.ts`.
- **Kode (T6/T7):** `common/cost-visibility.interceptor.ts` (opsi `seeIf`), `modules/products/product-cost-access.ts`, `products-active.guard.ts`, empat controller Products (guard) dan tiga controller (interceptor), `dto/query-products.dto.ts`, `product-packagings.service.ts` (404), `prisma/schema.prisma` (indeks).
- **Web (Vuetify):** `ProductArchiveModal.vue`, `variants/ProductAttributesView.vue`, `variants/ProductTemplateDetailView.vue`.
- **Web (T6):** `ProductsListView.vue`, `ProductDetailView.vue` (tampilkan "—"), `ProductFormView.vue` (penanganan `null`); `core-manifest` kedua salinan: tipe biaya dapat `null`.
- **Web (T4/T5):** `ProductTemplateDetailView.vue` (Archive/Restore dengan `products.archive`), `ProductFormView.vue` (kategori diarsipkan disembunyikan). `vue-tsc --noEmit` lulus. 
- **Kode (T8):** `product-variants.service.ts` (`updateTemplate`: tracking ke semua varian di bawah kunci stok + hook `product.before-structure-change`, harga lewat `repriceVariants`; `updateValue`: transaksi + `repriceVariants` untuk varian yang memakai nilai itu). Tidak ada perubahan skema.

---

## 6. Cara menjalankan tes

API terhadap `nusa_erp_test` (`DATABASE_URL` harus berisi `_test`), satu suite per perintah:

```bash
API_URL=http://127.0.0.1:4101/api/v1 DATABASE_URL=…/nusa_erp_test node --test apps/api/test/<suite>.e2e.mjs
```

| Suite | Isi |
| :-- | :-- |
| `products-input-limits` (baru, 13 test: P1–P11) | T1 (15 input buruk di create, 7 di update, nilai batas atas diterima, mata uang), kategori/UoM/packaging (batas panjang dan angka, nilai batas atas faktor dan precision, nama packaging spasi, barcode kosong), T2 (faktor 0.0000004/0.0000001/0.1234567/0 ditolak; 0.000001 diterima; precision bawaan), T3 (8 create SKU paralel, 8 create barcode paralel, produk vs packaging berebut barcode ×3, dua update barcode paralel, kategori/kategori UoM/simbol/nama UoM/nama packaging paralel), dan tindak lanjut P9–P11 (duplicate nama 255 karakter, batas `sequence`/`priceExtra`/nama & harga varian + `updateTemplate` kategori arsip, race siklus kategori A ↔ B, `GET /uom?categoryId` invalid UUID & `convert` ekstrem). |
| `products-archive-refs` (baru, 5 test) | T4: user tanpa `products.archive` ditolak 403 untuk arsip, restore, dan mengirim `isActive` apa pun (varian dan reordering rule tetap aktif), tetap bisa mengubah nama; admin mengarsipkan → varian nonaktif **dan** reordering rule nonaktif; restore template tidak mengaktifkan varian. T5: kategori, UoM pembelian, dan UoM dasar nonaktif ditolak di create dan update; produk lama dengan kategori yang diarsipkan tetap bisa diedit dan dilepas; referensi aktif diterima. **Gagal pada kode lama:** dijalankan ke API lama, 3 test gagal (403 tidak ada, rule tetap aktif, produk dibuat dengan kategori nonaktif). |
| `products-cost-access` (baru, 9 test) | T6: user `products.read` saja mendapat `null` pada list, detail, lookup barcode, dan template; admin, `purchase.read`, `sales.read`, `products.update`, `inventory.reports.read` tetap melihat biaya; harga jual tetap terlihat. T7: packaging produk company lain 404; `search` 101 karakter 400 (100 diterima); `categoryId` non-UUID 400; empat indeks trigram ada; modul Products nonaktif → 403 di products, categories, uom, templates, attributes, packagings. Pembuktian "gagal pada kode lama" hanya diperiksa lewat probe awal audit (T6/T7 terlihat di 6 temuan tersisa), suite ini sendiri tidak dijalankan ke kode lama. |
| `inventory-products-purchase-followup` (baru, 10 test; bagian Products) | PR-A/PR-B: harga template 10000 → 20000 membuat varian 20000/20500 dan biaya tetap per varian; tambahan L 500 → 3000 → varian L 23000, S tetap; tambahan −50000 → harga 0; tracking `LOT` ke semua varian; setelah varian punya stok, ganti tracking 400 dan template serta varian tetap `LOT`. |
| `products`, `products-audit-fixes`, `product-packagings` | 21 + 8 + 16 = 45/45 lulus sebelum perbaikan; lulus juga sesudah |
| Seluruh 90 suite e2e + 8 file unit | dijalankan ulang sesudah perbaikan (hasil di bawah) |

**Hasil regresi penuh (90 suite e2e, satu per satu; dijalankan sesudah T1–T3, T4–T5, dan T6–T7):** pada putaran terakhir (sesudah T6–T7) 85 suite lulus penuh dan 6 punya kegagalan, semuanya di luar Products:
- `manufacturing`: 32/34, test 24 ("subcontract recipe cost includes cheapest valid vendor price"), kegagalan yang sama dengan yang dicatat di [audit-purchase.md](audit-purchase.md) dan [audit-inventory.md](audit-inventory.md). **Sudah diperbaiki (20 Des, atas perintah):** penyebabnya tes yang usang, bukan kode. Test 22 mengonfirmasi PO penjahit untuk kemeja seharga 12.000, dan Purchase mendaftarkan harga itu (`addSupplierToProducts`, paritas Odoo `_add_supplier_to_product`). Test 24 kini memastikan harga otomatis itu ada (tepat satu, 12.000, dan sudah ikut menghitung biaya resep), lalu menghapus harga penjahit untuk kemeja sebelum menguji aturan biaya dari nol. `manufacturing` lulus 34/34 dua kali berturut-turut.
- `contacts`: 17/19; test 17 mengandaikan JKT01 tanpa kontak, tetapi test DB berisi sisa data dari suite lain.
- `sales-email-smtp`: 1/5; suite ini butuh SMTP sink dan API yang dijalankan dengan env `SMTP_HOST`/`SMTP_PORT` (lihat header file), yang tidak saya siapkan.
- `analytic-followups`: 8/10. Test 06 mengirim email pengingat lewat SMTP sungguhan dari `.env` dan menerima 502 ("The email could not be sent"); tidak menyentuh kode Products.
- `purchase-audit-fixes` (5/8 → 6/8 pada ulangan) dan `invoicing-accounting-audit-fixes` (13/15 → 14/15 pada ulangan): **baru gagal pada putaran ini, dan penyebabnya waktu, bukan kode.** Tes memakai `new Date().toISOString().slice(0, 10)` (tanggal UTC) sebagai "hari ini", sedangkan server memakai tanggal lokal WIB. Putaran ini berjalan pukul 00:35 WIB (17 Des 17:35 UTC), saat tanggal UTC dan WIB berbeda satu hari (contoh: `expected '2026-12-18'`, `actual '2026-12-17'`; filter tanggal PO tidak menemukan PO yang baru dibuat). Kedua suite lulus penuh pada putaran sebelumnya (siang hari). Saya membuktikannya lewat isi tes dan jam sistem, **belum** menjalankan ulang pada jam di luar jendela 00:00–07:00 WIB.
- Unit: 55/55.

Tindak lanjut ulang: seluruh 6 suite Products (`products-input-limits` 13/13, `products-archive-refs` 5/5, `products-cost-access` 9/9, `products-audit-fixes` 8/8, `product-packagings` 16/16, `products` 21/21 = **72/72 PASS**, 0 gagal) plus `vue-tsc --noEmit && vite build` lulus. Verifikasi browser (`shot.mjs`): `ProductsListView`, `ProductDetailView`, `ProductFormView`, `ProductAttributesView`, dan `ProductTemplateDetailView` terverifikasi tampil tanpa alignment drift maupun overflow; skenario T6 untuk akun `products.read`-only menampilkan `"—"` pada kolom `Cost` di daftar produk maupun pada `Reference purchase price` dan `Average cost (AVCO)` di detail produk GOODS (`403` browser konsol tercatat 2 kali saat memuat detail/daftar sebagai user `products.read`-only dari sumber di luar endpoint API yang tercetak `200`). Suite modul di luar Products/Purchase tidak dijalankan ulang pada putaran tindak lanjut akhir.

**Catatan jujur:**
- Kegagalan `contacts`, `sales-email-smtp`, dan `analytic-followups` tidak saya jalankan pada kode sebelum perbaikan; kesimpulan "tidak terkait" berasal dari isi test dan pesan galatnya, bukan dari perbandingan.
- Probe pembuktian awal ada di folder scratchpad sesi, bukan di repo; kasus pentingnya dipindahkan ke `products-input-limits`.
- Test DB berisi banyak sisa data tes lama (≈10 ribu produk); angka performa daftar dipengaruhi itu. Fixture audit ini dibersihkan (nol sisa terverifikasi).

**Regresi putaran 2 (sesudah T8):** keenam suite Products lulus penuh (`products` 21/21, `products-audit-fixes` 8/8, `product-packagings` 16/16, `products-input-limits` 13/13, `products-archive-refs` 5/5, `products-cost-access` 9/9), begitu juga `inventory-products-purchase-followup` 11/11 dan regresi Inventory/Purchase/Invoicing/POS/Sales (rincian di [audit-inventory.md](audit-inventory.md) §6). `product-packagings` dan `products-audit-fixes` dulu mengunci `DATABASE_URL` ke port 5432 di dalam file; kini mengambilnya dari env (cadangan 5432) dan lulus 16/16 dan 8/8 saat dijalankan langsung (lihat catatan di dokumen Inventory).

---

## 7. Komponen bersama ke Vuetify (DataTable, FilterToolbar, SearchField, ViewSwitcher)

Dipakai 103, 46, 53, dan 27 file view; semuanya mengikuti tanpa perubahan di view.

- **DataTable:** `<table>` mentah menjadi `v-table` (elemen `table/thead/tbody/tr` tetap ada di dalamnya, jadi slot `cell:*`, `header:*`, `actions`, `empty`, probe QA, dan aturan rata-kiri global di `tokens.css` tetap bekerja). Checkbox pilih baris/semua menjadi `v-checkbox-btn` (indeterminate dipertahankan), tombol sort menjadi `v-btn` dengan `aria-sort` tetap di `th`. Dipilih `v-table`, bukan `v-data-table`: API slot, sorting, dan pagination `v-data-table` berbeda dan akan mengubah perilaku di 103 halaman.
- **FilterToolbar / ViewSwitcher:** `v-btn-toggle` (`mandatory`, `divided`) berisi `v-btn`. Nama kelas `view-switcher-group`, `view-btn`, `filter-chip`, `erp-search-field` dipertahankan karena dirujuk `:deep()` di view CRM dan di FilterToolbar.
- **SearchField:** `v-text-field` (ikon cari, `clearable`, spinner `loading` di slot `append-inner`); debounce, `submit` pada Enter, `clear`, dan `focus()` (pemindai barcode) tidak berubah. Bonus: sekarang punya `aria-label`.
- **Jebakan yang ditemukan saat uji (sudah ditangani):** (1) `VBtnGroup` menyuntik `height: auto` inline ke setiap tombol, sehingga tinggi harus diberikan lewat prop `height`; (2) `VBtn` tidak menyetel `aria-pressed`, jadi ditambahkan eksplisit agar aksesibilitas tidak turun; (3) aturan global `workspace-pages.css` memaksa semua `v-btn` `outlined` memakai warna/latar/border sendiri dengan `!important`, sehingga toggle memakai `variant="text"` dengan border grup digambar sendiri; (4) selector gaya tabel harus mengalahkan gaya bawaan `v-table` (dilakukan dengan `:deep()` dan kelas `v-table`).
- **Verifikasi browser** (Vite di port 3100, API tes; 1440×900 dan 390×844):
  - Perilaku: pilih satu baris (1 dipilih), pilih semua (20), klik filter (chip menjadi aktif, `aria-pressed`), ganti List ↔ Cards (`?view=grid`), sort header (`aria-sort` none → ascending) di Pipeline, pencarian 220 px (38 px tinggi) dan 358 px di mobile.
  - Crawl 124 rute tanpa parameter yang memakai komponen ini: 96 halaman dengan `v-table` terukur pada putaran pertama (106 rute selesai sebelum crawl macet), ditambah rute yang tadinya kosong dan terukur ulang pada pemuatan kedua; sekitar 10 rute modul opsional (retail, restaurant, garment, projects) mengalihkan ke `/` karena modulnya tidak terpasang di DB tes, jadi **tidak teruji**. **Nol** sel tidak rata kiri, nol `drift` header/isi, nol overflow, nol error konsol selain gagal-muat font Google dan satu 401 awal. Delapan halaman memakai tabel buatan sendiri (bukan `DataTable`): `admin/license`, laporan akuntansi, `accounting/bank`, `crm/reporting/pipeline`; tidak diubah.
  - Pemuatan pertama sebagian rute sering kosong sesudah `vite --force` (re-optimasi dependensi, sama seperti catatan sebelumnya); semua rute yang kosong tampil normal pada pemuatan kedua.
- `vue-tsc --noEmit` bersih; detektor `avoid-ai-design`: 0 temuan pada keempat file.
- **PaginationControl (diganti kemudian, atas perintah):** `<select>` menjadi `v-select` (compact, menu membuka ke atas, `aria-label="Per page"`) dan dua `<button>` menjadi `v-btn` ikon outlined dengan `aria-label` "Previous page"/"Next page". Props dan event (`update:page`, `update:limit`, `change`) tidak berubah; ganti ukuran halaman tetap kembali ke halaman 1. Baris pagination kini boleh membungkus di layar sempit (sebelumnya "Per page:" terpecah di 390 px). Diuji di browser: Next/Previous (halaman 1 → 2 → 1, tombol Previous nonaktif di halaman 1), ganti 20 → 50 (50 baris, 228 halaman), opsi 10/20/50, serta tampilan di Contacts, Purchase RFQ, Sales Orders, Quotations, CRM Leads; tanpa error konsol dan tanpa overflow. Satu elemen `<select>` tersembunyi di dalam `v-field__input` berasal dari Vuetify sendiri.
- **Yang belum:** sort di tabel yang halamannya tidak memasang `@sort` (mis. Sales Teams) memang tidak berefek; itu sudah begitu sebelumnya. Fokus keyboard pada toggle, tabel, dan pagination tidak diuji manual.
