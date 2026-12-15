"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BUNDLED_MANIFESTS = exports.manufacturingManifest = exports.analyticsManifest = exports.serviceProjectsManifest = exports.garmentManifest = exports.restaurantManifest = exports.retailManifest = exports.posManifest = exports.accountingManifest = exports.invoicingManifest = exports.inventoryManifest = exports.purchaseManifest = exports.salesManifest = exports.crmManifest = exports.productsManifest = exports.contactsManifest = void 0;
const contacts_manifest_1 = require("./contacts.manifest");
Object.defineProperty(exports, "contactsManifest", { enumerable: true, get: function () { return contacts_manifest_1.contactsManifest; } });
const products_manifest_1 = require("./products.manifest");
Object.defineProperty(exports, "productsManifest", { enumerable: true, get: function () { return products_manifest_1.productsManifest; } });
const crm_manifest_1 = require("./crm.manifest");
Object.defineProperty(exports, "crmManifest", { enumerable: true, get: function () { return crm_manifest_1.crmManifest; } });
const sales_manifest_1 = require("./sales.manifest");
Object.defineProperty(exports, "salesManifest", { enumerable: true, get: function () { return sales_manifest_1.salesManifest; } });
const purchase_manifest_1 = require("./purchase.manifest");
Object.defineProperty(exports, "purchaseManifest", { enumerable: true, get: function () { return purchase_manifest_1.purchaseManifest; } });
const inventory_manifest_1 = require("./inventory.manifest");
Object.defineProperty(exports, "inventoryManifest", { enumerable: true, get: function () { return inventory_manifest_1.inventoryManifest; } });
const invoicing_manifest_1 = require("./invoicing.manifest");
Object.defineProperty(exports, "invoicingManifest", { enumerable: true, get: function () { return invoicing_manifest_1.invoicingManifest; } });
const accounting_manifest_1 = require("./accounting.manifest");
Object.defineProperty(exports, "accountingManifest", { enumerable: true, get: function () { return accounting_manifest_1.accountingManifest; } });
const pos_manifest_1 = require("./pos.manifest");
Object.defineProperty(exports, "posManifest", { enumerable: true, get: function () { return pos_manifest_1.posManifest; } });
const umkm_manifests_1 = require("./umkm.manifests");
Object.defineProperty(exports, "garmentManifest", { enumerable: true, get: function () { return umkm_manifests_1.garmentManifest; } });
Object.defineProperty(exports, "restaurantManifest", { enumerable: true, get: function () { return umkm_manifests_1.restaurantManifest; } });
Object.defineProperty(exports, "retailManifest", { enumerable: true, get: function () { return umkm_manifests_1.retailManifest; } });
Object.defineProperty(exports, "serviceProjectsManifest", { enumerable: true, get: function () { return umkm_manifests_1.serviceProjectsManifest; } });
const analytics_manifest_1 = require("./analytics.manifest");
Object.defineProperty(exports, "analyticsManifest", { enumerable: true, get: function () { return analytics_manifest_1.analyticsManifest; } });
const manufacturing_manifest_1 = require("./manufacturing.manifest");
Object.defineProperty(exports, "manufacturingManifest", { enumerable: true, get: function () { return manufacturing_manifest_1.manufacturingManifest; } });
exports.BUNDLED_MANIFESTS = [
    contacts_manifest_1.contactsManifest,
    products_manifest_1.productsManifest,
    crm_manifest_1.crmManifest,
    sales_manifest_1.salesManifest,
    purchase_manifest_1.purchaseManifest,
    inventory_manifest_1.inventoryManifest,
    invoicing_manifest_1.invoicingManifest,
    accounting_manifest_1.accountingManifest,
    pos_manifest_1.posManifest,
    umkm_manifests_1.retailManifest,
    umkm_manifests_1.restaurantManifest,
    umkm_manifests_1.garmentManifest,
    umkm_manifests_1.serviceProjectsManifest,
    analytics_manifest_1.analyticsManifest,
    manufacturing_manifest_1.manufacturingManifest,
];
//# sourceMappingURL=index.js.map