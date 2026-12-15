import { AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { ChatterService } from './chatter.service';
import type { CreateChatterMessageDto, CreateChatterAttachmentDto } from '@nusa-erp/core-manifest';
export declare class ChatterController {
    private readonly service;
    constructor(service: ChatterService);
    getFeed(user: AuthenticatedRequestUser, documentType: string, documentId: string): Promise<import("@nusa-erp/core-manifest").DocumentChatterFeedDto>;
    createMessage(user: AuthenticatedRequestUser, dto: CreateChatterMessageDto): Promise<import("@nusa-erp/core-manifest").ChatterMessageDto>;
    createAttachment(user: AuthenticatedRequestUser, dto: CreateChatterAttachmentDto): Promise<import("@nusa-erp/core-manifest").ChatterAttachmentDto>;
    getAttachment(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").ChatterAttachmentDto & {
        fileData: string;
    }>;
    deleteAttachment(user: AuthenticatedRequestUser, id: string): Promise<{
        success: boolean;
    }>;
}
