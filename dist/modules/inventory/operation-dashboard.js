"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SCHEDULE_BUCKET_KEYS = void 0;
exports.startOfDay = startOfDay;
exports.scheduleBucketRange = scheduleBucketRange;
exports.scheduleBucketOf = scheduleBucketOf;
exports.buildOperationCards = buildOperationCards;
const date_range_1 = require("../../common/date-range");
const DAY_MS = 24 * 60 * 60 * 1000;
const BUCKETS = [
    { bucket: 'before', label: 'Before', kind: 'past' },
    { bucket: 'yesterday', label: 'Yesterday', kind: 'past' },
    { bucket: 'today', label: 'Today', kind: 'present' },
    { bucket: 'day_1', label: 'Tomorrow', kind: 'future' },
    { bucket: 'day_2', label: 'Day after tomorrow', kind: 'future' },
    { bucket: 'after', label: 'After', kind: 'future' },
];
exports.SCHEDULE_BUCKET_KEYS = BUCKETS.map((b) => b.bucket);
function startOfDay(now = new Date()) {
    return (0, date_range_1.startOfLocalDay)(now);
}
function scheduleBucketRange(bucket, startToday) {
    const at = (days) => new Date(startToday.getTime() + days * DAY_MS);
    switch (bucket) {
        case 'before':
            return { lt: at(-1) };
        case 'yesterday':
            return { gte: at(-1), lt: at(0) };
        case 'today':
            return { gte: at(0), lt: at(1) };
        case 'day_1':
            return { gte: at(1), lt: at(2) };
        case 'day_2':
            return { gte: at(2), lt: at(3) };
        case 'after':
            return { gte: at(3) };
    }
}
function scheduleBucketOf(date, startToday) {
    const diffDays = Math.floor((date.getTime() - startToday.getTime()) / DAY_MS);
    if (diffDays < -1)
        return 'before';
    if (diffDays === -1)
        return 'yesterday';
    if (diffDays === 0)
        return 'today';
    if (diffDays === 1)
        return 'day_1';
    if (diffDays === 2)
        return 'day_2';
    return 'after';
}
const WAREHOUSE_CARD_TYPES = [
    { type: 'RECEIPT', title: 'Receipts', suffix: 'IN', actionLabel: 'To Receive' },
    { type: 'DELIVERY', title: 'Delivery Orders', suffix: 'OUT', actionLabel: 'To Deliver' },
    { type: 'INTERNAL_TRANSFER', title: 'Internal Transfers', suffix: 'INT', actionLabel: 'To Process' },
];
function cardDefinitions(warehouses, configs) {
    if (configs && configs.length > 0) {
        return configs
            .filter((c) => c.showOnDashboard)
            .sort((a, b) => a.sequence - b.sequence)
            .map((c) => {
            const wh = warehouses.find((w) => w.id === c.warehouseId);
            const whName = c.warehouseName || wh?.name || (c.warehouseId ? 'Warehouse' : 'All Warehouses');
            const whCode = c.warehouseCode || wh?.code || (c.warehouseId ? 'WH' : 'INV');
            const actionLabel = c.type === 'RECEIPT' ? 'To Receive' : c.type === 'DELIVERY' ? 'To Deliver' : 'To Process';
            return {
                id: c.id,
                operationTypeId: c.id,
                warehouseId: c.warehouseId,
                warehouseName: whName,
                warehouseCode: whCode,
                type: c.type,
                title: c.name,
                code: c.sequencePrefix,
                actionLabel,
            };
        });
    }
    const scoped = warehouses.length > 0 ? warehouses : [{ id: null, name: 'Default Warehouse', code: 'WH' }];
    const defs = scoped.flatMap((wh) => WAREHOUSE_CARD_TYPES.map((t) => ({
        id: `${wh.id ?? 'wh'}:${t.type}`,
        operationTypeId: null,
        warehouseId: wh.id,
        warehouseName: wh.name,
        warehouseCode: wh.code,
        type: t.type,
        title: t.title,
        code: `${wh.code}/${t.suffix}`,
        actionLabel: t.actionLabel,
    })));
    defs.push({
        id: 'all:ADJUSTMENT',
        operationTypeId: null,
        warehouseId: null,
        warehouseName: 'All Warehouses',
        warehouseCode: 'INV',
        type: 'ADJUSTMENT',
        title: 'Inventory Adjustments',
        code: 'INV/ADJ',
        actionLabel: 'To Process',
    });
    return defs;
}
function buildOperationCards(warehouses, openOperations, configs, now = new Date()) {
    const startToday = startOfDay(now);
    const fallbackWarehouseId = warehouses[0]?.id ?? null;
    const defs = cardDefinitions(warehouses, configs);
    const firstCardByBucket = new Map();
    for (const def of defs) {
        const key = def.type === 'ADJUSTMENT' ? 'ADJUSTMENT' : `${def.type}|${def.warehouseId ?? ''}`;
        if (!firstCardByBucket.has(key))
            firstCardByBucket.set(key, def.id);
    }
    return defs.map((def) => {
        const bucketKey = def.type === 'ADJUSTMENT' ? 'ADJUSTMENT' : `${def.type}|${def.warehouseId ?? ''}`;
        const isPrimaryForBucket = firstCardByBucket.get(bucketKey) === def.id;
        const ops = openOperations.filter((op) => {
            if (op.operationTypeId && def.operationTypeId) {
                return op.operationTypeId === def.operationTypeId;
            }
            if (!isPrimaryForBucket)
                return false;
            return op.type === def.type && (def.type === 'ADJUSTMENT' || (op.warehouseId ?? fallbackWarehouseId) === def.warehouseId);
        });
        const bucketCounts = new Map(exports.SCHEDULE_BUCKET_KEYS.map((b) => [b, 0]));
        for (const op of ops) {
            const bucket = scheduleBucketOf(op.scheduledDate, startToday);
            bucketCounts.set(bucket, (bucketCounts.get(bucket) ?? 0) + 1);
        }
        return {
            ...def,
            toProcessCount: ops.length,
            readyCount: ops.filter((op) => op.status === 'READY').length,
            waitingCount: ops.filter((op) => op.status === 'DRAFT').length,
            lateCount: ops.filter((op) => op.scheduledDate < startToday).length,
            backordersCount: ops.filter((op) => op.backorderOfId !== null).length,
            graph: BUCKETS.map((b) => ({ ...b, count: bucketCounts.get(b.bucket) ?? 0 })),
        };
    });
}
//# sourceMappingURL=operation-dashboard.js.map