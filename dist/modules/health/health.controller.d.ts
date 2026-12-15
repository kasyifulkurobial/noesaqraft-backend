import { HealthService } from './health.service';
import { ModuleManifestService } from '../../core/manifest/module-manifest.service';
import { SystemHealthResponse, ModuleManifest } from '@nusa-erp/core-manifest';
export declare class HealthController {
    private readonly healthService;
    private readonly manifestService;
    constructor(healthService: HealthService, manifestService: ModuleManifestService);
    check(): Promise<SystemHealthResponse>;
    getModules(): {
        count: number;
        modules: ModuleManifest[];
    };
}
