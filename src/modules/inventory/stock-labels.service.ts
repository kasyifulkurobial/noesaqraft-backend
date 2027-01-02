import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import PDFDocument = require('pdfkit');
import { PrismaService } from '../../core/prisma/prisma.service';
import type { AllocationReportDto } from '@nusa-erp/core-manifest';
import { QUIET_ZONE, code128, isCode128 } from '../../common/pdf/code128';
import { toBaseQuantity } from './inventory.constants';
import type { InventoryActor } from './stock-operations.service';
import type { LocationLabelsDto, LotLabelsDto, ProductLabelsDto } from './dto/stock-tools.dto';
import { WarehousesService } from './warehouses.service';

interface StockLabel {
  title: string;
  /** What the barcode says, printed under it */
  code: string;
  subtitle?: string | null;
  price?: string | null;
}

const MM = 72 / 25.4;
/** Sheets are divided evenly: cut them, or print on label paper with the same number of rows and columns */
const FORMATS = {
  'a4-2x7': { size: 'A4', columns: 2, rows: 7 },
  'a4-4x7': { size: 'A4', columns: 4, rows: 7 },
  'a4-4x12': { size: 'A4', columns: 4, rows: 12 },
  // 57 x 32 mm, the usual roll of a small label printer
  roll: { size: [57 * MM, 32 * MM], columns: 1, rows: 1 },
} satisfies Record<string, { size: string | [number, number]; columns: number; rows: number }>;
type LabelFormat = keyof typeof FORMATS;
const MAX_LABELS = 2000;
/** The codes Odoo prints for the same things, so its sheets keep working */
export const SCAN_COMMANDS: StockLabel[] = [
  { title: 'Selesaikan dokumen', subtitle: 'Validate', code: 'OBTVALI' },
  { title: 'Masukkan ke paket', subtitle: 'Put in pack', code: 'OBTPACK' },
];

const rupiah = (v: string) => `Rp ${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Number(v))}`;
const date = (d: Date) => new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(d);

