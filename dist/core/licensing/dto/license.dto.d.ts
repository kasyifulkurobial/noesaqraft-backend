export declare class LicenseArtifactDto {
    license: string;
}
export declare const LICENSE_HISTORY_ACTIONS: readonly ["LICENSE_ACTIVATED", "LICENSE_RENEWED", "LICENSE_REPLACED", "LICENSE_ACTIVATION_REJECTED"];
export declare class LicenseHistoryQueryDto {
    page: number;
    pageSize: number;
    action?: string;
}
