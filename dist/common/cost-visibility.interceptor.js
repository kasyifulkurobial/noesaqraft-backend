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
exports.CostVisibilityInterceptor = exports.CostVisibility = void 0;
exports.canSeeInventoryCosts = canSeeInventoryCosts;
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const rxjs_1 = require("rxjs");
const COST_VISIBILITY = 'cost-visibility';
const DEFAULT_COST_KEYS = ['unitCost', 'totalValue', 'totalValuation', 'totalCost'];
const CostVisibility = (options) => (0, common_1.SetMetadata)(COST_VISIBILITY, options);
exports.CostVisibility = CostVisibility;
function canSeeInventoryCosts(user, extra = []) {
    if (!user)
        return false;
    if (user.roles?.includes('system-admin'))
        return true;
    return Boolean(user.permissions?.some((p) => p === 'inventory.reports.read' || p === 'inventory.manage' || extra.includes(p)));
}
function maskCosts(value, keys) {
    if (Array.isArray(value))
        return value.map((v) => maskCosts(v, keys));
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
        const out = {};
        for (const [key, v] of Object.entries(value))
            out[key] = keys.has(key) && v !== undefined ? null : maskCosts(v, keys);
        return out;
    }
    return value;
}
let CostVisibilityInterceptor = class CostVisibilityInterceptor {
    reflector;
    constructor(reflector) {
        this.reflector = reflector;
    }
    intercept(context, next) {
        const user = context.switchToHttp().getRequest().user;
        const options = this.reflector.getAllAndOverride(COST_VISIBILITY, [context.getHandler(), context.getClass()]) ?? {};
        if (canSeeInventoryCosts(user, options.visibleTo))
            return next.handle();
        const keys = new Set([...DEFAULT_COST_KEYS, ...(options.keys ?? [])]);
        return next.handle().pipe((0, rxjs_1.map)((data) => maskCosts(data, keys)));
    }
};
exports.CostVisibilityInterceptor = CostVisibilityInterceptor;
exports.CostVisibilityInterceptor = CostVisibilityInterceptor = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [core_1.Reflector])
], CostVisibilityInterceptor);
//# sourceMappingURL=cost-visibility.interceptor.js.map