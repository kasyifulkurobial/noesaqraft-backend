import { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import type { AuthenticatedRequestUser } from '../core/auth/decorators/current-user.decorator';
export interface CostVisibilityOptions {
    keys?: string[];
    visibleTo?: string[];
}
export declare const CostVisibility: (options: CostVisibilityOptions) => import("@nestjs/common").CustomDecorator<string>;
export declare function canSeeInventoryCosts(user: AuthenticatedRequestUser | undefined, extra?: string[]): boolean;
export declare class CostVisibilityInterceptor implements NestInterceptor {
    private readonly reflector;
    constructor(reflector: Reflector);
    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown>;
}
