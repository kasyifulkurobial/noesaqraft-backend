"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveOrderBy = resolveOrderBy;
const common_1 = require("@nestjs/common");
function resolveOrderBy(sortBy, sortOrder, allowed, fallbackKey) {
    const key = sortBy || fallbackKey;
    const column = Object.prototype.hasOwnProperty.call(allowed, key) ? allowed[key] : undefined;
    if (!column)
        throw new common_1.BadRequestException(`Cannot sort by "${key}". Sort by one of: ${Object.keys(allowed).join(', ')}`);
    return { [column]: sortOrder === 'asc' ? 'asc' : 'desc' };
}
//# sourceMappingURL=sorting.js.map