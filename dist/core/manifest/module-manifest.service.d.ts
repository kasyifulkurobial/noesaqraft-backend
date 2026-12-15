import { ModuleManifest, NavigationItem, PermissionDefinition } from '@nusa-erp/core-manifest';
export declare class ModuleManifestService {
    private readonly logger;
    private readonly manifests;
    constructor();
    private registerCoreManifests;
    register(manifest: ModuleManifest): void;
    getManifest(id: string): ModuleManifest | undefined;
    getAllManifests(): ModuleManifest[];
    getAllPermissions(): PermissionDefinition[];
    getNavigationForUser(userPermissions?: string[]): NavigationItem[];
}
