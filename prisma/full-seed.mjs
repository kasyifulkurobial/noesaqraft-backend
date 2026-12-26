import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

const require = createRequire(import.meta.url);
const cookieParser = require('cookie-parser');
const { AppModule } = require('../dist/app.module.js');
const { HttpExceptionFilter } = require('../dist/common/filters/http-exception.filter.js');

const ALL_COMMUNITY_MODULES = [
  'contacts',
  'products',
  'crm',
  'sales',
  'purchase',
  'inventory',
  'invoicing',
  'accounting',
  'pos',
  'manufacturing',
  'service-projects',
  'retail',
  'restaurant',
  'garment',
];

const rowsOf = (d) => {
  if (Array.isArray(d)) return d;
  if (Array.isArray(d?.items)) return d.items;
  if (Array.isArray(d?.data)) return d.data;
  return [];
};

const dayOffset = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const isoOffset = (days) => new Date(Date.now() + days * 86_400_000).toISOString();

class SeedClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
  }

  async req(method, path, token, body) {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // keep raw text
    }
    return { status: res.status, data };
  }

  async must(method, path, token, body, label) {
    const r = await this.req(method, path, token, body);
    if (r.status < 200 || r.status >= 300) {
      throw new Error(`${label ?? `${method} ${path}`} failed: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 500)}`);
    }
    return r.data;
  }

  async listAll(path, token) {
    const sep = path.includes('?') ? '&' : '?';
    const d = await this.must('GET', `${path}${sep}limit=100&page=1`, token);
    return rowsOf(d);
  }
}

/**
 * Seeds comprehensive, idempotent demo data across all Community ERP modules
 * through an ephemeral NestJS HTTP instance so all business rules, accounting
 * postings, stock valuation layers, and audit logs remain consistent.
 */
