import { TenantContext } from '@nusa-erp/core-manifest';
import { ModulesService } from './modules.service';
export declare class ModulesController {
    private readonly modulesService;
    constructor(modulesService: ModulesService);
    private assertTenantAdmin;
    getCatalog(user: TenantContext): Promise<import("@nusa-erp/core-manifest").ModuleCatalogItem[]>;
    getInstalledModules(user: TenantContext): Promise<import("@nusa-erp/core-manifest").ModuleCatalogItem[]>;
    getNavigation(user: TenantContext): Promise<import("@nusa-erp/core-manifest").NavigationItem[]>;
    getModuleDetail(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").ModuleCatalogItem>;
    getPlan(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").ModuleInstallationPlan>;
    install(user: TenantContext, id: string): Promise<{
        success: boolean;
        installedModules: string[];
        message: string;
    }>;
    disable(user: TenantContext, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    enable(user: TenantContext, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
}
