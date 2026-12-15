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
var ModulesService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ModulesService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../prisma/prisma.service");
const audit_service_1 = require("../audit/audit.service");
const dependency_resolver_1 = require("./dependency-resolver");
const entitlements_service_1 = require("../licensing/entitlements.service");
const manifests_1 = require("./manifests");
let ModulesService = ModulesService_1 = class ModulesService {
    prisma;
    auditService;
    entitlements;
    logger = new common_1.Logger(ModulesService_1.name);
    catalog = new Map();
    constructor(prisma, auditService, entitlements) {
        this.prisma = prisma;
        this.auditService = auditService;
        this.entitlements = entitlements;
    }
    onModuleInit() {
        this.registerBundledManifests();
    }
    registerBundledManifests() {
        this.logger.log('Memulai inisialisasi katalog modul terbundel...');
        dependency_resolver_1.DependencyResolver.checkDuplicateIds(manifests_1.BUNDLED_MANIFESTS);
        for (const manifest of manifests_1.BUNDLED_MANIFESTS) {
            dependency_resolver_1.DependencyResolver.validateManifest(manifest);
            this.catalog.set(manifest.id, manifest);
            this.logger.log(`Modul terdaftar: ${manifest.name} (${manifest.id}) v${manifest.version} [${manifest.edition}]`);
        }
        for (const manifest of this.catalog.values()) {
            const unknown = (manifest.optionalDependencies ?? []).filter((id) => !this.catalog.has(id));
            if (unknown.length > 0) {
                throw new Error(`Manifest validation error for "${manifest.id}": unknown optional dependency ${unknown.join(', ')}.`);
            }
        }
        dependency_resolver_1.DependencyResolver.detectCycles(this.catalog);
        this.logger.log(`Validasi integritas graf ketergantungan modul selesai. (${this.catalog.size} modul siap digunakan)`);
    }
    getAllManifests() {
        return Array.from(this.catalog.values()).sort((a, b) => a.sequence - b.sequence);
    }
    getManifest(id) {
        return this.catalog.get(id);
    }
    async getCatalog(tenantId) {
        const [installations, entitlementOf] = await Promise.all([
            this.prisma.moduleInstallation.findMany({ where: { tenantId } }),
            this.entitlements.moduleEntitlementResolver(),
        ]);
        const installMap = new Map();
        const activeInstalledIds = new Set();
        for (const inst of installations) {
            installMap.set(inst.moduleId, {
                status: inst.status,
                installedVersion: inst.installedVersion,
                installedAt: inst.installedAt,
            });
            if (inst.status === 'INSTALLED') {
                activeInstalledIds.add(inst.moduleId);
            }
        }
        const items = [];
        for (const manifest of this.getAllManifests()) {
            const inst = installMap.get(manifest.id);
            const status = (inst ? inst.status : 'AVAILABLE');
            const entitlement = entitlementOf(manifest);
            const blockers = dependency_resolver_1.DependencyResolver.checkReverseDependencies(manifest.id, activeInstalledIds, this.catalog);
            items.push({
                id: manifest.id,
                name: manifest.name,
                version: manifest.version,
                summary: manifest.summary,
                description: manifest.description,
                author: manifest.author,
                edition: manifest.edition,
                category: manifest.category,
                sequence: manifest.sequence,
                isCore: manifest.isCore,
                dependencies: manifest.dependencies,
                optionalDependencies: manifest.optionalDependencies ?? [],
                capabilities: manifest.capabilities,
                icon: manifest.icon,
                color: manifest.color,
                status,
                installedVersion: inst?.installedVersion ?? null,
                installedAt: inst?.installedAt ? inst.installedAt.toISOString() : null,
                canInstall: status === 'AVAILABLE' && entitlement.entitled,
                canDisable: status === 'INSTALLED' && !manifest.isCore && blockers.length === 0,
                canEnable: status === 'DISABLED' && entitlement.entitled,
                reverseDependencies: blockers.map((b) => b.name),
                isEntitled: entitlement.entitled,
            });
        }
        return items;
    }
    async getModule(tenantId, moduleId) {
        const catalog = await this.getCatalog(tenantId);
        const item = catalog.find((c) => c.id === moduleId);
        if (!item) {
            throw new common_1.NotFoundException(`Module "${moduleId}" was not found.`);
        }
        return item;
    }
    async getInstalledModules(tenantId) {
        const catalog = await this.getCatalog(tenantId);
        return catalog.filter((m) => m.status === 'INSTALLED');
    }
    async getInstallationPlan(tenantId, moduleId) {
        const [activeInstallations, entitlementOf] = await Promise.all([
            this.prisma.moduleInstallation.findMany({ where: { tenantId, status: 'INSTALLED' }, select: { moduleId: true } }),
            this.entitlements.moduleEntitlementResolver(),
        ]);
        const activeSet = new Set(activeInstallations.map((i) => i.moduleId));
        return dependency_resolver_1.DependencyResolver.resolveInstallationPlan(moduleId, activeSet, this.catalog, (m) => entitlementOf(m).entitled);
    }
    async installModule(tenantId, moduleId, actorId) {
        const plan = await this.getInstallationPlan(tenantId, moduleId);
        if (!plan.isEntitled) {
            throw new common_1.ForbiddenException({ message: plan.warnings?.[0] || 'Access denied: an Enterprise license is required to enable this module.', error: 'LICENSE_REQUIRED' });
        }
        if (plan.dependenciesToInstall.length === 0) {
            return {
                success: true,
                installedModules: [],
                message: `The "${plan.moduleName}" module is already installed and active.`,
            };
        }
        const installedIds = [];
        await this.prisma.$transaction(async (tx) => {
            for (const id of plan.dependenciesToInstall) {
                const manifest = this.catalog.get(id);
                if (!manifest) {
                    throw new common_1.BadRequestException(`Module manifest "${id}" was not found.`);
                }
                await tx.moduleInstallation.upsert({
                    where: {
                        tenantId_moduleId: {
                            tenantId,
                            moduleId: id,
                        },
                    },
                    create: {
                        tenantId,
                        moduleId: id,
                        installedVersion: manifest.version,
                        status: 'INSTALLED',
                        installedBy: actorId,
                    },
                    update: {
                        installedVersion: manifest.version,
                        status: 'INSTALLED',
                        installedBy: actorId,
                    },
                });
                await tx.moduleOperationLog.create({
                    data: {
                        tenantId,
                        moduleId: id,
                        operation: 'INSTALL',
                        result: 'SUCCESS',
                        actorId,
                        details: {
                            version: manifest.version,
                            planOrder: plan.dependenciesToInstall,
                        },
                    },
                });
                installedIds.push(id);
            }
        });
        await this.auditService.log({
            tenantId,
            userId: actorId,
            action: 'MODULE_INSTALLED',
            entity: 'ModuleInstallation',
            entityId: moduleId,
            payload: {
                targetModuleId: moduleId,
                installedModules: installedIds,
            },
        });
        return {
            success: true,
            installedModules: installedIds,
            message: installedIds.length === 1
                ? `The "${plan.moduleName}" module was installed.`
                : `The "${plan.moduleName}" module and ${installedIds.length - 1} dependencies were installed.`,
        };
    }
    async disableModule(tenantId, moduleId, actorId) {
        const manifest = this.catalog.get(moduleId);
        if (!manifest) {
            throw new common_1.NotFoundException(`Module "${moduleId}" was not found.`);
        }
        if (manifest.isCore) {
            throw new common_1.BadRequestException(`The system module "${manifest.name}" cannot be disabled.`);
        }
        const currentInst = await this.prisma.moduleInstallation.findUnique({
            where: {
                tenantId_moduleId: { tenantId, moduleId },
            },
        });
        if (!currentInst || currentInst.status !== 'INSTALLED') {
            throw new common_1.BadRequestException(`The "${manifest.name}" module is not active.`);
        }
        const activeInstallations = await this.prisma.moduleInstallation.findMany({
            where: { tenantId, status: 'INSTALLED' },
            select: { moduleId: true },
        });
        const activeSet = new Set(activeInstallations.map((i) => i.moduleId));
        const blockers = dependency_resolver_1.DependencyResolver.checkReverseDependencies(moduleId, activeSet, this.catalog);
        if (blockers.length > 0) {
            const names = blockers.map((b) => `"${b.name}"`).join(', ');
            throw new common_1.BadRequestException(`The "${manifest.name}" module cannot be disabled because these active modules use it: ${names}. Disable them first.`);
        }
        await this.prisma.$transaction(async (tx) => {
            await tx.moduleInstallation.update({
                where: {
                    tenantId_moduleId: { tenantId, moduleId },
                },
                data: {
                    status: 'DISABLED',
                },
            });
            await tx.moduleOperationLog.create({
                data: {
                    tenantId,
                    moduleId,
                    operation: 'DISABLE',
                    result: 'SUCCESS',
                    actorId,
                },
            });
        });
        await this.auditService.log({
            tenantId,
            userId: actorId,
            action: 'MODULE_DISABLED',
            entity: 'ModuleInstallation',
            entityId: moduleId,
            payload: { moduleId },
        });
        return {
            success: true,
            message: `The "${manifest.name}" module was disabled. Its business data is kept.`,
        };
    }
    async enableModule(tenantId, moduleId, actorId) {
        const manifest = this.catalog.get(moduleId);
        if (!manifest) {
            throw new common_1.NotFoundException(`Module "${moduleId}" was not found.`);
        }
        const entitlement = await this.entitlements.moduleEntitlement(manifest);
        if (!entitlement.entitled) {
            throw new common_1.ForbiddenException({ message: entitlement.reason, error: 'LICENSE_REQUIRED' });
        }
        const currentInst = await this.prisma.moduleInstallation.findUnique({
            where: {
                tenantId_moduleId: { tenantId, moduleId },
            },
        });
        if (!currentInst || currentInst.status !== 'DISABLED') {
            throw new common_1.BadRequestException(`The "${manifest.name}" module is not disabled.`);
        }
        const activeInstallations = await this.prisma.moduleInstallation.findMany({
            where: { tenantId, status: 'INSTALLED' },
            select: { moduleId: true },
        });
        const activeSet = new Set(activeInstallations.map((i) => i.moduleId));
        const missingDependencies = [];
        for (const dep of manifest.dependencies) {
            if (!activeSet.has(dep)) {
                const depManifest = this.catalog.get(dep);
                missingDependencies.push(depManifest?.name || dep);
            }
        }
        if (missingDependencies.length > 0) {
            throw new common_1.BadRequestException(`The "${manifest.name}" module cannot be enabled because these dependencies are not active: ${missingDependencies.join(', ')}. Enable them first.`);
        }
        await this.prisma.$transaction(async (tx) => {
            await tx.moduleInstallation.update({
                where: {
                    tenantId_moduleId: { tenantId, moduleId },
                },
                data: {
                    status: 'INSTALLED',
                },
            });
            await tx.moduleOperationLog.create({
                data: {
                    tenantId,
                    moduleId,
                    operation: 'ENABLE',
                    result: 'SUCCESS',
                    actorId,
                },
            });
        });
        await this.auditService.log({
            tenantId,
            userId: actorId,
            action: 'MODULE_ENABLED',
            entity: 'ModuleInstallation',
            entityId: moduleId,
            payload: { moduleId },
        });
        return {
            success: true,
            message: `The "${manifest.name}" module was enabled again.`,
        };
    }
    async getNavigationForUser(tenantId, userPermissions = [], isSystemAdmin = false) {
        const activeInstallations = await this.prisma.moduleInstallation.findMany({
            where: { tenantId, status: 'INSTALLED' },
            select: { moduleId: true },
        });
        const activeSet = new Set(activeInstallations.map((i) => i.moduleId));
        const entitlementOf = await this.entitlements.moduleEntitlementResolver();
        const items = [];
        for (const manifest of this.getAllManifests()) {
            if (!activeSet.has(manifest.id) || !entitlementOf(manifest).entitled)
                continue;
            const allowed = (nav) => isSystemAdmin || !nav.permissions || nav.permissions.length === 0 || nav.permissions.some((p) => userPermissions.includes(p));
            const prune = (nav) => {
                if (!allowed(nav))
                    return null;
                if (!nav.children?.length)
                    return nav;
                const children = nav.children.map(prune).filter((c) => c !== null);
                if (children.length === 0)
                    return null;
                const unchanged = children.length === nav.children.length && children.every((c, i) => c === nav.children[i]);
                return unchanged ? nav : { ...nav, children };
            };
            for (const nav of manifest.navigation) {
                const pruned = prune(nav);
                if (pruned)
                    items.push(pruned);
            }
        }
        return items.sort((a, b) => a.order - b.order);
    }
};
exports.ModulesService = ModulesService;
exports.ModulesService = ModulesService = ModulesService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        entitlements_service_1.EntitlementsService])
], ModulesService);
//# sourceMappingURL=modules.service.js.map