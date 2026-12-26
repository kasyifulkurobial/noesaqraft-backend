import { deflateRawSync } from 'node:zlib';
// eslint-disable-next-line @typescript-eslint/no-require-imports
import PDFDocument = require('pdfkit');
import {
  buildBalanceSheetTree,
  formatBalanceSheetAmount,
  roundingUnitLabel,
  scaleBalanceSheetNumber,
  type BalanceSheetDto,
  type BalanceSheetPeriodOrder,
  type BalanceSheetRounding,
  type BalanceSheetTreeRow,
  type BalanceSheetVariant,
} from '@nusa-erp/core-manifest';
import type { CompanyDocumentHeader } from '../../core/companies/company-profile.service';

export interface BalanceSheetExportOptions {
  variant?: BalanceSheetVariant;
  periodOrder?: BalanceSheetPeriodOrder;
  rounding?: BalanceSheetRounding;
  unfoldAll?: boolean;
  hideZero?: boolean;
  unfolded?: string[];
  journalLabel?: string;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipEntries(files: Array<{ name: string; content: string }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const raw = Buffer.from(f.content, 'utf8');
    const comp = deflateRawSync(raw);
    const crc = crc32(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, comp);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);

    offset += local.length + comp.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const fmtDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' });

function orderedPeriods(dto: BalanceSheetDto, order: BalanceSheetPeriodOrder) {
  const main = { date: dto.asOf, label: `As of ${fmtDate(dto.asOf)}`, pick: (r: BalanceSheetTreeRow) => r.amount };
  if (!dto.compareAsOf) return [main];
  const cmp = { date: dto.compareAsOf, label: `As of ${fmtDate(dto.compareAsOf)}`, pick: (r: BalanceSheetTreeRow) => r.compareAmount };
  return [main, cmp].sort((a, b) => (order === 'ascending' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)));
}

