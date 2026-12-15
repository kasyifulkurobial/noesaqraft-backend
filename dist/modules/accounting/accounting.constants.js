"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.utcTimestamp = exports.DEBIT_NATURE = exports.STARTER_CHART = exports.GROUP_LABELS = exports.DEFAULT_GROUP = exports.REPORT_GROUPS = exports.ACCOUNTING_MODULE_ID = void 0;
exports.ACCOUNTING_MODULE_ID = 'accounting';
exports.REPORT_GROUPS = {
    ASSET: ['CURRENT_ASSET', 'FIXED_ASSET', 'OTHER_ASSET'],
    LIABILITY: ['CURRENT_LIABILITY', 'LONG_TERM_LIABILITY'],
    EQUITY: ['EQUITY', 'RETAINED_EARNINGS'],
    INCOME: ['OPERATING_REVENUE', 'OTHER_INCOME'],
    EXPENSE: ['COST_OF_SALES', 'OPERATING_EXPENSE', 'OTHER_EXPENSE'],
};
exports.DEFAULT_GROUP = {
    ASSET: 'CURRENT_ASSET',
    LIABILITY: 'CURRENT_LIABILITY',
    EQUITY: 'EQUITY',
    INCOME: 'OPERATING_REVENUE',
    EXPENSE: 'OPERATING_EXPENSE',
};
exports.GROUP_LABELS = {
    CURRENT_ASSET: 'Current assets',
    FIXED_ASSET: 'Fixed assets',
    OTHER_ASSET: 'Other assets',
    CURRENT_LIABILITY: 'Current liabilities',
    LONG_TERM_LIABILITY: 'Long-term liabilities',
    EQUITY: 'Equity',
    RETAINED_EARNINGS: 'Retained earnings',
    OPERATING_REVENUE: 'Operating revenue',
    OTHER_INCOME: 'Other income',
    COST_OF_SALES: 'Cost of sales / purchases',
    OPERATING_EXPENSE: 'Operating expenses',
    OTHER_EXPENSE: 'Other expenses',
};
exports.STARTER_CHART = [
    { code: '1200', name: 'Persediaan Barang Dagang', type: 'ASSET', group: 'CURRENT_ASSET' },
    { code: '1400', name: 'Biaya Dibayar di Muka', type: 'ASSET', group: 'CURRENT_ASSET' },
    { code: '1500', name: 'Aset Tetap - Peralatan', type: 'ASSET', group: 'FIXED_ASSET' },
    { code: '1590', name: 'Akumulasi Penyusutan Peralatan', type: 'ASSET', group: 'FIXED_ASSET' },
    { code: '2300', name: 'Utang Lain-lain', type: 'LIABILITY', group: 'CURRENT_LIABILITY' },
    { code: '2400', name: 'Utang Gaji', type: 'LIABILITY', group: 'CURRENT_LIABILITY' },
    { code: '2600', name: 'Utang Bank Jangka Panjang', type: 'LIABILITY', group: 'LONG_TERM_LIABILITY' },
    { code: '3100', name: 'Modal Disetor', type: 'EQUITY', group: 'EQUITY' },
    { code: '3200', name: 'Saldo Laba', type: 'EQUITY', group: 'RETAINED_EARNINGS' },
    { code: '3900', name: 'Ekuitas Saldo Awal', type: 'EQUITY', group: 'EQUITY' },
    { code: '4900', name: 'Pendapatan Lain-lain', type: 'INCOME', group: 'OTHER_INCOME' },
    { code: '6100', name: 'Beban Gaji', type: 'EXPENSE', group: 'OPERATING_EXPENSE' },
    { code: '6200', name: 'Beban Sewa', type: 'EXPENSE', group: 'OPERATING_EXPENSE' },
    { code: '6300', name: 'Beban Listrik, Air & Internet', type: 'EXPENSE', group: 'OPERATING_EXPENSE' },
    { code: '6400', name: 'Beban Penyusutan', type: 'EXPENSE', group: 'OPERATING_EXPENSE' },
    { code: '6800', name: 'Beban Administrasi Bank', type: 'EXPENSE', group: 'OTHER_EXPENSE' },
    { code: '6900', name: 'Beban Lain-lain', type: 'EXPENSE', group: 'OTHER_EXPENSE' },
];
exports.DEBIT_NATURE = ['ASSET', 'EXPENSE'];
var utc_timestamp_1 = require("../../common/sql/utc-timestamp");
Object.defineProperty(exports, "utcTimestamp", { enumerable: true, get: function () { return utc_timestamp_1.utcTimestamp; } });
//# sourceMappingURL=accounting.constants.js.map