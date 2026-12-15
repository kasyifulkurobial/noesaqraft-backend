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
exports.InventoryReferenceGuardService = void 0;
const common_1 = require("@nestjs/common");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
let InventoryReferenceGuardService = class InventoryReferenceGuardService {
    hooks;
    constructor(hooks) {
        this.hooks = hooks;
    }
    onModuleInit() {
        this.hooks.register('product.before-structure-change', async (tx, ctx) => {
            const [moves, openLines] = await Promise.all([
                tx.stockMovement.count({ where: { companyId: ctx.companyId, productId: ctx.productId } }),
                tx.stockOperationLine.count({ where: { companyId: ctx.companyId, productId: ctx.productId, operation: { status: { in: ['DRAFT', 'READY'] } } } }),
            ]);
            if (moves + openLines > 0) {
                throw new common_1.BadRequestException(`This product already has stock moves or open stock documents, so its ${ctx.changes.join(' and ')} cannot be changed. Archive it and create a new product instead.`);
            }
        });
        this.hooks.register('uom.before-factor-change', async (tx, ctx) => {
            const [moves, lines, scraps] = await Promise.all([
                tx.stockMovement.count({ where: { tenantId: ctx.tenantId, uomId: ctx.uomId } }),
                tx.stockOperationLine.count({ where: { tenantId: ctx.tenantId, uomId: ctx.uomId } }),
                tx.scrapOrder.count({ where: { tenantId: ctx.tenantId, uomId: ctx.uomId } }),
            ]);
            if (moves + lines + scraps > 0) {
                throw new common_1.BadRequestException('This unit is used in stock documents. Its conversion factor cannot be changed, to keep them consistent.');
            }
        });
        this.hooks.register('product.before-delete', async (tx, ctx) => {
            const [moves, opLines, scraps, lots, rules] = await Promise.all([
                tx.stockMovement.count({ where: { companyId: ctx.companyId, productId: ctx.productId } }),
                tx.stockOperationLine.count({ where: { companyId: ctx.companyId, productId: ctx.productId } }),
                tx.scrapOrder.count({ where: { companyId: ctx.companyId, productId: ctx.productId } }),
                tx.lotSerial.count({ where: { companyId: ctx.companyId, productId: ctx.productId } }),
                tx.reorderingRule.count({ where: { companyId: ctx.companyId, productId: ctx.productId } }),
            ]);
            if (moves + opLines + scraps + lots + rules > 0) {
                throw new common_1.BadRequestException('This product is referenced by inventory records (stock moves, transfers, lots, scraps, or reordering rules) and cannot be deleted. Archive it instead.');
            }
        });
        this.hooks.register('product.before-archive', async (tx, ctx) => {
            await tx.reorderingRule.updateMany({
                where: { tenantId: ctx.tenantId, companyId: ctx.companyId, productId: ctx.productId, isActive: true },
                data: { isActive: false },
            });
        });
    }
};
exports.InventoryReferenceGuardService = InventoryReferenceGuardService;
exports.InventoryReferenceGuardService = InventoryReferenceGuardService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [posting_hooks_service_1.PostingHooksService])
], InventoryReferenceGuardService);
//# sourceMappingURL=inventory-reference-guard.service.js.map