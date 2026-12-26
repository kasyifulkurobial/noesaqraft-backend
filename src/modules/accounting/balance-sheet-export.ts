import { deflateRawSync } from 'node:zlib';
// eslint-disable-next-line @typescript-eslint/no-require-imports
import PDFDocument = require('pdfkit');
import {
  buildBalanceSheetTree,
  buildProfitLossTree,
  formatBalanceSheetAmount,
  roundingUnitLabel,
  scaleBalanceSheetNumber,
  type BalanceSheetDto,
  type BalanceSheetPeriodOrder,
  type BalanceSheetRounding,
  type BalanceSheetTreeRow,
  type BalanceSheetVariant,
  type CashFlowReportDto,
  type LedgerLineDto,
  type PartnerLedgerDto,
  type ProfitLossDto,
  type ProfitLossTreeRow,
  type ProfitLossVariant,
  type TrialBalanceDto,
  type TrialBalanceRowDto,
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

// Unified Tabular XLSX & PDF Export Engine (P&L, Cash Flow, TB, GL, PL)

export interface TabularColumnSpec {
  header: string;
  subHeader?: string;
  align?: 'left' | 'right';
  xlsxWidth: number;
  /** Relative weight or fixed PDF points; first column absorbs remaining width when weights are omitted */
  pdfWidth?: number;
}

export type TabularCellValue =
  | { kind: 'text'; text: string; tone?: 'default' | 'muted' | 'positive' | 'negative' }
  | { kind: 'money'; amount: number | null; blankZero?: boolean };

export interface TabularRowSpec {
  kind: 'banner' | 'subbanner' | 'group' | 'item' | 'total' | 'major_total';
  level?: number;
  cells: TabularCellValue[];
}

export interface TabularReportSpec {
  sheetName: string;
  title: string;
  periodMeta: string;
  journalLabel?: string;
  currencySymbol?: string;
  rounding?: BalanceSheetRounding;
  unpostedEntriesCount?: number;
  columns: TabularColumnSpec[];
  rows: TabularRowSpec[];
}

function colRef(col: number, row1: number): string {
  let n = col;
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return `${letters}${row1}`;
}

export function buildTabularReportXlsx(spec: TabularReportSpec, company: CompanyDocumentHeader): Buffer {
  const rounding = spec.rounding ?? 'decimals';
  const unit = roundingUnitLabel(spec.currencySymbol ?? 'Rp', rounding);
  const numFormat = rounding === 'decimals' ? '#,##0.00;-#,##0.00;&quot;0.00&quot;' : '#,##0;-#,##0;&quot;0&quot;';
  const sheetTitle = spec.sheetName.replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Report';

  const sheetRows: string[] = [];
  let rIdx = 1;
  const strCell = (col: number, val: string, style = 0) =>
    `<c r="${colRef(col, rIdx)}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEscape(val)}</t></is></c>`;
  const numCell = (col: number, val: number, style = 3) =>
    `<c r="${colRef(col, rIdx)}" s="${style}"><v>${scaleBalanceSheetNumber(val, rounding)}</v></c>`;
  const pushRow = (cells: string[]) => {
    sheetRows.push(`<row r="${rIdx}">${cells.join('')}</row>`);
    rIdx += 1;
  };

  pushRow([strCell(0, `${company.name} — ${spec.title}`, 2)]);
  const meta = [spec.periodMeta, spec.journalLabel || 'All Journals', unit.note || unit.short].filter(Boolean).join(' · ');
  pushRow([strCell(0, meta, 0)]);
  if ((spec.unpostedEntriesCount ?? 0) > 0) {
    pushRow([strCell(0, 'Note: There are unposted Journal Entries prior or included in this period.', 0)]);
  }
  pushRow([]);

  pushRow(
    spec.columns.map((c, idx) =>
      strCell(idx, c.subHeader ? `${c.header} (${c.subHeader})` : c.header, 1),
    ),
  );

  for (const row of spec.rows) {
    const isBanner = row.kind === 'banner' || row.kind === 'subbanner';
    const isBold = isBanner || row.kind === 'group' || row.kind === 'total' || row.kind === 'major_total';
    const textStyle = isBanner ? 1 : isBold ? 2 : 0;
    const numStyle = row.kind === 'total' || row.kind === 'major_total' ? 4 : isBold ? 5 : 3;
    const indent = '   '.repeat(row.level ?? 0);
    const cells: string[] = [];
    row.cells.forEach((cell, idx) => {
      if (cell.kind === 'text') {
        const val = idx === 0 && indent ? `${indent}${cell.text}` : cell.text;
        cells.push(strCell(idx, val, textStyle));
      } else if (cell.amount === null || cell.amount === undefined || (cell.blankZero && Math.abs(cell.amount) < 0.005)) {
        if (isBanner) cells.push(strCell(idx, '', 1));
      } else {
        cells.push(numCell(idx, cell.amount, numStyle));
      }
    });
    pushRow(cells);
  }

  const colsXml = spec.columns
    .map((c, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${c.xlsxWidth}" customWidth="1"/>`)
    .join('');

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
  <sheets><sheet name="${xmlEscape(sheetTitle)}" sheetId="1" r:id="rId1"/></sheets>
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

export async function buildTabularReportPdf(spec: TabularReportSpec, company: CompanyDocumentHeader): Promise<Buffer> {
  const rounding = spec.rounding ?? 'decimals';
  const unit = roundingUnitLabel(spec.currencySymbol ?? 'Rp', rounding);
  const landscape = spec.columns.length > 5;
  const margin = landscape ? 32 : 40;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: landscape ? 'landscape' : 'portrait',
      margin,
      bufferPages: true,
      info: { Title: `${spec.title} - ${spec.periodMeta}`, Author: company.name },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (e: Error) => reject(e));

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const contentW = pageW - margin * 2;
    const maxY = pageH - 64;
    const footerY = pageH - 32;

    const navy = '#0E1B33';
    const secondary = '#3D4B66';
    const muted = '#5B6985';
    const azure = '#1664C0';
    const errorRed = '#B3261E';
    const okGreen = '#1B7048';

    doc.rect(margin, margin - 4, contentW, 3).fill(azure);
    let headX = margin;
    if (company.logo) {
      try {
        doc.image(company.logo, margin, margin + 6, { fit: [56, 36] });
        headX = margin + 66;
      } catch {
        // Ignore undecodable logo
      }
    }
    doc.font('Helvetica-Bold').fontSize(13).fillColor(navy).text(company.name, headX, margin + 6, { width: 260 });
    if (company.npwp) doc.font('Helvetica').fontSize(8).fillColor(muted).text(`NPWP: ${company.npwp}`, headX, doc.y + 1, { width: 260 });

    const rightW = Math.min(340, contentW - 240);
    const rightX = margin + contentW - rightW;
    doc.font('Helvetica-Bold').fontSize(14).fillColor(navy).text(spec.title, rightX, margin + 6, { width: rightW, align: 'right' });
    const subMeta = [spec.periodMeta, spec.journalLabel || 'All Journals', unit.note || unit.short].filter(Boolean).join(' · ');
    doc.font('Helvetica').fontSize(8.5).fillColor(secondary).text(subMeta, rightX, margin + 25, { width: rightW, align: 'right' });

    let y = Math.max(doc.y, margin + 48) + 8;
    if ((spec.unpostedEntriesCount ?? 0) > 0) {
      doc.rect(margin, y, contentW, 18).fill('#EEF2F8');
      doc.font('Helvetica').fontSize(8).fillColor(secondary).text('There are unposted Journal Entries prior or included in this period.', margin + 8, y + 5, { width: contentW - 16 });
      y += 24;
    }

    const fixedSum = spec.columns.slice(1).reduce((s, c) => s + (c.pdfWidth ?? 88), 0);
    const firstW = Math.max(120, contentW - fixedSum);
    const widths = [firstW, ...spec.columns.slice(1).map((c) => c.pdfWidth ?? 88)];
    const totalW = widths.reduce((a, b) => a + b, 0);
    if (totalW > contentW) {
      const scale = contentW / totalW;
      for (let i = 0; i < widths.length; i++) widths[i] = widths[i]! * scale;
    }
    const colX: number[] = [];
    let accX = margin;
    for (const w of widths) {
      colX.push(accX);
      accX += w;
    }

    const hasSub = spec.columns.some((c) => Boolean(c.subHeader));
    const headH = hasSub ? 24 : 19;
    const drawHeader = (top: number) => {
      doc.rect(margin, top, contentW, headH).fill('#EEF2F8');
      spec.columns.forEach((col, i) => {
        const cx = colX[i]! + 4;
        const cw = widths[i]! - 8;
        const align = col.align === 'right' ? 'right' : 'left';
        if (hasSub && col.subHeader) {
          doc.font('Helvetica-Bold').fontSize(7.8).fillColor(navy).text(col.header, cx, top + 3, { width: cw, align, lineBreak: false, ellipsis: true });
          doc.font('Helvetica').fontSize(7.2).fillColor(secondary).text(col.subHeader, cx, top + 13, { width: cw, align, lineBreak: false, ellipsis: true });
        } else {
          doc.font('Helvetica-Bold').fontSize(8).fillColor(secondary).text(col.header, cx, top + (hasSub ? 8 : 5), { width: cw, align, lineBreak: false, ellipsis: true });
        }
      });
      return top + headH + 4;
    };

    y = drawHeader(y);

    for (const row of spec.rows) {
      const isBanner = row.kind === 'banner' || row.kind === 'subbanner';
      const isTotal = row.kind === 'total' || row.kind === 'major_total';
      const isBold = isBanner || row.kind === 'group' || isTotal;
      const rowH = isBanner ? 18 : 15.5;
      const lvl = row.level ?? 0;

      if (y + rowH > maxY) {
        doc.addPage();
        y = drawHeader(margin);
      }

      if (row.kind === 'banner') {
        y += 3;
        doc.rect(margin, y, contentW, rowH).fill('#E4EEFA');
      } else if (row.kind === 'subbanner') {
        y += 2;
        doc.rect(margin, y, contentW, rowH).fill('#EEF2F8');
      } else if (row.kind === 'major_total') {
        doc.rect(margin, y, contentW, rowH).fill('#F5F7FB');
        doc.rect(margin, y, contentW, 1).fill('#BFC9DA');
      } else if (row.kind === 'total') {
        doc.rect(margin + lvl * 12, y, contentW - lvl * 12, 0.6).fill('#DDE3EE');
      } else {
        doc.rect(margin, y + rowH - 0.5, contentW, 0.4).fill('#E8EDF5');
      }

      row.cells.forEach((cell, i) => {
        if (i >= spec.columns.length) return;
        const align = spec.columns[i]!.align === 'right' ? 'right' : 'left';
        const padLeft = i === 0 ? 4 + lvl * 12 : 4;
        const cx = colX[i]! + padLeft;
        const cw = Math.max(24, widths[i]! - padLeft - 4);
        if (cell.kind === 'text') {
          if (!cell.text) return;
          const color =
            cell.tone === 'negative' ? errorRed : cell.tone === 'positive' ? okGreen : cell.tone === 'muted' ? muted : navy;
          doc
            .font(isBold ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(isBanner ? 9 : 8)
            .fillColor(color)
            .text(cell.text, cx, y + 4, { width: cw, align, lineBreak: false, ellipsis: true });
        } else {
          if (cell.amount === null || cell.amount === undefined) return;
          if (cell.blankZero && Math.abs(cell.amount) < 0.005) return;
          const color = cell.amount < -0.004 ? errorRed : Math.abs(cell.amount) < 0.005 && !isTotal ? muted : navy;
          doc
            .font(isBold ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(8)
            .fillColor(color)
            .text(formatBalanceSheetAmount(cell.amount, rounding), cx, y + 4, { width: cw, align, lineBreak: false });
        }
      });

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
        .text(`${company.name} — ${spec.title} | Page ${i + 1} of ${range.count}`, margin, footerY, { width: contentW, align: 'center' });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });
}

export interface ProfitLossExportOptions {
  variant?: ProfitLossVariant;
  periodOrder?: BalanceSheetPeriodOrder;
  rounding?: BalanceSheetRounding;
  unfoldAll?: boolean;
  hideZero?: boolean;
  unfolded?: string[];
  search?: string;
  journalLabel?: string;
}

function profitLossSpec(dto: ProfitLossDto, opts: ProfitLossExportOptions = {}): TabularReportSpec {
  const variant = opts.variant ?? 'us';
  const order = opts.periodOrder ?? 'descending';
  const hasComp = Boolean(dto.compareFrom && dto.compareTo);
  const tree = buildProfitLossTree(dto, {
    variant,
    unfoldAll: opts.unfoldAll,
    hideZero: opts.hideZero,
    unfolded: opts.unfolded,
    search: opts.search,
  });
  const mainLabel = `${fmtDate(dto.dateFrom)} – ${fmtDate(dto.dateTo)}`;
  const periods = [{ date: dto.dateFrom, label: mainLabel, pick: (r: ProfitLossTreeRow) => r.amount }];
  if (hasComp && dto.compareFrom && dto.compareTo) {
    periods.push({
      date: dto.compareFrom,
      label: `${fmtDate(dto.compareFrom)} – ${fmtDate(dto.compareTo)}`,
      pick: (r: ProfitLossTreeRow) => r.compareAmount,
    });
    periods.sort((a, b) => (order === 'ascending' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)));
  }

  return {
    sheetName: 'Profit and Loss',
    title: variant === 'us' ? 'Profit and Loss (US)' : 'Profit and Loss',
    periodMeta: mainLabel,
    journalLabel: opts.journalLabel,
    currencySymbol: dto.currencySymbol,
    rounding: opts.rounding,
    unpostedEntriesCount: dto.unpostedEntriesCount,
    columns: [
      { header: 'Account', xlsxWidth: 46 },
      ...periods.map((p) => ({ header: p.label, subHeader: 'Balance', align: 'right' as const, xlsxWidth: 20, pdfWidth: hasComp ? 104 : 124 })),
      ...(hasComp ? [{ header: '%', subHeader: 'Growth', align: 'right' as const, xlsxWidth: 12, pdfWidth: 54 }] : []),
    ],
    rows: tree.map((r) => ({
      kind: r.kind === 'account' ? 'item' : r.kind,
      level: r.level,
      cells: [
        { kind: 'text', text: r.code ? `${r.code} ${r.label}` : r.label },
        ...periods.map((p) => ({ kind: 'money' as const, amount: p.pick(r) })),
        ...(hasComp
          ? [
              {
                kind: 'text' as const,
                text: r.growth?.text ?? '',
                tone: r.growth?.tone === 'positive' ? ('positive' as const) : r.growth?.tone === 'negative' ? ('negative' as const) : ('muted' as const),
              },
            ]
          : []),
      ],
    })),
  };
}

export const buildProfitLossXlsx = (dto: ProfitLossDto, company: CompanyDocumentHeader, opts?: ProfitLossExportOptions) =>
  buildTabularReportXlsx(profitLossSpec(dto, opts), company);
export const buildProfitLossPdf = (dto: ProfitLossDto, company: CompanyDocumentHeader, opts?: ProfitLossExportOptions) =>
  buildTabularReportPdf(profitLossSpec(dto, opts), company);

export interface CashFlowExportOptions {
  rounding?: BalanceSheetRounding;
  unfoldAll?: boolean;
  hideZero?: boolean;
  unfolded?: string[];
  search?: string;
  journalLabel?: string;
}

function cashFlowSpec(dto: CashFlowReportDto, opts: CashFlowExportOptions = {}): TabularReportSpec {
  const unfolded = new Set(opts.unfolded ?? []);
  const unfoldAll = Boolean(opts.unfoldAll);
  const hideZero = Boolean(opts.hideZero);
  const term = (opts.search ?? '').trim().toLowerCase();
  const rows: TabularRowSpec[] = [
    {
      kind: 'banner',
      level: 0,
      cells: [
        { kind: 'text', text: 'Cash and cash equivalents, beginning of period' },
        { kind: 'money', amount: Number(dto.openingBalance) },
      ],
    },
    {
      kind: 'subbanner',
      level: 0,
      cells: [
        { kind: 'text', text: 'Net increase in cash and cash equivalents' },
        { kind: 'money', amount: Number(dto.netIncrease) },
      ],
    },
  ];

  for (const sec of dto.sections) {
    const secAmt = Number(sec.amount);
    const hasAccs = sec.lines.some((l) => l.accounts.length > 0);
    if (sec.key === 'unclassified' && Math.abs(secAmt) < 0.005 && !hasAccs) continue;
    if (hideZero && Math.abs(secAmt) < 0.005 && !hasAccs) continue;

    const lineRows: TabularRowSpec[] = [];
    for (const line of sec.lines) {
      const lineAmt = Number(line.amount);
      if (sec.key === 'unclassified' && line.accounts.length === 0 && Math.abs(lineAmt) < 0.005) continue;
      if (hideZero && Math.abs(lineAmt) < 0.005 && line.accounts.length === 0) continue;
      const matchingAccs = term
        ? line.accounts.filter((a) => `${a.code ?? ''} ${a.name}`.toLowerCase().includes(term))
        : line.accounts;
      if (term && matchingAccs.length === 0 && !line.label.toLowerCase().includes(term)) continue;

      const isOpen = matchingAccs.length > 0 && (unfoldAll || Boolean(term) || unfolded.has(line.key));
      if (!isOpen) {
        lineRows.push({
          kind: 'group',
          level: 2,
          cells: [
            { kind: 'text', text: line.label },
            { kind: 'money', amount: lineAmt },
          ],
        });
      } else {
        lineRows.push({
          kind: 'group',
          level: 2,
          cells: [
            { kind: 'text', text: line.label },
            { kind: 'money', amount: null },
          ],
        });
        for (const a of matchingAccs) {
          lineRows.push({
            kind: 'item',
            level: 3,
            cells: [
              { kind: 'text', text: [a.code, a.name].filter(Boolean).join(' ') },
              { kind: 'money', amount: Number(a.amount) },
            ],
          });
        }
        lineRows.push({
          kind: 'total',
          level: 2,
          cells: [
            { kind: 'text', text: `Total ${line.label}` },
            { kind: 'money', amount: lineAmt },
          ],
        });
      }
    }

    if (term && lineRows.length === 0 && !sec.label.toLowerCase().includes(term)) continue;
    rows.push({
      kind: 'group',
      level: 1,
      cells: [
        { kind: 'text', text: sec.label },
        { kind: 'money', amount: secAmt },
      ],
    });
    rows.push(...lineRows);
  }

  if (Math.abs(Number(dto.unexplainedDifference)) >= 0.005) {
    rows.push({
      kind: 'group',
      level: 1,
      cells: [
        { kind: 'text', text: 'Unexplained difference', tone: 'negative' },
        { kind: 'money', amount: Number(dto.unexplainedDifference) },
      ],
    });
  }

  rows.push({
    kind: 'major_total',
    level: 0,
    cells: [
      { kind: 'text', text: 'Cash and cash equivalents, closing balance' },
      { kind: 'money', amount: Number(dto.closingBalance) },
    ],
  });

  const periodMeta = `${fmtDate(dto.dateFrom)} – ${fmtDate(dto.dateTo)}`;
  return {
    sheetName: 'Cash Flow Statement',
    title: 'Cash Flow Statement',
    periodMeta,
    journalLabel: opts.journalLabel,
    currencySymbol: dto.currencySymbol,
    rounding: opts.rounding,
    unpostedEntriesCount: dto.unpostedEntriesCount,
    columns: [
      { header: 'Cash Flow Line', xlsxWidth: 52 },
      { header: periodMeta, subHeader: 'Balance', align: 'right', xlsxWidth: 22, pdfWidth: 132 },
    ],
    rows,
  };
}

export const buildCashFlowXlsx = (dto: CashFlowReportDto, company: CompanyDocumentHeader, opts?: CashFlowExportOptions) =>
  buildTabularReportXlsx(cashFlowSpec(dto, opts), company);
export const buildCashFlowPdf = (dto: CashFlowReportDto, company: CompanyDocumentHeader, opts?: CashFlowExportOptions) =>
  buildTabularReportPdf(cashFlowSpec(dto, opts), company);

export interface TrialBalanceExportOptions {
  rounding?: BalanceSheetRounding;
  hideZero?: boolean;
  splitColumns?: boolean;
  groupByType?: boolean;
  search?: string;
  journalLabel?: string;
}

const ACCOUNT_TYPE_TITLES: Record<string, string> = {
  ASSET: 'Assets',
  LIABILITY: 'Liabilities',
  EQUITY: 'Equity',
  INCOME: 'Income',
  EXPENSE: 'Expenses',
};

function trialBalanceSpec(dto: TrialBalanceDto, opts: TrialBalanceExportOptions = {}): TabularReportSpec {
  const split = Boolean(opts.splitColumns);
  const hasComp = Boolean(dto.compareFrom && dto.compareTo);
  const term = (opts.search ?? '').trim().toLowerCase();
  const periodMeta = dto.dateFrom ? `${fmtDate(dto.dateFrom)} – ${fmtDate(dto.dateTo)}` : `Up to ${fmtDate(dto.dateTo)}`;
  const cmpMeta = hasComp && dto.compareFrom && dto.compareTo ? `${fmtDate(dto.compareFrom)} – ${fmtDate(dto.compareTo)}` : '';

  const filtered = dto.rows.filter((r) => {
    if (term && !`${r.code} ${r.name}`.toLowerCase().includes(term)) return false;
    if (opts.hideZero) {
      const init = Number(r.initialBalance ?? Number(r.openingDebit) - Number(r.openingCredit));
      const end = Number(r.endBalance ?? Number(r.closingDebit) - Number(r.closingCredit));
      const mv = Number(r.periodDebit) + Number(r.periodCredit) + Number(r.compareDebit ?? 0) + Number(r.compareCredit ?? 0);
      if (Math.abs(init) < 0.005 && Math.abs(end) < 0.005 && Math.abs(mv) < 0.005) return false;
    }
    return true;
  });

  const columns: TabularColumnSpec[] = [{ header: 'Account', xlsxWidth: 44 }];
  if (split) {
    columns.push(
      { header: 'Initial Balance', subHeader: 'Debit', align: 'right', xlsxWidth: 16, pdfWidth: 78 },
      { header: 'Initial Balance', subHeader: 'Credit', align: 'right', xlsxWidth: 16, pdfWidth: 78 },
    );
  } else {
    columns.push({ header: 'Initial Balance', subHeader: 'Balance', align: 'right', xlsxWidth: 18, pdfWidth: 88 });
  }
  if (hasComp) {
    columns.push(
      { header: cmpMeta, subHeader: 'Debit', align: 'right', xlsxWidth: 16, pdfWidth: 78 },
      { header: cmpMeta, subHeader: 'Credit', align: 'right', xlsxWidth: 16, pdfWidth: 78 },
    );
  }
  columns.push(
    { header: periodMeta, subHeader: 'Debit', align: 'right', xlsxWidth: 16, pdfWidth: 84 },
    { header: periodMeta, subHeader: 'Credit', align: 'right', xlsxWidth: 16, pdfWidth: 84 },
  );
  if (split) {
    columns.push(
      { header: 'End Balance', subHeader: 'Debit', align: 'right', xlsxWidth: 16, pdfWidth: 78 },
      { header: 'End Balance', subHeader: 'Credit', align: 'right', xlsxWidth: 16, pdfWidth: 78 },
    );
  } else {
    columns.push({ header: 'End Balance', subHeader: 'Balance', align: 'right', xlsxWidth: 18, pdfWidth: 88 });
  }

  const mapRow = (r: TrialBalanceRowDto, level = 0): TabularRowSpec => {
    const init = Number(r.initialBalance ?? Number(r.openingDebit) - Number(r.openingCredit));
    const end = Number(r.endBalance ?? Number(r.closingDebit) - Number(r.closingCredit));
    const cells: TabularCellValue[] = [{ kind: 'text', text: r.code ? `${r.code} ${r.name}` : r.name }];
    if (split) {
      cells.push({ kind: 'money', amount: Number(r.openingDebit), blankZero: true }, { kind: 'money', amount: Number(r.openingCredit), blankZero: true });
    } else {
      cells.push({ kind: 'money', amount: init });
    }
    if (hasComp) {
      cells.push(
        { kind: 'money', amount: Number(r.compareDebit ?? 0), blankZero: true },
        { kind: 'money', amount: Number(r.compareCredit ?? 0), blankZero: true },
      );
    }
    cells.push(
      { kind: 'money', amount: Number(r.periodDebit), blankZero: true },
      { kind: 'money', amount: Number(r.periodCredit), blankZero: true },
    );
    if (split) {
      cells.push({ kind: 'money', amount: Number(r.closingDebit), blankZero: true }, { kind: 'money', amount: Number(r.closingCredit), blankZero: true });
    } else {
      cells.push({ kind: 'money', amount: end });
    }
    return { kind: 'item', level, cells };
  };

  const rows: TabularRowSpec[] = [];
  if (opts.groupByType) {
    for (const t of ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']) {
      const grp = filtered.filter((r) => r.type === t);
      if (!grp.length) continue;
      rows.push({ kind: 'subbanner', level: 0, cells: [{ kind: 'text', text: ACCOUNT_TYPE_TITLES[t] ?? t }] });
      for (const r of grp) rows.push(mapRow(r, 1));
    }
  } else {
    for (const r of filtered) rows.push(mapRow(r, 0));
  }

  const sumOf = (pick: (r: TrialBalanceRowDto) => number) => filtered.reduce((s, r) => s + pick(r), 0);
  const totalCells: TabularCellValue[] = [{ kind: 'text', text: 'Total' }];
  if (split) {
    totalCells.push({ kind: 'money', amount: sumOf((r) => Number(r.openingDebit)) }, { kind: 'money', amount: sumOf((r) => Number(r.openingCredit)) });
  } else {
    totalCells.push({ kind: 'money', amount: sumOf((r) => Number(r.initialBalance ?? Number(r.openingDebit) - Number(r.openingCredit))) });
  }
  if (hasComp) {
    totalCells.push(
      { kind: 'money', amount: sumOf((r) => Number(r.compareDebit ?? 0)) },
      { kind: 'money', amount: sumOf((r) => Number(r.compareCredit ?? 0)) },
    );
  }
  totalCells.push({ kind: 'money', amount: sumOf((r) => Number(r.periodDebit)) }, { kind: 'money', amount: sumOf((r) => Number(r.periodCredit)) });
  if (split) {
    totalCells.push({ kind: 'money', amount: sumOf((r) => Number(r.closingDebit)) }, { kind: 'money', amount: sumOf((r) => Number(r.closingCredit)) });
  } else {
    totalCells.push({ kind: 'money', amount: sumOf((r) => Number(r.endBalance ?? Number(r.closingDebit) - Number(r.closingCredit))) });
  }
  rows.push({ kind: 'major_total', level: 0, cells: totalCells });

  return {
    sheetName: 'Trial Balance',
    title: 'Trial Balance',
    periodMeta,
    journalLabel: opts.journalLabel,
    currencySymbol: dto.currencySymbol,
    rounding: opts.rounding,
    unpostedEntriesCount: dto.unpostedEntriesCount,
    columns,
    rows,
  };
}

export const buildTrialBalanceXlsx = (dto: TrialBalanceDto, company: CompanyDocumentHeader, opts?: TrialBalanceExportOptions) =>
  buildTabularReportXlsx(trialBalanceSpec(dto, opts), company);
export const buildTrialBalancePdf = (dto: TrialBalanceDto, company: CompanyDocumentHeader, opts?: TrialBalanceExportOptions) =>
  buildTabularReportPdf(trialBalanceSpec(dto, opts), company);

export interface GeneralLedgerExportAccount {
  row: TrialBalanceRowDto;
  unfolded: boolean;
  openingBalance: number;
  lines: LedgerLineDto[];
}

export interface GeneralLedgerExportInput {
  dateFrom: string | null;
  dateTo: string;
  currencySymbol?: string;
  unpostedEntriesCount?: number;
  journalLabel?: string;
  rounding?: BalanceSheetRounding;
  accounts: GeneralLedgerExportAccount[];
}

function generalLedgerSpec(input: GeneralLedgerExportInput): TabularReportSpec {
  const periodMeta = input.dateFrom ? `${fmtDate(input.dateFrom)} – ${fmtDate(input.dateTo)}` : `Up to ${fmtDate(input.dateTo)}`;
  const rows: TabularRowSpec[] = [];
  let totDebit = 0;
  let totCredit = 0;
  let totBal = 0;

  for (const acc of input.accounts) {
    const r = acc.row;
    const endBal = Number(r.endBalance ?? Number(r.closingDebit) - Number(r.closingCredit));
    const pDr = Number(r.periodDebit);
    const pCr = Number(r.periodCredit);
    totDebit += pDr;
    totCredit += pCr;
    totBal += endBal;

    rows.push({
      kind: 'group',
      level: 0,
      cells: [
        { kind: 'text', text: r.code ? `${r.code} ${r.name}` : r.name },
        { kind: 'text', text: '' },
        { kind: 'text', text: '' },
        { kind: 'text', text: '' },
        { kind: 'money', amount: pDr },
        { kind: 'money', amount: pCr },
        { kind: 'money', amount: endBal },
      ],
    });

    if (acc.unfolded) {
      rows.push({
        kind: 'item',
        level: 1,
        cells: [
          { kind: 'text', text: 'Initial Balance', tone: 'muted' },
          { kind: 'text', text: '' },
          { kind: 'text', text: '' },
          { kind: 'text', text: '' },
          { kind: 'money', amount: acc.openingBalance >= 0 ? acc.openingBalance : 0, blankZero: true },
          { kind: 'money', amount: acc.openingBalance < 0 ? Math.abs(acc.openingBalance) : 0, blankZero: true },
          { kind: 'money', amount: acc.openingBalance },
        ],
      });

      for (const l of acc.lines) {
        rows.push({
          kind: 'item',
          level: 1,
          cells: [
            { kind: 'text', text: `${l.entryNumber} (${l.journalCode})` },
            { kind: 'text', text: fmtDate(l.date) },
            { kind: 'text', text: l.label || l.reference },
            { kind: 'text', text: l.partnerName ?? '' },
            { kind: 'money', amount: Number(l.debit), blankZero: true },
            { kind: 'money', amount: Number(l.credit), blankZero: true },
            { kind: 'money', amount: Number(l.runningBalance) },
          ],
        });
      }
    }
  }

  rows.push({
    kind: 'major_total',
    level: 0,
    cells: [
      { kind: 'text', text: 'Total General Ledger' },
      { kind: 'text', text: '' },
      { kind: 'text', text: '' },
      { kind: 'text', text: '' },
      { kind: 'money', amount: totDebit },
      { kind: 'money', amount: totCredit },
      { kind: 'money', amount: totBal },
    ],
  });

  return {
    sheetName: 'General Ledger',
    title: 'General Ledger',
    periodMeta,
    journalLabel: input.journalLabel,
    currencySymbol: input.currencySymbol,
    rounding: input.rounding,
    unpostedEntriesCount: input.unpostedEntriesCount,
    columns: [
      { header: 'Account / Entry', xlsxWidth: 34 },
      { header: 'Date', xlsxWidth: 13, pdfWidth: 62 },
      { header: 'Communication', xlsxWidth: 32, pdfWidth: 148 },
      { header: 'Partner', xlsxWidth: 24, pdfWidth: 108 },
      { header: 'Debit', align: 'right', xlsxWidth: 18, pdfWidth: 84 },
      { header: 'Credit', align: 'right', xlsxWidth: 18, pdfWidth: 84 },
      { header: 'Balance', align: 'right', xlsxWidth: 18, pdfWidth: 88 },
    ],
    rows,
  };
}

export const buildGeneralLedgerXlsx = (input: GeneralLedgerExportInput, company: CompanyDocumentHeader) =>
  buildTabularReportXlsx(generalLedgerSpec(input), company);
export const buildGeneralLedgerPdf = (input: GeneralLedgerExportInput, company: CompanyDocumentHeader) =>
  buildTabularReportPdf(generalLedgerSpec(input), company);

export interface PartnerLedgerExportOptions {
  rounding?: BalanceSheetRounding;
  unfoldAll?: boolean;
  hideZero?: boolean;
  unfolded?: string[];
  journalLabel?: string;
}

function partnerLedgerSpec(dto: PartnerLedgerDto, opts: PartnerLedgerExportOptions = {}): TabularReportSpec {
  const unfolded = new Set(opts.unfolded ?? []);
  const unfoldAll = Boolean(opts.unfoldAll);
  const periodMeta = dto.dateFrom ? `${fmtDate(dto.dateFrom)} – ${fmtDate(dto.dateTo)}` : `Up to ${fmtDate(dto.dateTo)}`;
  const rows: TabularRowSpec[] = [];
  let totDr = 0;
  let totCr = 0;
  let totBal = 0;

  for (const p of dto.partners) {
    const close = Number(p.closingBalance);
    const pDr = Number(p.periodDebit);
    const pCr = Number(p.periodCredit);
    const open = Number(p.openingBalance);
    if (opts.hideZero && Math.abs(close) < 0.005 && Math.abs(pDr) < 0.005 && Math.abs(pCr) < 0.005) continue;

    totDr += pDr;
    totCr += pCr;
    totBal += close;

    const isOpen = unfoldAll || unfolded.has(p.partnerId);
    rows.push({
      kind: 'group',
      level: 0,
      cells: [
        { kind: 'text', text: p.partnerName },
        { kind: 'text', text: '' },
        { kind: 'text', text: '' },
        { kind: 'text', text: '' },
        { kind: 'text', text: '' },
        { kind: 'text', text: '' },
        { kind: 'money', amount: pDr },
        { kind: 'money', amount: pCr },
        { kind: 'money', amount: close },
      ],
    });

    if (isOpen) {
      if (Math.abs(open) >= 0.005) {
        rows.push({
          kind: 'item',
          level: 1,
          cells: [
            { kind: 'text', text: 'Initial Balance', tone: 'muted' },
            { kind: 'text', text: '' },
            { kind: 'text', text: '' },
            { kind: 'text', text: '' },
            { kind: 'text', text: '' },
            { kind: 'text', text: '' },
            { kind: 'money', amount: open >= 0 ? open : 0, blankZero: true },
            { kind: 'money', amount: open < 0 ? Math.abs(open) : 0, blankZero: true },
            { kind: 'money', amount: open },
          ],
        });
      }

      for (const l of p.lines) {
        rows.push({
          kind: 'item',
          level: 1,
          cells: [
            { kind: 'text', text: l.reference ? `${l.entryNumber} · ${l.reference}` : l.entryNumber },
            { kind: 'text', text: l.journalCode },
            { kind: 'text', text: `${l.accountCode} ${l.accountName}` },
            { kind: 'text', text: l.invoiceDate ? fmtDate(l.invoiceDate) : fmtDate(l.date) },
            { kind: 'text', text: l.dueDate ? fmtDate(l.dueDate) : '', tone: l.isOverdue ? 'negative' : 'default' },
            { kind: 'text', text: l.matchingNumber ?? '', tone: l.matchingNumber === 'P' ? 'muted' : 'positive' },
            { kind: 'money', amount: Number(l.debit), blankZero: true },
            { kind: 'money', amount: Number(l.credit), blankZero: true },
            { kind: 'money', amount: Number(l.runningBalance) },
          ],
        });
      }
    }
  }

  rows.push({
    kind: 'major_total',
    level: 0,
    cells: [
      { kind: 'text', text: 'Total Partner Ledger' },
      { kind: 'text', text: '' },
      { kind: 'text', text: '' },
      { kind: 'text', text: '' },
      { kind: 'text', text: '' },
      { kind: 'text', text: '' },
      { kind: 'money', amount: totDr },
      { kind: 'money', amount: totCr },
      { kind: 'money', amount: totBal },
    ],
  });

  return {
    sheetName: 'Partner Ledger',
    title: 'Partner Ledger',
    periodMeta,
    journalLabel: opts.journalLabel,
    currencySymbol: dto.currencySymbol,
    rounding: opts.rounding,
    unpostedEntriesCount: dto.unpostedEntriesCount,
    columns: [
      { header: 'Partner / Entry', xlsxWidth: 34 },
      { header: 'Journal', xlsxWidth: 10, pdfWidth: 46 },
      { header: 'Account', xlsxWidth: 24, pdfWidth: 96 },
      { header: 'Invoice Date', xlsxWidth: 14, pdfWidth: 62 },
      { header: 'Due Date', xlsxWidth: 14, pdfWidth: 62 },
      { header: 'Matching', xlsxWidth: 12, pdfWidth: 50 },
      { header: 'Debit', align: 'right', xlsxWidth: 18, pdfWidth: 80 },
      { header: 'Credit', align: 'right', xlsxWidth: 18, pdfWidth: 80 },
      { header: 'Balance', align: 'right', xlsxWidth: 18, pdfWidth: 84 },
    ],
    rows,
  };
}

export const buildPartnerLedgerXlsx = (dto: PartnerLedgerDto, company: CompanyDocumentHeader, opts?: PartnerLedgerExportOptions) =>
  buildTabularReportXlsx(partnerLedgerSpec(dto, opts), company);
export const buildPartnerLedgerPdf = (dto: PartnerLedgerDto, company: CompanyDocumentHeader, opts?: PartnerLedgerExportOptions) =>
  buildTabularReportPdf(partnerLedgerSpec(dto, opts), company);
