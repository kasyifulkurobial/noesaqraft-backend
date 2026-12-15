"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.lockStockOfProducts = lockStockOfProducts;
async function lockStockOfProducts(tx, companyId, productIds) {
    const keys = Array.from(new Set(productIds)).sort();
    for (const productId of keys) {
        await tx.$queryRaw `SELECT pg_advisory_xact_lock(hashtextextended(${`stock:${companyId}:${productId}`}, 0))::text AS locked`;
    }
}
//# sourceMappingURL=stock-lock.js.map