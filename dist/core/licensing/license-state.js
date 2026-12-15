"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveTimeline = resolveTimeline;
const core_manifest_1 = require("@nusa-erp/core-manifest");
const DAY = 86_400_000;
function resolveTimeline(payload, now) {
    const validFrom = Date.parse(payload.validFrom);
    const expiresAt = Date.parse(payload.expiresAt);
    const graceEndsAt = expiresAt + payload.gracePeriodDays * DAY;
    const daysRemaining = Math.ceil((expiresAt - now) / DAY);
    let state;
    if (now < validFrom)
        state = 'INVALID';
    else if (now < expiresAt - core_manifest_1.LICENSE_EXPIRY_WARNING_DAYS * DAY)
        state = 'ACTIVE';
    else if (now < expiresAt)
        state = 'EXPIRING';
    else if (now < graceEndsAt)
        state = 'GRACE_PERIOD';
    else
        state = 'EXPIRED';
    return {
        state,
        graceEndsAt,
        daysRemaining,
        graceDaysRemaining: state === 'GRACE_PERIOD' ? Math.ceil((graceEndsAt - now) / DAY) : null,
    };
}
//# sourceMappingURL=license-state.js.map