"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DOCUMENT_TYPES = exports.DEFAULT_JOURNALS = exports.CONTROL_ACCOUNT_ROLES = exports.DEFAULT_ACCOUNTS = exports.ZERO = exports.MONEY_DECIMALS = exports.INVOICING_MODULE_ID = exports.taxedLineAmounts = exports.lineUntaxed = void 0;
exports.money = money;
exports.sum = sum;
exports.formatIdr = formatIdr;
exports.creditNoteTypeFor = creditNoteTypeFor;
exports.computeLineAmounts = computeLineAmounts;
exports.isControlRole = isControlRole;
const client_1 = require("@prisma/client");
const tax_amounts_1 = require("../../core/taxes/tax-amounts");
var tax_amounts_2 = require("../../core/taxes/tax-amounts");
Object.defineProperty(exports, "lineUntaxed", { enumerable: true, get: function () { return tax_amounts_2.lineUntaxed; } });
Object.defineProperty(exports, "taxedLineAmounts", { enumerable: true, get: function () { return tax_amounts_2.taxedLineAmounts; } });
exports.INVOICING_MODULE_ID = 'invoicing';
exports.MONEY_DECIMALS = 2;
exports.ZERO = new client_1.Prisma.Decimal(0);
function money(value) {
    return new client_1.Prisma.Decimal(value).toDecimalPlaces(exports.MONEY_DECIMALS, client_1.Prisma.Decimal.ROUND_HALF_UP);
}
function sum(values) {
    return values.reduce((acc, v) => acc.add(v), exports.ZERO);
}
function formatIdr(value) {
    return `Rp ${Number(value).toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}
exports.DEFAULT_ACCOUNTS = [
    { role: 'CASH', code: '1010', name: 'Kas', type: 'ASSET', reportGroup: 'CURRENT_ASSET', reconcilable: true },
    { role: 'BANK', code: '1020', name: 'Bank', type: 'ASSET', reportGroup: 'CURRENT_ASSET', reconcilable: true },
    { role: 'RECEIVABLE', code: '1100', name: 'Piutang Usaha', type: 'ASSET', reportGroup: 'CURRENT_ASSET', reconcilable: false },
    { role: 'INVENTORY_ASSET', code: '1200', name: 'Persediaan Barang Dagang', type: 'ASSET', reportGroup: 'CURRENT_ASSET', reconcilable: false },
    { role: 'STOCK_PURCHASE_CLEARING', code: '1300', name: 'Pembelian Persediaan (Belum Dinilai)', type: 'ASSET', reportGroup: 'CURRENT_ASSET', reconcilable: false },
    { role: 'WIP', code: '1250', name: 'Barang Dalam Proses (WIP)', type: 'ASSET', reportGroup: 'CURRENT_ASSET', reconcilable: false },
    { role: 'LANDED_COST_CLEARING', code: '1310', name: 'Akrual Biaya Masuk (Clearing)', type: 'ASSET', reportGroup: 'CURRENT_ASSET', reconcilable: false },
    { role: 'VAT_INPUT', code: '1410', name: 'PPN Masukan', type: 'ASSET', reportGroup: 'CURRENT_ASSET', reconcilable: false },
    { role: 'PREPAID_TAX_23', code: '1420', name: 'PPh 23 Dibayar di Muka', type: 'ASSET', reportGroup: 'CURRENT_ASSET', reconcilable: false },
    { role: 'PREPAID_TAX_4_2', code: '1430', name: 'PPh Final 4(2) Dipotong Pihak Lain', type: 'ASSET', reportGroup: 'CURRENT_ASSET', reconcilable: false },
    { role: 'PREPAID_TAX_22', code: '1440', name: 'PPh 22 Dibayar di Muka', type: 'ASSET', reportGroup: 'CURRENT_ASSET', reconcilable: false },
    { role: 'PAYABLE', code: '2100', name: 'Utang Usaha', type: 'LIABILITY', reportGroup: 'CURRENT_LIABILITY', reconcilable: false },
    { role: 'CUSTOMER_DOWN_PAYMENT', code: '2200', name: 'Uang Muka Pelanggan', type: 'LIABILITY', reportGroup: 'CURRENT_LIABILITY', reconcilable: false },
    { role: 'VAT_OUTPUT', code: '2310', name: 'PPN Keluaran', type: 'LIABILITY', reportGroup: 'CURRENT_LIABILITY', reconcilable: false },
    { role: 'WITHHOLDING_PAYABLE_23', code: '2320', name: 'Utang PPh Pasal 23', type: 'LIABILITY', reportGroup: 'CURRENT_LIABILITY', reconcilable: false },
    { role: 'WITHHOLDING_PAYABLE_4_2', code: '2330', name: 'Utang PPh Final Pasal 4(2)', type: 'LIABILITY', reportGroup: 'CURRENT_LIABILITY', reconcilable: false },
    { role: 'WITHHOLDING_PAYABLE_21', code: '2340', name: 'Utang PPh Pasal 21', type: 'LIABILITY', reportGroup: 'CURRENT_LIABILITY', reconcilable: false },
    { role: 'WITHHOLDING_PAYABLE_22', code: '2350', name: 'Utang PPh Pasal 22', type: 'LIABILITY', reportGroup: 'CURRENT_LIABILITY', reconcilable: false },
    { role: 'SALES_REVENUE', code: '4100', name: 'Pendapatan Penjualan', type: 'INCOME', reportGroup: 'OPERATING_REVENUE', reconcilable: false },
    { role: 'CASH_ROUNDING', code: '4910', name: 'Selisih Pembulatan Kas', type: 'INCOME', reportGroup: 'OTHER_INCOME', reconcilable: false },
    { role: 'COGS', code: '5000', name: 'Harga Pokok Penjualan (HPP)', type: 'EXPENSE', reportGroup: 'COST_OF_SALES', reconcilable: false },
    { role: 'PURCHASE_EXPENSE', code: '5100', name: 'Beban Pembelian', type: 'EXPENSE', reportGroup: 'COST_OF_SALES', reconcilable: false },
    { role: 'PURCHASE_PRICE_DIFFERENCE', code: '5110', name: 'Selisih Harga Pembelian (Standard Cost)', type: 'EXPENSE', reportGroup: 'COST_OF_SALES', reconcilable: false },
    { role: 'PRODUCTION_ABSORBED', code: '5400', name: 'Biaya Produksi Dibebankan', type: 'EXPENSE', reportGroup: 'COST_OF_SALES', reconcilable: false },
    { role: 'INVENTORY_ADJUSTMENT', code: '5300', name: 'Selisih & Penyesuaian Persediaan', type: 'EXPENSE', reportGroup: 'COST_OF_SALES', reconcilable: false },
    { role: 'INVENTORY_REVALUATION', code: '5310', name: 'Selisih Revaluasi Persediaan', type: 'EXPENSE', reportGroup: 'COST_OF_SALES', reconcilable: false },
];
exports.CONTROL_ACCOUNT_ROLES = ['RECEIVABLE', 'PAYABLE', 'CUSTOMER_DOWN_PAYMENT'];
exports.DEFAULT_JOURNALS = [
    { code: 'INV', name: 'Penjualan', type: 'SALES' },
    { code: 'BILL', name: 'Pembelian', type: 'PURCHASE' },
    { code: 'CSH', name: 'Kas', type: 'CASH', accountRole: 'CASH' },
    { code: 'BNK', name: 'Bank', type: 'BANK', accountRole: 'BANK' },
    { code: 'STK', name: 'Persediaan (Stok)', type: 'GENERAL' },
    { code: 'MISC', name: 'Umum', type: 'GENERAL' },
];
exports.DOCUMENT_TYPES = {
    CUSTOMER_INVOICE: { side: 'CUSTOMER', isCreditNote: false, settlementDirection: 'INBOUND', journalCode: 'INV', sequenceType: 'CUSTOMER_INVOICE', prefix: 'INV', label: 'Faktur pelanggan' },
    CUSTOMER_CREDIT_NOTE: { side: 'CUSTOMER', isCreditNote: true, settlementDirection: 'OUTBOUND', journalCode: 'INV', sequenceType: 'CUSTOMER_CREDIT_NOTE', prefix: 'RINV', label: 'Nota kredit pelanggan' },
    VENDOR_BILL: { side: 'VENDOR', isCreditNote: false, settlementDirection: 'OUTBOUND', journalCode: 'BILL', sequenceType: 'VENDOR_BILL', prefix: 'BILL', label: 'Tagihan vendor' },
    VENDOR_CREDIT_NOTE: { side: 'VENDOR', isCreditNote: true, settlementDirection: 'INBOUND', journalCode: 'BILL', sequenceType: 'VENDOR_CREDIT_NOTE', prefix: 'RBILL', label: 'Nota kredit vendor' },
};
function creditNoteTypeFor(type) {
    if (type === 'CUSTOMER_INVOICE')
        return 'CUSTOMER_CREDIT_NOTE';
    if (type === 'VENDOR_BILL')
        return 'VENDOR_CREDIT_NOTE';
    throw new Error('Credit notes can only be issued for invoices and bills');
}
function computeLineAmounts(quantity, unitPrice, discountPercent) {
    const { subtotal, discountAmount, totalAmount } = (0, tax_amounts_1.taxedLineAmounts)(quantity, unitPrice, discountPercent);
    return { subtotal, discountAmount, totalAmount };
}
function isControlRole(role) {
    return exports.CONTROL_ACCOUNT_ROLES.includes(role ?? '');
}
//# sourceMappingURL=invoicing.constants.js.map