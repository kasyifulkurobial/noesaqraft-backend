"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseFlexibleDate = parseFlexibleDate;
exports.parseFlexibleAmount = parseFlexibleAmount;
exports.parseBankStatementCsv = parseBankStatementCsv;
const common_1 = require("@nestjs/common");
const MONTHS = {
    JAN: '01',
    FEB: '02',
    MAR: '03',
    APR: '04',
    MAY: '05',
    MEI: '05',
    JUN: '06',
    JUL: '07',
    AUG: '08',
    AGU: '08',
    SEP: '09',
    OCT: '10',
    OKT: '10',
    NOV: '11',
    DEC: '12',
    DES: '12',
};
function splitCsvRow(line, delimiter) {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                current += '"';
                i++;
            }
            else {
                inQuotes = !inQuotes;
            }
        }
        else if (ch === delimiter && !inQuotes) {
            result.push(current.trim());
            current = '';
        }
        else {
            current += ch;
        }
    }
    result.push(current.trim());
    return result;
}
function detectDelimiter(sampleLines) {
    const candidates = [',', ';', '\t'];
    let best = ',';
    let bestScore = -1;
    for (const delim of candidates) {
        let score = 0;
        for (const l of sampleLines) {
            const cols = splitCsvRow(l, delim);
            if (cols.length >= 3)
                score += cols.length;
        }
        if (score > bestScore) {
            bestScore = score;
            best = delim;
        }
    }
    return best;
}
function normalizeHeader(h) {
    return h
        .toLowerCase()
        .replace(/[^a-z0-9]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
function calendarDate(y, m, d, raw) {
    const year = Number(y);
    const month = Number(m);
    const day = Number(d);
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (!(month >= 1 && month <= 12) || probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
        throw new common_1.BadRequestException(`The date "${raw}" does not exist`);
    }
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
function parseFlexibleDate(raw, yearHint, rollBackFuture = false) {
    const cleaned = raw.replace(/^['"]+|['"]+$/g, '').trim();
    if (!cleaned || cleaned.toUpperCase() === 'PEND')
        return null;
    const datePart = cleaned.split(/[\sT]/)[0] ?? cleaned;
    const isoMatch = datePart.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (isoMatch) {
        const [, y, m, d] = isoMatch;
        return calendarDate(y, m, d, raw);
    }
    const dmyMatch = datePart.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
    if (dmyMatch) {
        const [, d, m, yRaw] = dmyMatch;
        const y = yRaw.length === 2 ? `20${yRaw}` : yRaw;
        return calendarDate(y, m, d, raw);
    }
    const dmMatch = datePart.match(/^(\d{1,2})[-/](\d{1,2})$/);
    if (dmMatch) {
        const [, d, m] = dmMatch;
        const monthNum = parseInt(m, 10);
        const dayNum = parseInt(d, 10);
        if (monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
            const date = calendarDate(String(yearHint), m, d, raw);
            if (rollBackFuture && new Date(`${date}T00:00:00Z`).getTime() > Date.now() + 31 * 86_400_000)
                return calendarDate(String(yearHint - 1), m, d, raw);
            return date;
        }
    }
    const textMonthMatch = cleaned.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[a-z]*[-\s](\d{2,4})/i);
    if (textMonthMatch) {
        const [, d, monRaw, yRaw] = textMonthMatch;
        const mon = MONTHS[monRaw.toUpperCase()];
        if (mon) {
            const y = yRaw.length === 2 ? `20${yRaw}` : yRaw;
            return calendarDate(y, mon, d, raw);
        }
    }
    return null;
}
function parseFlexibleAmount(raw) {
    const cleaned = raw.replace(/^['"]+|['"]+$/g, '').trim();
    if (!cleaned)
        return null;
    let marker = null;
    if (/\b(DB|DEBET|DEBIT|DR|D)\b$/i.test(cleaned)) {
        marker = 'DB';
    }
    else if (/\b(CR|KREDIT|CREDIT|KR|K)\b$/i.test(cleaned)) {
        marker = 'CR';
    }
    const isParensNegative = /^\(.*\)$/.test(cleaned);
    const hasLeadingMinus = cleaned.startsWith('-');
    const numStr = cleaned.replace(/[^0-9.,]/g, '');
    if (!numStr)
        return null;
    let normalized = numStr;
    const lastComma = numStr.lastIndexOf(',');
    const lastDot = numStr.lastIndexOf('.');
    if (lastComma > -1 && lastDot > -1) {
        if (lastComma > lastDot) {
            normalized = numStr.replace(/\./g, '').replace(',', '.');
        }
        else {
            normalized = numStr.replace(/,/g, '');
        }
    }
    else if (lastComma > -1) {
        const commaCount = (numStr.match(/,/g) ?? []).length;
        const afterComma = numStr.slice(lastComma + 1);
        if (commaCount === 1 && afterComma.length <= 2) {
            normalized = numStr.replace(',', '.');
        }
        else {
            normalized = numStr.replace(/,/g, '');
        }
    }
    else if (lastDot > -1) {
        const dotCount = (numStr.match(/\./g) ?? []).length;
        const afterDot = numStr.slice(lastDot + 1);
        if (dotCount > 1 || afterDot.length === 3) {
            normalized = numStr.replace(/\./g, '');
        }
    }
    const num = Number(normalized);
    if (!Number.isFinite(num))
        return null;
    const signed = isParensNegative || hasLeadingMinus ? -Math.abs(num) : num;
    return { value: Math.round(signed * 100) / 100, marker };
}
function parseBankStatementCsv(csvText, requestedPreset = 'AUTO', yearHint) {
    const effectiveYear = yearHint ?? new Date().getUTCFullYear();
    const rawLines = csvText
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
    if (rawLines.length < 2) {
        throw new common_1.BadRequestException('CSV file must contain a header row and at least one transaction row');
    }
    const delimiter = detectDelimiter(rawLines);
    const rows = rawLines.map((l) => splitCsvRow(l, delimiter));
    let headerIdx = -1;
    let headers = [];
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
        const candidate = rows[i].map(normalizeHeader);
        const hasDateCol = candidate.some((h) => h.includes('tanggal') || h.includes('tgl') || h.includes('date'));
        const hasDescOrAmt = candidate.some((h) => h.includes('keterangan') ||
            h.includes('uraian') ||
            h.includes('description') ||
            h.includes('remark') ||
            h.includes('jumlah') ||
            h.includes('mutasi') ||
            h.includes('amount') ||
            h.includes('debit') ||
            h.includes('debet'));
        if (hasDateCol && hasDescOrAmt) {
            headerIdx = i;
            headers = candidate;
            break;
        }
    }
    if (headerIdx === -1) {
        headerIdx = 0;
        headers = rows[0].map(normalizeHeader);
    }
    let detectedPreset = requestedPreset;
    if (detectedPreset === 'AUTO') {
        const joinedAll = rawLines.slice(0, headerIdx + 1).join(' ').toLowerCase();
        const headerJoined = headers.join(' | ');
        if (joinedAll.includes('bca') ||
            (headerJoined.includes('cabang') && (headerJoined.includes('jumlah') || headerJoined.includes('mutasi')))) {
            detectedPreset = 'BCA';
        }
        else if (joinedAll.includes('bri') ||
            headerJoined.includes('uraian') ||
            headerJoined.includes('mutasi debet') ||
            headerJoined.includes('mutasi kredit')) {
            detectedPreset = 'BRI';
        }
        else if (joinedAll.includes('mandiri') ||
            joinedAll.includes('kopra') ||
            (headerJoined.includes('debit') && headerJoined.includes('credit'))) {
            detectedPreset = 'MANDIRI';
        }
        else {
            detectedPreset = 'GENERIC';
        }
    }
    const findCol = (predicates) => {
        for (const pred of predicates) {
            const idx = headers.findIndex(pred);
            if (idx !== -1)
                return idx;
        }
        return -1;
    };
    const dateCol = findCol([
        (h) => h === 'tanggal transaksi' || h === 'tgl transaksi' || h === 'posting date' || h === 'transaction date',
        (h) => h === 'tanggal' || h === 'date' || h === 'tgl',
        (h) => h.includes('tanggal') || h.includes('date') || h.includes('tgl'),
    ]);
    const descCol = findCol([
        (h) => h === 'keterangan' || h === 'uraian' || h === 'description' || h === 'uraian transaksi',
        (h) => h.includes('keterangan') || h.includes('uraian') || h.includes('description') || h.includes('remark') || h.includes('narasi'),
    ]);
    const refCol = findCol([
        (h) => h === 'reference' || h === 'reference no' || h === 'no referensi' || h === 'referensi' || h === 'ref',
        (h) => h.includes('referensi') || h.includes('reference') || h === 'cabang' || h.includes('teller'),
    ]);
    const extIdCol = findCol([
        (h) => h === 'external id' || h === 'externalid' || h === 'transaction id' || h === 'id transaksi' || h === 'seq no',
    ]);
    const debitCol = findCol([
        (h) => h === 'debit' || h === 'debet' || h === 'mutasi debet' || h === 'debit amount',
        (h) => (h.includes('debit') || h.includes('debet')) && !h.includes('kredit') && !h.includes('credit'),
    ]);
    const creditCol = findCol([
        (h) => h === 'credit' || h === 'kredit' || h === 'mutasi kredit' || h === 'credit amount',
        (h) => (h.includes('credit') || h.includes('kredit')) && !h.includes('debit') && !h.includes('debet'),
    ]);
    const amountCol = findCol([
        (h) => h === 'jumlah' || h === 'amount' || h === 'nominal' || h === 'nilai',
        (h) => (h === 'mutasi' || h.includes('jumlah') || h.includes('amount') || h.includes('nominal')) &&
            idxNotIn(headers.indexOf(h), [debitCol, creditCol]),
    ]);
    const dcFlagCol = findCol([
        (h) => h === 'db cr' || h === 'd c' || h === 'dk' || h === 'tipe' || h === 'type' || (h === 'mutasi' && amountCol !== headers.indexOf(h)),
    ]);
    if (dateCol === -1) {
        throw new common_1.BadRequestException('Could not identify a transaction date column (e.g. Tanggal / Date) in the CSV header');
    }
    if (amountCol === -1 && (debitCol === -1 || creditCol === -1)) {
        throw new common_1.BadRequestException('Could not identify amount or Debit/Credit columns in the CSV header');
    }
    const parsedLines = [];
    for (let i = headerIdx + 1; i < rows.length; i++) {
        const row = rows[i];
        if (row.every((c) => !c))
            continue;
        const rawDate = row[dateCol] ?? '';
        const dateStr = parseFlexibleDate(rawDate, effectiveYear, yearHint === undefined);
        if (!dateStr)
            continue;
        const rawDesc = (descCol !== -1 ? row[descCol] : '') ?? '';
        const description = rawDesc.replace(/\s+/g, ' ').trim() || 'Bank Transaction';
        const reference = refCol !== -1 && row[refCol] ? row[refCol].trim() || null : null;
        const externalId = extIdCol !== -1 && row[extIdCol] ? row[extIdCol].trim() || null : null;
        let amount = null;
        if (debitCol !== -1 && creditCol !== -1) {
            const dParsed = parseFlexibleAmount(row[debitCol] ?? '');
            const cParsed = parseFlexibleAmount(row[creditCol] ?? '');
            const dVal = dParsed ? Math.abs(dParsed.value) : 0;
            const cVal = cParsed ? Math.abs(cParsed.value) : 0;
            const net = Math.round((cVal - dVal) * 100) / 100;
            if (net !== 0)
                amount = net;
        }
        if (amount === null && amountCol !== -1) {
            const aParsed = parseFlexibleAmount(row[amountCol] ?? '');
            if (aParsed && aParsed.value !== 0) {
                let sign = 1;
                let marker = aParsed.marker;
                if (!marker && dcFlagCol !== -1) {
                    const flagRaw = (row[dcFlagCol] ?? '').trim().toUpperCase();
                    if (flagRaw === 'DB' || flagRaw === 'D' || flagRaw === 'DEBET' || flagRaw === 'DEBIT' || flagRaw === 'DR') {
                        marker = 'DB';
                    }
                    else if (flagRaw === 'CR' || flagRaw === 'K' || flagRaw === 'KREDIT' || flagRaw === 'CREDIT') {
                        marker = 'CR';
                    }
                }
                if (marker === 'DB') {
                    sign = -1;
                    amount = -Math.abs(aParsed.value);
                }
                else if (marker === 'CR') {
                    sign = 1;
                    amount = Math.abs(aParsed.value);
                }
                else {
                    amount = aParsed.value * sign;
                }
            }
        }
        if (amount === null || amount === 0)
            continue;
        parsedLines.push({
            transactionDate: dateStr,
            description: description.slice(0, 255),
            reference: reference ? reference.slice(0, 120) : null,
            externalId: externalId ? externalId.slice(0, 120) : null,
            amount,
        });
    }
    if (parsedLines.length === 0) {
        throw new common_1.BadRequestException('No valid bank statement transaction rows could be parsed from the CSV');
    }
    return { detectedPreset, lines: parsedLines };
}
function idxNotIn(idx, excluded) {
    return !excluded.includes(idx);
}
//# sourceMappingURL=bank-csv-parser.js.map