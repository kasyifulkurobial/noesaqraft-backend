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
var RestaurantIntegrationListener_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.RestaurantIntegrationListener = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const domain_events_service_1 = require("../../core/events/domain-events.service");
const restaurant_service_1 = require("./restaurant.service");
let RestaurantIntegrationListener = RestaurantIntegrationListener_1 = class RestaurantIntegrationListener {
    prisma;
    events;
    restaurant;
    logger = new common_1.Logger(RestaurantIntegrationListener_1.name);
    constructor(prisma, events, restaurant) {
        this.prisma = prisma;
        this.events = events;
        this.restaurant = restaurant;
    }
    onModuleInit() {
        this.events.on('pos.order.completed', (e) => this.settle(e));
        this.events.on('pos.order.cancelled', (e) => this.settle(e));
    }
    async settle(e) {
        const order = await this.prisma.restaurantOrder.findFirst({
            where: { posOrderId: e.orderId, tenantId: e.tenantId, companyId: e.companyId, status: 'OPEN' },
            select: { id: true },
        });
        if (!order)
            return;
        const actor = { tenantId: e.tenantId, companyId: e.companyId, userId: e.userId, can: () => true };
        await this.restaurant.settle(actor, order.id);
        this.logger.log(`Restaurant order ${order.id} settled after POS order ${e.orderId}`);
    }
};
exports.RestaurantIntegrationListener = RestaurantIntegrationListener;
exports.RestaurantIntegrationListener = RestaurantIntegrationListener = RestaurantIntegrationListener_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        domain_events_service_1.DomainEventsService,
        restaurant_service_1.RestaurantService])
], RestaurantIntegrationListener);
//# sourceMappingURL=restaurant-integration.listener.js.map