"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.taxedLineAmounts = taxedLineAmounts;
exports.lineUntaxed = lineUntaxed;
exports.documentTotals = documentTotals;
exports.taxedLine = taxedLine;
exports.taxSnapshotOf = taxSnapshotOf;
exports.snapshotOfLine = snapshotOfLine;
exports.taxRuleOfLine = taxRuleOfLine;
exports.withholdingRuleOfLine = withholdingRuleOfLine;
exports.taxFieldsOf = taxFieldsOf;
exports.taxedLineDto = taxedLineDto;
exports.taxedDocumentDto = taxedDocumentDto;
const client_1 = require("@prisma/client");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const ZERO = new client_1.Prisma.Decimal(0);
function taxedLineAmounts(quantity, unitPrice, discountPercent, tax = null, withholdingTax = null) {
    const r = (0, core_manifest_1.computeTaxedLine)({
        quantity: new client_1.Prisma.Decimal(quantity).toString(),
        unitPrice: new client_1.Prisma.Decimal(unitPrice).toString(),
        discountPercent: new client_1.Prisma.Decimal(discountPercent).toString(),
        tax,
        withholdingTax,
    });
    const d = (v) => new client_1.Prisma.Decimal(v);
    return {
        subtotal: d(r.subtotal),
        discountAmount: d(r.discountAmount),
        totalAmount: d(r.totalAmount),
        taxBase: d(r.taxBase),
        taxAmount: d(r.taxAmount),
        withholdingTaxAmount: d(r.withholdingTaxAmount),
    };
}
function lineUntaxed(line) {
    return line.taxPriceIncluded ? line.totalAmount.sub(line.taxAmount ?? ZERO) : line.totalAmount;
}
function documentTotals(lines) {
    const d = (v) => new client_1.Prisma.Decimal((v ?? 0));
    const add = (values) => values.reduce((acc, v) => acc.add(v), ZERO);
    const taxTotal = add(lines.map((l) => d(l.taxAmount)));
    const withholdingTaxTotal = add(lines.map((l) => d(l.withholdingTaxAmount)));
    const untaxed = add(lines.map((l) => lineUntaxed({ totalAmount: d(l.totalAmount), taxAmount: d(l.taxAmount), taxPriceIncluded: l.taxPriceIncluded })));
    return {
        subtotal: add(lines.map((l) => d(l.subtotal))),
        discountTotal: add(lines.map((l) => d(l.discountAmount))),
        taxTotal,
        withholdingTaxTotal,
        totalAmount: untaxed.add(taxTotal).sub(withholdingTaxTotal),
    };
}
function taxedLine(quantity, unitPrice, discountPercent, code, withholdingCode = null) {
    const snapshot = taxSnapshotOf(code, withholdingCode);
    return {
        ...snapshot,
        ...taxedLineAmounts(quantity, unitPrice, discountPercent, taxRuleOfLine(snapshot), withholdingRuleOfLine(snapshot)),
    };
}
function taxSnapshotOf(code, withholdingCode = null) {
    return {
        taxCodeId: code?.id ?? null,
        taxNameSnapshot: code?.name ?? null,
        taxRate: code?.rate ?? ZERO,
        taxDppNumerator: code?.dppNumerator ?? 1,
        taxDppDenominator: code?.dppDenominator ?? 1,
        taxPriceIncluded: code?.priceIncluded ?? false,
        withholdingTaxCodeId: withholdingCode?.id ?? null,
        withholdingTaxNameSnapshot: withholdingCode?.name ?? null,
        withholdingTaxType: withholdingCode?.taxType ?? null,
        withholdingTaxObjectCode: withholdingCode?.taxObjectCode ?? null,
        withholdingTaxRate: withholdingCode?.rate ?? ZERO,
    };
}
function snapshotOfLine(line) {
    return {
        taxCodeId: line.taxCodeId,
        taxNameSnapshot: line.taxNameSnapshot,
        taxRate: line.taxRate,
        taxDppNumerator: line.taxDppNumerator,
        taxDppDenominator: line.taxDppDenominator,
        taxPriceIncluded: line.taxPriceIncluded,
        withholdingTaxCodeId: line.withholdingTaxCodeId ?? null,
        withholdingTaxNameSnapshot: line.withholdingTaxNameSnapshot ?? null,
        withholdingTaxType: line.withholdingTaxType ?? null,
        withholdingTaxObjectCode: line.withholdingTaxObjectCode ?? null,
        withholdingTaxRate: line.withholdingTaxRate ?? ZERO,
    };
}
function taxRuleOfLine(line) {
    if (!line.taxCodeId)
        return null;
    return { rate: line.taxRate.toFixed(2), dppNumerator: line.taxDppNumerator, dppDenominator: line.taxDppDenominator, priceIncluded: line.taxPriceIncluded };
}
function withholdingRuleOfLine(line) {
    if (!line.withholdingTaxCodeId || !line.withholdingTaxRate)
        return null;
    return { rate: line.withholdingTaxRate.toFixed(2) };
}
function taxFieldsOf(line) {
    return {
        ...snapshotOfLine(line),
        taxBase: line.taxBase,
        taxAmount: line.taxAmount,
        withholdingTaxAmount: line.withholdingTaxAmount ?? ZERO,
    };
}
function taxedLineDto(line) {
    return {
        untaxedAmount: lineUntaxed(line).toFixed(2),
        taxCodeId: line.taxCodeId,
        taxName: line.taxNameSnapshot,
        taxRate: line.taxRate.toFixed(2),
        taxDppNumerator: line.taxDppNumerator,
        taxDppDenominator: line.taxDppDenominator,
        taxPriceIncluded: line.taxPriceIncluded,
        taxBase: line.taxBase.toFixed(2),
        taxAmount: line.taxAmount.toFixed(2),
        withholdingTaxCodeId: line.withholdingTaxCodeId ?? null,
        withholdingTaxName: line.withholdingTaxNameSnapshot ?? null,
        withholdingTaxType: line.withholdingTaxType ?? null,
        withholdingTaxObjectCode: line.withholdingTaxObjectCode ?? null,
        withholdingTaxRate: (line.withholdingTaxRate ?? ZERO).toFixed(2),
        withholdingTaxAmount: (line.withholdingTaxAmount ?? ZERO).toFixed(2),
    };
}
function taxedDocumentDto(doc) {
    const wht = doc.withholdingTaxTotal ?? ZERO;
    return {
        untaxedTotal: doc.totalAmount.add(wht).sub(doc.taxTotal).toFixed(2),
        taxTotal: doc.taxTotal.toFixed(2),
        withholdingTaxTotal: wht.toFixed(2),
    };
}
//# sourceMappingURL=tax-amounts.js.map