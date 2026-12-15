import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../../common/mail/mail.service';
import { ActivitiesService, CollaborationActor } from './activities.service';
import type { ChatterMessageDto, CreateChatterMessageDto, ChatterAttachmentDto, CreateChatterAttachmentDto, DocumentChatterFeedDto, TrackingChangeItem } from '@nusa-erp/core-manifest';
export declare class ChatterService {
    private readonly prisma;
    private readonly mailService;
    private readonly activitiesService;
    private readonly logger;
    constructor(prisma: PrismaService, mailService: MailService, activitiesService: ActivitiesService);
    getDocumentFeed(actor: CollaborationActor, documentType: string, documentId: string): Promise<DocumentChatterFeedDto>;
    createMessage(actor: CollaborationActor, dto: CreateChatterMessageDto): Promise<ChatterMessageDto>;
    trackChanges(actor: CollaborationActor, documentType: string, documentId: string, trackingItems: TrackingChangeItem[], summaryText?: string): Promise<ChatterMessageDto | null>;
    createAttachment(actor: CollaborationActor, dto: CreateChatterAttachmentDto): Promise<ChatterAttachmentDto>;
    getAttachment(actor: CollaborationActor, id: string): Promise<ChatterAttachmentDto & {
        fileData: string;
    }>;
    deleteAttachment(actor: CollaborationActor, id: string): Promise<{
        success: boolean;
    }>;
}
