import { Injectable } from '@nestjs/common';
// eslint-disable-next-line @typescript-eslint/no-require-imports
import PDFDocument = require('pdfkit');

export interface CommercialPdfLine {
  /** A section is printed as a heading row and a note as a text row; a missing type is a product line */
  lineType?: 'PRODUCT' | 'SECTION' | 'NOTE' | 'REWARD';
  sequence: number;
  productName: string;
  sku?: string | null;
  description?: string | null;
  quantity: number;
  uom: string;
  unitPrice: number;
  discountPercent: number;
  totalAmount: number;
}

export interface CommercialPdfDocument {
  documentType:
    | 'QUOTATION'
    | 'SALES_ORDER'
    | 'RFQ'
    | 'PURCHASE_ORDER'
    | 'CUSTOMER_INVOICE'
    | 'CUSTOMER_CREDIT_NOTE'
    | 'VENDOR_BILL'
    | 'VENDOR_CREDIT_NOTE'
    | 'PAYMENT_RECEIPT'
    | 'BATCH_PAYMENT'
    | 'POS_RECEIPT';
  documentTitle: string;
  documentNumber: string;
  date: string;
  validOrArrivalDateLabel: string;
  validOrArrivalDate?: string | null;
  /** From the company profile (CompanyProfileService); missing fields are left out, never invented. */
  company: {
    name: string;
    code: string;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
    npwp?: string | null;
    logo?: Buffer | null;
  };
  partner: {
    label: string; // e.g. "Vendor" or "Pelanggan"
    name: string;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
    reference?: string | null;
    /** e.g. "NPWP 0012345678901000" */
    taxId?: string | null;
  };
  /** The vendor ships straight to this customer */
  shipTo?: { name: string; address?: string | null; phone?: string | null } | null;
  creatorName?: string | null;
  /** Printed under the document details when set */
  paymentTermName?: string | null;
  currencyCode: string;
  lines: CommercialPdfLine[];
  subtotal: number;
  discountTotal: number;
  totalAmount: number;
  notes?: string | null;
  termsAndConditions?: string | null;
  /** PPN rows between the discount and the total: untaxed amount, DPP nilai lain and tax per code. */
  taxRows?: Array<{ label: string; amount: number }>;
  /** Cash rounding difference, shown just above the total when not 0 */
  roundingAmount?: number;
  /** Extra rows under the total, e.g. amount paid and balance due. */
  summaryRows?: Array<{ label: string; amount: number; bold?: boolean }>;
  /** Statement printed above the page footer, e.g. that the document is not a tax invoice. */
  footerNote?: string | null;
}

/** PDF rows for a taxed document: untaxed amount, then DPP nilai lain and PPN per tax code; none when untaxed. */
export function taxRowsFor(
  lines: Array<{
    taxCodeId: string | null;
    taxName: string | null;
    taxBase: string;
    taxAmount: string;
    withholdingTaxCodeId?: string | null;
    withholdingTaxName?: string | null;
    withholdingTaxAmount?: string;
  }>,
  untaxedTotal: string,
): Array<{ label: string; amount: number }> {
  const whtLines = lines.filter((l) => l.withholdingTaxCodeId && Number(l.withholdingTaxAmount ?? 0) > 0);
  const taxed = lines.filter((l) => l.taxCodeId);
  if (!taxed.length && !whtLines.length) return [];
  const groups = new Map<string, { base: number; tax: number }>();
  for (const l of taxed) {
    const key = l.taxName ?? 'PPN';
    const g = groups.get(key) ?? { base: 0, tax: 0 };
    g.base += Number(l.taxBase);
    g.tax += Number(l.taxAmount);
    groups.set(key, g);
  }
  const rows = [{ label: 'Harga jual tanpa PPN:', amount: Number(untaxedTotal) }];
  for (const [name, g] of groups) rows.push({ label: 'DPP nilai lain:', amount: g.base }, { label: `${name}:`, amount: g.tax });
  const whtGroups = new Map<string, number>();
  for (const l of whtLines) {
    const key = l.withholdingTaxName ?? 'PPh';
    whtGroups.set(key, (whtGroups.get(key) ?? 0) + Number(l.withholdingTaxAmount));
  }
  for (const [name, amt] of whtGroups) rows.push({ label: `Potongan ${name}:`, amount: -amt });
  return rows;
}