/** Barcode labels for products, lots, locations and operation types */
@Injectable()
export class StockLabelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly warehouses: WarehousesService,
  ) {}

  async products(actor: InventoryActor, dto: ProductLabelsDto): Promise<Buffer> {
    const counts = new Map<string, number>((dto.ids ?? []).map((id) => [id, dto.copies ?? 1]));
    for (const l of await this.linesOf(actor, dto.operationId)) {
      const pieces = Math.ceil(toBaseQuantity(l.doneQuantity.gt(0) ? l.doneQuantity : l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor).toNumber());
      counts.set(l.productId, dto.copies ?? (counts.get(l.productId) ?? 0) + pieces);
    }
    const products = await this.prisma.product.findMany({
      where: { id: { in: Array.from(counts.keys()) }, tenantId: actor.tenantId, companyId: actor.companyId },
      select: { id: true, name: true, barcode: true, internalReference: true, salePrice: true },
      orderBy: { name: 'asc' },
    });
    const nameless = products.filter((p) => !p.barcode && !p.internalReference);
    if (nameless.length > 0) throw new BadRequestException(`Give these products a barcode or SKU first: ${nameless.slice(0, 5).map((p) => p.name).join(', ')}${nameless.length > 5 ? '…' : ''}`);
    return this.print(
      products.flatMap((p) => repeat({ title: p.name, subtitle: p.barcode && p.internalReference ? p.internalReference : null, code: p.barcode ?? p.internalReference!, price: dto.price ? rupiah(p.salePrice.toString()) : null }, counts.get(p.id)!)),
      dto.format ?? 'a4-4x7',
      'Label Barang',
    );
  }

  /** One per lot or serial, unless more copies are asked for */
  async lots(actor: InventoryActor, dto: LotLabelsDto): Promise<Buffer> {
    const lines = (await this.linesOf(actor, dto.operationId)).filter((l) => l.lotNumberSnapshot);
    const lots = await this.prisma.lotSerial.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, OR: [{ id: { in: [...(dto.ids ?? []), ...lines.flatMap((l) => l.lotId ?? [])] } }] },
      select: { id: true, lotNumber: true, expirationDate: true, product: { select: { name: true } } },
      orderBy: [{ product: { name: 'asc' } }, { lotNumber: 'asc' }],
    });
    const labels: StockLabel[] = lots.map((l) => ({ title: l.product.name, code: l.lotNumber, subtitle: l.expirationDate ? `Kedaluwarsa ${date(l.expirationDate)}` : null }));
    // Numbers that were scanned on a receipt become lots when it is validated, and the labels are stuck on before that
    for (const l of lines) if (!l.lotId) labels.push({ title: l.product.name, code: l.lotNumberSnapshot!, subtitle: l.expirationDate ? `Kedaluwarsa ${date(l.expirationDate)}` : null });
    return this.print(labels.flatMap((l) => repeat(l, dto.copies ?? 1)), dto.format ?? 'a4-4x7', 'Label Lot');
  }

  async locations(actor: InventoryActor, dto: LocationLabelsDto): Promise<Buffer> {
    const locations = await this.prisma.stockLocation.findMany({ where: { id: { in: dto.ids ?? [] }, tenantId: actor.tenantId, companyId: actor.companyId }, select: { name: true, code: true, barcode: true }, orderBy: { code: 'asc' } });
    return this.print(locations.flatMap((l) => repeat({ title: l.name, subtitle: l.barcode ? l.code : null, code: l.barcode ?? l.code }, dto.copies ?? 1)), dto.format ?? 'a4-2x7', 'Label Lokasi');
  }

  /** One per piece that was set aside, so it is clear at the dock where each of them goes */
  allocation(report: AllocationReportDto, format?: LabelFormat): Promise<Buffer> {
    const labels = report.demands.flatMap((d) =>
      d.products.filter((p) => Number(p.allocated) > 0).flatMap((p) => repeat({ title: p.productName, subtitle: [d.partnerName ?? d.reference, d.locationCode].filter(Boolean).join(' · '), code: d.number }, Math.ceil(Number(p.allocated)))),
    );
    return this.print(labels, format ?? 'a4-4x7', `Label Alokasi ${report.number}`);
  }

  /** The sheet that hangs at the packing table: start a transfer, finish it, put it in a package */
  async scanSheet(actor: InventoryActor): Promise<Buffer> {
    await this.warehouses.ensureOperationTypes(this.prisma, actor.tenantId, actor.companyId);
    const types = await this.prisma.operationTypeConfig.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type: { in: ['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER'] } },
      select: { name: true, sequencePrefix: true, warehouse: { select: { name: true } } },
      orderBy: [{ sequence: 'asc' }, { sequencePrefix: 'asc' }],
    });
    return this.print([...SCAN_COMMANDS, ...types.map((t) => ({ title: t.name, subtitle: t.warehouse?.name ?? null, code: t.sequencePrefix }))], 'a4-2x7', 'Kode Scan Gudang');
  }

  private async linesOf(actor: InventoryActor, operationId?: string) {
    if (!operationId) return [];
    const lines = await this.prisma.stockOperationLine.findMany({
      where: { operationId, tenantId: actor.tenantId, companyId: actor.companyId },
      select: { productId: true, plannedQuantity: true, doneQuantity: true, lotId: true, lotNumberSnapshot: true, expirationDate: true, uom: { select: { conversionFactor: true } }, product: { select: { name: true, baseUom: { select: { conversionFactor: true } } } } },
    });
    if (lines.length === 0) throw new NotFoundException('There is nothing on this transfer');
    return lines;
  }

  private print(labels: StockLabel[], format: LabelFormat, title: string): Promise<Buffer> {
    if (labels.length === 0) throw new NotFoundException('There is nothing to print a label for');
    if (labels.length > MAX_LABELS) throw new BadRequestException(`These are ${labels.length} labels: print at most ${MAX_LABELS} at once`);
    const { size, columns, rows } = FORMATS[format];
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size, margin: 0, autoFirstPage: false, info: { Title: title } });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      labels.forEach((label, i) => {
        const at = i % (columns * rows);
        if (at === 0) doc.addPage();
        const [side, top] = format === 'roll' ? [0, 0] : [5 * MM, 10 * MM];
        const width = (doc.page.width - side * 2) / columns;
        const height = (doc.page.height - top * 2) / rows;
        this.draw(doc, label, side + (at % columns) * width, top + Math.floor(at / columns) * height, width, height);
      });
      doc.end();
    });
  }

  private draw(doc: PDFKit.PDFDocument, label: StockLabel, left: number, top: number, width: number, height: number): void {
    const pad = 6;
    const x = left + pad;
    const inner = width - pad * 2;
    const small = height < 80;
    const line = (text: string, y: number, size: number, font = 'Helvetica') => doc.font(font).fontSize(size).fillColor('#000000').text(text, x, y, { width: inner, height: size * 1.3, align: 'center', lineBreak: false, ellipsis: true });
    const title = small ? 7 : 9;
    let y = top + pad;
    line(label.title, y, title, 'Helvetica-Bold');
    y += title * 1.35;
    if (label.subtitle) {
      line(label.subtitle, y, title - 1.5);
      y += (title - 1.5) * 1.35;
    }
    const foot = title * 1.35 + (label.price ? (small ? 9 : 12) * 1.3 : 0);
    const bars = isCode128(label.code) ? code128(label.code) : [];
    if (bars.length > 0) {
      const modules = bars.reduce((sum, w) => sum + w, 0);
      const module = Math.min(1.5, inner / (modules + QUIET_ZONE * 2));
      const barHeight = Math.max(12, top + height - pad - foot - y - 4);
      let at = left + (width - modules * module) / 2;
      bars.forEach((w, i) => {
        if (i % 2 === 0) doc.rect(at, y + 2, w * module, barHeight);
        at += w * module;
      });
      doc.fill('#000000');
    }
    y = top + height - pad - foot;
    line(label.code, y, title);
    if (label.price) line(label.price, y + title * 1.35, small ? 9 : 12, 'Helvetica-Bold');
  }
}

const repeat = (label: StockLabel, times: number): StockLabel[] => Array.from({ length: times }, () => label);
