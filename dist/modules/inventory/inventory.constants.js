"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ZERO = exports.OPERATION_PERMISSIONS = exports.OPERATION_SEQUENCE = exports.VIRTUAL_LOCATIONS = exports.BASE_QUANTITY_DECIMALS = exports.QUANTITY_DECIMALS = exports.OWNED_LOCATION_TYPES = exports.INVENTORY_MODULE_ID = void 0;
exports.lotDatesFor = lotDatesFor;
exports.roundToPrecision = roundToPrecision;
exports.toBaseQuantity = toBaseQuantity;
exports.fromBaseQuantity = fromBaseQuantity;
exports.formatQuantity = formatQuantity;
const client_1 = require("@prisma/client");
exports.INVENTORY_MODULE_ID = 'inventory';
exports.OWNED_LOCATION_TYPES = ['INTERNAL', 'TRANSIT'];
exports.QUANTITY_DECIMALS = 4;
exports.BASE_QUANTITY_DECIMALS = 6;
exports.VIRTUAL_LOCATIONS = [
    { code: 'VIRTUAL/SUPPLIER', name: 'Pemasok (Virtual)', type: 'SUPPLIER' },
    { code: 'VIRTUAL/CUSTOMER', name: 'Pelanggan (Virtual)', type: 'CUSTOMER' },
    { code: 'VIRTUAL/ADJUSTMENT', name: 'Penyesuaian Stok (Virtual)', type: 'INVENTORY_ADJUSTMENT' },
    { code: 'VIRTUAL/PRODUCTION', name: 'Produksi (Virtual)', type: 'PRODUCTION' },
    { code: 'VIRTUAL/SCRAP', name: 'Barang Rusak / Scrap (Virtual)', type: 'INVENTORY_ADJUSTMENT' },
];
exports.OPERATION_SEQUENCE = {
    RECEIPT: { sequenceType: 'STOCK_RECEIPT', prefix: 'IN' },
    DELIVERY: { sequenceType: 'STOCK_DELIVERY', prefix: 'OUT' },
    INTERNAL_TRANSFER: { sequenceType: 'STOCK_TRANSFER', prefix: 'INT' },
    ADJUSTMENT: { sequenceType: 'STOCK_ADJUSTMENT', prefix: 'ADJ' },
    PRODUCTION: { sequenceType: 'STOCK_PRODUCTION', prefix: 'PRD' },
};
exports.OPERATION_PERMISSIONS = {
    RECEIPT: { create: 'inventory.receipts.create', validate: 'inventory.receipts.create', cancel: 'inventory.manage' },
    DELIVERY: { create: 'inventory.deliveries.create', validate: 'inventory.deliveries.create', cancel: 'inventory.manage' },
    INTERNAL_TRANSFER: { create: 'inventory.transfers.create', validate: 'inventory.transfers.validate', cancel: 'inventory.manage' },
    ADJUSTMENT: { create: 'inventory.adjustments.manage', validate: 'inventory.adjustments.manage', cancel: 'inventory.manage' },
    PRODUCTION: { create: 'inventory.manage', validate: 'inventory.manage', cancel: 'inventory.manage' },
};
const ZERO = new client_1.Prisma.Decimal(0);
exports.ZERO = ZERO;
function lotDatesFor(product, expirationDate) {
    if (!product.useExpirationDate || !expirationDate)
        return { useDate: null, removalDate: null, alertDate: null };
    const before = (days) => (days ? new Date(expirationDate.getTime() - days * 86_400_000) : null);
    return { useDate: before(product.useTimeDays), removalDate: before(product.removalTimeDays), alertDate: before(product.alertTimeDays) };
}
function roundToPrecision(quantity, precision) {
    if (!precision || !new client_1.Prisma.Decimal(precision).gt(0))
        return quantity;
    const step = new client_1.Prisma.Decimal(precision);
    return quantity.div(step).toDecimalPlaces(0, client_1.Prisma.Decimal.ROUND_HALF_UP).mul(step);
}
function toBaseQuantity(quantity, lineFactor, baseFactor) {
    return quantity
        .mul(lineFactor)
        .div(baseFactor)
        .toDecimalPlaces(exports.BASE_QUANTITY_DECIMALS, client_1.Prisma.Decimal.ROUND_HALF_UP);
}
function fromBaseQuantity(baseQuantity, lineFactor, baseFactor) {
    return baseQuantity
        .mul(baseFactor)
        .div(lineFactor)
        .toDecimalPlaces(exports.QUANTITY_DECIMALS, client_1.Prisma.Decimal.ROUND_HALF_UP);
}
function formatQuantity(value) {
    return value.toDecimalPlaces(exports.QUANTITY_DECIMALS).toString();
}
//# sourceMappingURL=inventory.constants.js.map