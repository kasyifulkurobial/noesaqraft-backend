# Nusa ERP — Backend API

REST API untuk **Nusa ERP**, platform ERP modular untuk bisnis di Indonesia (dimulai dari UMKM). Repo ini hanya berisi backend. Antarmuka web ada di repo terpisah: **`noesaqraft-frontend`**.

- **Arsitektur**: Modular Monolith (bukan microservices). Inti ERP (auth, tenant, perusahaan, lisensi, audit) dipisah tegas dari modul bisnis.
- **Standar fungsional**: alur bisnis, menu, dan view mengikuti **Odoo 19** (`addons/<module>`), tetapi seluruh kode ditulis sendiri dalam TypeScript.
- **Multi-tenant & multi-company**: setiap record membawa `tenantId`; perusahaan aktif selalu diambil dari sesi, tidak pernah dari klien.

---

## 1. Teknologi

| Lapisan | Teknologi |
| :-- | :-- |
| Framework | NestJS 10 (TypeScript, Express) |
| ORM | Prisma 5 |
| Database | PostgreSQL 16 |
| Keamanan | Helmet, CORS whitelist, Throttler (rate limit), cookie HttpOnly, hash sesi SHA-256 |
| PDF | pdfkit (invoice, faktur, struk — dicetak dalam Bahasa Indonesia) |
| Package manager | pnpm 9 |
| Kontainer | Docker Compose (PostgreSQL lokal) |

NestJS adalah framework backend murni (konsepnya mirip Laravel, bukan Next.js): ia tidak merender halaman, hanya menyediakan API di `http://localhost:4000/api/v1`.

---

## 2. Modul

**Inti (`src/core`)**: `auth`, `users`, `roles`, `companies`, `modules` (pasang/lepas modul), `manifest` (registry manifest modul), `licensing` (edisi & entitlement), `taxes` (kode pajak/PPN), `payment-terms`, `audit`, `collaboration` (chatter, aktivitas), `commercial`, `analytics`, `events` (hooks posting & domain events), `bootstrap` (seed data awal), `prisma`.

**Modul bisnis (`src/modules`)**:

| Modul | Cakupan |
| :-- | :-- |
| `contacts` | Pelanggan, vendor, identitas pajak (NPWP/NIK/NITKU) |
| `products` | Produk, template & varian, kategori, satuan (UoM) |
| `crm` | Lead, pipeline, penugasan lead otomatis |
| `sales` | Quotation, Sales Order, langganan |
| `purchase` | RFQ, Purchase Order, persetujuan |
| `inventory` | Gudang, stok, reservasi, lot/FEFO, landed cost |
| `invoicing` | Invoice, vendor bill, e-Faktur (XML impor Coretax) |
| `accounting` | Jurnal, buku besar (insert-only), laporan, analitik, follow-up |
| `pos` | Point of Sale, pembulatan kas |
| `manufacturing` | Produksi |
| `projects` | Proyek & timesheet |
| `retail`, `restaurant`, `garment` | Aplikasi UMKM (Phase 14) — tidak dipasang oleh bootstrap |
| `analytics`, `health` | Dashboard dan health check |

Detail per fase ada di folder [`docs/`](docs) (`phase-*-plan.md`).

---

## 3. Arsitektur singkat

```
Controller  →  Service  →  Repository  →  Prisma  →  PostgreSQL
(routing, validasi)  (aturan bisnis, tenant, audit)  (query)
```

Aturan penting (lengkapnya di [`AGENTS.md`](AGENTS.md), [`CLAUDE.md`](CLAUDE.md) dan `docs/`):

