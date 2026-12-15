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
exports.PermissionsGuard = void 0;
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const require_permissions_decorator_1 = require("../decorators/require-permissions.decorator");
const public_decorator_1 = require("../decorators/public.decorator");
const authenticated_decorator_1 = require("../decorators/authenticated.decorator");
let PermissionsGuard = class PermissionsGuard {
    reflector;
    constructor(reflector) {
        this.reflector = reflector;
    }
    canActivate(context) {
        const isPublic = this.reflector.getAllAndOverride(public_decorator_1.IS_PUBLIC_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (isPublic) {
            return true;
        }
        const requiredPermissions = this.reflector.getAllAndOverride(require_permissions_decorator_1.PERMISSIONS_KEY, [context.getHandler(), context.getClass()]);
        const anyOf = this.reflector.getAllAndOverride(require_permissions_decorator_1.ANY_PERMISSIONS_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if ((!requiredPermissions || requiredPermissions.length === 0) && (!anyOf || anyOf.length === 0)) {
            const authenticatedOnly = this.reflector.getAllAndOverride(authenticated_decorator_1.AUTHENTICATED_KEY, [context.getHandler(), context.getClass()]);
            if (!authenticatedOnly) {
                throw new common_1.ForbiddenException('Access denied: this route declares no permission');
            }
            return true;
        }
        const { user } = context.switchToHttp().getRequest();
        if (!user) {
            throw new common_1.ForbiddenException('Access denied: authentication required');
        }
        if (user.roles?.includes('system-admin')) {
            return true;
        }
        const userPermissions = user.permissions || [];
        const hasAll = (requiredPermissions ?? []).every((perm) => userPermissions.includes(perm));
        if (!hasAll) {
            const missing = (requiredPermissions ?? []).filter((p) => !userPermissions.includes(p));
            throw new common_1.ForbiddenException(`Access denied: you lack the permission [${missing.join(', ')}]`);
        }
        if (anyOf && anyOf.length > 0 && !anyOf.some((p) => userPermissions.includes(p))) {
            throw new common_1.ForbiddenException(`Access denied: you need one of the permissions [${anyOf.join(', ')}]`);
        }
        return true;
    }
};
exports.PermissionsGuard = PermissionsGuard;
exports.PermissionsGuard = PermissionsGuard = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [core_1.Reflector])
], PermissionsGuard);
//# sourceMappingURL=permissions.guard.js.map