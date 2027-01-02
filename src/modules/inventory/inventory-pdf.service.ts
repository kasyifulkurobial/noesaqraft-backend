import { BadRequestException, Injectable } from '@nestjs/common';
// eslint-disable-next-line @typescript-eslint/no-require-imports
import PDFDocument = require('pdfkit');
import type { AllocationReportDto, AutoPrint, OperationPrintDto, StockBatchDetailDto, StockBatchStatus, StockOperationDetailDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { code128 } from '../../common/pdf/code128';
import { CompanyProfileService } from '../../core/companies/company-profile.service';
import type { PackageLabel } from './packages.service';
import { StockAllocationService } from './stock-allocation.service';
import { StockBatchesService } from './stock-batches.service';
import { StockOperationsService } from './stock-operations.service';
import type { InventoryActor } from './inventory-access';

export type StockOperationPdfFormat = 'delivery' | 'picking';

const idDate = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString('id-ID', { year: 'numeric', month: 'long', day: 'numeric' })
    : '—';

const fmtQty = (value: string | number | null | undefined) => {
  if (value === null || value === undefined || value === '') return '0';
  return Number(value).toLocaleString('id-ID', { maximumFractionDigits: 4 });
};

const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'DRAFT',
  READY: 'SIAP DIPROSES',
  DONE: 'SELESAI',
  CANCELLED: 'DIBATALKAN',
};

const BATCH_STATUS_LABEL: Record<StockBatchStatus, string> = { DRAFT: 'DRAFT', IN_PROGRESS: 'SEDANG DIKERJAKAN', DONE: 'SELESAI', CANCELLED: 'DIBATALKAN' };

interface PdfCompany {
  name: string;
  code: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  npwp?: string | null;
  logo?: Buffer | null;
}

const primary = '#344C40';
const accent = '#79A88B';
const softBg = '#EAF3EB';
const border = '#D7E0D9';
const ink = '#1A2E24';
const muted = '#63776B';

function titleFor(op: StockOperationDetailDto, format: StockOperationPdfFormat): string {
  if (format === 'picking') return 'DAFTAR PENGAMBILAN BARANG (PICKING SLIP)';
  switch (op.type) {
    case 'DELIVERY':
      return 'SURAT JALAN / DELIVERY SLIP';
    case 'RECEIPT':
      return 'BUKTI PENERIMAAN BARANG / RECEIPT SLIP';
    case 'INTERNAL_TRANSFER':
      return 'BUKTI TRANSFER GUDANG / TRANSFER SLIP';
    case 'DROPSHIP':
      return 'BUKTI PENGIRIMAN LANGSUNG (DROPSHIP)';
    case 'ADJUSTMENT':
      return 'BERITA ACARA PENYESUAIAN STOK';
    default:
      return 'DOKUMEN PERGERAKAN STOK';
  }
}

/**
 * Warehouse document PDF generator (Odoo 19 parity: stock.report_deliveryslip & stock.report_picking).
 * Renders Delivery Slip (Surat Jalan) and Picking Operations Slip with company branding,
 * lot/serial numbers, planned vs done quantities, and Indonesian logistics signature blocks.
 */
