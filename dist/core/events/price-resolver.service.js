"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PriceResolverService = void 0;
const common_1 = require("@nestjs/common");
let PriceResolverService = class PriceResolverService {
    resolver = null;
    register(resolver) {
        this.resolver = resolver;
    }
    async resolve(db, q) {
        if (!this.resolver || q.productIds.length === 0)
            return new Map();
        return this.resolver(db, q);
    }
};
exports.PriceResolverService = PriceResolverService;
exports.PriceResolverService = PriceResolverService = __decorate([
    (0, common_1.Injectable)()
], PriceResolverService);
//# sourceMappingURL=price-resolver.service.js.map