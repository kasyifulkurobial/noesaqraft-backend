"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pickAddress = pickAddress;
exports.addressLine = addressLine;
function pickAddress(rows, kind) {
    return rows.find((a) => a.type === kind && (kind !== 'CONTACT' || a.isPrimary)) ?? rows.find((a) => a.isPrimary) ?? rows[0] ?? null;
}
function addressLine(a) {
    if (!a)
        return null;
    const text = [a.street, a.street2, a.city, [a.province, a.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    return text || null;
}
//# sourceMappingURL=contact-address.js.map