export async function runFullSeed(prisma) {
  const logger = new Logger('FullSeeder');
  let app = null;

  try {
    app = await NestFactory.create(AppModule, {
      logger: ['error', 'warn'],
    });
    const prefix = process.env.API_PREFIX || 'api/v1';
    app.setGlobalPrefix(prefix);
    app.use(cookieParser());
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );

    await app.listen(0, '127.0.0.1');
    const url = await app.getUrl();
    const apiBase = `${url.replace(/\/$/, '')}/${prefix}`;
    const client = new SeedClient(apiBase);

    // 1. Authenticate admin (HQ), admin (JKT01), and staff (JKT01)
    const adminLogin = await client.must('POST', '/auth/login', undefined, {
      email: 'admin@nusa.erp',
      password: 'Admin123!',
    }, 'admin login');
    const adminToken = adminLogin.token;
    const tenantId = adminLogin.session.tenant.id;
    const hqId = adminLogin.session.activeCompany.id;
    const adminId = adminLogin.session.user.id;

    const staffLogin = await client.must('POST', '/auth/login', undefined, {
      email: 'staff@nusa.erp',
      password: 'Staff123!',
    }, 'staff login');
    const staffToken = staffLogin.token;
    const jktId = staffLogin.session.activeCompany.id;
    const staffId = staffLogin.session.user.id;

    const adminJktLogin = await client.must('POST', '/auth/login', undefined, {
      email: 'admin@nusa.erp',
      password: 'Admin123!',
    }, 'adminJkt login');
    const adminJktToken = adminJktLogin.token;
    await client.must('POST', '/auth/switch-company', adminJktToken, { companyId: jktId }, 'switch to JKT01');

    // 2. Ensure all Community modules are installed
    for (const moduleId of ALL_COMMUNITY_MODULES) {
      await prisma.moduleInstallation.upsert({
        where: { tenantId_moduleId: { tenantId, moduleId } },
        update: { status: 'INSTALLED' },
        create: { tenantId, moduleId, installedVersion: '1.0.0', status: 'INSTALLED' },
      });
    }
    logger.log(`Ensured ${ALL_COMMUNITY_MODULES.length} community modules installed.`);

    // 2b. Configure HQ Company profile & PKP status so PPN / e-Faktur / Withholding Tax work out of the box
    const hqCompany = await client.must('GET', `/companies/${hqId}`, adminToken, undefined, 'get HQ company');
    if (!hqCompany.isPkp) {
      await client.must('PATCH', `/companies/${hqId}`, adminToken, {
        legalName: 'PT Nusa Teknologi Mandiri',
        npwp: '0123456789012345',
        nitku: '0123456789012345000000',
        isPkp: true,
        pkpSince: '2025-01-01',
        street: 'Jl. Jend. Sudirman Kav. 52-53',
        city: 'Jakarta Selatan',
        province: 'DKI Jakarta',
        postalCode: '12190',
        phone: '+62 21 555-0100',
        email: 'finance@nusa.erp',
        website: 'https://nusa.erp',
        receiptHeader: 'PT Nusa Teknologi Mandiri — Noesa Craft',
        receiptFooter: 'Terima kasih atas kepercayaan Anda.',
      }, 'update HQ company PKP profile');
    }

    // 3. Additional Demo Users (HQ)
    const existingUsers = rowsOf(await client.must('GET', '/users', adminToken));
    const userDefs = [
      { email: 'rina.sales@nusa.erp', fullName: 'Rina Wijaya (Sales Lead)', roleCodes: ['employee'] },
      { email: 'agus.gudang@nusa.erp', fullName: 'Agus Prasetyo (Warehouse & MRP)', roleCodes: ['employee'] },
      { email: 'dewi.finance@nusa.erp', fullName: 'Dewi Lestari (Finance Manager)', roleCodes: ['company-admin'] },
    ];
    const usersByEmail = new Map(existingUsers.map((u) => [u.email, u]));
    for (const u of userDefs) {
      if (!usersByEmail.has(u.email)) {
        const created = await client.must('POST', '/users', adminToken, {
          email: u.email,
          fullName: u.fullName,
          password: 'Demo123!',
          companyIds: [hqId],
          roleCodes: u.roleCodes,
        }, `create user ${u.email}`);
        usersByEmail.set(u.email, created);
      }
    }
    const rinaId = usersByEmail.get('rina.sales@nusa.erp').id;
    const agusId = usersByEmail.get('agus.gudang@nusa.erp').id;
    const dewiId = usersByEmail.get('dewi.finance@nusa.erp').id;

    // 4. Core Foundations: Taxes, Withholding Taxes, Payment Terms, Sales Teams, Tags, UTM, Lost Reasons, Activity Types
    const existingTaxes = rowsOf(await client.must('GET', '/taxes?includeInactive=true', adminToken));
    const ensureTax = async (def) => {
      const found = existingTaxes.find((t) => t.code === def.code && t.scope === def.scope);
      if (found) return found;
      const created = await client.must('POST', '/taxes', adminToken, def, `create tax ${def.code}`);
      existingTaxes.push(created);
      return created;
    };
    const ppnSale = await ensureTax({ code: 'PPN11', name: 'PPN 11% Keluaran', scope: 'SALE', rate: 11, dppNumerator: 100, dppDenominator: 100, priceIncluded: false });
    const ppnPurchase = await ensureTax({ code: 'PPN11-IN', name: 'PPN 11% Masukan', scope: 'PURCHASE', rate: 11, dppNumerator: 100, dppDenominator: 100, priceIncluded: false });

    const existingWht = rowsOf(await client.must('GET', '/taxes/withholding?includeInactive=true', adminToken));
    const ensureWht = async (def) => {
      const found = existingWht.find((t) => t.code === def.code && t.scope === def.scope);
      if (found) return found;
      const created = await client.must('POST', '/taxes/withholding', adminToken, def, `create wht ${def.code}`);
      existingWht.push(created);
      return created;
    };
    const pph23Purchase = await ensureWht({ code: 'PPH23-2P', name: 'PPh 23 Jasa 2% (Potong Vendor)', taxType: 'PPH_23', taxObjectCode: '24-104-01', scope: 'PURCHASE', rate: 2 });
    await ensureWht({ code: 'PPH23-2S', name: 'PPh 23 Jasa 2% (Dipotong Pelanggan)', taxType: 'PPH_23', taxObjectCode: '24-104-01', scope: 'SALE', rate: 2 });

    const existingTerms = rowsOf(await client.must('GET', '/payment-terms', adminToken));
    let term30 = existingTerms.find((t) => t.name.includes('30 Days') || t.name.includes('Net 30'));
    if (!term30) {
      term30 = await client.must('POST', '/payment-terms', adminToken, {
        name: '30 Days Net',
        note: 'Jatuh tempo 30 hari kalender setelah tanggal invoice',
        sequence: 20,
        lines: [{ valueType: 'BALANCE', value: 100, days: 30, sequence: 10 }],
      }, 'create payment term 30d');
    }
    if (!existingTerms.some((t) => t.name === 'Termin Proyek 30-40-30')) {
      await client.must('POST', '/payment-terms', adminToken, {
        name: 'Termin Proyek 30-40-30',
        note: '30% DP, 40% UAT/Progress, 30% Pelunasan 30 hari',
        sequence: 30,
        lines: [
          { valueType: 'PERCENT', value: 30, days: 0, sequence: 10 },
          { valueType: 'PERCENT', value: 40, days: 14, sequence: 20 },
          { valueType: 'BALANCE', value: 30, days: 30, sequence: 30 },
        ],
      }, 'create payment term milestone');
    }

    const existingTeams = rowsOf(await client.must('GET', '/sales-teams?includeInactive=true', adminToken));
    const ensureTeam = async (payload) => {
      const found = existingTeams.find((t) => t.name === payload.name);
      if (found) {
        if (!found.emailAlias || found.members.length === 0) {
          return client.must('PATCH', `/sales-teams/${found.id}`, adminToken, payload, `update team ${payload.name}`);
        }
        return found;
      }
      const created = await client.must('POST', '/sales-teams', adminToken, payload, `team ${payload.name}`);
      existingTeams.push(created);
      return created;
    };
    const defaultTeam = existingTeams.find((t) => t.name === 'Sales Team');
    if (defaultTeam && (!defaultTeam.emailAlias || defaultTeam.members.length <= 1)) {
      await client.must('PATCH', `/sales-teams/${defaultTeam.id}`, adminToken, {
        emailAlias: 'sales',
        acceptEmailsFrom: 'EVERYONE',
        useOpportunities: true,
        useLeads: true,
        memberIds: [adminId, rinaId, agusId],
      }, 'enrich default Sales Team');
    }
    const teamCorp = await ensureTeam({
      name: 'Tim Penjualan Korporat',
      leaderId: rinaId,
      memberIds: [rinaId, adminId],
      invoicingTarget: 300_000_000,
      sequence: 20,
      useOpportunities: true,
      useLeads: true,
      emailAlias: 'korporat',
      acceptEmailsFrom: 'PARTNERS',
      assignmentEnabled: true,
      assignmentMax: 50,
    });
    const teamUmkm = await ensureTeam({
      name: 'Tim UMKM & Retail',
      leaderId: agusId,
      memberIds: [agusId, dewiId],
      invoicingTarget: 150_000_000,
      sequence: 30,
      useOpportunities: true,
      useLeads: true,
      emailAlias: 'retail',
      acceptEmailsFrom: 'EVERYONE',
      assignmentEnabled: false,
      assignmentMax: 30,
    });

    const existingTags = rowsOf(await client.must('GET', '/tags', adminToken));
    const ensureTag = async (name, colorHex) => {
      const found = existingTags.find((t) => t.name === name);
      if (found) return found;
      const created = await client.must('POST', '/tags', adminToken, { name, colorHex }, `tag ${name}`);
      existingTags.push(created);
      return created;
    };
    const tagVip = await ensureTag('VIP', '#1664C0');
    const tagCorp = await ensureTag('Korporat', '#2E7D32');
    const tagUmkm = await ensureTag('UMKM', '#ED6C02');

    const existingCampaigns = rowsOf(await client.must('GET', '/utm/campaigns?includeInactive=true', adminToken));
    const ensureCampaign = async (name) => {
      const found = existingCampaigns.find((c) => c.name === name);
      if (found) return found;
      const created = await client.must('POST', '/utm/campaigns', adminToken, { name }, `campaign ${name}`);
      existingCampaigns.push(created);
      return created;
    };
    const campYearEnd = await ensureCampaign('Promo Digitalisasi Q4');
    const campExpo = await ensureCampaign('Pameran Manufaktur Indonesia');

    const existingMediums = rowsOf(await client.must('GET', '/utm/mediums?includeInactive=true', adminToken));
    for (const name of ['Website', 'WhatsApp', 'Email', 'Event Booth']) {
      if (!existingMediums.some((m) => m.name.toLowerCase() === name.toLowerCase())) {
        await client.must('POST', '/utm/mediums', adminToken, { name }, `medium ${name}`);
      }
    }

    const existingSources = rowsOf(await client.must('GET', '/utm/sources?includeInactive=true', adminToken));
    const ensureSource = async (name) => {
      const found = existingSources.find((s) => s.name.toLowerCase() === name.toLowerCase());
      if (found) return found;
      const created = await client.must('POST', '/utm/sources', adminToken, { name }, `source ${name}`);
      existingSources.push(created);
      return created;
    };
    const srcWeb = await ensureSource('Website');
    const srcRef = await ensureSource('Referral');

    const existingLost = rowsOf(await client.must('GET', '/crm-lost-reasons?includeInactive=true', adminToken));
    const ensureLostReason = async (name) => {
      const found = existingLost.find((r) => r.name === name);
      if (found) return found;
      const created = await client.must('POST', '/crm-lost-reasons', adminToken, { name }, `lost reason ${name}`);
      existingLost.push(created);
      return created;
    };
    const lrPrice = await ensureLostReason('Harga Melebihi Anggaran');
    await ensureLostReason('Memilih Kompetitor');

    const existingActTypes = rowsOf(await client.must('GET', '/activities/types', adminToken));
    const ensureActType = async (name, defaultSummary) => {
      const found = existingActTypes.find((t) => t.name.toLowerCase() === name.toLowerCase());
      if (found) return found;
      const created = await client.must('POST', '/activities/types', adminToken, { name, defaultSummary }, `activity type ${name}`);
      existingActTypes.push(created);
      return created;
    };
    const actCall = await ensureActType('Call', 'Telepon tindak lanjut');
    const actMeet = await ensureActType('Meeting', 'Pertemuan presentasi');
    const actSite = await ensureActType('Site Visit', 'Kunjungan lokasi pelanggan');

    // 5. Contacts (HQ + JKT01)
    const hqContacts = await client.listAll('/contacts', adminToken);
    const ensureContact = async (token, pool, def) => {
      const found = pool.find((c) => c.name === def.name);
      if (found) return found;
      const created = await client.must('POST', '/contacts', token, def, `contact ${def.name}`);
      pool.push(created);
      return created;
    };

    const majuBersama = await ensureContact(adminToken, hqContacts, {
      type: 'COMPANY',
      name: 'PT Maju Bersama',
      email: 'kontak@majubersama.id',
      phone: '+62 21 555-0101',
      isCustomer: true,
      isVendor: true,
    });
    const sinarAbadi = await ensureContact(adminToken, hqContacts, {
      type: 'COMPANY',
      name: 'CV Sinar Abadi',
      email: 'procurement@sinarabadi.co.id',
      phone: '+62 31 840-2211',
      isCustomer: false,
      isVendor: true,
    });
    const karyaLogistik = await ensureContact(adminToken, hqContacts, {
      type: 'COMPANY',
      name: 'PT Karya Logistik Nusantara',
      email: 'procurement@karyalogistik.id',
      phone: '+62 21 555-0188',
      isCustomer: true,
      isVendor: false,
      address: { label: 'Kantor Pusat', street: 'Jl. Pelabuhan Raya No. 18', city: 'Jakarta Utara', province: 'DKI Jakarta', postalCode: '14220' },
    });
    const bahanBakuVendor = await ensureContact(adminToken, hqContacts, {
      type: 'COMPANY',
      name: 'PT Bahan Baku Sejahtera',
      email: 'sales@bahanbakusejahtera.co.id',
      phone: '+62 21 662-7788',
      isCustomer: false,
      isVendor: true,
      address: { label: 'Gudang Distribusi', street: 'Kawasan Industri Jababeka Blok C-12', city: 'Bekasi', province: 'Jawa Barat', postalCode: '17530' },
    });
    const kopiRoastery = await ensureContact(adminToken, hqContacts, {
      type: 'COMPANY',
      name: 'UD Kopi & Pangan Nusantara',
      email: 'order@kopinusantara.id',
      phone: '+62 22 420-8899',
      isCustomer: false,
      isVendor: true,
      address: { label: 'Gudang Bandung', street: 'Jl. Soekarno-Hatta No. 310', city: 'Bandung', province: 'Jawa Barat', postalCode: '40265' },
    });
    const memberRetail = await ensureContact(adminToken, hqContacts, {
      type: 'PERSON',
      name: 'Andi Pratama (Member Retail)',
      email: 'andi.pratama@example.id',
      phone: '+62 812-3456-7890',
      isCustomer: true,
      isVendor: false,
      address: { label: 'Rumah', street: 'Jl. Kemang Timur No. 25', city: 'Jakarta Selatan', province: 'DKI Jakarta', postalCode: '12730' },
    });
    await prisma.contact.updateMany({
      where: { id: memberRetail.id, loyaltyPoints: 0 },
      data: { loyaltyPoints: 25 },
    });

    const jktContacts = await client.listAll('/contacts', adminJktToken);
    const jktCustomer = await ensureContact(adminJktToken, jktContacts, {
      type: 'COMPANY',
      name: 'CV Jakarta Niaga Sentosa',
      email: 'admin@jakartaniaga.id',
      phone: '+62 21 530-9911',
      isCustomer: true,
      isVendor: true,
      address: { label: 'Kantor Cabang', street: 'Jl. Puri Indah Raya Blok A-7', city: 'Jakarta Barat', province: 'DKI Jakarta', postalCode: '11610' },
    });

    // 6. Products, Categories, UoMs, Packagings & Product Variants
    const uoms = rowsOf(await client.must('GET', '/uom', adminToken));
    const uomBySymbol = (sym) => uoms.find((u) => u.symbol === sym);
    const pcsUom = uomBySymbol('pcs');
    const kgUom = uomBySymbol('kg');
    const svcUom = uomBySymbol('service');

    const categories = rowsOf(await client.must('GET', '/product-categories', adminToken));
    const ensureCategory = async (name, code) => {
      const found = categories.find((c) => c.name === name);
      if (found) return found;
      const created = await client.must('POST', '/product-categories', adminToken, { name, code }, `category ${name}`);
      categories.push(created);
      return created;
    };
    const catFurn = await ensureCategory('Furniture', 'FURN');
    const catElec = await ensureCategory('Electronics', 'ELEC');
    const catRaw = await ensureCategory('Bahan Baku', 'RAW');
    const catFnB = await ensureCategory('Food & Beverage', 'FNB');

    const hqProducts = await client.listAll('/products', adminToken);
    const ensureProduct = async (def) => {
      const found = hqProducts.find((p) => p.internalReference === def.internalReference || p.name === def.name);
      if (found) return found;
      const created = await client.must('POST', '/products', adminToken, def, `product ${def.name}`);
      hqProducts.push(created);
      return created;
    };

    const chairProd = await ensureProduct({
      name: 'Kursi Kantor Ergonomis',
      internalReference: 'PRD-FURN-001',
      productType: 'GOODS',
      categoryId: catFurn.id,
      baseUomId: pcsUom.id,
      salePrice: 1250000,
      purchasePrice: 850000,
      canBeSold: true,
      canBePurchased: true,
    });
    const hdmiProd = await ensureProduct({
      name: 'Kabel HDMI 2 Meter',
      internalReference: 'PRD-ELEC-001',
      productType: 'GOODS',
      categoryId: catElec.id,
      baseUomId: pcsUom.id,
      salePrice: 85000,
      purchasePrice: 45000,
      canBeSold: true,
      canBePurchased: true,
    });
    const srvInstall = await ensureProduct({
      name: 'Jasa Instalasi Perangkat',
      internalReference: 'SRV-IT-001',
      productType: 'SERVICE',
      baseUomId: svcUom.id,
      salePrice: 350000,
      purchasePrice: 0,
      canBeSold: true,
      canBePurchased: false,
    });
    const woodProd = await ensureProduct({
      name: 'Papan Kayu Jati Olahan',
      internalReference: 'RAW-WOOD-001',
      barcode: '899400100001',
      productType: 'GOODS',
      categoryId: catRaw.id,
      baseUomId: pcsUom.id,
      salePrice: 450000,
      purchasePrice: 300000,
      canBeSold: false,
      canBePurchased: true,
      weight: 8.5,
      volume: 0.05,
    });
    const steelProd = await ensureProduct({
      name: 'Rangka Baja Powder Coated',
      internalReference: 'RAW-STEEL-001',
      barcode: '899400100002',
      productType: 'GOODS',
      categoryId: catRaw.id,
      baseUomId: pcsUom.id,
      salePrice: 350000,
      purchasePrice: 220000,
      canBeSold: false,
      canBePurchased: true,
      weight: 6.0,
      volume: 0.04,
    });
    const execDeskProd = await ensureProduct({
      name: 'Meja Eksekutif Jati',
      internalReference: 'MFG-DESK-001',
      barcode: '899400200001',
      productType: 'GOODS',
      categoryId: catFurn.id,
      baseUomId: pcsUom.id,
      salePrice: 3200000,
      purchasePrice: 1100000,
      canBeSold: true,
      canBePurchased: false,
      saleTaxCodeId: ppnSale.id,
      weight: 22.0,
      volume: 0.25,
    });
    const coffeeBeanProd = await ensureProduct({
      name: 'Biji Kopi Arabika Gayo',
      internalReference: 'FNB-BEAN-001',
      barcode: '899500100001',
      productType: 'GOODS',
      categoryId: catFnB.id,
      baseUomId: kgUom.id,
      salePrice: 240000,
      purchasePrice: 150000,
      canBeSold: true,
      canBePurchased: true,
      trackingMethod: 'LOT',
      useExpirationDate: true,
      expirationTimeDays: 180,
      useTimeDays: 150,
      removalTimeDays: 165,
      alertTimeDays: 120,
    });
    const kopiSusuProd = await ensureProduct({
      name: 'Es Kopi Susu Gula Aren',
      internalReference: 'RES-DRINK-001',
      barcode: '899500200001',
      productType: 'SERVICE',
      categoryId: catFnB.id,
      baseUomId: svcUom.id,
      salePrice: 28000,
      purchasePrice: 9000,
      canBeSold: true,
      canBePurchased: false,
    });
    const croffleProd = await ensureProduct({
      name: 'Croffle Butter Signature',
      internalReference: 'RES-FOOD-001',
      barcode: '899500200002',
      productType: 'GOODS',
      categoryId: catFnB.id,
      baseUomId: pcsUom.id,
      salePrice: 32000,
      purchasePrice: 12000,
      canBeSold: true,
      canBePurchased: true,
    });
    const transportServiceProd = await ensureProduct({
      name: 'Biaya Kirim & Bongkar Muat Kontainer',
      internalReference: 'SRV-LOG-001',
      productType: 'SERVICE',
      baseUomId: svcUom.id,
      salePrice: 500000,
      purchasePrice: 500000,
      canBeSold: false,
      canBePurchased: true,
      landedCostOk: true,
      landedCostSplitMethod: 'BY_QUANTITY',
    });

    // Product Packaging on Kabel HDMI
    const existingPackagings = rowsOf(await client.must('GET', `/products/${hdmiProd.id}/packagings`, adminToken));
    if (!existingPackagings.some((pk) => pk.name === 'Box isi 10 pcs')) {
      await client.must('POST', `/products/${hdmiProd.id}/packagings`, adminToken, {
        name: 'Box isi 10 pcs',
        quantity: 10,
        barcode: '899200200010',
        isDefaultSales: false,
        isDefaultPurchase: true,
        sequence: 10,
      }, 'create product packaging');
    }

    // Product Variants (Attributes + Template + Variants for Retail & Garment)
    let attrs = rowsOf(await client.must('GET', '/product-variants/attributes', adminToken));
    const ensureAttr = async (name, values) => {
      const found = attrs.find((a) => a.name === name);
      if (found) return found;
      attrs = rowsOf(await client.must('POST', '/product-variants/attributes', adminToken, { name, values }, `attr ${name}`));
      return attrs.find((a) => a.name === name);
    };
    const sizeAttr = await ensureAttr('Ukuran', [
      { name: 'S', code: 'S' },
      { name: 'M', code: 'M' },
      { name: 'L', code: 'L' },
      { name: 'XL', code: 'XL' },
    ]);
    const colorAttr = await ensureAttr('Warna', [
      { name: 'Hitam', code: 'HTM' },
      { name: 'Biru', code: 'BRU' },
    ]);

    const templates = rowsOf(await client.must('GET', '/product-variants/templates', adminToken));
    let poloTemplate = templates.find((t) => t.skuPrefix === 'KPPOLO');
    if (!poloTemplate) {
      poloTemplate = await client.must('POST', '/product-variants/templates', adminToken, {
        name: 'Kaos Polo Seragam Noesa',
        skuPrefix: 'KPPOLO',
        productType: 'GOODS',
        baseUomId: pcsUom.id,
        salePrice: 125000,
        purchasePrice: 65000,
        attributeIds: [sizeAttr.id, colorAttr.id],
      }, 'create polo template');
    }
    const genVariants = await client.must('POST', `/product-variants/templates/${poloTemplate.id}/variants`, adminToken, {
      selections: [
        { attributeId: sizeAttr.id, valueIds: sizeAttr.values.map((v) => v.id) },
        { attributeId: colorAttr.id, valueIds: colorAttr.values.map((v) => v.id) },
      ],
    }, 'generate polo variants');
    const poloVariants = genVariants.template.variants;
    const getPoloVariant = (size, color) =>
      poloVariants.find((v) => v.values.some((x) => x.valueName === size) && v.values.some((x) => x.valueName === color));
    const poloMH = getPoloVariant('M', 'Hitam');
    const poloLH = getPoloVariant('L', 'Hitam');
    const poloMB = getPoloVariant('M', 'Biru');

    // 7. Accounting Starter Chart & Analytic Plans (must exist before Inventory/Invoicing/POS postings!)
    await client.must('POST', '/accounting/accounts/starter-chart', adminToken, {}, 'install starter chart HQ');
    await client.must('POST', '/accounting/accounts/starter-chart', adminJktToken, {}, 'install starter chart JKT01');

    const accounts = rowsOf(await client.must('GET', '/accounting/accounts', adminToken));
    const journals = rowsOf(await client.must('GET', '/accounting/journals', adminToken));
    const bankJournal = journals.find((j) => j.code === 'BNK');
    const cashJournal = journals.find((j) => j.code === 'CSH');
    const miscJournal = journals.find((j) => j.code === 'MISC');
    const expenseAcc = accounts.find((a) => a.type === 'EXPENSE' && !a.isControlAccount) ?? accounts.find((a) => a.type === 'EXPENSE');
    const cashBankAcc = accounts.find((a) => a.code === '1120') ?? accounts.find((a) => a.role === 'BANK');
    const equityAcc = accounts.find((a) => a.type === 'EQUITY' && !a.isControlAccount) ?? accounts.find((a) => a.type === 'EQUITY');

    const existingPlans = rowsOf(await client.must('GET', '/accounting/analytic/plans', adminToken));
    const ensureAnalyticPlan = async (name) => {
      const found = existingPlans.find((p) => p.name === name);
      if (found) return found;
      const created = await client.must('POST', '/accounting/analytic/plans', adminToken, { name }, `analytic plan ${name}`);
      existingPlans.push(created);
      return created;
    };
    const planProject = await ensureAnalyticPlan('Proyek');
    const planDept = await ensureAnalyticPlan('Departemen');

    const existingAnalyticAccounts = rowsOf(await client.must('GET', '/accounting/analytic/accounts', adminToken));
    const ensureAnalyticAcc = async (planId, name) => {
      const found = existingAnalyticAccounts.find((a) => a.planId === planId && a.name === name);
      if (found) return found;
      const created = await client.must('POST', '/accounting/analytic/accounts', adminToken, { planId, name }, `analytic acc ${name}`);
      existingAnalyticAccounts.push(created);
      return created;
    };
    const aaErp = await ensureAnalyticAcc(planProject.id, 'Implementasi ERP Korporat');
    const aaOps = await ensureAnalyticAcc(planDept.id, 'Operasional & Gudang');

    // Accounting Period (current month)
    const now = new Date();
    const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const lastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    const existingPeriods = rowsOf(await client.must('GET', '/accounting/periods', adminToken));
    if (!existingPeriods.some((p) => p.name === `Periode ${ym}`)) {
      await client.must('POST', '/accounting/periods', adminToken, {
        name: `Periode ${ym}`,
        startDate: `${ym}-01`,
        endDate: lastDay,
      }, 'create accounting period');
    }

    // 8. Inventory: Warehouses, Storage Categories, Putaway Rules, Reordering Rules, Receipts, Transfers, Scrap
    const warehouses = rowsOf(await client.must('GET', '/inventory/warehouses', adminToken));
    const ensureWarehouse = async (token, pool, code, name, address) => {
      const found = pool.find((w) => w.code === code);
      if (found) return found;
      const created = await client.must('POST', '/inventory/warehouses', token, { code, name, address }, `warehouse ${code}`);
      pool.push(created);
      return created;
    };
    const whMain = await ensureWarehouse(adminToken, warehouses, 'WH', 'Gudang Utama Pusat', 'Kawasan Industri Pulogadung Kav. 14, Jakarta Timur');
    const whRaw = await ensureWarehouse(adminToken, warehouses, 'RAW', 'Gudang Bahan Baku', 'Area Produksi Blok A, Jakarta Timur');
    const whFin = await ensureWarehouse(adminToken, warehouses, 'FIN', 'Gudang Barang Jadi', 'Area Distribusi Blok B, Jakarta Timur');

    const jktWarehouses = rowsOf(await client.must('GET', '/inventory/warehouses', adminJktToken));
    await ensureWarehouse(adminJktToken, jktWarehouses, 'WHJKT', 'Gudang Cabang Jakarta Barat', 'Jl. Daan Mogot KM 11, Jakarta Barat');

    const storageCats = rowsOf(await client.must('GET', '/inventory/storage-categories', adminToken));
    let rakRingan = storageCats.find((s) => s.name === 'Rak Ringan & Aksesoris');
    if (!rakRingan) {
      rakRingan = await client.must('POST', '/inventory/storage-categories', adminToken, {
        name: 'Rak Ringan & Aksesoris',
        allowNewProduct: 'MIXED',
        capacities: [{ productId: hdmiProd.id, quantity: 500 }],
      }, 'create storage category');
    }

    const locations = rowsOf(await client.must('GET', '/inventory/locations', adminToken));
    let rakA1 = locations.find((l) => l.code === 'WH-RAKA1' || String(l.code).endsWith('/WH-RAKA1'));
    if (!rakA1) {
      rakA1 = await client.must('POST', '/inventory/locations', adminToken, {
        name: 'Rak Penyimpanan A1',
        code: 'WH-RAKA1',
        type: 'INTERNAL',
        warehouseId: whMain.id,
        parentId: whMain.stockLocationId,
        storageCategoryId: rakRingan.id,
      }, 'create sub-location WH-RAKA1');
    }

    const putawayRules = rowsOf(await client.must('GET', '/inventory/putaway-rules', adminToken));
    if (!putawayRules.some((r) => r.productId === hdmiProd.id && r.locationInId === whMain.stockLocationId)) {
      await client.must('POST', '/inventory/putaway-rules', adminToken, {
        locationInId: whMain.stockLocationId,
        locationOutId: rakA1.id,
        productId: hdmiProd.id,
        sequence: 10,
      }, 'create putaway rule');
    }

    const reorderingRules = rowsOf(await client.must('GET', '/inventory/reordering-rules', adminToken));
    const ensureReorder = async (productId, locationId, warehouseId, vendorId, minQuantity, maxQuantity) => {
      if (reorderingRules.some((r) => r.productId === productId && r.locationId === locationId)) return;
      const created = await client.must('POST', '/inventory/reordering-rules', adminToken, {
        productId,
        locationId,
        warehouseId,
        vendorId,
        minQuantity,
        maxQuantity,
        multipleQuantity: 5,
        leadTimeDays: 3,
      }, `reordering rule ${productId}`);
      reorderingRules.push(created);
    };
    await ensureReorder(chairProd.id, whMain.stockLocationId, whMain.id, sinarAbadi.id, 10, 50);
    await ensureReorder(hdmiProd.id, whMain.stockLocationId, whMain.id, sinarAbadi.id, 20, 100);
    await ensureReorder(coffeeBeanProd.id, whMain.stockLocationId, whMain.id, kopiRoastery.id, 15, 60);

    // Seed Initial Stock Receipts (only if stock movements don't exist yet for HQ)
    const existingMovementsCount = await prisma.stockMovement.count({ where: { tenantId, companyId: hqId } });
    let coffeeReceiptOp = null;
    if (existingMovementsCount === 0) {
      const receiveAndValidate = async (warehouseId, destLocationId, partnerId, notes, lines) => {
        const op = await client.must('POST', '/inventory/operations', adminToken, {
          type: 'RECEIPT',
          warehouseId,
          destinationLocationId: destLocationId,
          partnerId,
          notes,
          lines: lines.map((l) => ({
            productId: l.productId,
            uomId: l.uomId,
            plannedQuantity: l.qty,
            doneQuantity: l.qty,
            ...(l.lotNumber ? { lotNumber: l.lotNumber } : {}),
            ...(l.expirationDate ? { expirationDate: l.expirationDate } : {}),
          })),
        }, `create receipt: ${notes}`);
        const valRes = await client.must('POST', `/inventory/operations/${op.id}/validate`, adminToken, {
          version: op.version,
          lines: op.lines.map((ol, idx) => ({
            lineId: ol.id,
            doneQuantity: lines[idx].qty,
            ...(lines[idx].lotNumber ? { lotNumber: lines[idx].lotNumber } : {}),
            ...(lines[idx].expirationDate ? { expirationDate: lines[idx].expirationDate } : {}),
          })),
        }, `validate receipt: ${notes}`);
        return valRes?.operation ?? op;
      };

      await receiveAndValidate(whMain.id, whMain.stockLocationId, sinarAbadi.id, 'Penerimaan Stok Awal Barang Dagang & Retail', [
        { productId: chairProd.id, uomId: pcsUom.id, qty: 25 },
        { productId: hdmiProd.id, uomId: pcsUom.id, qty: 80 },
        { productId: croffleProd.id, uomId: pcsUom.id, qty: 40 },
        { productId: poloMH.productId, uomId: pcsUom.id, qty: 30 },
        { productId: poloLH.productId, uomId: pcsUom.id, qty: 25 },
        { productId: poloMB.productId, uomId: pcsUom.id, qty: 20 },
      ]);

      await receiveAndValidate(whRaw.id, whRaw.stockLocationId, bahanBakuVendor.id, 'Penerimaan Bahan Baku Produksi', [
        { productId: woodProd.id, uomId: pcsUom.id, qty: 60 },
        { productId: steelProd.id, uomId: pcsUom.id, qty: 40 },
      ]);

      coffeeReceiptOp = await receiveAndValidate(whMain.id, whMain.stockLocationId, kopiRoastery.id, 'Penerimaan Biji Kopi Batch FEFO', [
        { productId: coffeeBeanProd.id, uomId: kgUom.id, qty: 30, lotNumber: 'LOT-GAYO-2601', expirationDate: isoOffset(150) },
      ]);

      // Internal Transfer sample
      const transfer = await client.must('POST', '/inventory/operations', adminToken, {
        type: 'INTERNAL_TRANSFER',
        warehouseId: whMain.id,
        sourceLocationId: whMain.stockLocationId,
        destinationLocationId: whFin.stockLocationId,
        notes: 'Transfer display stok kursi ke Gudang Barang Jadi',
        lines: [{ productId: chairProd.id, uomId: pcsUom.id, plannedQuantity: 5, doneQuantity: 5 }],
      }, 'create internal transfer');
      await client.must('POST', `/inventory/operations/${transfer.id}/validate`, adminToken, {
        version: transfer.version,
        lines: [{ lineId: transfer.lines[0].id, doneQuantity: 5 }],
      }, 'validate internal transfer');

      // Scrap order sample
      await client.must('POST', '/inventory/scraps', adminToken, {
        productId: hdmiProd.id,
        sourceLocationId: whMain.stockLocationId,
        quantity: 2,
        uomId: pcsUom.id,
        reason: 'Kabel cacat pabrik saat inspeksi QC',
        origin: 'QC-INSPECT-001',
        autoValidate: true,
      }, 'create and validate scrap');
    }

    // 9. Purchase: Vendor Prices + RFQs + Confirmed PO
    const existingVendorPrices = rowsOf(await client.must('GET', '/purchase/pricelists', adminToken));
    if (!existingVendorPrices.some((vp) => vp.vendorId === sinarAbadi.id && vp.productId === chairProd.id)) {
      await client.must('POST', '/purchase/pricelists', adminToken, {
        vendorId: sinarAbadi.id,
        productId: chairProd.id,
        uomId: pcsUom.id,
        unitPrice: 825000,
        minQuantity: 5,
        leadTimeDays: 4,
      }, 'create vendor price');
    }
    const existingPOs = rowsOf(await client.must('GET', '/purchase/orders', adminToken));
    if (!existingPOs.some((po) => po.vendorReference === 'SEED-PO-001')) {
      const poConfirmed = await client.must('POST', '/purchase/orders', adminToken, {
        vendorId: bahanBakuVendor.id,
        vendorReference: 'SEED-PO-001',
        notes: 'Pengadaan rutin papan jati dan rangka baja',
        lines: [
          { productId: woodProd.id, description: 'Papan Kayu Jati Grade A', quantity: 20, uomId: pcsUom.id, unitPrice: 300000, taxCodeId: ppnPurchase.id },
          { productId: steelProd.id, description: 'Rangka Baja Hitam', quantity: 10, uomId: pcsUom.id, unitPrice: 220000, taxCodeId: ppnPurchase.id },
        ],
      }, 'create PO');
      await client.must('POST', `/purchase/orders/${poConfirmed.id}/confirm`, adminToken, {}, 'confirm PO');
    }
    if (!existingPOs.some((po) => po.vendorReference === 'SEED-RFQ-002')) {
      await client.must('POST', '/purchase/orders', adminToken, {
        vendorId: kopiRoastery.id,
        vendorReference: 'SEED-RFQ-002',
        notes: 'Penawaran pengadaan Biji Kopi Arabika bulan depan',
        lines: [{ productId: coffeeBeanProd.id, description: 'Arabika Gayo Specialty', quantity: 25, uomId: kgUom.id, unitPrice: 148000 }],
      }, 'create draft RFQ');
    }

    // 10. CRM Plans, Opportunities, Leads & Activities
    const existingRecurring = rowsOf(await client.must('GET', '/crm/recurring-plans', adminToken));
    if (!existingRecurring.some((r) => r.name === 'Tahunan (12 Bulan)')) {
      await client.must('POST', '/crm/recurring-plans', adminToken, { name: 'Tahunan (12 Bulan)', numberOfMonths: 12, sequence: 10, isActive: true }, 'create recurring plan');
    }
    const existingActPlans = rowsOf(await client.must('GET', '/crm/activity-plans', adminToken));
    if (!existingActPlans.some((p) => p.name === 'Onboarding Prospek B2B')) {
      await client.must('POST', '/crm/activity-plans', adminToken, {
        name: 'Onboarding Prospek B2B',
        isActive: true,
        templates: [
          { sequence: 10, activityTypeId: actCall.id, summary: 'Hubungi PIC pengadaan', delayCount: 1, delayUnit: 'DAYS', delayFrom: 'PLAN_DATE', responsibleType: 'SALESPERSON' },
          { sequence: 20, activityTypeId: actMeet.id, summary: 'Presentasi & Demo Solusi', delayCount: 3, delayUnit: 'DAYS', delayFrom: 'PREVIOUS_ACTIVITY', responsibleType: 'SALESPERSON' },
        ],
      }, 'create activity plan');
    }
    const crmStages = rowsOf(await client.must('GET', '/crm/stages', adminToken));
    const stageProp = crmStages.find((s) => s.name === 'Proposition') ?? crmStages[0];
    const existingOpps = rowsOf(await client.must('GET', '/crm/opportunities', adminToken));
    if (!existingOpps.some((o) => o.title === 'Implementasi ERP Gudang PT Karya Logistik')) {
      const oppWon = await client.must('POST', '/crm/opportunities', adminToken, {
        title: 'Implementasi ERP Gudang PT Karya Logistik',
        contactId: karyaLogistik.id,
        stageId: stageProp.id,
        ownerId: rinaId,
        teamId: teamCorp.id,
        expectedRevenue: 185000000,
        probability: 80,
        expectedClosingDate: dayOffset(10),
        priority: 'HIGH',
        utmSourceId: srcWeb.id,
        utmCampaignId: campYearEnd.id,
        tagIds: [tagVip.id, tagCorp.id],
      }, 'create won opportunity');
      await client.must('POST', `/crm/opportunities/${oppWon.id}/won`, adminToken, {}, 'mark opportunity won');

      const oppLost = await client.must('POST', '/crm/opportunities', adminToken, {
        title: 'Pengadaan Workstation Cabang Surabaya',
        contactId: majuBersama.id,
        stageId: stageProp.id,
        ownerId: agusId,
        teamId: teamUmkm.id,
        expectedRevenue: 42000000,
        probability: 30,
        expectedClosingDate: dayOffset(-5),
        priority: 'LOW',
        utmSourceId: srcRef.id,
        utmCampaignId: campExpo.id,
        tagIds: [tagUmkm.id],
      }, 'create lost opportunity');
      await client.must('POST', `/crm/opportunities/${oppLost.id}/lost`, adminToken, {
        lostReasonId: lrPrice.id,
        lostReasonDetail: 'Penyesuaian anggaran tahun depan',
      }, 'mark opportunity lost');

      await client.must('POST', '/activities', adminToken, {
        documentType: 'CRM_RECORD',
        documentId: oppWon.id,
        activityTypeId: actSite.id,
        summary: 'Kick-off implementasi di gudang Pelabuhan Raya',
        dueDate: dayOffset(2),
        assignedToId: rinaId,
      }, 'create collaboration activity');
      await client.must('POST', '/chatter/messages', adminToken, {
        documentType: 'CRM_RECORD',
        documentId: oppWon.id,
        messageType: 'NOTE',
        body: 'Kontrak awal sudah disetujui oleh Direktur Operasional PT Karya Logistik.',
      }, 'create chatter note');
    }

    // 11. Sales: Quotation Templates, Loyalty Programs, Subscriptions
    const subPlans = rowsOf(await client.must('GET', '/sales/subscriptions/plans', adminToken));
    const monthlyPlan = subPlans.find((p) => p.billingPeriodUnit === 'MONTH' && p.billingPeriodValue === 1) ?? subPlans[0];
    const journalsList = rowsOf(await client.must('GET', '/invoicing/journals', adminToken));
    const salesJournal = journalsList.find((j) => j.type === 'SALES' && j.isActive) ?? null;

    const existingAvatax = rowsOf(await client.must('GET', '/product-categories/avatax-categories', adminToken));
    for (const ava of [
      { code: 'P0000000', description: 'Tangible Personal Property' },
      { code: 'SW050000', description: 'SaaS / Cloud Software Services' },
      { code: 'SC010100', description: 'Implementation & Consulting Services' },
      { code: 'D0000000', description: 'Digital Goods & Licenses' },
    ]) {
      if (!existingAvatax.some((a) => a.code === ava.code)) {
        await client.must('POST', '/product-categories/avatax-categories', adminToken, ava, `create avatax category ${ava.code}`);
      }
    }

    const existingMailTemplates = rowsOf(await client.must('GET', '/sales/mail-templates?model=sales.order', adminToken));
    const ensureMailTpl = async (payload) => {
      const found = existingMailTemplates.find((m) => m.name === payload.name);
      if (found) return found;
      const created = await client.must('POST', '/sales/mail-templates', adminToken, payload, `create mail template ${payload.name}`);
      existingMailTemplates.push(created);
      return created;
    };
    const stdConfirmMail = await ensureMailTpl({
      name: 'Sales Order: Standard Confirmation Email',
      model: 'sales.order',
      subject: 'Konfirmasi Pesanan Penjualan Anda',
      body: 'Terima kasih telah mengonfirmasi pesanan Anda. Tim kami segera memproses pesanan dan pengiriman Anda.',
    });
    await ensureMailTpl({
      name: 'Sales Order: Setup & Instalasi',
      model: 'sales.order',
      subject: 'Konfirmasi Pesanan Paket Setup & Penjadwalan Instalasi',
      body: 'Terima kasih telah mengonfirmasi penawaran Paket Setup. Tim teknis kami akan menghubungi Anda untuk penjadwalan instalasi.',
    });

    const existingQTemplates = rowsOf(await client.must('GET', '/sales/quotation-templates', adminToken));
    const setupTplPayload = {
      name: 'Paket Setup Kantor 10 Pax',
      validityDays: 30,
      journalId: salesJournal?.id ?? null,
      quoteCalculator: 'Shipping & Assembly costs',
      mailTemplateId: stdConfirmMail.id,
      requireSignature: true,
      requirePayment: true,
      prepaymentPercent: 50,
      confirmationEmailSubject: 'Konfirmasi Pesanan Paket Setup Kantor 10 Pax',
      confirmationEmailBody: 'Terima kasih telah mengonfirmasi penawaran Paket Setup Kantor. Tim instalasi kami akan menghubungi Anda untuk penjadwalan.',
      notes: 'Sudah termasuk instalasi dan konfigurasi awal.',
      termsAndConditions: 'DP 50% saat konfirmasi pesanan. Pelunasan maksimal 30 hari setelah serah terima.',
      isActive: true,
      sequence: 10,
      lines: [
        { lineType: 'SECTION', name: 'Perangkat & Furnitur', sequence: 10 },
        { lineType: 'PRODUCT', productId: chairProd.id, name: chairProd.name, quantity: 10, uomId: pcsUom.id, unitPrice: 1250000, sequence: 20 },
        { lineType: 'PRODUCT', productId: srvInstall.id, name: srvInstall.name, quantity: 1, uomId: svcUom.id, unitPrice: 350000, sequence: 30 },
        { lineType: 'PRODUCT', isOptional: true, productId: hdmiProd.id, name: hdmiProd.name, quantity: 5, uomId: pcsUom.id, unitPrice: 120000, sequence: 40 },
      ],
    };
    const existingSetupTpl = existingQTemplates.find((qt) => qt.name === 'Paket Setup Kantor 10 Pax');
    if (!existingSetupTpl) {
      await client.must('POST', '/sales/quotation-templates', adminToken, setupTplPayload, 'create quotation template');
    } else if (!existingSetupTpl.requireSignature || !existingSetupTpl.mailTemplateId || !existingSetupTpl.quoteCalculator) {
      await client.must('PUT', `/sales/quotation-templates/${existingSetupTpl.id}`, adminToken, setupTplPayload, 'enrich quotation template');
    }

    if (monthlyPlan && !existingQTemplates.some((qt) => qt.name === 'Paket Langganan Dukungan IT Bulanan')) {
      await client.must('POST', '/sales/quotation-templates', adminToken, {
        name: 'Paket Langganan Dukungan IT Bulanan',
        validityDays: 14,
        subscriptionPlanId: monthlyPlan.id,
        journalId: salesJournal?.id ?? null,
        requireSignature: true,
        requirePayment: false,
        prepaymentPercent: 100,
        confirmationEmailSubject: 'Aktivasi Langganan Dukungan IT Bulanan',
        confirmationEmailBody: 'Kontrak dukungan IT bulanan Anda aktif. Tagihan berulang diterbitkan setiap bulan.',
        notes: 'Termasuk SLA respons insiden 4 jam pada hari kerja.',
        termsAndConditions: 'Langganan diperpanjang otomatis setiap bulan kecuali dihentikan sebelum tanggal jatuh tempo.',
        isActive: true,
        sequence: 20,
        lines: [
          { lineType: 'PRODUCT', productId: srvInstall.id, name: 'Layanan Dukungan & Pemeliharaan Bulanan', quantity: 1, uomId: svcUom.id, unitPrice: 1500000, sequence: 10 },
          { lineType: 'PRODUCT', isOptional: true, productId: hdmiProd.id, name: hdmiProd.name, quantity: 2, uomId: pcsUom.id, unitPrice: 120000, sequence: 20 },
        ],
      }, 'create recurring quotation template');
    }

    const existingLoyalty = rowsOf(await client.must('GET', '/sales/loyalty-programs', adminToken));
    if (!existingLoyalty.some((lp) => lp.promoCode === 'NOESA10')) {
      await client.must('POST', '/sales/loyalty-programs', adminToken, {
        name: 'Diskon Member 10%',
        programType: 'COUPON',
        rewardType: 'PERCENT',
        rewardValue: 10,
        minPurchase: 100000,
        promoCode: 'NOESA10',
        isActive: true,
      }, 'create loyalty program NOESA10');
    }

    const existingProdTags = rowsOf(await client.must('GET', '/sales/product-tags', adminToken));
    const ensureProdTag = async (payload) => {
      const found = existingProdTags.find((t) => t.name === payload.name);
      if (found) return found;
      const created = await client.must('POST', '/sales/product-tags', adminToken, payload, `product tag ${payload.name}`);
      existingProdTags.push(created);
      return created;
    };
    const tagBestSeller = await ensureProdTag({
      name: 'Best Seller',
      color: '#1664C0',
      visibleToCustomers: true,
      productIds: [chairProd.id],
    });
    const tagOversized = await ensureProdTag({
      name: 'Kargo / Berat',
      color: '#D97706',
      visibleToCustomers: false,
      productIds: [chairProd.id],
    });

    const existingCarriers = rowsOf(await client.must('GET', '/sales/delivery-methods', adminToken));
    const jabodetabekCarrier = existingCarriers.find((c) => c.name === 'Kurir Internal (Jabodetabek)');
    const jabodetabekPayload = {
      name: 'Kurir Internal (Jabodetabek)',
      sequence: 10,
      isActive: true,
      deliveryType: 'FIXED',
      allowCashOnDelivery: true,
      productId: srvInstall.id,
      fixedPrice: 50000,
      freeOver: true,
      amount: 5000000,
      countryCodes: ['ID'],
      stateCodes: ['ID-JK', 'ID-JB', 'ID-BT'],
      zipPrefixes: ['10', '11', '12', '13', '14', '15', '16', '17'],
      excludedTagIds: [tagOversized.id],
      maxWeight: 100,
      carrierDescription: 'Pengiriman armada internal wilayah Jabodetabek. Gratis ongkir untuk pesanan di atas Rp 5.000.000.',
    };
    if (!jabodetabekCarrier) {
      await client.must('POST', '/sales/delivery-methods', adminToken, jabodetabekPayload, 'create fixed delivery method');
    } else if (!jabodetabekCarrier.stateCodes?.length) {
      await client.must('PUT', `/sales/delivery-methods/${jabodetabekCarrier.id}`, adminToken, jabodetabekPayload, 'enrich fixed delivery states & tags');
    }
    if (!existingCarriers.some((c) => c.name === 'Ekspedisi Kargo Darat')) {
      await client.must('POST', '/sales/delivery-methods', adminToken, {
        name: 'Ekspedisi Kargo Darat',
        sequence: 20,
        isActive: true,
        deliveryType: 'BASE_ON_RULE',
        allowCashOnDelivery: false,
        productId: srvInstall.id,
        margin: 5,
        fixedMargin: 10000,
        trackingUrl: 'https://track.nusa.erp/waybill/<shipmenttrackingnumber>',
        countryCodes: ['ID'],
        stateCodes: ['ID-JK', 'ID-JB', 'ID-JT', 'ID-JI'],
        mustHaveTagIds: [tagOversized.id],
        maxWeight: 1000,
        maxVolume: 8,
        carrierDescription: 'Tarif kargo dihitung berdasarkan total berat kiriman + margin packing.',
        priceRules: [
          { sequence: 10, variable: 'WEIGHT', operator: 'LTE', maxValue: 10, listBasePrice: 75000, listPrice: 0, variableFactor: 'WEIGHT' },
          { sequence: 20, variable: 'WEIGHT', operator: 'GT', maxValue: 10, listBasePrice: 50000, listPrice: 8000, variableFactor: 'WEIGHT' },
        ],
      }, 'create rule-based delivery method');
    }

    const existingCombos = rowsOf(await client.must('GET', '/sales/combo-choices', adminToken));
    if (!existingCombos.some((cb) => cb.name === 'Pilihan Perangkat Tambahan Kantor')) {
      await client.must('POST', '/sales/combo-choices', adminToken, {
        name: 'Pilihan Perangkat Tambahan Kantor',
        sequence: 10,
        isActive: true,
        items: [
          { sequence: 10, productId: hdmiProd.id, extraPrice: 0 },
          { sequence: 20, productId: chairProd.id, extraPrice: 150000 },
        ],
      }, 'create combo choice');
    }

    const setupTplRecord = rowsOf(await client.must('GET', '/sales/quotation-templates', adminToken)).find(
      (qt) => qt.name === 'Paket Setup Kantor 10 Pax',
    );
    const existingDocs = rowsOf(await client.must('GET', '/sales/headers-footers', adminToken));
    if (!existingDocs.some((d) => d.name === 'Company Cover & Header Resmi')) {
      await client.must('POST', '/sales/headers-footers', adminToken, {
        name: 'Company Cover & Header Resmi',
        documentType: 'HEADER',
        sequence: 10,
        isActive: true,
        addByDefault: true,
        htmlContent: 'PT Nusa Teknologi Mandiri — Penawaran Resmi Produk & Jasa Implementasi',
        quotationTemplateIds: setupTplRecord ? [setupTplRecord.id] : [],
      }, 'create quotation header');
    }
    if (!existingDocs.some((d) => d.name === 'Ketentuan Pengiriman & Garansi Footer')) {
      await client.must('POST', '/sales/headers-footers', adminToken, {
        name: 'Ketentuan Pengiriman & Garansi Footer',
        documentType: 'FOOTER',
        sequence: 20,
        isActive: true,
        addByDefault: false,
        htmlContent: 'Harga belum termasuk PPN 11%. Garansi resmi berlaku 12 bulan sejak serah terima.',
        quotationTemplateIds: setupTplRecord ? [setupTplRecord.id] : [],
      }, 'create quotation footer');
    }

    // Online Payments: Payment Methods & Providers (Odoo 19 payment.method & payment.provider)
    const existingMethods = rowsOf(await client.must('GET', '/sales/payment-methods', adminToken));
    const ensureMethod = async (payload) => {
      const found = existingMethods.find((m) => m.code === payload.code || m.name === payload.name);
      if (found) return found;
      const created = await client.must('POST', '/sales/payment-methods', adminToken, payload, `create payment method ${payload.name}`);
      existingMethods.push(created);
      return created;
    };

    const pmQris = await ensureMethod({
      name: 'QRIS',
      code: 'qris',
      sequence: 10,
      isActive: true,
      supportExpressCheckout: true,
      supportManualCapture: 'NONE',
      supportRefund: 'FULL_ONLY',
      countryCodes: ['ID'],
      currencyCodes: ['IDR'],
    });
    const pmVa = await ensureMethod({
      name: 'Virtual Account BCA / Mandiri',
      code: 'virtual_account',
      sequence: 20,
      isActive: true,
      supportManualCapture: 'NONE',
      supportRefund: 'NONE',
      countryCodes: ['ID'],
      currencyCodes: ['IDR'],
    });
    const pmCard = await ensureMethod({
      name: 'Card',
      code: 'card',
      sequence: 30,
      isActive: true,
      supportTokenization: true,
      supportExpressCheckout: true,
      supportManualCapture: 'PARTIAL',
      supportRefund: 'PARTIAL',
      currencyCodes: ['IDR', 'USD', 'SGD'],
    });
    await ensureMethod({
      name: 'Visa / Mastercard',
      code: 'visa_mastercard',
      sequence: 35,
      isActive: true,
      primaryMethodId: pmCard.id,
      supportTokenization: true,
      supportManualCapture: 'PARTIAL',
      supportRefund: 'PARTIAL',
      currencyCodes: ['IDR', 'USD', 'SGD'],
    });
    const pmWire = await ensureMethod({
      name: 'Transfer Manual / Bank Transfer',
      code: 'wire_transfer',
      sequence: 40,
      isActive: true,
      supportManualCapture: 'NONE',
      supportRefund: 'NONE',
      currencyCodes: ['IDR'],
    });

    const existingProviders = rowsOf(await client.must('GET', '/sales/payment-providers', adminToken));
    const ensureProvider = async (payload) => {
      const found = existingProviders.find((p) => p.name === payload.name);
      if (found) return found;
      // The catalog already lists Midtrans and Xendit: the demo setup goes on those rows, not on second ones
      const blank = existingProviders.find((p) => p.code === payload.code && p.code !== 'manual' && p.state === 'DISABLED');
      const created = blank
        ? await client.must('PUT', `/sales/payment-providers/${blank.id}`, adminToken, payload, `set up payment provider ${payload.name}`)
        : await client.must('POST', '/sales/payment-providers', adminToken, payload, `create payment provider ${payload.name}`);
      existingProviders.push(created);
      return created;
    };

    await ensureProvider({
      name: 'Custom Payment Instructions (Bank Transfer)',
      code: 'manual',
      state: 'ENABLED',
      isPublished: true,
      sequence: 10,
      countryCodes: ['ID'],
      currencyCodes: ['IDR'],
      credentials: {
        bankName: 'Bank Central Asia (BCA)',
        accountNumber: '542-0192-881',
        accountHolder: 'PT Nusa Teknologi Mandiri',
      },
      preMsg: 'Silakan transfer sesuai nominal tagihan ke rekening BCA 542-0192-881 a.n. PT Nusa Teknologi Mandiri.',
      paymentMethodIds: [pmWire.id],
    });
    await ensureProvider({
      name: 'Midtrans Gateway',
      code: 'midtrans',
      state: 'TEST',
      isPublished: true,
      sequence: 20,
      allowTokenization: true,
      allowExpressCheckout: true,
      countryCodes: ['ID'],
      currencyCodes: ['IDR'],
      credentials: {
        merchantId: 'G880123456',
        clientKey: 'SB-Mid-client-NusaErpDemo',
        serverKey: 'SB-Mid-server-NusaErpDemo',
      },
      preMsg: 'Pembayaran instan QRIS, Virtual Account, atau Kartu Kredit via Midtrans.',
      paymentMethodIds: [pmQris.id, pmVa.id, pmCard.id],
    });
    await ensureProvider({
      name: 'Xendit Checkout',
      code: 'xendit',
      state: 'DISABLED',
      isPublished: false,
      sequence: 30,
      allowExpressCheckout: true,
      maximumAmount: 100000000,
      countryCodes: ['ID', 'SG'],
      currencyCodes: ['IDR', 'SGD'],
      credentials: {
        clientKey: 'xnd_public_development_nusaerp',
        apiKey: 'xnd_development_nusaerp_demo',
      },
      paymentMethodIds: [pmQris.id, pmVa.id],
    });

    const existingSubs = rowsOf(await client.must('GET', '/sales/subscriptions', adminToken));
    if (monthlyPlan && existingSubs.length === 0) {
      const subOrder = await client.must('POST', '/sales/orders', adminToken, {
        customerId: karyaLogistik.id,
        isSubscription: true,
        subscriptionPlanId: monthlyPlan.id,
        notes: 'Langganan dukungan teknis & lisensi bulanan',
        lines: [{ productId: srvInstall.id, quantity: 2, unitPrice: 1500000, discountPercent: 0 }],
      }, 'create subscription order');
      await client.must('POST', `/sales/orders/${subOrder.id}/confirm`, adminToken, {}, 'confirm subscription');
      await client.must('POST', `/sales/subscriptions/${subOrder.id}/generate-invoice`, adminToken, {}, 'generate subscription invoice');
    }

    // Gift cards & eWallet (Odoo 19 sale_loyalty)
    const existingGiftPrograms = rowsOf(await client.must('GET', '/sales/gift-cards-ewallet', adminToken));
    const ensureGiftProgram = async (payload) => {
      const found = existingGiftPrograms.find((p) => p.name === payload.name);
      if (found) return found;
      const created = await client.must('POST', '/sales/gift-cards-ewallet', adminToken, payload, `create gift card program ${payload.name}`);
      existingGiftPrograms.push(created);
      return created;
    };
    const giftCardProg = await ensureGiftProgram({
      name: 'Gift Cards IDR 250k',
      programType: 'GIFT_CARD',
      portalPointName: 'Rp',
      mailTemplateId: stdConfirmMail.id,
      triggerProductIds: [srvInstall.id],
      isActive: true,
    });
    if ((giftCardProg.cardCount ?? 0) === 0) {
      await client.must('POST', `/sales/gift-cards-ewallet/${giftCardProg.id}/cards/generate`, adminToken, {
        mode: 'ANONYMOUS',
        quantity: 2,
        points: 250000,
        description: 'Voucher Gift Card awal PT Nusa Teknologi',
      }, 'generate gift cards');
    }
    const ewalletProg = await ensureGiftProgram({
      name: 'Nusa eWallet',
      programType: 'EWALLET',
      portalPointName: 'Rp',
      mailTemplateId: stdConfirmMail.id,
      isActive: true,
    });
    if ((ewalletProg.cardCount ?? 0) === 0) {
      await client.must('POST', `/sales/gift-cards-ewallet/${ewalletProg.id}/cards/generate`, adminToken, {
        mode: 'SELECTED',
        partnerIds: [karyaLogistik.id, majuBersama.id],
        points: 500000,
        description: 'Saldo awal eWallet Pelanggan',
      }, 'generate customer ewallets');
    }

    // Sales Commissions (Odoo 19 sale_commission)
    const existingCommPlans = rowsOf(await client.must('GET', '/sales/commissions/plans', adminToken));
    let fyPlan = existingCommPlans.find((p) => p.name === 'FY 2026 Sales Commission Plan');
    if (!fyPlan) {
      const createdPlan = await client.must('POST', '/sales/commissions/plans', adminToken, {
        name: 'FY 2026 Sales Commission Plan',
        planType: 'TARGET',
        userType: 'PERSON',
        commissionAmount: 5000000,
        dateFrom: '2026-01-01',
        dateTo: '2026-12-31',
        periodicity: 'MONTH',
        levels: [
          { sequence: 10, targetRate: 0, amount: 0, amountRate: 0 },
          { sequence: 20, targetRate: 50, amount: 2500000, amountRate: 50 },
          { sequence: 30, targetRate: 100, amount: 5000000, amountRate: 100 },
          { sequence: 40, targetRate: 120, amount: 7500000, amountRate: 150 },
        ],
        achievements: [
          { achievementType: 'AMOUNT_INVOICED', rate: 100 },
          { achievementType: 'AMOUNT_SOLD', rate: 50 },
        ],
        users: [
          { userId: adminId },
          { userId: rinaId },
        ],
      }, 'create FY 2026 commission plan');
      const seededTargets = (createdPlan.targets ?? []).map((t) => ({
        name: t.name,
        dateFrom: t.dateFrom.slice(0, 10),
        dateTo: t.dateTo.slice(0, 10),
        paymentDate: t.paymentDate.slice(0, 10),
        amount: 25000000,
        paymentAmount: 0,
      }));
      fyPlan = await client.must('PUT', `/sales/commissions/plans/${createdPlan.id}`, adminToken, {
        targets: seededTargets,
      }, 'set FY 2026 target amounts');
      fyPlan = await client.must('POST', `/sales/commissions/plans/${createdPlan.id}/approve`, adminToken, {}, 'approve FY 2026 commission plan');
    }

    if (!existingCommPlans.some((p) => p.name === 'FY 2026 Product Achievement Bonus')) {
      const achPlan = await client.must('POST', '/sales/commissions/plans', adminToken, {
        name: 'FY 2026 Product Achievement Bonus',
        planType: 'ACHIEVE',
        userType: 'TEAM',
        teamId: teamCorp.id,
        dateFrom: '2026-01-01',
        dateTo: '2026-12-31',
        periodicity: 'QUARTER',
        achievements: [
          { achievementType: 'AMOUNT_SOLD', rate: 5 },
        ],
        users: [
          { userId: rinaId },
          { userId: adminId },
        ],
      }, 'create achievement bonus commission plan');
      await client.must('POST', `/sales/commissions/plans/${achPlan.id}/approve`, adminToken, {}, 'approve achievement bonus plan');
    }

    if (fyPlan) {
      const existingAdjustments = rowsOf(await client.must('GET', `/sales/commissions/adjustments?planId=${fyPlan.id}`, adminToken));
      if (existingAdjustments.length === 0) {
        await client.must('POST', '/sales/commissions/adjustments', adminToken, {
          planId: fyPlan.id,
          userId: rinaId,
          date: '2026-01-15',
          achieved: 5000000,
          note: 'Bonus Q1 Enterprise Account Onboarding',
        }, 'create commission adjustment');
      }
    }

    // 12. Invoicing & Accounting: Customer Invoices, Vendor Bills, Payments, Withholding, Landed Cost, Manual Entry, Bank Statements & Reconcile Model
    let invPaid = await prisma.invoice.findFirst({
      where: { tenantId, companyId: hqId, notes: { contains: 'kursi kantor & kabel jaringan' } },
      select: { id: true, paymentState: true, totalAmount: true },
    });
    if (!invPaid) {
      const draftInvPaid = await client.must('POST', '/invoicing/invoices', adminToken, {
        documentType: 'CUSTOMER_INVOICE',
        partnerId: majuBersama.id,
        paymentTermId: term30?.id ?? null,
        invoiceDate: dayOffset(-10),
        dueDate: dayOffset(20),
        notes: 'Tagihan pengadaan kursi kantor & kabel jaringan',
        lines: [
          { productId: chairProd.id, description: 'Kursi Kantor Ergonomis', quantity: 4, unitPrice: 1250000, taxCodeId: ppnSale.id, analyticDistribution: { [aaErp.id]: 100 } },
          { productId: hdmiProd.id, description: 'Kabel HDMI 2 Meter', quantity: 10, unitPrice: 85000, taxCodeId: ppnSale.id, analyticDistribution: { [aaErp.id]: 100 } },
        ],
      }, 'create paid customer invoice');
      invPaid = await client.must('POST', `/invoicing/invoices/${draftInvPaid.id}/post`, adminToken, { version: draftInvPaid.version }, 'post paid customer invoice');
    }
    if (invPaid && invPaid.paymentState !== 'PAID') {
      await client.must('POST', '/invoicing/payments', adminToken, {
        idempotencyKey: 'seed-pay-cust-1',
        journalId: bankJournal.id,
        method: 'BANK_TRANSFER',
        paymentDate: dayOffset(-5),
        reference: 'TRF-INV-001',
        allocations: [{ invoiceId: invPaid.id, amount: Number(invPaid.totalAmount) }],
      }, 'register customer payment');
    }

    const existingOverdue = await prisma.invoice.findFirst({
      where: { tenantId, companyId: hqId, notes: { contains: 'jatuh tempo' } },
      select: { id: true },
    });
    if (!existingOverdue) {
      const invOverdue = await client.must('POST', '/invoicing/invoices', adminToken, {
        documentType: 'CUSTOMER_INVOICE',
        partnerId: karyaLogistik.id,
        invoiceDate: dayOffset(-45),
        dueDate: dayOffset(-15),
        notes: 'Tagihan implementasi tahap awal (jatuh tempo)',
        lines: [
          { productId: srvInstall.id, description: 'Jasa Setup & Konfigurasi Server', quantity: 3, unitPrice: 1500000, taxCodeId: ppnSale.id, analyticDistribution: { [aaErp.id]: 100 } },
        ],
      }, 'create overdue customer invoice');
      await client.must('POST', `/invoicing/invoices/${invOverdue.id}/post`, adminToken, { version: invOverdue.version }, 'post overdue customer invoice');
    }

    const existingBill = await prisma.invoice.findFirst({
      where: { tenantId, companyId: hqId, vendorReference: 'INV-KPN-2026-01' },
      select: { id: true },
    });
    if (!existingBill) {
      const vendorBill = await client.must('POST', '/invoicing/invoices', adminToken, {
        documentType: 'VENDOR_BILL',
        partnerId: kopiRoastery.id,
        vendorReference: 'INV-KPN-2026-01',
        invoiceDate: dayOffset(-3),
        dueDate: dayOffset(27),
        notes: 'Tagihan biji kopi & ongkos kirim ekspedisi',
        lines: [
          { productId: coffeeBeanProd.id, description: 'Biji Kopi Arabika Gayo 30 kg', quantity: 30, unitPrice: 150000, taxCodeId: ppnPurchase.id, analyticDistribution: { [aaOps.id]: 100 } },
          { productId: transportServiceProd.id, description: 'Jasa Pengiriman & Bongkar Muat', quantity: 1, unitPrice: 600000, withholdingTaxCodeId: pph23Purchase.id, analyticDistribution: { [aaOps.id]: 100 } },
        ],
      }, 'create vendor bill');
      await client.must('POST', `/invoicing/invoices/${vendorBill.id}/post`, adminToken, { version: vendorBill.version }, 'post vendor bill');
    }

    // Landed Cost on coffee receipt
    const existingLanded = rowsOf(await client.must('GET', '/inventory/landed-costs', adminToken));
    if (existingLanded.length === 0) {
      if (!coffeeReceiptOp?.id) {
        const eligible = rowsOf(await client.must('GET', '/inventory/landed-costs/eligible-operations', adminToken));
        coffeeReceiptOp = eligible.find((op) => String(op.notes || '').includes('FEFO')) ?? eligible[0] ?? null;
      }
      if (coffeeReceiptOp?.id) {
        const lc = await client.must('POST', '/inventory/landed-costs', adminToken, {
          description: 'Biaya Kirim & Asuransi Kargo Biji Kopi',
          operationIds: [coffeeReceiptOp.id],
          lines: [
            {
              productId: transportServiceProd.id,
              name: 'Ongkos Ekspedisi Darat Bandung-Jakarta',
              amount: 600000,
              splitMethod: 'BY_QUANTITY',
            },
          ],
        }, 'create landed cost');
        await client.must('POST', `/inventory/landed-costs/${lc.id}/compute`, adminToken, {}, 'compute landed cost');
        const lcFresh = await client.must('GET', `/inventory/landed-costs/${lc.id}`, adminToken);
        await client.must('POST', `/inventory/landed-costs/${lc.id}/validate`, adminToken, { version: lcFresh.version }, 'validate landed cost');
      }
    }

    // Manual Journal Entries
    const existingEntries = rowsOf(await client.must('GET', '/accounting/entries', adminToken));
    if (!existingEntries.some((e) => e.reference === 'SEED-MODAL-AWAL') && cashBankAcc && equityAcc && expenseAcc) {
      const capEntry = await client.must('POST', '/accounting/entries', adminToken, {
        journalId: miscJournal.id,
        date: dayOffset(-20),
        reference: 'SEED-MODAL-AWAL',
        lines: [
          { accountId: cashBankAcc.id, label: 'Setoran Modal Awal Bank', debit: 250000000, credit: 0 },
          { accountId: equityAcc.id, label: 'Modal Disetor Pemegang Saham', debit: 0, credit: 250000000 },
        ],
      }, 'create opening capital entry');
      await client.must('POST', `/accounting/entries/${capEntry.id}/post`, adminToken, { version: capEntry.version }, 'post opening capital entry');

      const opexEntry = await client.must('POST', '/accounting/entries', adminToken, {
        journalId: miscJournal.id,
        date: dayOffset(-2),
        reference: 'SEED-OPEX-LISTRIK',
        lines: [
          { accountId: expenseAcc.id, label: 'Beban Listrik & Internet Kantor', debit: 3500000, credit: 0, analyticDistribution: { [aaOps.id]: 100 } },
          { accountId: cashBankAcc.id, label: 'Pembayaran via Bank', debit: 0, credit: 3500000 },
        ],
      }, 'create opex entry');
      await client.must('POST', `/accounting/entries/${opexEntry.id}/post`, adminToken, { version: opexEntry.version }, 'post opex entry');
    }

    // Reconcile Model + Bank Statement Lines + Auto-Match
    const existingRecModels = rowsOf(await client.must('GET', '/accounting/reconcile-models', adminToken));
    if (!existingRecModels.some((rm) => rm.name === 'Biaya Admin Bank') && expenseAcc) {
      await client.must('POST', '/accounting/reconcile-models', adminToken, {
        name: 'Biaya Admin Bank',
        journalId: bankJournal.id,
        lines: [{ accountId: expenseAcc.id, label: 'Biaya Administrasi Bank Bulanan', amountType: 'PERCENTAGE', amount: 100 }],
      }, 'create reconcile model');
    }
    const existingBankLines = rowsOf(await client.must('GET', '/accounting/bank/statement-lines', adminToken));
    if (existingBankLines.length === 0) {
      await client.must('POST', '/accounting/bank/statement-lines', adminToken, {
        journalId: bankJournal.id,
        lines: [
          { transactionDate: dayOffset(-5), description: 'Transfer Masuk PT Maju Bersama', reference: 'TRF-INV-001', amount: 6493500 },
          { transactionDate: dayOffset(-1), description: 'Biaya Admin Bank Bulanan', reference: 'ADM-BANK-01', amount: -25000 },
        ],
      }, 'create bank statement lines');
      await client.must('POST', '/accounting/bank/auto-match', adminToken, { journalId: bankJournal.id }, 'auto-match bank statements');
    }

    // 13. Retail Price Lists
    const existingPriceLists = rowsOf(await client.must('GET', '/retail/price-lists', adminToken));
    if (!existingPriceLists.some((pl) => pl.name === 'Harga Promo Retail Polo')) {
      await client.must('POST', '/retail/price-lists', adminToken, {
        name: 'Harga Promo Retail Polo',
        priority: 10,
        isActive: true,
        items: [
          { templateId: poloTemplate.id, discountPercent: 10 },
          { productId: poloMH.productId, fixedPrice: 105000 },
        ],
      }, 'create retail pricelist');
    }

    // 14. POS: Registers, Closed Historical Session, Active Open Session & Orders
    const registers = rowsOf(await client.must('GET', '/pos/registers', adminToken));
    let mainReg = registers.find((r) => r.code === 'POSHQ1');
    if (!mainReg) {
      mainReg = await client.must('POST', '/pos/registers', adminToken, {
        code: 'POSHQ1',
        name: 'Kasir Utama & Resto HQ',
        warehouseId: whMain.id,
        stockLocationId: whMain.stockLocationId,
        cashJournalId: cashJournal.id,
        maxDiscountPercent: 20,
      }, 'create POS register');
    }
    const posPayMethods = rowsOf(await client.must('GET', '/pos/payment-methods', adminToken));
    const cashMethod = posPayMethods.find((m) => m.type === 'CASH');

    const sessions = rowsOf(await client.must('GET', '/pos/sessions', adminToken));
    const hasClosedSession = sessions.some((s) => s.registerId === mainReg.id && s.status === 'CLOSED');
    let openSession = sessions.find((s) => s.registerId === mainReg.id && s.status === 'OPEN');
    if (!hasClosedSession) {
      const histSess = openSession ?? await client.must('POST', '/pos/sessions', adminToken, { registerId: mainReg.id, openingCash: 500000 }, 'open historical POS session');
      await client.must('POST', '/pos/orders', adminToken, {
        idempotencyKey: randomUUID(),
        sessionId: histSess.id,
        customerId: memberRetail.id,
        lines: [
          { productId: poloMH.productId, quantity: 2 },
          { productId: hdmiProd.id, quantity: 1 },
        ],
        payments: [{ paymentMethodId: cashMethod.id, amount: 300000 }],
      }, 'create historical POS order');
      const freshClosedSess = await client.must('GET', `/pos/sessions/${histSess.id}`, adminToken);
      await client.must('POST', `/pos/sessions/${histSess.id}/close`, adminToken, {
        version: freshClosedSess.version,
        countedCash: Number(freshClosedSess.expectedCash ?? 795000),
      }, 'close historical POS session');
      openSession = undefined;
    }
    if (!openSession) {
      openSession = await client.must('POST', '/pos/sessions', adminToken, { registerId: mainReg.id, openingCash: 500000 }, 'open active POS session');
    }

    // 15. Restaurant: Dining Areas, Tables, Paid Order & Open Kitchen Ticket
    const areas = rowsOf(await client.must('GET', '/restaurant/areas', adminToken));
    let indoorArea = areas.find((a) => a.name === 'Indoor Lounge');
    if (!indoorArea) {
      const updatedAreas = rowsOf(await client.must('POST', '/restaurant/areas', adminToken, { name: 'Indoor Lounge' }, 'create indoor area'));
      indoorArea = updatedAreas.find((a) => a.name === 'Indoor Lounge');
      await client.must('POST', '/restaurant/areas', adminToken, { name: 'Terrace Garden' }, 'create terrace area');
    }
    const tables = rowsOf(await client.must('GET', '/restaurant/tables', adminToken));
    let table1 = tables.find((t) => t.name === 'Meja 01');
    let table2 = tables.find((t) => t.name === 'Meja 02');
    if (!table1) {
      const tList = rowsOf(await client.must('POST', '/restaurant/tables', adminToken, { areaId: indoorArea.id, name: 'Meja 01', capacity: 4 }, 'create table 1'));
      table1 = tList.find((t) => t.name === 'Meja 01');
    }
    if (!table2) {
      const tList = rowsOf(await client.must('POST', '/restaurant/tables', adminToken, { areaId: indoorArea.id, name: 'Meja 02', capacity: 2 }, 'create table 2'));
      table2 = tList.find((t) => t.name === 'Meja 02');
      await client.must('POST', '/restaurant/tables', adminToken, { areaId: indoorArea.id, name: 'Meja 03', capacity: 6 }, 'create table 3');
    }

    const restoOrders = rowsOf(await client.must('GET', '/restaurant/orders', adminToken));
    if (restoOrders.length === 0 && table1 && table2) {
      let rPaid = await client.must('POST', '/restaurant/orders', adminToken, { type: 'DINE_IN', registerId: mainReg.id, tableId: table1.id, guestCount: 2 }, 'create resto order 1');
      rPaid = await client.must('PUT', `/restaurant/orders/${rPaid.id}/lines`, adminToken, {
        version: rPaid.version,
        lines: [
          { productId: kopiSusuProd.id, quantity: 2, note: 'Less sugar' },
          { productId: croffleProd.id, quantity: 1 },
        ],
      }, 'add resto order 1 lines');
      rPaid = await client.must('POST', `/restaurant/orders/${rPaid.id}/send`, adminToken, { version: rPaid.version, sendKey: randomUUID() }, 'send resto order 1 to kitchen');
      const tk1 = rPaid.tickets[0];
      let tkState = await client.must('POST', `/restaurant/tickets/${tk1.id}/status`, adminToken, { version: tk1.version, status: 'PREPARING' }, 'ticket preparing');
      tkState = await client.must('POST', `/restaurant/tickets/${tkState.id}/status`, adminToken, { version: tkState.version, status: 'READY' }, 'ticket ready');
      await client.must('POST', `/restaurant/tickets/${tkState.id}/status`, adminToken, { version: tkState.version, status: 'SERVED' }, 'ticket served');
      rPaid = await client.must('GET', `/restaurant/orders/${rPaid.id}`, adminToken);
      await client.must('POST', `/restaurant/orders/${rPaid.id}/pay`, adminToken, {
        version: rPaid.version,
        sessionId: openSession.id,
        payments: [{ paymentMethodId: cashMethod.id, amount: 100000 }],
      }, 'pay resto order 1');

      let rOpen = await client.must('POST', '/restaurant/orders', adminToken, { type: 'DINE_IN', registerId: mainReg.id, tableId: table2.id, guestCount: 2 }, 'create open resto order 2');
      rOpen = await client.must('PUT', `/restaurant/orders/${rOpen.id}/lines`, adminToken, {
        version: rOpen.version,
        lines: [
          { productId: kopiSusuProd.id, quantity: 1, note: 'Extra shot' },
          { productId: croffleProd.id, quantity: 2, note: 'Warm' },
        ],
      }, 'add resto order 2 lines');
      await client.must('POST', `/restaurant/orders/${rOpen.id}/send`, adminToken, { version: rOpen.version, sendKey: randomUUID() }, 'send resto order 2 to kitchen');
    }

    // 16. Manufacturing: Work Centers, BOM, Manufacturing Orders (1 DONE + 1 CONFIRMED)
    const workCenters = rowsOf(await client.must('GET', '/manufacturing/work-centers', adminToken));
    let wcWood = workCenters.find((w) => w.code === 'WC-KAYU');
    if (!wcWood) {
      wcWood = await client.must('POST', '/manufacturing/work-centers', adminToken, {
        code: 'WC-KAYU',
        name: 'Bengkel Perakitan Kayu & Baja',
        costPerHour: 120000,
      }, 'create work center');
    }
    const boms = rowsOf(await client.must('GET', '/manufacturing/boms', adminToken));
    if (!boms.some((b) => b.code === 'BOM-DESK-001')) {
      await client.must('POST', '/manufacturing/boms', adminToken, {
        code: 'BOM-DESK-001',
        productId: execDeskProd.id,
        quantity: 1,
        uomId: pcsUom.id,
        lines: [
          { componentId: woodProd.id, quantity: 2, uomId: pcsUom.id },
          { componentId: steelProd.id, quantity: 1, uomId: pcsUom.id },
        ],
        operations: [{ name: 'Pemotongan & Perakitan Meja', workCenterId: wcWood.id, minutes: 45 }],
      }, 'create BOM');
    }
    const mos = rowsOf(await client.must('GET', '/manufacturing/productions', adminToken));
    if (mos.length === 0) {
      let moDone = await client.must('POST', '/manufacturing/productions', adminToken, {
        productId: execDeskProd.id,
        quantity: 5,
        componentLocationId: whRaw.stockLocationId,
        finishedLocationId: whFin.stockLocationId,
      }, 'create MO 1');
      moDone = await client.must('POST', `/manufacturing/productions/${moDone.id}/confirm`, adminToken, { version: moDone.version }, 'confirm MO 1');
      const wo = moDone.workOrders[0];
      moDone = await client.must('POST', `/manufacturing/productions/${moDone.id}/work-orders/${wo.id}/start`, adminToken, { version: moDone.version }, 'start WO');
      moDone = await client.must('POST', `/manufacturing/productions/${moDone.id}/work-orders/${wo.id}/finish`, adminToken, { version: moDone.version, actualMinutes: 210 }, 'finish WO');
      await client.must('POST', `/manufacturing/productions/${moDone.id}/done`, adminToken, { version: moDone.version }, 'finish MO 1');

      const moConf = await client.must('POST', '/manufacturing/productions', adminToken, {
        productId: execDeskProd.id,
        quantity: 3,
        componentLocationId: whRaw.stockLocationId,
        finishedLocationId: whFin.stockLocationId,
      }, 'create MO 2');
      await client.must('POST', `/manufacturing/productions/${moConf.id}/confirm`, adminToken, { version: moConf.version }, 'confirm MO 2');
    }

    // 17. Garment: Model, Matrix Sales Quotation, Work Order
    const garmentModels = rowsOf(await client.must('GET', '/garment/models', adminToken));
    let poloModel = garmentModels.find((m) => m.code === 'GRM-POLO-01');
    if (!poloModel) {
      poloModel = await client.must('POST', '/garment/models', adminToken, {
        code: 'GRM-POLO-01',
        name: 'Seragam Polo Korporat',
        templateId: poloTemplate.id,
        sizeAttributeId: sizeAttr.id,
        colorAttributeId: colorAttr.id,
      }, 'create garment model');
    }
    const existingWOs = rowsOf(await client.must('GET', '/garment/work-orders', adminToken));
    if (existingWOs.length === 0) {
      const matOrder = await client.must('POST', `/garment/models/${poloModel.id}/sales-orders`, adminToken, {
        requestKey: randomUUID(),
        customerId: majuBersama.id,
        cells: [
          { productId: poloMH.productId, quantity: 15 },
          { productId: poloLH.productId, quantity: 15 },
          { productId: poloMB.productId, quantity: 10 },
        ],
      }, 'create garment matrix quotation');
      let wo = await client.must('POST', '/garment/work-orders', adminToken, {
        modelId: poloModel.id,
        salesOrderId: matOrder.salesOrderId,
        responsibleId: agusId,
        dueDate: dayOffset(14),
        lines: [
          { productId: poloMH.productId, plannedQuantity: 15 },
          { productId: poloLH.productId, plannedQuantity: 15 },
          { productId: poloMB.productId, plannedQuantity: 10 },
        ],
      }, 'create garment work order');
      wo = await client.must('POST', `/garment/work-orders/${wo.id}/status`, adminToken, { version: wo.version, status: 'PLANNED' }, 'plan garment WO');
      await client.must('POST', `/garment/work-orders/${wo.id}/progress`, adminToken, {
        version: wo.version,
        note: 'Pemotongan kain & bordir batch 1 selesai',
        lines: [
          { lineId: wo.lines[0].id, quantity: 15 },
          { lineId: wo.lines[1].id, quantity: 10 },
        ],
      }, 'log garment progress');
    }

    // 18. Service Projects (HQ + JKT01): Projects, Milestones, Tasks, Timesheets
    const hqProjects = rowsOf(await client.must('GET', '/projects', adminToken));
    if (hqProjects.length === 0) {
      const soList = rowsOf(await client.must('GET', '/sales/orders', adminToken));
      const confirmedSo = soList.find((s) => s.status === 'CONFIRMED');
      const proj = await client.must('POST', '/projects', adminToken, {
        customerId: confirmedSo?.customerId ?? majuBersama.id,
        title: 'Implementasi Sistem ERP & Pelatihan Pengguna',
        ownerId: adminId,
        ...(confirmedSo ? { salesOrderId: confirmedSo.id } : {}),
        startDate: dayOffset(-10),
        dueDate: dayOffset(35),
      }, 'create HQ project');
      const activeProj = await client.must('PUT', `/projects/${proj.id}`, adminToken, {
        customerId: proj.customerId,
        title: proj.title,
        status: 'ACTIVE',
        ownerId: adminId,
        version: proj.version,
      }, 'activate HQ project');
      const msRes = await client.must('POST', `/projects/${activeProj.id}/milestones`, adminToken, {
        name: 'Fase 1: Migrasi Master Data & UAT',
        dueDate: dayOffset(15),
      }, 'create milestone');
      const msId = msRes.milestones[0].id;

      const t1 = await client.must('POST', `/projects/${activeProj.id}/tasks`, adminToken, {
        title: 'Impor Master Produk & Kontak',
        assigneeId: rinaId,
        milestoneId: msId,
        priority: 'HIGH',
      }, 'create task 1');
      const t2 = await client.must('POST', `/projects/${activeProj.id}/tasks`, adminToken, {
        title: 'Pelatihan Modul Gudang & Kasir',
        assigneeId: agusId,
        milestoneId: msId,
        priority: 'MEDIUM',
      }, 'create task 2');
      await client.must('POST', `/projects/tasks/${t1.id}/move`, adminToken, { version: t1.version, status: 'DONE', sortOrder: 0 }, 'mark task 1 done');
      await client.must('POST', `/projects/tasks/${t2.id}/move`, adminToken, { version: t2.version, status: 'IN_PROGRESS', sortOrder: 0 }, 'move task 2 in progress');

      await client.must('POST', `/projects/${activeProj.id}/time-entries`, adminToken, {
        idempotencyKey: randomUUID(),
        date: dayOffset(-2),
        minutes: 180,
        taskId: t1.id,
        billable: true,
        description: 'Validasi dan pembersihan data master awal',
      }, 'log HQ timesheet');
    }

    const jktProjects = rowsOf(await client.must('GET', '/projects', adminJktToken));
    if (jktProjects.length === 0) {
      const jktProj = await client.must('POST', '/projects', adminJktToken, {
        customerId: jktCustomer.id,
        title: 'Setup Operasional Cabang Jakarta Barat',
        ownerId: staffId,
        startDate: dayOffset(-5),
        dueDate: dayOffset(25),
      }, 'create JKT01 project');
      await client.must('PUT', `/projects/${jktProj.id}`, adminJktToken, {
        customerId: jktCustomer.id,
        title: jktProj.title,
        status: 'ACTIVE',
        ownerId: staffId,
        version: jktProj.version,
      }, 'activate JKT01 project');
      const te = await client.must('POST', `/projects/${jktProj.id}/time-entries`, staffToken, {
        idempotencyKey: randomUUID(),
        date: dayOffset(-1),
        minutes: 120,
        billable: true,
        description: 'Survei kebutuhan operasional cabang Jakarta Barat',
      }, 'staff logs JKT01 timesheet');
      await client.must('POST', `/projects/time-entries/${te.id}/status`, adminJktToken, {
        version: te.version,
        status: 'APPROVED',
      }, 'approve JKT01 timesheet');
    }

    logger.log('Full multi-module seed completed successfully.');
  } finally {
    if (app) {
      await app.close();
    }
  }
}
