import { Injectable } from '@nestjs/common';
import PDFDocument = require('pdfkit');
import type { StockShipment } from '@prisma/client';
import { QUIET_ZONE, code128, isCode128 } from '../../common/pdf/code128';
import type { CourierPlace, CourierRequest } from '../../core/delivery/couriers/courier-provider';

const MM = 72 / 25.4;

/** The 10 x 15 cm label that goes on the parcel, for an account whose provider makes none */
@Injectable()
export class ShippingLabelService {
  print({ shipment, request, reference }: { shipment: StockShipment; request: CourierRequest; reference: string }): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: [100 * MM, 150 * MM], margin: 0, info: { Title: `Label Pengiriman ${shipment.waybill}` } });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const x = 5 * MM;
      const width = doc.page.width - x * 2;
      const text = (value: string, y: number, size: number, o: { bold?: boolean; align?: 'left' | 'center' | 'right'; lines?: number } = {}) =>
        doc
          .font(o.bold ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(size)
          .fillColor('#000000')
          .text(value, x, y, { width, height: size * 1.25 * (o.lines ?? 1), align: o.align ?? 'left', ellipsis: true });
      const rule = (y: number) => doc.moveTo(x, y).lineTo(x + width, y).lineWidth(0.8).stroke('#000000');
      const place = (title: string, p: CourierPlace, y: number, lines: number) => {
        text(title, y, 8);
        text(p.name, y + 11, 12, { bold: true });
        text(p.phone, y + 27, 10);
        text([p.address, p.address.includes(p.postalCode) ? null : p.postalCode].filter(Boolean).join(' '), y + 40, 10, { lines });
      };

      text(shipment.serviceName, 6 * MM, 16, { bold: true });
      if (shipment.routingCode) text(shipment.routingCode, 6 * MM, 16, { bold: true, align: 'right' });
      rule(14 * MM);
      const waybill = shipment.waybill!;
      if (isCode128(waybill)) bars(doc, waybill, x, 17 * MM, width, 20 * MM);
      text(waybill, 39 * MM, 13, { bold: true, align: 'center' });
      rule(46 * MM);
      place('PENERIMA', request.to, 48 * MM, 5);
      rule(86 * MM);
      place('PENGIRIM', request.from, 88 * MM, 3);
      rule(117 * MM);
      text(`Berat: ${shipment.weight.toNumber().toLocaleString('id-ID')} kg`, 119 * MM, 10);
      text(`No. Pesanan: ${reference}`, 119 * MM, 10, { align: 'right' });
      text(`Isi: ${request.parcels.map((p) => p.name).join('; ')}`, 125 * MM, 9, { lines: 3 });
      if (shipment.isTest) text('LABEL UJI COBA - JANGAN DIKIRIM', 141 * MM, 11, { bold: true, align: 'center' });
      doc.end();
    });
  }
}

function bars(doc: PDFKit.PDFDocument, value: string, left: number, top: number, width: number, height: number): void {
  const widths = code128(value);
  const modules = widths.reduce((sum, w) => sum + w, 0);
  const module = Math.min(1.5, width / (modules + QUIET_ZONE * 2));
  let at = left + (width - modules * module) / 2;
  widths.forEach((w, i) => {
    if (i % 2 === 0) doc.rect(at, top, w * module, height);
    at += w * module;
  });
  doc.fill('#000000');
}