- **Manifest modul** didaftarkan statis; tidak ada pemuatan plugin saat runtime.
- **Tanpa join lintas modul**; komunikasi lewat service inti. Modul tidak pernah mengimpor modul yang bergantung padanya.
- **Keuangan** hanya lewat `LedgerService.post(tx, …)`: entri seimbang, insert-only, koreksi dengan reversal.
- **Stok** hanya lewat `StockOperationsService.postImmediate(tx, …)` di dalam transaksi pemanggil.
- **Harga** untuk modul penjualan hanya lewat `PriceResolverService`.
- **Cek lintas modul saat posting** lewat `PostingHooksService`; notifikasi pasca-commit lewat `DomainEventsService`.
- **Lisensi**: `EntitlementsService` adalah satu-satunya otoritas edisi/entitlement (membaca lisensi bertanda tangan). Jangan membaca `Tenant.edition`.
- **Pajak**: perhitungan PPN hanya dari `computeTaxedLine` / `sumLineAmounts` (paket `core-manifest`).
- **SQL mentah**: bind parameter `Date` dengan `utcTimestamp()` (`src/common/sql/utc-timestamp.ts`), bukan `${date}` langsung.
- **Isolasi tenant** dijelaskan di [`docs/tenant-isolation.md`](docs/tenant-isolation.md).

### Struktur folder

```
noesaqraft-backend/
├── src/
│   ├── main.ts               # bootstrap: Helmet, CORS, prefix global, cookie parser
│   ├── app.module.ts
│   ├── common/               # filter error, interceptor (correlation id, logging), pdf, mail, sql
│   ├── core/                 # inti ERP (lihat bagian 2)
│   └── modules/              # modul bisnis
├── prisma/schema.prisma      # skema database (dikelola dengan `prisma db push`, tanpa migrations)
├── core-manifest/            # kontrak bersama: manifest, navigasi, permission, DTO, tax-calc, tax-identity, coretax
├── test/                     # suite e2e/unit (node:test) yang menembak API yang sedang berjalan
├── tools/license-issuer/     # tooling vendor untuk menerbitkan lisensi (jangan diimpor dari app)
├── docs/                     # dokumentasi arsitektur & rencana fase
├── docker-compose.yml        # PostgreSQL 16
└── .env.example
```

### Paket `core-manifest`

Berisi kontrak yang harus identik antara backend dan frontend (`validateTaxIdentity`, `computeTaxedLine`, kode referensi Coretax, katalog fitur lisensi, tipe navigasi/permission). Saat ini **disalin di kedua repo** (backend dan frontend). **Jika Anda mengubahnya di sini, salin perubahan yang sama ke `noesaqraft-frontend/core-manifest`** (dan sebaliknya). Untuk jangka panjang, pertimbangkan menerbitkannya sebagai paket privat (GitHub Packages / npm privat) agar versinya tunggal.

---

## 4. Prasyarat

- Node.js 20.x atau 22.x LTS
- pnpm 9 (`corepack enable && corepack prepare pnpm@9.15.5 --activate`)
- Docker + Docker Compose (atau PostgreSQL 16 lokal)

---

## 5. Menjalankan secara lokal

```bash
# 1. Database
docker compose up -d

# 2. Environment
cp .env.example .env            # sesuaikan bila perlu

# 3. Dependensi (otomatis membangun core-manifest lewat postinstall)
pnpm install

# 4. Skema database + Prisma Client
pnpm db:push
pnpm db:generate

# 5. Jalankan API (watch mode)
pnpm dev
```

API berjalan di `http://localhost:4000/api/v1`. Cek:

- `GET /api/v1/health`
- `GET /api/v1/health/modules`

Pada pertama kali dijalankan di mode development, `BootstrapService` mengisi data awal otomatis (perusahaan HQ & cabang, pengguna, kategori, UoM, kontak, produk, pipeline CRM, contoh transaksi penjualan).

### Akun development

| Email | Password | Peran | Akses |
| :-- | :-- | :-- | :-- |
| `admin@nusa.erp` | `Admin123!` | system-admin | HQ + JKT01, semua modul |
| `staff@nusa.erp` | `Staff123!` | employee | Hanya JKT01, akses operasional |

Akun ini hanya untuk development. Jangan dipakai di produksi.

---

## 6. Konfigurasi environment (`.env`)

