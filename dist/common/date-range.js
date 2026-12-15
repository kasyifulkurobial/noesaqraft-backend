"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.startOfLocalDay = startOfLocalDay;
exports.endOfLocalDay = endOfLocalDay;
exports.jakartaDay = jakartaDay;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const OFFSET = '+07:00';
function startOfLocalDay(value) {
    if (value instanceof Date)
        return new Date(localKey(value) + `T00:00:00.000${OFFSET}`);
    return DAY.test(value) ? new Date(`${value}T00:00:00.000${OFFSET}`) : new Date(value);
}
function endOfLocalDay(value) {
    if (value instanceof Date)
        return new Date(localKey(value) + `T23:59:59.999${OFFSET}`);
    return DAY.test(value) ? new Date(`${value}T23:59:59.999${OFFSET}`) : new Date(value);
}
function localKey(d) {
    return new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}
function jakartaDay(value = new Date()) {
    return new Date(`${localKey(value)}T00:00:00.000Z`);
}
//# sourceMappingURL=date-range.js.map