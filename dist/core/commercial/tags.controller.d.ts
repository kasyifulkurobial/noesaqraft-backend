import { AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { TagsService } from './tags.service';
import type { CreateTagDto, UpdateTagDto } from '@nusa-erp/core-manifest';
export declare class TagsController {
    private readonly service;
    constructor(service: TagsService);
    list(user: AuthenticatedRequestUser): Promise<import("@nusa-erp/core-manifest").TagDto[]>;
    create(user: AuthenticatedRequestUser, dto: CreateTagDto): Promise<import("@nusa-erp/core-manifest").TagDto>;
    update(user: AuthenticatedRequestUser, id: string, dto: UpdateTagDto): Promise<import("@nusa-erp/core-manifest").TagDto>;
    delete(user: AuthenticatedRequestUser, id: string): Promise<void>;
}