| Variabel | Default | Keterangan |
| :-- | :-- | :-- |
| `NODE_ENV` | `development` | `production` mematikan seed demo & kunci lisensi dev |
| `PORT` | `4000` | Port API |
| `API_PREFIX` | `api/v1` | Prefix global route |
| `DATABASE_URL` | — | Koneksi PostgreSQL untuk Prisma (wajib) |
| `DB_HOST/PORT/USER/PASSWORD/NAME` | `localhost/5432/postgres/postgres/nusa_erp` | Dipakai `docker-compose.yml` |
| `ALLOWED_ORIGINS` | — | Origin browser tambahan untuk CORS (pisahkan dengan koma). `localhost` dan `127.0.0.1` selalu diizinkan |
| `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` | — | Produksi: administrator pertama (password minimal 12 karakter) |
| `BOOTSTRAP_SEED_DEMO` | `false` | Produksi: izinkan data contoh pada database kosong |
| `CRM_ASSIGNMENT_INTERVAL_MINUTES` | `360` | Jadwal penugasan lead (0 = mati) |
| `INVOICE_AUTO_POST_INTERVAL_MINUTES` | `60` | Jadwal posting otomatis bill dan refund vendor (0 = mati) |
| `INVENTORY_RESERVATION_INTERVAL_MINUTES` | `60` | Jadwal reservasi stok berdasarkan tanggal (0 = mati) |
| `REORDERING_INTERVAL_MINUTES` | `60` | Jadwal pesan ulang dari reordering rule otomatis (0 = mati) |
| `LOGIN_RATE_LIMIT` | `30` | Batas login per menit (naikkan untuk uji otomatis) |
| `SMTP_HOST` / `SMTP_PORT` | — | Server SMTP untuk email dokumen (Quotation, Invoice, follow-up). Tanpa keduanya, pengiriman gagal dengan 503 (dicatat `FAILED`) |
| `SMTP_USER` / `SMTP_PASS` | — | Login SMTP (kosongkan untuk server tanpa autentikasi). Rahasia: jangan di-commit |
| `SMTP_SECURE` | otomatis | `true` = TLS langsung; default `true` hanya untuk port 465 (587 memakai STARTTLS) |
| `EMAIL_FROM` | `SMTP_USER` | Alamat pengirim. Jika hanya nama tampilan (mis. `Nusa ERP`), dipakai sebagai nama dengan alamat `SMTP_USER` (Gmail menolak alamat lain) |
| `EMAIL_REPLY_TO` | — | Alamat balasan (opsional) |
| `LICENSE_DEV_KEYS_DIR` | — | Dev/test saja: folder kunci publik lisensi berawalan `dev-` |

File `.env` tidak boleh di-commit (sudah ada di `.gitignore`).

---

## 7. Script

| Perintah | Fungsi |
| :-- | :-- |
| `pnpm dev` | API dengan watch mode |
| `pnpm build` | Bangun `core-manifest` lalu API ke `dist/` |
| `pnpm start:prod` | Jalankan hasil build |
| `pnpm typecheck` | Cek tipe TypeScript |
| `pnpm build:manifest` | Bangun paket `core-manifest` |
| `pnpm db:push` | Sinkronkan skema Prisma ke database (tanpa migrations) |
| `pnpm db:generate` | Generate Prisma Client |
| `pnpm db:studio` | Prisma Studio (`http://localhost:5555`) |
| `pnpm test:<suite>` | `crm`, `products`, `inventory`, `invoicing`, `accounting`, `pos`, `umkm`, `licensing`, `all` |
| `pnpm license …` | Tooling penerbit lisensi (khusus vendor) |

Setelah mengubah `core-manifest`, jalankan `pnpm build:manifest`.

---

## 8. Pengujian

Suite e2e menembak **API yang sedang berjalan**, jadi jalankan terhadap database terpisah. **Jangan pernah mereset database `nusa_erp` yang sudah berisi data.**

