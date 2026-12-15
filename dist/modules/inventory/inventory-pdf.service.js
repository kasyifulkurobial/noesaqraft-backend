"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.InventoryPdfService = void 0;
const common_1 = require("@nestjs/common");
const PDFDocument = require("pdfkit");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const company_profile_service_1 = require("../../core/companies/company-profile.service");
const stock_operations_service_1 = require("./stock-operations.service");
const idDate = (iso) => iso
    ? new Date(iso).toLocaleDateString('id-ID', { year: 'numeric', month: 'long', day: 'numeric' })
    : '—';
const fmtQty = (value) => {
    if (value === null || value === undefined || value === '')
        return '0';
    return Number(value).toLocaleString('id-ID', { maximumFractionDigits: 4 });
};
const STATUS_LABEL = {
    DRAFT: 'DRAFT',
    READY: 'SIAP DIPROSES',
    DONE: 'SELESAI',
    CANCELLED: 'DIBATALKAN',
};
function titleFor(op, format) {
    if (format === 'picking')
        return 'DAFTAR PENGAMBILAN BARANG (PICKING SLIP)';
    switch (op.type) {
        case 'DELIVERY':
            return 'SURAT JALAN / DELIVERY SLIP';
        case 'RECEIPT':
            return 'BUKTI PENERIMAAN BARANG / RECEIPT SLIP';
        case 'INTERNAL_TRANSFER':
            return 'BUKTI TRANSFER GUDANG / TRANSFER SLIP';
        case 'ADJUSTMENT':
            return 'BERITA ACARA PENYESUAIAN STOK';
        default:
            return 'DOKUMEN PERGERAKAN STOK';
    }
}
let InventoryPdfService = class InventoryPdfService {
    prisma;
    companyProfile;
    operations;
    constructor(prisma, companyProfile, operations) {
        this.prisma = prisma;
        this.companyProfile = companyProfile;
        this.operations = operations;
    }
    async operationPdf(actor, id, requestedFormat) {
        const op = await this.operations.getOperation(actor, id);
        const format = requestedFormat === 'picking'
            ? 'picking'
            : requestedFormat === 'delivery'
                ? 'delivery'
                : op.type === 'INTERNAL_TRANSFER'
                    ? 'picking'
                    : 'delivery';
        const [company, partner] = await Promise.all([
            this.companyProfile.documentHeader(actor.tenantId, actor.companyId),
            op.partnerId
                ? this.prisma.contact.findFirst({
                    where: { id: op.partnerId, tenantId: actor.tenantId, companyId: actor.companyId },
                    select: {
                        name: true,
                        phone: true,
                        email: true,
                        addresses: {
                            orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
                            take: 1,
                            select: { street: true, street2: true, city: true, province: true, postalCode: true },
                        },
                    },
                })
                : null,
        ]);
        const addr = partner?.addresses?.[0] ?? null;
        const partnerAddress = addr
            ? [addr.street, addr.street2, [addr.city, addr.province, addr.postalCode].filter(Boolean).join(', ')].filter(Boolean).join('\n') || null
            : null;
        const buffer = await this.renderPdf({
            op,
            format,
            company: {
                name: company.name,
                code: company.code,
                address: company.address,
                phone: company.phone,
                email: company.email,
                npwp: company.npwp,
                logo: company.logo,
            },
            partner: partner
                ? {
                    name: partner.name,
                    address: partnerAddress,
                    phone: partner.phone,
                    email: partner.email,
                }
                : op.partnerName
                    ? { name: op.partnerName, address: null, phone: null, email: null }
                    : null,
        });
        const prefix = format === 'picking' ? 'PICK' : 'SJ';
        const safeNumber = op.documentNumber.replace(/\//g, '-');
        return { buffer, filename: `${prefix}-${safeNumber}.pdf` };
    }
    renderPdf(params) {
        const { op, format, company, partner } = params;
        const title = titleFor(op, format);
        return new Promise((resolve, reject) => {
            const doc = new PDFDocument({
                size: 'A4',
                margin: 40,
                bufferPages: true,
                info: {
                    Title: `${title} - ${op.documentNumber}`,
                    Author: company.name,
                    Subject: op.documentNumber,
                },
            });
            const chunks = [];
            doc.on('data', (c) => chunks.push(c));
            doc.on('end', () => resolve(Buffer.concat(chunks)));
            doc.on('error', (err) => reject(err));
            const primary = '#344C40';
            const accent = '#79A88B';
            const softBg = '#EAF3EB';
            const border = '#D7E0D9';
            const ink = '#1A2E24';
            const muted = '#63776B';
            doc.rect(40, 40, 515, 4).fill(accent);
            let companyX = 40;
            if (company.logo) {
                try {
                    doc.image(company.logo, 40, 52, { fit: [60, 42] });
                    companyX = 110;
                }
                catch {
                }
            }
            doc.font('Helvetica-Bold').fontSize(15).fillColor(primary).text(company.name, companyX, 52, { width: 260 });
            doc.font('Helvetica').fontSize(8.5).fillColor(muted);
            const companyMeta = [
                company.npwp ? `NPWP: ${company.npwp}` : null,
                company.address,
                [company.phone ? `Telp: ${company.phone}` : null, company.email].filter(Boolean).join(' · ') || null,
            ].filter((x) => Boolean(x));
            let leftBottom = doc.y + 2;
            for (const line of companyMeta) {
                doc.text(line, companyX, leftBottom, { width: 260 });
                leftBottom = doc.y + 1;
            }
            doc.font('Helvetica-Bold').fontSize(12).fillColor(primary).text(title, 315, 52, { width: 240, align: 'right' });
            doc.font('Helvetica-Bold').fontSize(11).fillColor(ink).text(op.documentNumber, 315, doc.y + 3, { width: 240, align: 'right' });
            doc.font('Helvetica').fontSize(8.5).fillColor(muted).text(`Status: ${STATUS_LABEL[op.status] ?? op.status}`, 315, doc.y + 2, { width: 240, align: 'right' });
            const headerBottom = Math.max(leftBottom, doc.y, 102) + 8;
            doc.rect(40, headerBottom, 515, 1).fill(border);
            const infoTop = headerBottom + 12;
            const partnerLabel = op.type === 'RECEIPT' ? 'Pemasok (Vendor)' : op.type === 'DELIVERY' ? 'Tujuan / Pelanggan' : 'Pihak Terkait';
            doc.font('Helvetica-Bold').fontSize(8.5).fillColor(muted).text(partnerLabel.toUpperCase(), 40, infoTop, { width: 245 });
            doc.font('Helvetica-Bold').fontSize(10).fillColor(ink).text(partner?.name ?? 'Internal Gudang', 40, doc.y + 2, { width: 245 });
            doc.font('Helvetica').fontSize(8.5).fillColor(muted);
            if (partner?.address)
                doc.text(partner.address, 40, doc.y + 2, { width: 245 });
            if (partner?.phone || partner?.email) {
                doc.text([partner.phone, partner.email].filter(Boolean).join(' · '), 40, doc.y + 2, { width: 245 });
            }
            const partnerBottom = doc.y;
            const rightX = 305;
            const metaRows = [
                ['Tanggal Jadwal', idDate(op.scheduledDate)],
                ['Tanggal Validasi', idDate(op.validatedAt)],
                ['Dokumen Sumber', op.originDocumentNumber || '—'],
                ['Lokasi Asal', op.sourceLocationCode],
                ['Lokasi Tujuan', op.destinationLocationCode],
            ];
            let metaY = infoTop;
            for (const [label, value] of metaRows) {
                doc.font('Helvetica-Bold').fontSize(8.5).fillColor(muted).text(label, rightX, metaY, { width: 95 });
                doc.font('Helvetica').fontSize(8.5).fillColor(ink).text(`: ${value}`, rightX + 95, metaY, { width: 155 });
                metaY += 13;
            }
            let y = Math.max(partnerBottom, metaY) + 16;
            const isPicking = format === 'picking';
            const cols = isPicking
                ? { no: 40, product: 66, lot: 266, planned: 366, reserved: 422, done: 478, check: 530 }
                : { no: 40, product: 66, lot: 296, planned: 396, done: 462, uom: 516 };
            const drawTableHeader = (topY) => {
                doc.rect(40, topY, 515, 22).fill(softBg);
                doc.font('Helvetica-Bold').fontSize(8.5).fillColor(primary);
                const textY = topY + 7;
                doc.text('No', cols.no + 4, textY, { width: 22 });
                doc.text('Produk & SKU', cols.product, textY, { width: isPicking ? 195 : 225 });
                doc.text('Lot / Serial', cols.lot, textY, { width: 96 });
                if (isPicking) {
                    const pc = cols;
                    doc.text('Rencana', pc.planned, textY, { width: 54 });
                    doc.text('Reservasi', pc.reserved, textY, { width: 54 });
                    doc.text('Selesai', pc.done, textY, { width: 50 });
                    doc.text('Cek', pc.check, textY, { width: 24 });
                }
                else {
                    const dc = cols;
                    doc.text(op.type === 'ADJUSTMENT' ? 'Hitung' : 'Rencana', dc.planned, textY, { width: 64 });
                    doc.text(op.type === 'ADJUSTMENT' ? 'Selisih' : 'Selesai', dc.done, textY, { width: 52 });
                    doc.text('Satuan', dc.uom, textY, { width: 38 });
                }
                return topY + 26;
            };
            y = drawTableHeader(y);
            for (let i = 0; i < op.lines.length; i++) {
                const line = op.lines[i];
                const productLabel = line.productSku ? `${line.productName}\nSKU: ${line.productSku}` : line.productName;
                const rowHeight = line.productSku ? 28 : 18;
                if (y + rowHeight > 700) {
                    doc.addPage();
                    y = drawTableHeader(48);
                }
                doc.font('Helvetica').fontSize(8.5).fillColor(ink);
                doc.text(String(i + 1), cols.no + 4, y, { width: 22 });
                doc.font('Helvetica-Bold').text(line.productName, cols.product, y, { width: isPicking ? 195 : 225 });
                if (line.productSku) {
                    doc.font('Helvetica').fontSize(7.5).fillColor(muted).text(`SKU: ${line.productSku}`, cols.product, y + 11, { width: isPicking ? 195 : 225 });
                }
                doc.font('Helvetica').fontSize(8.5).fillColor(ink);
                doc.text(line.lotNumberSnapshot || '—', cols.lot, y, { width: 96 });
                if (isPicking) {
                    const pc = cols;
                    doc.text(`${fmtQty(line.plannedQuantity)} ${line.uomSymbol}`, pc.planned, y, { width: 54 });
                    doc.text(`${fmtQty(line.reservedQuantity)}`, pc.reserved, y, { width: 54 });
                    doc.text(`${fmtQty(line.doneQuantity)}`, pc.done, y, { width: 50 });
                    doc.rect(pc.check + 2, y, 10, 10).strokeColor(muted).lineWidth(0.7).stroke();
                }
                else {
                    const dc = cols;
                    const plannedVal = op.type === 'ADJUSTMENT' ? fmtQty(line.countedQuantity) : fmtQty(line.plannedQuantity);
                    const doneVal = op.type === 'ADJUSTMENT' ? (line.postedBaseQuantity ? fmtQty(line.postedBaseQuantity) : '—') : fmtQty(line.doneQuantity);
                    doc.text(plannedVal, dc.planned, y, { width: 64 });
                    doc.font('Helvetica-Bold').text(doneVal, dc.done, y, { width: 52 });
                    doc.font('Helvetica').text(line.uomSymbol, dc.uom, y, { width: 38 });
                }
                y += rowHeight;
                doc.rect(40, y - 3, 515, 0.5).fill(border);
                void productLabel;
            }
            if (op.notes) {
                if (y > 660) {
                    doc.addPage();
                    y = 48;
                }
                y += 10;
                doc.font('Helvetica-Bold').fontSize(8.5).fillColor(muted).text('CATATAN', 40, y);
                doc.font('Helvetica').fontSize(8.5).fillColor(ink).text(op.notes, 40, doc.y + 3, { width: 515 });
                y = doc.y + 8;
            }
            if (y > 670) {
                doc.addPage();
                y = 48;
            }
            const sigTop = Math.max(y + 24, 650);
            const sigCols = [
                { x: 40, label: 'Disiapkan Oleh (Gudang)', sub: op.validatedByName || op.createdByName || 'Petugas Gudang' },
                { x: 215, label: 'Pengirim / Kurir', sub: 'Nama & Tanda Tangan' },
                { x: 390, label: 'Diterima Oleh', sub: partner?.name || 'Penerima Barang' },
            ];
            for (const s of sigCols) {
                doc.font('Helvetica-Bold').fontSize(8.5).fillColor(primary).text(s.label, s.x, sigTop, { width: 160 });
                doc.rect(s.x, sigTop + 58, 150, 0.8).fill(muted);
                doc.font('Helvetica').fontSize(8).fillColor(muted).text(s.sub, s.x, sigTop + 62, { width: 160 });
            }
            const range = doc.bufferedPageRange();
            for (let p = 0; p < range.count; p++) {
                doc.switchToPage(p);
                doc.page.margins.bottom = 0;
                doc
                    .font('Helvetica')
                    .fontSize(7.5)
                    .fillColor(muted)
                    .text(`${company.name} · ${op.documentNumber} · Halaman ${p + 1} dari ${range.count}`, 40, 805, { width: 515, align: 'center' });
            }
            doc.end();
        });
    }
};
exports.InventoryPdfService = InventoryPdfService;
exports.InventoryPdfService = InventoryPdfService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        company_profile_service_1.CompanyProfileService,
        stock_operations_service_1.StockOperationsService])
], InventoryPdfService);
//# sourceMappingURL=inventory-pdf.service.js.map