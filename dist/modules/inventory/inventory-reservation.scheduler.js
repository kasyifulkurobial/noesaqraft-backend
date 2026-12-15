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
var InventoryReservationScheduler_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.InventoryReservationScheduler = void 0;
const common_1 = require("@nestjs/common");
const stock_operations_service_1 = require("./stock-operations.service");
let InventoryReservationScheduler = InventoryReservationScheduler_1 = class InventoryReservationScheduler {
    operations;
    logger = new common_1.Logger(InventoryReservationScheduler_1.name);
    timer;
    running = false;
    constructor(operations) {
        this.operations = operations;
    }
    onModuleInit() {
        const minutes = Number(process.env.INVENTORY_RESERVATION_INTERVAL_MINUTES ?? 60);
        if (!(minutes > 0))
            return;
        this.timer = setInterval(() => void this.runOnce(), Math.max(1_000, minutes * 60_000));
        this.timer.unref();
    }
    onModuleDestroy() {
        if (this.timer)
            clearInterval(this.timer);
    }
    async runOnce() {
        if (this.running)
            return 0;
        this.running = true;
        try {
            const reserved = await this.operations.reserveDueOperations();
            if (reserved > 0)
                this.logger.log(`Scheduled reservation: ${reserved} operation(s) reserved`);
            return reserved;
        }
        catch (err) {
            this.logger.warn(`Scheduled reservation failed: ${err instanceof Error ? err.message : String(err)}`);
            return 0;
        }
        finally {
            this.running = false;
        }
    }
};
exports.InventoryReservationScheduler = InventoryReservationScheduler;
exports.InventoryReservationScheduler = InventoryReservationScheduler = InventoryReservationScheduler_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [stock_operations_service_1.StockOperationsService])
], InventoryReservationScheduler);
//# sourceMappingURL=inventory-reservation.scheduler.js.map