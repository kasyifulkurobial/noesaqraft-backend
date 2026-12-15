"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.canAccessDocumentType = canAccessDocumentType;
exports.assertDocumentAccess = assertDocumentAccess;
exports.accessibleDocumentTypes = accessibleDocumentTypes;
const common_1 = require("@nestjs/common");
const READ_PERMISSION_BY_DOCUMENT_TYPE = {
    CRM_RECORD: 'crm.read',
    SALES_ORDER: 'sales.read',
    PURCHASE_ORDER: 'purchase.read',
    INVOICE: 'invoicing.read',
    VENDOR_BILL: 'invoicing.read',
    CONTACT: 'contacts.read',
    FOLLOW_UP: 'accounting.read',
    POS_RECEIPT: 'pos.read',
    PAYMENT_RECEIPT: 'invoicing.payments.read',
};
function canAccessDocumentType(actor, documentType) {
    if (!actor.permissions || actor.isSystemAdmin)
        return true;
    const needed = READ_PERMISSION_BY_DOCUMENT_TYPE[documentType];
    return needed ? actor.permissions.includes(needed) : false;
}
function assertDocumentAccess(actor, documentType) {
    if (!canAccessDocumentType(actor, documentType)) {
        throw new common_1.ForbiddenException(`You do not have access to the notes and activities of ${documentType} documents`);
    }
}
function accessibleDocumentTypes(actor) {
    if (!actor.permissions || actor.isSystemAdmin)
        return null;
    return Object.keys(READ_PERMISSION_BY_DOCUMENT_TYPE).filter((t) => canAccessDocumentType(actor, t));
}
//# sourceMappingURL=collaboration-access.js.map