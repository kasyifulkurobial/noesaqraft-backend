import { OnModuleInit } from '@nestjs/common';
import { ModuleManifest, ModuleCatalogItem, ModuleInstallationPlan, NavigationItem } from '@nusa-erp/core-manifest';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EntitlementsService } from '../licensing/entitlements.service';
export declare class ModulesService implements OnModuleInit {
    private readonly prisma;
    private readonly auditService;
    private readonly entitlements;
    private readonly logger;
    private readonly catalog;
    constructor(prisma: PrismaService, auditService: AuditService, entitlements: EntitlementsService);
    onModuleInit(): void;
    private registerBundledManifests;
    getAllManifests(): ModuleManifest[];
    getManifest(id: string): ModuleManifest | undefined;
    getCatalog(tenantId: string): Promise<ModuleCatalogItem[]>;
    getModule(tenantId: string, moduleId: string): Promise<ModuleCatalogItem>;
    getInstalledModules(tenantId: string): Promise<ModuleCatalogItem[]>;
    getInstallationPlan(tenantId: string, moduleId: string): Promise<ModuleInstallationPlan>;
    installModule(tenantId: string, moduleId: string, actorId?: string): Promise<{
        success: boolean;
        installedModules: string[];
        message: string;
    }>;
    disableModule(tenantId: string, moduleId: string, actorId?: string): Promise<{
        success: boolean;
        message: string;
    }>;
    enableModule(tenantId: string, moduleId: string, actorId?: string): Promise<{
        success: boolean;
        message: string;
    }>;
    getNavigationForUser(tenantId: string, userPermissions?: string[], isSystemAdmin?: boolean): Promise<NavigationItem[]>;
}
