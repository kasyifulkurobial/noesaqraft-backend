export declare const PERMISSIONS_KEY = "permissions";
export declare const ANY_PERMISSIONS_KEY = "permissions:any";
export declare const RequirePermissions: (...permissions: string[]) => import("@nestjs/common").CustomDecorator<string>;
export declare const RequireAnyPermission: (...permissions: string[]) => import("@nestjs/common").CustomDecorator<string>;