export function buildBalanceSheetXlsx(dto: BalanceSheetDto, company: CompanyDocumentHeader, opts: BalanceSheetExportOptions = {}): Buffer {
  const variant = opts.variant ?? 'us';
  const rounding = opts.rounding ?? 'decimals';
  const order = opts.periodOrder ?? 'descending';
  const rows = buildBalanceSheetTree(dto, {
    variant,
    unfoldAll: opts.unfoldAll,
    hideZero: opts.hideZero,
    unfolded: opts.unfolded,
  });
  const periods = orderedPeriods(dto, order);
  const hasComp = Boolean(dto.compareAsOf);
  const unit = roundingUnitLabel(dto.currencySymbol ?? 'Rp', rounding);
  const title = variant === 'us' ? 'Balance Sheet (US)' : 'Balance Sheet';
  const numFormat = rounding === 'decimals' ? '#,##0.00;-#,##0.00;&quot;0.00&quot;' : '#,##0;-#,##0;&quot;0&quot;';

  const sheetRows: string[] = [];
  let rIdx = 1;
  const strCell = (col: number, val: string, style = 0) =>
    `<c r="${String.fromCharCode(65 + col)}${rIdx}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEscape(val)}</t></is></c>`;
  const numCell = (col: number, val: number, style = 3) =>
    `<c r="${String.fromCharCode(65 + col)}${rIdx}" s="${style}"><v>${scaleBalanceSheetNumber(val, rounding)}</v></c>`;

  const pushRow = (cells: string[]) => {
    sheetRows.push(`<row r="${rIdx}">${cells.join('')}</row>`);
    rIdx += 1;
  };

  pushRow([strCell(0, `${company.name} — ${title}`, 2)]);
  const metaParts = [`As of ${fmtDate(dto.asOf)}`, opts.journalLabel || 'All Journals', unit.note || unit.short].filter(Boolean);
  pushRow([strCell(0, metaParts.join(' · '), 0)]);
  if ((dto.unpostedEntriesCount ?? 0) > 0) {
    pushRow([strCell(0, 'Note: There are unposted Journal Entries prior or included in this period.', 0)]);
  }
  pushRow([]);

  const headerCells = [strCell(0, 'Account', 1), ...periods.map((p, i) => strCell(i + 1, `${p.label} (Balance)`, 1))];
  if (hasComp) headerCells.push(strCell(periods.length + 1, '%', 1));
  pushRow(headerCells);

  for (const row of rows) {
    const indent = '   '.repeat(row.level);
    const name = row.code ? `${indent}${row.code} ${row.label}` : `${indent}${row.label}`;
    const isBanner = row.kind === 'banner' || row.kind === 'subbanner';
    const isBold = isBanner || row.kind === 'group' || row.kind === 'total' || row.kind === 'major_total';
    const textStyle = isBanner ? 1 : isBold ? 2 : 0;
    const numStyle = row.kind === 'total' || row.kind === 'major_total' ? 4 : isBold ? 5 : 3;
    const cells = [strCell(0, name, textStyle)];
    periods.forEach((p, i) => {
      const val = p.pick(row);
      if (val !== null && val !== undefined) cells.push(numCell(i + 1, val, numStyle));
      else if (isBanner) cells.push(strCell(i + 1, '', 1));
    });
    if (hasComp) {
      cells.push(strCell(periods.length + 1, row.growth?.text ?? '', isBanner ? 1 : isBold ? 2 : 0));
    }
    pushRow(cells);
  }

  const colCount = 1 + periods.length + (hasComp ? 1 : 0);
  const colsXml = [
    '<col min="1" max="1" width="48" customWidth="1"/>',
    ...periods.map((_, i) => `<col min="${i + 2}" max="${i + 2}" width="20" customWidth="1"/>`),
    ...(hasComp ? [`<col min="${colCount}" max="${colCount}" width="12" customWidth="1"/>`] : []),
  ].join('');

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="${numFormat}"/></numFmts>
  <fonts count="2">
    <font><sz val="10"/><color rgb="FF0E1B33"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0E1B33"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F8"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left/><right/><top style="thin"><color rgb="FFBFC9DA"/></top><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="6">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="164" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
  </cellXfs>
</styleSheet>`;

  return zipEntries([
    {
      name: '[Content_Types].xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`,
    },
    {
      name: '_rels/.rels',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Balance Sheet" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
    },
    { name: 'xl/styles.xml', content: stylesXml },
    {
      name: 'xl/worksheets/sheet1.xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>${colsXml}</cols>
  <sheetData>${sheetRows.join('')}</sheetData>
</worksheet>`,
    },
  ]);
}

export async function buildBalanceSheetPdf(dto: BalanceSheetDto, company: CompanyDocumentHeader, opts: BalanceSheetExportOptions = {}): Promise<Buffer> {
  const variant = opts.variant ?? 'us';
  const rounding = opts.rounding ?? 'decimals';
  const order = opts.periodOrder ?? 'descending';
  const rows = buildBalanceSheetTree(dto, {
    variant,
    unfoldAll: opts.unfoldAll,
    hideZero: opts.hideZero,
    unfolded: opts.unfolded,
  });
  const periods = orderedPeriods(dto, order);
  const hasComp = Boolean(dto.compareAsOf);
  const unit = roundingUnitLabel(dto.currencySymbol ?? 'Rp', rounding);
  const title = variant === 'us' ? 'Balance Sheet (US)' : 'Balance Sheet';

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 40,
      bufferPages: true,
      info: { Title: `${title} - ${dto.asOf}`, Author: company.name },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (e: Error) => reject(e));

    const navy = '#0E1B33';
    const secondary = '#3D4B66';
    const muted = '#5B6985';
    const azure = '#1664C0';
    const errorRed = '#B3261E';

    doc.rect(40, 36, 515, 3).fill(azure);
    let headX = 40;
    if (company.logo) {
      try {
        doc.image(company.logo, 40, 46, { fit: [56, 36] });
        headX = 106;
      } catch {
        // Ignore undecodable logo
      }
    }
    doc.font('Helvetica-Bold').fontSize(13).fillColor(navy).text(company.name, headX, 46, { width: 250 });
    if (company.npwp) doc.font('Helvetica').fontSize(8).fillColor(muted).text(`NPWP: ${company.npwp}`, headX, doc.y + 1, { width: 250 });

    doc.font('Helvetica-Bold').fontSize(14).fillColor(navy).text(title, 300, 46, { width: 255, align: 'right' });
    const subMeta = [`As of ${fmtDate(dto.asOf)}`, opts.journalLabel || 'All Journals', unit.note || unit.short].filter(Boolean).join(' · ');
    doc.font('Helvetica').fontSize(8.5).fillColor(secondary).text(subMeta, 260, 65, { width: 295, align: 'right' });

    let y = Math.max(doc.y, 88) + 8;
    if ((dto.unpostedEntriesCount ?? 0) > 0) {
      doc.rect(40, y, 515, 18).fill('#EEF2F8');
      doc.font('Helvetica').fontSize(8).fillColor(secondary).text('There are unposted Journal Entries prior or included in this period.', 48, y + 5, { width: 499 });
      y += 24;
    }

    const pctWidth = hasComp ? 52 : 0;
    const valWidth = hasComp ? 96 : 120;
    const labelWidth = 515 - periods.length * valWidth - pctWidth;

    const drawHeader = (top: number) => {
      doc.rect(40, top, 515, 24).fill('#EEF2F8');
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(secondary).text('Account', 46, top + 8, { width: labelWidth - 10 });
      periods.forEach((p, idx) => {
        const cx = 40 + labelWidth + idx * valWidth;
        doc.font('Helvetica-Bold').fontSize(8).fillColor(navy).text(p.label, cx, top + 3, { width: valWidth - 6, align: 'right' });
        doc.font('Helvetica').fontSize(7.5).fillColor(secondary).text('Balance', cx, top + 13, { width: valWidth - 6, align: 'right' });
      });
      if (hasComp) {
        const px = 40 + labelWidth + periods.length * valWidth;
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(secondary).text('%', px, top + 8, { width: pctWidth - 6, align: 'right' });
      }
      return top + 28;
    };

    y = drawHeader(y);

    for (const row of rows) {
      const isBanner = row.kind === 'banner' || row.kind === 'subbanner';
      const isTotal = row.kind === 'total' || row.kind === 'major_total';
      const isBold = isBanner || row.kind === 'group' || isTotal;
      const rowH = isBanner ? 19 : 16;

      if (y + rowH > 770) {
        doc.addPage();
        y = drawHeader(44);
      }

      if (row.kind === 'banner') {
        y += 4;
        doc.rect(40, y, 515, rowH).fill('#E4EEFA');
      } else if (row.kind === 'subbanner') {
        y += 2;
        doc.rect(40, y, 515, rowH).fill('#EEF2F8');
      } else if (row.kind === 'major_total') {
        doc.rect(40, y, 515, 1).fill('#BFC9DA');
      } else if (row.kind === 'total') {
        doc.rect(40 + row.level * 12, y, 515 - row.level * 12, 0.6).fill('#DDE3EE');
      } else {
        doc.rect(40, y + rowH - 0.5, 515, 0.4).fill('#E8EDF5');
      }

      const indent = 46 + row.level * 12;
      const displayName = row.code ? `${row.code} ${row.label}` : row.label;
      doc
        .font(isBold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(isBanner ? 9.5 : 8.5)
        .fillColor(navy)
        .text(displayName, indent, y + 4, { width: Math.max(80, labelWidth - row.level * 12 - 10), lineBreak: false, ellipsis: true });

      periods.forEach((p, idx) => {
        const val = p.pick(row);
        if (val === null || val === undefined) return;
        const cx = 40 + labelWidth + idx * valWidth;
        const color = val < -0.004 ? errorRed : Math.abs(val) < 0.005 && !isTotal ? muted : navy;
        doc
          .font(isBold ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(8.5)
          .fillColor(color)
          .text(formatBalanceSheetAmount(val, rounding), cx, y + 4, { width: valWidth - 6, align: 'right' });
      });

      if (hasComp && row.growth) {
        const px = 40 + labelWidth + periods.length * valWidth;
        const gColor = row.growth.tone === 'negative' ? errorRed : row.growth.tone === 'positive' ? '#1B7048' : muted;
        doc
          .font(isBold ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(8)
          .fillColor(gColor)
          .text(row.growth.text, px, y + 4, { width: pctWidth - 6, align: 'right' });
      }

      y += rowH;
    }

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(muted)
        .text(`${company.name} — ${title} | Page ${i + 1} of ${range.count}`, 40, 804, { width: 515, align: 'center' });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });
}