@Injectable()
export class InventoryPdfService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyProfile: CompanyProfileService,
    private readonly operations: StockOperationsService,
    private readonly batches: StockBatchesService,
    private readonly allocation: StockAllocationService,
  ) {}

  /** The documents a transfer has something to print on, and which of them its operation type prints after validation */
  async printsOf(actor: InventoryActor, id: string): Promise<OperationPrintDto[]> {
    const op = await this.operations.getOperation(actor, id);
    const type = op.operationTypeId ? await this.prisma.operationTypeConfig.findUnique({ where: { id: op.operationTypeId }, select: { productLabelFormat: true, lotLabelFormat: true } }) : null;
    const allocated = (op.type === 'RECEIPT' || op.type === 'INTERNAL_TRANSFER') && (await this.allocation.report(actor, { operationId: id })).demands.some((d) => d.products.some((p) => Number(p.allocated) > 0));
    const automatic = (print: AutoPrint) => op.autoPrints.includes(print);
    const prints: Array<OperationPrintDto | false> = [
      { print: 'SLIP', automatic: op.autoPrintSlip },
      (op.type === 'DELIVERY' || op.type === 'DROPSHIP') && !op.returnOfId && { print: 'RETURN_SLIP', automatic: automatic('RETURN_SLIP') },
      op.lines.length > 0 && { print: 'PRODUCT_LABELS', automatic: automatic('PRODUCT_LABELS'), format: (type?.productLabelFormat ?? 'a4-4x7') as OperationPrintDto['format'] },
      op.lines.some((l) => l.lotNumberSnapshot) && { print: 'LOT_LABELS', automatic: automatic('LOT_LABELS'), format: (type?.lotLabelFormat ?? 'a4-4x7') as OperationPrintDto['format'] },
      op.lines.some((l) => l.resultPackageId) && { print: 'PACKAGE_LABELS', automatic: automatic('PACKAGE_LABELS') },
      allocated && { print: 'ALLOCATION', automatic: automatic('ALLOCATION') },
      allocated && { print: 'ALLOCATION_LABELS', automatic: automatic('ALLOCATION_LABELS'), format: (type?.productLabelFormat ?? 'a4-4x7') as OperationPrintDto['format'] },
    ];
    return prints.filter((p): p is OperationPrintDto => Boolean(p));
  }

  /** What the customer puts in the parcel when something comes back: where to send it, and the delivery as a barcode (Odoo stock.report_return_slip) */
  async returnSlipPdf(actor: InventoryActor, id: string): Promise<{ buffer: Buffer; filename: string }> {
    const op = await this.operations.getOperation(actor, id);
    if (op.type !== 'DELIVERY' && op.type !== 'DROPSHIP') throw new BadRequestException('Only a delivery has a return slip');
    const [company, warehouse] = await Promise.all([
      this.companyProfile.documentHeader(actor.tenantId, actor.companyId),
      op.warehouseId ? this.prisma.warehouse.findUnique({ where: { id: op.warehouseId }, select: { name: true, address: true } }) : null,
    ]);
    const buffer = await new Promise<Buffer>((resolve, reject) => {
      const { doc, headerBottom } = this.openDocument({ company, title: 'SLIP PENGEMBALIAN BARANG', number: op.documentNumber, status: STATUS_LABEL[op.status] ?? op.status }, resolve, reject);
      const top = headerBottom + 24;
      doc.font('Helvetica-Bold').fontSize(13).fillColor(ink).text('Masukkan lembar ini ke dalam paket yang Anda kembalikan.', 40, top, { width: 515 });
      doc.font('Helvetica').fontSize(10).fillColor(muted).text('Kirim paketnya ke alamat ini:', 40, doc.y + 14, { width: 260 });
      doc.font('Helvetica-Bold').fontSize(14).fillColor(ink).text(company.name, 40, doc.y + 6, { width: 260 });
      doc.font('Helvetica').fontSize(11);
      // Without an address of its own the warehouse receives at the address of the company
      const address = warehouse?.address ? [warehouse.name, warehouse.address] : [company.address];
      for (const line of [...address, company.phone && `Telp: ${company.phone}`]) if (line) doc.text(line, 40, doc.y + 3, { width: 260 });
      const addressBottom = doc.y;
      this.drawBarcode(doc, op.documentNumber, 325, top + 42, 230, 64);
      doc.font('Helvetica-Bold').fontSize(11).fillColor(ink).text(op.documentNumber, 325, top + 112, { width: 230, align: 'center' });

      let y = Math.max(addressBottom, top + 130) + 26;
      doc.font('Helvetica-Bold').fontSize(9).fillColor(primary);
      doc.rect(40, y, 515, 22).fill(softBg);
      doc.fillColor(primary).text('Barang yang dikirim', 48, y + 7, { width: 300 }).text('Dikirim', 360, y + 7, { width: 80 }).text('Dikembalikan', 450, y + 7, { width: 100 });
      y += 28;
      for (const line of op.lines.filter((l) => op.status !== 'DONE' || Number(l.doneQuantity) > 0)) {
        const height = Math.max(20, doc.font('Helvetica').fontSize(9).heightOfString(line.productName, { width: 300 }) + 10);
        if (y + height > 770) {
          doc.addPage();
          y = 48;
        }
        doc.fillColor(ink).text(line.productName, 48, y, { width: 300 }).text(`${fmtQty(op.status === 'DONE' ? line.doneQuantity : line.plannedQuantity)} ${line.uomSymbol}`, 360, y, { width: 80 });
        doc.rect(450, y - 3, 70, 16).strokeColor(border).lineWidth(0.8).stroke();
        y += height;
      }
      this.drawFooter(doc, company.name, op.documentNumber);
      doc.end();
    });
    return { buffer, filename: `SLIP-RETUR-${op.documentNumber.replace(/\//g, '-')}` };
  }

  /** What was set aside for whom, for the people who unload and store the goods (Odoo stock.report_reception) */
  async allocationPdf(actor: InventoryActor, report: AllocationReportDto): Promise<Buffer> {
    const company = await this.companyProfile.documentHeader(actor.tenantId, actor.companyId);
    const demands = report.demands.map((d) => ({ ...d, products: d.products.filter((p) => Number(p.allocated) > 0) })).filter((d) => d.products.length > 0);
    if (demands.length === 0) throw new BadRequestException('Nothing is assigned yet: there is no list to print');
    return new Promise((resolve, reject) => {
      const arrived = report.documents.every((d) => d.isDone);
      const { doc, headerBottom } = this.openDocument({ company, title: 'DAFTAR ALOKASI BARANG', number: report.number, status: arrived ? 'BARANG SUDAH DATANG' : 'BARANG DALAM PERJALANAN' }, resolve, reject);
      let y = headerBottom + 14;
      if (report.partnerName) {
        doc.font('Helvetica').fontSize(9).fillColor(muted).text(`Dari: ${report.partnerName}`, 40, y, { width: 515 });
        y = doc.y + 10;
      }
      for (const d of demands) {
        if (y + 62 > 780) {
          doc.addPage();
          y = 48;
        }
        doc.rect(40, y, 515, 36).fill(softBg);
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor(primary).text(`${d.number}${d.isUrgent ? ' · MENDESAK' : ''}`, 48, y + 6, { width: 300, height: 13, ellipsis: true });
        doc.font('Helvetica').fontSize(8.5).fillColor(muted).text([d.partnerName, d.reference].filter(Boolean).join(' · ') || 'Internal', 48, y + 20, { width: 300, height: 11, ellipsis: true });
        doc.fillColor(ink).text(`Jadwal ${idDate(d.scheduledDate)}`, 350, y + 7, { width: 197, align: 'right' }).text(`Diambil dari ${d.locationCode}`, 350, y + 20, { width: 197, align: 'right' });
        y += 42;
        for (const p of d.products) {
          const height = Math.max(18, doc.font('Helvetica').fontSize(9).heightOfString(p.productName, { width: 340 }) + 8);
          if (y + height > 780) {
            doc.addPage();
            y = 48;
          }
          doc.rect(48, y, 9, 9).strokeColor(muted).lineWidth(0.7).stroke();
          doc.fillColor(ink).text(p.productName, 66, y, { width: 340 });
          doc.font('Helvetica-Bold').text(`${fmtQty(p.allocated)} ${p.uomSymbol}`, 420, y, { width: 127, align: 'right' });
          y += height;
        }
        y += 8;
      }
      this.drawFooter(doc, company.name, report.number);
      doc.end();
    });
  }

  async operationPdf(
    actor: InventoryActor,
    id: string,
    requestedFormat?: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const op = await this.operations.getOperation(actor, id);
    const format: StockOperationPdfFormat =
      requestedFormat === 'picking'
        ? 'picking'
        : requestedFormat === 'delivery'
          ? 'delivery'
          : op.type === 'INTERNAL_TRANSFER'
            ? 'picking'
            : 'delivery';

    // The partner of a dropship is the vendor who ships; the slip is for the customer who receives (a return goes back to the vendor)
    const toCustomer = op.type === 'DROPSHIP' && !op.returnOfId && Boolean(op.dropshipContactId);
    const recipientId = toCustomer ? op.dropshipContactId : op.partnerId;
    const [company, signature, partner] = await Promise.all([
      this.companyProfile.documentHeader(actor.tenantId, actor.companyId),
      op.signature ? this.prisma.stockOperationSignature.findUnique({ where: { operationId: id }, select: { image: true } }) : null,
      recipientId
        ? this.prisma.contact.findFirst({
            where: { id: recipientId, tenantId: actor.tenantId, companyId: actor.companyId },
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
      signature: signature ? Buffer.from(signature.image) : null,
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
        : op.partnerName && !toCustomer
          ? { name: op.partnerName, address: null, phone: null, email: null }
          : null,
    });

    const prefix = format === 'picking' ? 'PICK' : 'SJ';
    const safeNumber = op.documentNumber.replace(/\//g, '-');
    return { buffer, filename: `${prefix}-${safeNumber}.pdf` };
  }

  private renderPdf(params: {
    op: StockOperationDetailDto;
    format: StockOperationPdfFormat;
    signature: Buffer | null;
    company: PdfCompany;
    partner: { name: string; address: string | null; phone: string | null; email: string | null } | null;
  }): Promise<Buffer> {
    const { op, format, signature, company, partner } = params;
    const title = titleFor(op, format);

    return new Promise((resolve, reject) => {
      const { doc, headerBottom } = this.openDocument({ company, title, number: op.documentNumber, status: STATUS_LABEL[op.status] ?? op.status }, resolve, reject);

      const infoTop = headerBottom + 12;
      const partnerLabel = op.type === 'RECEIPT' ? 'Pemasok (Vendor)' : op.type === 'DELIVERY' || (op.type === 'DROPSHIP' && !op.returnOfId) ? 'Tujuan / Pelanggan' : 'Pihak Terkait';
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(muted).text(partnerLabel.toUpperCase(), 40, infoTop, { width: 245 });
      doc.font('Helvetica-Bold').fontSize(10).fillColor(ink).text(partner?.name ?? 'Internal Gudang', 40, doc.y + 2, { width: 245 });
      doc.font('Helvetica').fontSize(8.5).fillColor(muted);
      if (partner?.address) doc.text(partner.address, 40, doc.y + 2, { width: 245 });
      if (partner?.phone || partner?.email) {
        doc.text([partner.phone, partner.email].filter(Boolean).join(' · '), 40, doc.y + 2, { width: 245 });
      }
      const partnerBottom = doc.y;

      const rightX = 305;
      const metaRows: Array<[string, string]> = [
        ['Tanggal Jadwal', idDate(op.scheduledDate)],
        ['Tanggal Validasi', idDate(op.validatedAt)],
        ['Dokumen Sumber', op.originDocumentNumber || '—'],
        ['Lokasi Asal', op.sourceLocationCode],
        ['Lokasi Tujuan', op.destinationLocationCode],
        ...(op.type === 'DROPSHIP' && !op.returnOfId && op.partnerName ? [['Dikirim Oleh', op.partnerName] as [string, string]] : []),
        ...(op.ownerName ? [['Pemilik Barang', op.ownerName] as [string, string]] : []),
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

      const drawTableHeader = (topY: number) => {
        doc.rect(40, topY, 515, 22).fill(softBg);
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(primary);
        const textY = topY + 7;
        doc.text('No', cols.no + 4, textY, { width: 22 });
        doc.text('Produk & SKU', cols.product, textY, { width: isPicking ? 195 : 225 });
        doc.text('Lot / Paket', cols.lot, textY, { width: 96 });
        if (isPicking) {
          const pc = cols as { no: number; product: number; lot: number; planned: number; reserved: number; done: number; check: number };
          doc.text('Rencana', pc.planned, textY, { width: 54 });
          doc.text('Reservasi', pc.reserved, textY, { width: 54 });
          doc.text('Selesai', pc.done, textY, { width: 50 });
          doc.text('Cek', pc.check, textY, { width: 24 });
        } else {
          const dc = cols as { no: number; product: number; lot: number; planned: number; done: number; uom: number };
          doc.text(op.type === 'ADJUSTMENT' ? 'Hitung' : 'Rencana', dc.planned, textY, { width: 64 });
          doc.text(op.type === 'ADJUSTMENT' ? 'Selisih' : 'Selesai', dc.done, textY, { width: 52 });
          doc.text('Satuan', dc.uom, textY, { width: 38 });
        }
        return topY + 26;
      };

      y = drawTableHeader(y);

      for (let i = 0; i < op.lines.length; i++) {
        const line = op.lines[i]!;
        const productWidth = isPicking ? 195 : 225;
        const subtitle = [line.productSku && `SKU: ${line.productSku}`, line.kitName && `Isi paket: ${line.kitName}`].filter(Boolean).join(' · ');
        const noteTop = subtitle ? 21 : 11;
        const noteHeight = line.productNote ? doc.font('Helvetica-Oblique').fontSize(7.5).heightOfString(line.productNote, { width: productWidth }) : 0;
        const identity = [line.lotNumberSnapshot, line.resultPackageNumber ?? line.packageNumber, line.containerNumber && `di ${line.containerNumber}`].filter(Boolean).join('\n') || '—';
        const identityHeight = doc.font('Helvetica').fontSize(8.5).heightOfString(identity, { width: 96 }) + 8;
        const rowHeight = Math.max(noteHeight ? noteTop + noteHeight + 7 : subtitle ? 28 : 18, identityHeight);
        if (y + rowHeight > 700) {
          doc.addPage();
          y = drawTableHeader(48);
        }

        doc.font('Helvetica').fontSize(8.5).fillColor(ink);
        doc.text(String(i + 1), cols.no + 4, y, { width: 22 });
        doc.font('Helvetica-Bold').text(line.productName, cols.product, y, { width: productWidth });
        if (subtitle) {
          doc.font('Helvetica').fontSize(7.5).fillColor(muted).text(subtitle, cols.product, y + 11, { width: productWidth, height: 9, ellipsis: true });
        }
        if (line.productNote) doc.font('Helvetica-Oblique').fontSize(7.5).fillColor(muted).text(line.productNote, cols.product, y + noteTop, { width: productWidth });
        doc.font('Helvetica').fontSize(8.5).fillColor(ink);
        doc.text(identity, cols.lot, y, { width: 96 });

        if (isPicking) {
          const pc = cols as { no: number; product: number; lot: number; planned: number; reserved: number; done: number; check: number };
          doc.text(`${fmtQty(line.plannedQuantity)} ${line.uomSymbol}`, pc.planned, y, { width: 54 });
          doc.text(`${fmtQty(line.reservedQuantity)}`, pc.reserved, y, { width: 54 });
          doc.text(`${fmtQty(line.doneQuantity)}`, pc.done, y, { width: 50 });
          doc.rect(pc.check + 2, y, 10, 10).strokeColor(muted).lineWidth(0.7).stroke();
        } else {
          const dc = cols as { no: number; product: number; lot: number; planned: number; done: number; uom: number };
          const plannedVal = op.type === 'ADJUSTMENT' ? fmtQty(line.countedQuantity) : fmtQty(line.plannedQuantity);
          const doneVal = op.type === 'ADJUSTMENT' ? (line.postedBaseQuantity ? fmtQty(line.postedBaseQuantity) : '—') : fmtQty(line.doneQuantity);
          doc.text(plannedVal, dc.planned, y, { width: 64 });
          doc.font('Helvetica-Bold').text(doneVal, dc.done, y, { width: 52 });
          doc.font('Helvetica').text(line.uomSymbol, dc.uom, y, { width: 38 });
        }

        y += rowHeight;
        doc.rect(40, y - 3, 515, 0.5).fill(border);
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

      // Surat Jalan / Warehouse Handover
      this.drawSignatures(doc, y, [
        { label: 'Disiapkan Oleh (Gudang)', sub: op.validatedByName || op.createdByName || 'Petugas Gudang' },
        { label: 'Pengirim / Kurir', sub: 'Nama & Tanda Tangan' },
        op.signature
          ? { label: 'Diterima Oleh', sub: `${op.signature.signerName}, ${idDate(op.signature.signedAt)}`, image: signature }
          : { label: 'Diterima Oleh', sub: partner?.name || 'Penerima Barang' },
      ]);
      this.drawFooter(doc, company.name, op.documentNumber);
      doc.end();
    });
  }

  /** Everything to collect for a batch or wave on one list, in walking order (Odoo stock_picking_batch.report_picking_batch) */
  async batchPdf(actor: InventoryActor, id: string): Promise<{ buffer: Buffer; filename: string }> {
    const [batch, company] = await Promise.all([this.batches.get(actor, id), this.companyProfile.documentHeader(actor.tenantId, actor.companyId)]);
    return { buffer: await this.renderBatchPdf(batch, company), filename: `BATCH-${batch.documentNumber.replace(/\//g, '-')}.pdf` };
  }

  private renderBatchPdf(batch: StockBatchDetailDto, company: PdfCompany): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const title = batch.isWave ? 'DAFTAR PENGAMBILAN WAVE' : 'DAFTAR PENGAMBILAN BATCH';
      const { doc, headerBottom } = this.openDocument({ company, title, number: batch.documentNumber, status: BATCH_STATUS_LABEL[batch.status] }, resolve, reject);
      const room = (y: number, height: number): number => {
        if (y + height <= 780) return y;
        doc.addPage();
        return 48;
      };

      const transfers = batch.operations.filter((o) => o.status !== 'CANCELLED');
      const meta: Array<[string, string]> = [
        ['Jenis', { RECEIPT: 'Penerimaan', DELIVERY: 'Pengiriman' }[batch.type as string] ?? 'Transfer internal'],
        ['Gudang', batch.warehouseCode ?? '—'],
        ['Jumlah Dokumen', String(transfers.length)],
        ['Penanggung Jawab', batch.responsibleName ?? '—'],
        ['Jadwal', idDate(batch.scheduledDate)],
      ];
      let y = headerBottom + 12;
      let bottom = y;
      meta.forEach(([label, value], i) => {
        const x = i < 3 ? 40 : 305;
        const top = y + (i % 3) * 14;
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(muted).text(label, x, top, { width: 95 });
        doc.font('Helvetica').fillColor(ink).text(`: ${value}`, x + 95, top, { width: 150 });
        bottom = Math.max(bottom, doc.y);
      });
      y = bottom + 14;

      // Walking order: by the shelf the goods come from, each shelf once
      const rows = [...batch.products].sort((a, b) => a.sourceLocationCode.localeCompare(b.sourceLocationCode) || a.productName.localeCompare(b.productName));
      const tableHeader = (top: number): number => {
        doc.rect(40, top, 515, 22).fill(softBg);
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(primary);
        doc.text('Cek', 44, top + 7, { width: 22 });
        doc.text('Produk & SKU', 70, top + 7, { width: 170 });
        doc.text('Lot / Paket', 246, top + 7, { width: 84 });
        doc.text('Jumlah', 334, top + 7, { width: 62 });
        doc.text('Tujuan', 400, top + 7, { width: 70 });
        doc.text('Untuk Dokumen', 474, top + 7, { width: 80 });
        return top + 28;
      };
      y = tableHeader(y);
      let shelf: string | null = null;
      for (const r of rows) {
        const identity = [r.lotNumber, r.packageNumber].filter(Boolean).join('\n') || '—';
        const quantity = `${fmtQty(r.quantity)} ${r.uomSymbol}`;
        const documents = r.operations.join('\n');
        doc.font('Helvetica-Bold').fontSize(8.5);
        const nameHeight = doc.heightOfString(r.productName, { width: 170 });
        doc.font('Helvetica');
        const height = Math.max(nameHeight + (r.productSku ? 11 : 0), doc.heightOfString(identity, { width: 84 }), doc.heightOfString(quantity, { width: 62 }), doc.heightOfString(r.destinationLocationCode, { width: 70 }), doc.fontSize(7.5).heightOfString(documents, { width: 80 }), 12) + 8;
        const opensShelf = r.sourceLocationCode !== shelf;
        const top = room(y, height + (opensShelf ? 18 : 0));
        if (top !== y) y = tableHeader(top);
        // The shelf is named again at the top of a new page
        if (opensShelf || top === 48) {
          doc.font('Helvetica-Bold').fontSize(9).fillColor(primary).text(`Lokasi ${r.sourceLocationCode}`, 44, y, { width: 505 });
          y += 18;
          shelf = r.sourceLocationCode;
        }
        doc.rect(46, y, 10, 10).strokeColor(muted).lineWidth(0.7).stroke();
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(ink).text(r.productName, 70, y, { width: 170 });
        if (r.productSku) doc.font('Helvetica').fontSize(7.5).fillColor(muted).text(`SKU: ${r.productSku}`, 70, y + nameHeight, { width: 170 });
        doc.font('Helvetica').fontSize(8.5).fillColor(ink).text(identity, 246, y, { width: 84 });
        doc.font('Helvetica-Bold').text(quantity, 334, y, { width: 62 });
        doc.font('Helvetica').text(r.destinationLocationCode, 400, y, { width: 70 });
        doc.fontSize(7.5).fillColor(muted).text(documents, 474, y, { width: 80 });
        y += height;
        doc.rect(40, y - 4, 515, 0.5).fill(border);
      }
      if (!rows.length) {
        doc.font('Helvetica').fontSize(8.5).fillColor(muted).text('Belum ada barang pada batch ini.', 44, y);
        y = doc.y + 6;
      }

      y = room(y + 12, 60);
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(muted).text('DOKUMEN DALAM BATCH', 40, y);
      y = doc.y + 6;
      for (const o of transfers) {
        const contact = o.partnerName ?? '—';
        doc.font('Helvetica').fontSize(8.5);
        const height = Math.max(doc.heightOfString(contact, { width: 230 }), 10) + 6;
        y = room(y, height);
        doc.font('Helvetica-Bold').fillColor(ink).text(o.documentNumber, 44, y, { width: 130 });
        doc.font('Helvetica').text(contact, 180, y, { width: 230 });
        doc.fillColor(muted).text(o.originDocumentNumber ?? '', 420, y, { width: 134 });
        y += height;
      }

      if (batch.notes) {
        doc.font('Helvetica').fontSize(8.5);
        y = room(y + 8, 16 + doc.heightOfString(batch.notes, { width: 515 }));
        doc.font('Helvetica-Bold').fillColor(muted).text('CATATAN', 40, y);
        doc.font('Helvetica').fillColor(ink).text(batch.notes, 40, doc.y + 3, { width: 515 });
        y = doc.y;
      }
      this.drawSignatures(doc, y, [
        { label: 'Diambil Oleh', sub: batch.responsibleName ?? 'Petugas Gudang' },
        { label: 'Diperiksa Oleh', sub: 'Nama & Tanda Tangan' },
      ]);
      this.drawFooter(doc, company.name, batch.documentNumber);
      doc.end();
    });
  }

  /** One A6 sticker per package: who gets it, the number as a barcode, and what is inside */
  async packageLabelsPdf(actor: InventoryActor, labels: PackageLabel[]): Promise<Buffer> {
    const company = await this.companyProfile.documentHeader(actor.tenantId, actor.companyId);
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A6', margin: 0, autoFirstPage: false, info: { Title: 'Label Paket', Author: company.name } });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', (err: Error) => reject(err));
      const [left, width, bottom] = [18, 262, 402];
      const one = { width, lineBreak: false, ellipsis: true, height: 12 };
      for (const label of labels) {
        doc.addPage();
        doc.font('Helvetica-Bold').fontSize(9).fillColor(ink).text(company.name, left, 18, { ...one, width: 170 });
        doc.font('Helvetica').fontSize(8).text(idDate(label.packDate.toISOString()), left, 18, { width, align: 'right' });
        doc.rect(left, 32, width, 0.8).fill(ink);

        let y = 40;
        if (label.recipient) {
          const { name, address, phone } = label.recipient;
          doc.font('Helvetica').fontSize(7.5).fillColor(ink).text('KEPADA', left, y);
          doc.font('Helvetica-Bold').fontSize(12).text(name, left, y + 11, { width, height: 28, ellipsis: true });
          doc.font('Helvetica').fontSize(8.5);
          if (address) doc.text(address, left, doc.y + 2, { width, height: 32, ellipsis: true });
          if (phone) doc.text(`Telp: ${phone}`, left, doc.y + 2, one);
          y = doc.y + 8;
        }

        this.drawBarcode(doc, label.number, left, y, width, 62);
        doc.font('Helvetica-Bold').fontSize(15).fillColor('#000000').text(label.number, left, y + 68, { width, align: 'center' });
        y = doc.y + 6;

        const facts: Array<[string, string | null]> = [
          ['Jenis', label.typeName],
          ['Berat', label.weight.gt(0) ? `${fmtQty(label.weight.toString())} kg` : null],
          ['Dokumen', label.documentNumber],
          ['Di dalam', label.containerNumber],
          ['Isi paket', label.packageCount > 0 ? `${label.packageCount} paket` : null],
        ];
        doc.rect(left, y, width, 0.8).fill(ink);
        y += 7;
        facts.filter(([, v]) => v).forEach(([k, v], i) => {
          const at = left + (i % 2) * 133;
          doc.font('Helvetica').fontSize(8).fillColor(ink).text(k, at, y, { width: 42, lineBreak: false });
          doc.font('Helvetica-Bold').text(v!, at + 43, y, { ...one, width: 84 });
          if (i % 2 === 1) y += 13;
        });
        if (facts.filter(([, v]) => v).length % 2 === 1) y += 13;
        doc.rect(left, y + 1, width, 0.8).fill(ink);
        y += 9;

        const fit = Math.floor((bottom - y) / 12);
        const shown = label.contents.length > fit ? label.contents.slice(0, fit - 1) : label.contents;
        for (const c of shown) {
          doc.font('Helvetica').fontSize(8.5).fillColor(ink).text([c.name, c.lotNumber && `(${c.lotNumber})`].filter(Boolean).join(' '), left, y, { ...one, width: 190 });
          doc.font('Helvetica-Bold').text(`${fmtQty(c.quantity.toString())} ${c.uom}`, left + 194, y, { ...one, width: 68, align: 'right' });
          y += 12;
        }
        if (shown.length < label.contents.length) doc.font('Helvetica').fontSize(8).text(`+ ${label.contents.length - shown.length} barang lain`, left, y, one);
      }
      doc.end();
    });
  }

  /** A4 page with the company on the left and the document on the right; returns where the content may start */
  private openDocument(head: { company: PdfCompany; title: string; number: string; status: string }, resolve: (b: Buffer) => void, reject: (e: Error) => void): { doc: PDFKit.PDFDocument; headerBottom: number } {
    const { company, title, number, status } = head;
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `${title} - ${number}`, Author: company.name, Subject: number } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (err: Error) => reject(err));

    doc.rect(40, 40, 515, 4).fill(accent);
    let companyX = 40;
    if (company.logo) {
      try {
        doc.image(company.logo, 40, 52, { fit: [60, 42] });
        companyX = 110;
      } catch {
        // Ignore unreadable logo
      }
    }
    doc.font('Helvetica-Bold').fontSize(15).fillColor(primary).text(company.name, companyX, 52, { width: 260 - (companyX - 40) });
    doc.font('Helvetica').fontSize(8.5).fillColor(muted);
    const companyMeta = [
      company.npwp ? `NPWP: ${company.npwp}` : null,
      company.address,
      [company.phone ? `Telp: ${company.phone}` : null, company.email].filter(Boolean).join(' · ') || null,
    ].filter((x): x is string => Boolean(x));
    let leftBottom = doc.y + 2;
    for (const line of companyMeta) {
      doc.text(line, companyX, leftBottom, { width: 260 - (companyX - 40) });
      leftBottom = doc.y + 1;
    }

    doc.font('Helvetica-Bold').fontSize(12).fillColor(primary).text(title, 315, 52, { width: 240, align: 'right' });
    doc.font('Helvetica-Bold').fontSize(11).fillColor(ink).text(number, 315, doc.y + 3, { width: 240, align: 'right' });
    doc.font('Helvetica').fontSize(8.5).fillColor(muted).text(`Status: ${status}`, 315, doc.y + 2, { width: 240, align: 'right' });

    const headerBottom = Math.max(leftBottom, doc.y, 102) + 8;
    doc.rect(40, headerBottom, 515, 1).fill(border);
    return { doc, headerBottom };
  }

  private drawBarcode(doc: PDFKit.PDFDocument, code: string, left: number, top: number, width: number, height: number): void {
    const bars = code128(code);
    const modules = bars.reduce((sum, w) => sum + w, 0);
    // Scanners need a quiet zone of 10 modules on both sides
    const module = Math.min(1.6, width / (modules + 20));
    let x = left + (width - modules * module) / 2;
    bars.forEach((w, i) => {
      if (i % 2 === 0) doc.rect(x, top, w * module, height);
      x += w * module;
    });
    doc.fill('#000000');
  }

  private drawSignatures(doc: PDFKit.PDFDocument, y: number, signers: Array<{ label: string; sub: string; image?: Buffer | null }>): void {
    if (y > 670) {
      doc.addPage();
      y = 48;
    }
    const top = Math.max(y + 24, 650);
    signers.forEach((s, i) => {
      const x = 40 + i * 175;
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(primary).text(s.label, x, top, { width: 160 });
      if (s.image) doc.image(s.image, x, top + 13, { fit: [150, 43], align: 'center', valign: 'bottom' });
      doc.rect(x, top + 58, 150, 0.8).fill(muted);
      doc.font('Helvetica').fontSize(8).fillColor(muted).text(s.sub, x, top + 62, { width: 160 });
    });
  }

  private drawFooter(doc: PDFKit.PDFDocument, companyName: string, number: string): void {
    const range = doc.bufferedPageRange();
    for (let p = 0; p < range.count; p++) {
      doc.switchToPage(p);
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(7.5).fillColor(muted).text(`${companyName} · ${number} · Halaman ${p + 1} dari ${range.count}`, 40, 805, { width: 515, align: 'center' });
    }
  }
}
