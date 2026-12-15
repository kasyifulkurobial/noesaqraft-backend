import { AuthUser } from '@nusa-erp/core-manifest';
export interface AuthenticatedRequestUser extends AuthUser {
    activeCompanyId: string;
    roles: string[];
    permissions: string[];
}
export declare const CurrentUser: (...dataOrPipes: (keyof AuthenticatedRequestUser | import("@nestjs/common").PipeTransform<any, any> | import("@nestjs/common").Type<import("@nestjs/common").PipeTransform<any, any>> | undefined)[]) => ParameterDecorator;