```bash
# Contoh: API uji di port 4100 dengan database nusa_erp_test
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/nusa_erp_test?schema=public" pnpm db:push
DATABASE_URL=... PORT=4100 pnpm start

API_URL=http://127.0.0.1:4100/api/v1 node test/_baseline.mjs        # data dasar
API_URL=http://127.0.0.1:4100/api/v1 node --test test/accounting.e2e.mjs
```

Database `nusa_erp_test` boleh direset (`prisma db push --force-reset`) lalu dibangun ulang dengan `test/_baseline.mjs`. Panduan lengkap ada di [`docs/phase-10-inventory-plan.md`](docs/phase-10-inventory-plan.md) bagian 9.

**Email saat tes.** Pengiriman email sekarang sungguhan lewat SMTP, jadi suite yang memanggil `send-email` (sales, follow-up, dll.) harus diarahkan ke server SMTP uji agar tidak mengirim surat nyata:

```bash
node test/_smtp-sink.mjs &                      # menampung email di 127.0.0.1:2525 (penerima reject@… ditolak 550)
SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_USER= SMTP_PASS= EMAIL_FROM=tests@nusa.test PORT=4100 pnpm start
```

`test/web-api-methods.unit.mjs` memeriksa secara statis bahwa setiap pemanggilan `apiClient` di frontend memakai HTTP method yang sesuai dengan route backend. Tes ini membaca sumber frontend dari `../web/src` (folder bersebelahan), atau dari path di variabel `WEB_SRC`. Jika tidak ditemukan, tes dilewati.

---

## 9. Lisensi & edisi

Edisi (Community/Enterprise), entitlement modul/fitur, dan batas penggunaan dikontrol oleh `core/licensing` berdasarkan **lisensi bertanda tangan**. Penerbitan lisensi dilakukan dengan `pnpm license …` (`tools/license-issuer`). Kunci privat (`*.pem`) tidak boleh di-commit; kunci publik produksi hanya ditambahkan ke `src/core/licensing/trusted-keys.ts`. Lihat [`docs/licensing-operations.md`](docs/licensing-operations.md).

---

## 10. Dokumentasi

| Dokumen | Isi |
| :-- | :-- |
| [`AGENTS.md`](AGENTS.md) / [`CLAUDE.md`](CLAUDE.md) | Kontrak produk, arsitektur, aturan kerja (dibagikan dengan repo frontend) |
| [`docs/architecture-overview.md`](docs/architecture-overview.md) | Gambaran arsitektur |
| [`docs/module-manifest-contract.md`](docs/module-manifest-contract.md) | Kontrak manifest modul |
| [`docs/tenant-isolation.md`](docs/tenant-isolation.md) | Isolasi tenant & company |
| [`docs/getting-started.md`](docs/getting-started.md) | Panduan memulai (ditulis saat masih monorepo, abaikan langkah `dev:web`) |
| `docs/phase-*-plan.md` | Rencana & keputusan tiap fase (CRM, Sales, Inventory, Invoicing, Accounting, POS, UMKM, Lisensi, Pajak Indonesia, Odoo parity) |
| `docs/manual-testing-guide-phase-*.md` | Panduan uji manual |

> Dokumen di `docs/` ditulis saat proyek masih satu repo. Perintah seperti `pnpm dev:api` sekarang menjadi `pnpm dev`, dan `pnpm dev:web` dijalankan dari repo frontend.

---

## 11. Repo terkait

- **Frontend**: `noesaqraft-frontend` (Vue 3 + Vuetify 3). Berkomunikasi lewat REST dengan cookie HttpOnly. Origin frontend harus diizinkan CORS (`localhost` otomatis; produksi lewat `ALLOWED_ORIGINS`).

## 12. Kontribusi

1. Baca `AGENTS.md`, `CLAUDE.md`, dan dokumen fase yang relevan sebelum mengubah kode.
2. Ikuti pola controller → service → repository, dan jangan memodifikasi modul bisnis yang tidak terkait.
3. Jalankan `pnpm typecheck` dan suite e2e yang relevan sebelum membuat PR.
4. Jangan menyatakan fitur selesai sebelum diverifikasi.
