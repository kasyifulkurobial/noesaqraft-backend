import { ModuleManifest, ModuleInstallationPlan } from '@nusa-erp/core-manifest';
export declare class DependencyResolver {
    static validateManifest(manifest: ModuleManifest): void;
    static checkDuplicateIds(manifests: ModuleManifest[]): void;
    static detectCycles(catalog: Map<string, ModuleManifest>): void;
    static resolveInstallationPlan(targetModuleId: string, installedActiveIds: Set<string>, catalog: Map<string, ModuleManifest>, isEntitled: (manifest: ModuleManifest) => boolean): ModuleInstallationPlan;
    static checkReverseDependencies(moduleIdToDisable: string, installedActiveIds: Set<string>, catalog: Map<string, ModuleManifest>): Array<{
        id: string;
        name: string;
    }>;
}
