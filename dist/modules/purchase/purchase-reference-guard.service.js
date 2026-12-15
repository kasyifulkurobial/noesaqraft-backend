"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PurchaseReferenceGuardService = void 0;
const common_1 = require("@nestjs/common");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
let PurchaseReferenceGuardService = class PurchaseReferenceGuardService {
    hooks;
    constructor(hooks) {
        this.hooks = hooks;
    }
    onModuleInit() {
        this.hooks.register('uom.before-factor-change', async (tx, ctx) => {
            const [lines, prices] = await Promise.all([
                tx.purchaseOrderLine.count({ where: { tenantId: ctx.tenantId, uomId: ctx.uomId } }),
                tx.vendorProductPrice.count({ where: { tenantId: ctx.tenantId, uomId: ctx.uomId } }),
            ]);
            if (lines + prices > 0) {
                throw new common_1.BadRequestException('This unit is used on purchase orders or vendor prices. Its conversion factor cannot be changed.');
            }
        });
        this.hooks.register('product.before-delete', async (tx, ctx) => {
            const [lines, prices] = await Promise.all([
                tx.purchaseOrderLine.count({ where: { tenantId: ctx.tenantId, productId: ctx.productId } }),
                tx.vendorProductPrice.count({ where: { tenantId: ctx.tenantId, companyId: ctx.companyId, productId: ctx.productId } }),
            ]);
            if (lines + prices > 0) {
                throw new common_1.BadRequestException('This product is used on purchase orders or vendor pricelists and cannot be deleted. Archive it instead.');
            }
        });
    }
};
exports.PurchaseReferenceGuardService = PurchaseReferenceGuardService;
exports.PurchaseReferenceGuardService = PurchaseReferenceGuardService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [posting_hooks_service_1.PostingHooksService])
], PurchaseReferenceGuardService);
//# sourceMappingURL=purchase-reference-guard.service.js.map