/** "Rp 1.234.567" or "Rp 2.601,80": cents only when present. */
const idr = (amount: number) => `Rp ${amount.toLocaleString('id-ID', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;

export interface ReminderLetterData {
  company: { name: string; address: string | null; phone: string | null; email: string | null; npwp: string | null; logo: Buffer | null };
  recipientName: string;
  dateLabel: string;
  levelName: string;
  subject: string;
  /** Letter text before and after the invoice table (the template splits at the invoices placeholder) */
  bodyBefore: string;
  bodyAfter: string;
  invoices: Array<{ number: string; dueDate: string; daysOverdue: number; amountDue: number }>;
  total: number;
}

@Injectable()
export class PdfService {
  /** Payment reminder letter (surat pengingat), Indonesian, one or two A4 pages. */
  async generateReminderLetterPdf(d: ReminderLetterData): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: d.subject, Author: d.company.name } });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', (e: Error) => reject(e));

      const primary = '#344C40';
      const muted = '#63776B';
      doc.rect(50, 40, 495, 4).fill('#79A88B');

      let x = 50;
      if (d.company.logo) {
        try {
          doc.image(d.company.logo, 50, 54, { fit: [60, 42] });
          x = 120;
        } catch {
          // An unreadable logo never blocks the letter
        }
      }
      doc.font('Helvetica-Bold').fontSize(15).fillColor(primary).text(d.company.name, x, 54, { width: 425 });
      doc.font('Helvetica').fontSize(9).fillColor(muted);
      for (const line of [d.company.npwp ? `NPWP: ${d.company.npwp}` : null, d.company.address, [d.company.phone ? `Telp: ${d.company.phone}` : null, d.company.email].filter(Boolean).join(', ') || null]) {
        if (line) doc.text(line, x, doc.y + 1, { width: 425 });
      }
      const top = Math.max(doc.y, 100) + 10;
      doc.rect(50, top, 495, 1).fill('#E4EAE3');

      doc.font('Helvetica').fontSize(10).fillColor('#1A2E24').text(d.dateLabel, 50, top + 16, { align: 'right', width: 495 });
      doc.font('Helvetica-Bold').text(`Perihal: ${d.subject}`, 50, top + 36, { width: 495 });
      doc.moveDown(1);
      doc.font('Helvetica').fontSize(10).fillColor('#1A2E24').text(d.bodyBefore.trim(), 50, doc.y, { width: 495, align: 'left', lineGap: 2 });
      doc.moveDown(1);

      const col = [50, 190, 330, 420];
      const header = (y: number) => {
        doc.rect(50, y - 4, 495, 18).fill('#EAF3EB');
        doc.font('Helvetica-Bold').fontSize(9).fillColor(primary);
        doc.text('No. Faktur', col[0]! + 4, y, { width: 135 });
        doc.text('Jatuh Tempo', col[1]!, y, { width: 135 });
        doc.text('Terlambat', col[2]!, y, { width: 85 });
        doc.text('Sisa Tagihan', col[3]!, y, { width: 120 });
      };
      let y = doc.y + 4;
      header(y);
      y += 20;
      doc.font('Helvetica').fontSize(9).fillColor('#1A2E24');
      for (const inv of d.invoices) {
        if (y > 740) {
          doc.addPage();
          y = 60;
          header(y);
          y += 20;
          doc.font('Helvetica').fontSize(9).fillColor('#1A2E24');
        }
        doc.text(inv.number, col[0]! + 4, y, { width: 135 });
        doc.text(inv.dueDate, col[1]!, y, { width: 135 });
        doc.text(`${inv.daysOverdue} hari`, col[2]!, y, { width: 85 });
        doc.text(idr(inv.amountDue), col[3]!, y, { width: 120 });
        y += 16;
      }
      doc.rect(50, y, 495, 1).fill('#E4EAE3');
      doc.font('Helvetica-Bold').fontSize(10).fillColor(primary).text('Total tunggakan', col[0]! + 4, y + 8, { width: 270 });
      doc.text(idr(d.total), col[3]!, y + 8, { width: 120 });
      doc.y = y + 34;
      if (d.bodyAfter.trim()) {
        doc.font('Helvetica').fontSize(10).fillColor('#1A2E24').text(d.bodyAfter.trim(), 50, doc.y, { width: 495, align: 'left', lineGap: 2 });
      }

      // The footer sits inside the bottom margin; without this pdfkit would start an empty second page for it
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(8).fillColor(muted).text(`Surat ini dibuat otomatis oleh sistem (${d.levelName}).`, 50, 800, { width: 495, align: 'center' });
      doc.end();
    });
  }

  /**
   * Generates a professional A4 commercial document PDF buffer
   */
  async generateCommercialDocumentPdf(docData: CommercialPdfDocument): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 40,
        bufferPages: true,
        info: {
          Title: `${docData.documentTitle} - ${docData.documentNumber}`,
          Author: docData.company.name,
          Subject: docData.documentNumber,
        },
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', (err: Error) => reject(err));

      const primaryColor = '#344C40'; // Deep Sage
      const accentColor = '#79A88B'; // Sage
      const tableHeaderBg = '#EAF3EB'; // Soft Sage
      const mutedColor = '#63776B';

      doc.rect(40, 40, 515, 4).fill(accentColor);

      let companyX = 40;
      if (docData.company.logo) {
        try {
          doc.image(docData.company.logo, 40, 52, { fit: [64, 44] });
          companyX = 114;
        } catch {
          // An unreadable image never blocks the document
        }
      }
      const companyWidth = 290 - companyX;
      doc
        .fontSize(16)
        .fillColor(primaryColor)
        .font('Helvetica-Bold')
        .text(docData.company.name, companyX, 52, { width: companyWidth });

      doc.fontSize(9).font('Helvetica').fillColor(mutedColor);
      let companyY = doc.y + 2;
      const companyLines = [
        docData.company.npwp ? `NPWP: ${docData.company.npwp}` : null,
        docData.company.address,
        [docData.company.phone ? `Telp: ${docData.company.phone}` : null, docData.company.email].filter(Boolean).join(', ') || null,
      ].filter((l): l is string => Boolean(l));
      for (const line of companyLines) {
        doc.text(line, companyX, companyY, { width: companyWidth });
        companyY = doc.y + 1;
      }
      const headerBottom = Math.max(companyY, 100);

      // Title & Document Number (Top Right)
      doc
        .fontSize(14)
        .font('Helvetica-Bold')
        .fillColor(primaryColor)
        .text(docData.documentTitle, 300, 52, { align: 'right', width: 255 });

      doc
        .fontSize(12)
        .font('Helvetica-Bold')
        .fillColor(accentColor)
        .text(docData.documentNumber, 300, doc.y + 2, { align: 'right', width: 255 });

      doc.rect(40, headerBottom + 8, 515, 1).fill('#E4EAE3');

      const metaY = headerBottom + 18;

      // Left Box: Partner Details
      doc
        .fontSize(9)
        .font('Helvetica-Bold')
        .fillColor(primaryColor)
        .text(`KEPADA (${docData.partner.label.toUpperCase()}):`, 40, metaY);

      doc
        .fontSize(10)
        .font('Helvetica-Bold')
        .fillColor('#1A2E24')
        .text(docData.partner.name, 40, metaY + 14);

      let partnerCurrentY = metaY + 28;
      doc.fontSize(8.5).font('Helvetica').fillColor(mutedColor);

      if (docData.partner.taxId) {
        doc.text(docData.partner.taxId, 40, partnerCurrentY, { width: 240 });
        partnerCurrentY += 12;
      }
      if (docData.partner.address) {
        doc.text(docData.partner.address, 40, partnerCurrentY, { width: 240 });
        partnerCurrentY += 20;
      }
      if (docData.partner.phone) {
        doc.text(`Telp: ${docData.partner.phone}`, 40, partnerCurrentY);
        partnerCurrentY += 12;
      }
      if (docData.partner.email) {
        doc.text(`Email: ${docData.partner.email}`, 40, partnerCurrentY);
      }
      if (docData.shipTo) {
        partnerCurrentY += (docData.partner.email ? 12 : 0) + 6;
        doc.fontSize(9).font('Helvetica-Bold').fillColor(primaryColor).text('KIRIM LANGSUNG KE:', 40, partnerCurrentY);
        doc.fontSize(9.5).fillColor('#1A2E24').text(docData.shipTo.name, 40, partnerCurrentY + 13, { width: 240 });
        doc.fontSize(8.5).font('Helvetica').fillColor(mutedColor);
        for (const text of [docData.shipTo.address, docData.shipTo.phone && `Telp: ${docData.shipTo.phone}`]) if (text) doc.text(text, 40, doc.y + 1, { width: 240 });
        partnerCurrentY = doc.y;
      }

      // Right Box: Document Metadata Table
      const metaRightX = 330;
      doc
        .fontSize(9)
        .font('Helvetica-Bold')
        .fillColor(primaryColor)
        .text('DETAIL DOKUMEN:', metaRightX, metaY);

      const renderMetaRow = (label: string, val: string, y: number) => {
        doc.fontSize(8.5).font('Helvetica').fillColor(mutedColor).text(label, metaRightX, y);
        doc.font('Helvetica-Bold').fillColor('#1A2E24');
        let shown = val;
        if (doc.widthOfString(val) > 112) {
          while (shown.length > 1 && doc.widthOfString(`${shown}…`) > 112) shown = shown.slice(0, -1);
          shown = `${shown}…`;
        }
        doc.text(shown, metaRightX + 110, y, { align: 'right', width: 115 });
      };

      renderMetaRow('Tanggal Dokumen:', docData.date, metaY + 16);
      if (docData.validOrArrivalDate) {
        renderMetaRow(
          `${docData.validOrArrivalDateLabel}:`,
          docData.validOrArrivalDate,
          metaY + 30,
        );
      }
      renderMetaRow('Mata Uang:', docData.currencyCode, metaY + 44);
      if (docData.creatorName) {
        renderMetaRow('Petugas:', docData.creatorName, metaY + 58);
      }
      if (docData.paymentTermName) {
        renderMetaRow('Syarat Pembayaran:', docData.paymentTermName, metaY + 72);
      }

      const tableTopY = Math.max(partnerCurrentY + 20, metaY + 80 + (docData.paymentTermName ? 14 : 0));
      doc.y = tableTopY;

      doc.rect(40, tableTopY, 515, 20).fill(tableHeaderBg);

      doc
        .fontSize(8.5)
        .font('Helvetica-Bold')
        .fillColor(primaryColor)
        .text('No.', 45, tableTopY + 5, { width: 25 })
        .text('Deskripsi / Produk', 75, tableTopY + 5, { width: 185 })
        .text('Kuantitas', 265, tableTopY + 5, { width: 65, align: 'right' })
        .text('Harga Satuan', 335, tableTopY + 5, { width: 75, align: 'right' })
        .text('Diskon', 415, tableTopY + 5, { width: 45, align: 'right' })
        .text('Jumlah (IDR)', 465, tableTopY + 5, { width: 85, align: 'right' });

      let currentY = tableTopY + 24;

      const nameWidth = 185;
      const fullWidth = 475;
      let itemNo = 0;
      docData.lines.forEach((line) => {
        const isSection = line.lineType === 'SECTION';
        const isNote = line.lineType === 'NOTE';
        const productText = line.sku ? `[${line.sku}] ${line.productName}` : line.productName;

        // A long name wraps inside its column: the row is as tall as the text needs
        doc.fontSize(8.5).font(isSection ? 'Helvetica-Bold' : isNote ? 'Helvetica-Oblique' : 'Helvetica');
        const textHeight = doc.heightOfString(productText, { width: isSection || isNote ? fullWidth : nameWidth });
        const rowHeight = Math.max(textHeight, 11) + 8;

        // Page break if the row does not fit above the bottom
        if (currentY + rowHeight > 710) {
          doc.addPage();
          currentY = 50;
        }

        if (isSection) {
          doc.rect(40, currentY - 2, 515, rowHeight - 2).fill('#F1F5EF');
          doc.fontSize(8.5).font('Helvetica-Bold').fillColor(primaryColor).text(productText, 45, currentY + 2, { width: 505 });
          currentY += rowHeight;
          return;
        }
        if (isNote) {
          doc.fontSize(8.5).font('Helvetica-Oblique').fillColor(mutedColor).text(productText, 75, currentY + 2, { width: fullWidth });
          currentY += rowHeight;
          return;
        }

        itemNo += 1;
        if (itemNo % 2 === 0) {
          doc.rect(40, currentY - 2, 515, rowHeight - 2).fill('#FAFAF6');
        }

        const textY = currentY + 2;
        doc
          .fontSize(8.5)
          .font('Helvetica')
          .fillColor('#222222')
          .text(String(itemNo), 45, textY, { width: 25 });
        doc.text(productText, 75, textY, { width: nameWidth });
        doc.text(`${Number(line.quantity).toLocaleString('id-ID')} ${line.uom}`, 265, textY, { width: 65, align: 'right' });
        doc.text(idr(line.unitPrice), 335, textY, { width: 75, align: 'right' });
        doc.text(line.discountPercent > 0 ? `${line.discountPercent}%` : '—', 415, textY, { width: 45, align: 'right' });
        doc.font('Helvetica-Bold').text(idr(line.totalAmount), 465, textY, { width: 85, align: 'right' });

        currentY += rowHeight;
      });

      doc.rect(40, currentY, 515, 1).fill('#E4EAE3');
      currentY += 10;

      const totalsX = 350;
      const renderTotalLine = (label: string, amount: number, bold = false) => {
        doc
          .fontSize(8.5)
          .font(bold ? 'Helvetica-Bold' : 'Helvetica')
          .fillColor(bold ? primaryColor : mutedColor)
          .text(label, totalsX, currentY);

        doc
          .font(bold ? 'Helvetica-Bold' : 'Helvetica')
          .fillColor(bold ? primaryColor : '#222222')
          .text(idr(amount), totalsX + 80, currentY, {
            align: 'right',
            width: 125,
          });
        currentY += 14;
      };

      renderTotalLine('Subtotal:', docData.subtotal);
      if (docData.discountTotal > 0) {
        renderTotalLine('Total Diskon:', docData.discountTotal);
      }
      for (const row of docData.taxRows ?? []) {
        renderTotalLine(row.label, row.amount);
      }
      if (docData.roundingAmount) {
        renderTotalLine('Pembulatan:', docData.roundingAmount);
      }
      currentY += 4;
      doc.rect(totalsX, currentY - 2, 205, 1).fill('#CCD7D0');
      renderTotalLine('TOTAL AKHIR:', docData.totalAmount, true);
      for (const row of docData.summaryRows ?? []) {
        renderTotalLine(row.label, row.amount, row.bold);
      }

      currentY = Math.max(currentY + 25, 620);
      if (currentY > 700) {
        doc.addPage();
        currentY = 50;
      }

      if (docData.notes || docData.termsAndConditions) {
        doc
          .fontSize(8)
          .font('Helvetica-Bold')
          .fillColor(primaryColor)
          .text('CATATAN & KETENTUAN:', 40, currentY);

        const notesText = [docData.notes, docData.termsAndConditions]
          .filter(Boolean)
          .join('\n');

        doc
          .fontSize(7.5)
          .font('Helvetica')
          .fillColor(mutedColor)
          .text(notesText, 40, currentY + 12, { width: 260 });
      }

      const signX = 380;
      doc
        .fontSize(8)
        .font('Helvetica')
        .fillColor(mutedColor)
        .text('Disahkan & Diterbitkan Oleh:', signX, currentY, {
          align: 'center',
          width: 175,
        });

      doc.rect(signX + 20, currentY + 50, 135, 1).fill('#CCD7D0');

      doc
        .fontSize(8.5)
        .font('Helvetica-Bold')
        .fillColor(primaryColor)
        .text(docData.company.name, signX, currentY + 55, {
          align: 'center',
          width: 175,
        });

      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        // Footers sit inside the bottom margin; without this pdfkit starts a new (empty) page for them
        const bottomMargin = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        if (docData.footerNote) {
          doc.fontSize(7).font('Helvetica-Oblique').fillColor('#8A9992').text(docData.footerNote, 40, 788, { align: 'center', width: 515 });
        }
        doc
          .fontSize(7.5)
          .font('Helvetica')
          .fillColor('#8A9992')
          .text(
            `Noesa Craft — Dokumen Resmi Sistem | Halaman ${i + 1} dari ${range.count}`,
            40,
            800,
            { align: 'center', width: 515 },
          );
        doc.page.margins.bottom = bottomMargin;
      }

      doc.end();
    });
  }
}
