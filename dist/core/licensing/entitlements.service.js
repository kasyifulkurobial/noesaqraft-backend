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
exports.EntitlementsService = void 0;
const common_1 = require("@nestjs/common");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const manifests_1 = require("../modules/manifests");
const licensing_service_1 = require("./licensing.service");
const MANIFESTS = new Map(manifests_1.BUNDLED_MANIFESTS.map((m) => [m.id, m]));
const LIMIT_LOCKS = { maxActiveUsers: 'license:limit:users', maxCompanies: 'license:limit:companies' };
let EntitlementsService = class EntitlementsService {
    licensing;
    constructor(licensing) {
        this.licensing = licensing;
    }
    async getEffectiveEdition() {
        return (await this.licensing.evaluation()).edition;
    }
    async moduleEntitlement(manifest) {
        if (manifest.edition !== 'enterprise')
            return { entitled: true };
        const ev = await this.licensing.evaluation();
        if (ev.modules.has(manifest.id))
            return { entitled: true };
        return {
            entitled: false,
            reason: ev.entitled
                ? `The "${manifest.name}" module requires the Enterprise edition with the "${manifest.id}" module entitlement, which the active license does not include.`
                : `The "${manifest.name}" module requires the Enterprise edition with the "${manifest.id}" module entitlement. Current license state: ${ev.state}.`,
        };
    }
    async moduleEntitlementResolver() {
        const ev = await this.licensing.evaluation();
        return (m) => m.edition !== 'enterprise' || ev.modules.has(m.id)
            ? { entitled: true }
            : { entitled: false, reason: `The "${m.name}" module requires the Enterprise edition with the "${m.id}" module entitlement on an active license.` };
    }
    async hasModuleEntitlement(moduleId) {
        const manifest = MANIFESTS.get(moduleId);
        return manifest ? (await this.moduleEntitlement(manifest)).entitled : false;
    }
    async hasFeatureEntitlement(feature) {
        return (await this.licensing.evaluation()).features.has(feature);
    }
    async getUsageLimit(key) {
        return (await this.licensing.evaluation()).limits[key];
    }
    async assertModuleEntitlement(moduleId) {
        const manifest = MANIFESTS.get(moduleId);
        if (!manifest)
            throw new common_1.ForbiddenException({ message: `Unknown module "${moduleId}".`, error: 'LICENSE_REQUIRED' });
        const result = await this.moduleEntitlement(manifest);
        if (!result.entitled)
            throw new common_1.ForbiddenException({ message: result.reason, error: 'LICENSE_REQUIRED' });
    }
    async assertFeatureEntitlement(feature) {
        if (await this.hasFeatureEntitlement(feature))
            return;
        const def = core_manifest_1.LICENSED_FEATURE_CATALOG.find((f) => f.key === feature);
        throw new common_1.ForbiddenException({
            message: `The "${def?.name ?? feature}" feature requires the "${feature}" feature entitlement on an active Enterprise license.`,
            error: 'LICENSE_FEATURE_REQUIRED',
        });
    }
    async assertWithinUsageLimit(tx, key, additional = 1) {
        const limit = await this.getUsageLimit(key);
        if (limit === null)
            return;
        await tx.$queryRaw `SELECT pg_advisory_xact_lock(hashtextextended(${LIMIT_LOCKS[key]}, 0))::text AS locked`;
        const used = await this.licensing.countUsage(tx, key);
        if (used + additional > limit) {
            throw new common_1.ForbiddenException({
                message: `License limit reached: ${licensing_service_1.USAGE_LABELS[key].toLowerCase()} ${used} of ${limit}. Deactivate unused ones or request a license with a higher limit.`,
                error: 'LICENSE_LIMIT_REACHED',
            });
        }
    }
};
exports.EntitlementsService = EntitlementsService;
exports.EntitlementsService = EntitlementsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [licensing_service_1.LicensingService])
], EntitlementsService);
//# sourceMappingURL=entitlements.service.js.map