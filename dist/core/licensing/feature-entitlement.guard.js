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
exports.FeatureEntitlementGuard = FeatureEntitlementGuard;
const common_1 = require("@nestjs/common");
const entitlements_service_1 = require("./entitlements.service");
function FeatureEntitlementGuard(feature) {
    let Guard = class Guard {
        entitlements;
        constructor(entitlements) {
            this.entitlements = entitlements;
        }
        async canActivate() {
            await this.entitlements.assertFeatureEntitlement(feature);
            return true;
        }
    };
    Guard = __decorate([
        (0, common_1.Injectable)(),
        __metadata("design:paramtypes", [entitlements_service_1.EntitlementsService])
    ], Guard);
    Object.defineProperty(Guard, 'name', { value: `Feature_${feature.replace(/\W/g, '_')}_Guard` });
    return Guard;
}
//# sourceMappingURL=feature-entitlement.guard.js.map