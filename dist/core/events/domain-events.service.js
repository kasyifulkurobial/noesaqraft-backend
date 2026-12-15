"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var DomainEventsService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.DomainEventsService = void 0;
const common_1 = require("@nestjs/common");
let DomainEventsService = DomainEventsService_1 = class DomainEventsService {
    logger = new common_1.Logger(DomainEventsService_1.name);
    handlers = new Map();
    on(event, handler) {
        const list = this.handlers.get(event) || [];
        list.push(handler);
        this.handlers.set(event, list);
    }
    async emit(event, payload) {
        for (const handler of this.handlers.get(event) || []) {
            try {
                await handler(payload);
            }
            catch (err) {
                this.logger.error(`Subscriber for "${event}" failed: ${err?.message}`, err?.stack);
            }
        }
    }
};
exports.DomainEventsService = DomainEventsService;
exports.DomainEventsService = DomainEventsService = DomainEventsService_1 = __decorate([
    (0, common_1.Injectable)()
], DomainEventsService);
//# sourceMappingURL=domain-events.service.js.map