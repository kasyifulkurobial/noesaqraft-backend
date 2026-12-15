"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CONCURRENCY = exports.BUSINESS_TZ = exports.TX = void 0;
exports.localDay = localDay;
exports.ledgerDate = ledgerDate;
exports.localDayStart = localDayStart;
exports.addDays = addDays;
exports.requestHash = requestHash;
exports.nextDocumentNumber = nextDocumentNumber;
const crypto_1 = require("crypto");
exports.TX = { timeout: 20000, maxWait: 10000 };
exports.BUSINESS_TZ = 'Asia/Jakarta';
const BUSINESS_OFFSET = '+07:00';
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: exports.BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
function localDay(at = new Date()) {
    return dayFormat.format(at);
}
function ledgerDate(at = new Date()) {
    return new Date(`${localDay(at)}T00:00:00.000Z`);
}
function localDayStart(day) {
    return new Date(`${day}T00:00:00${BUSINESS_OFFSET}`);
}
function addDays(day, days) {
    const d = new Date(`${day}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}
function requestHash(value) {
    return (0, crypto_1.createHash)('sha256').update(JSON.stringify(value)).digest('hex');
}
exports.CONCURRENCY = 'The data was changed by another process. Reload and try again.';
async function nextDocumentNumber(tx, tenantId, companyId, type, prefix) {
    const year = Number(localDay().slice(0, 4));
    const rows = await tx.$queryRaw `
    INSERT INTO core_document_sequences (id, "tenantId", "companyId", type, year, "lastNumber", "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, ${tenantId}, ${companyId}, ${type}, ${year}, 1, now(), now())
    ON CONFLICT ("companyId", type, year) DO UPDATE SET "lastNumber" = core_document_sequences."lastNumber" + 1, "updatedAt" = now()
    RETURNING "lastNumber"`;
    return `${prefix}/${year}/${String(rows[0].lastNumber).padStart(6, '0')}`;
}
//# sourceMappingURL=module-support.js.map