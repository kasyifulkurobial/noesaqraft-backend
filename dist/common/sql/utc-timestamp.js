"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.utcTimestamp = utcTimestamp;
const client_1 = require("@prisma/client");
function utcTimestamp(d) {
    return client_1.Prisma.sql `${d.toISOString().replace('Z', '')}::timestamp`;
}
//# sourceMappingURL=utc-timestamp.js.map