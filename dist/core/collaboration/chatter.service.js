"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var ChatterService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ChatterService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../prisma/prisma.service");
const mail_service_1 = require("../../common/mail/mail.service");
const activities_service_1 = require("./activities.service");
const collaboration_access_1 = require("./collaboration-access");
const FEED_LIMIT = 200;
const MAX_ATTACHMENTS_PER_DOCUMENT = 100;
const MAX_FILE_DATA_LENGTH = 7_000_000;
const DATA_URI = /^data:[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*(;[a-z0-9-]+=[^;,]+)*;base64,[A-Za-z0-9+/]*={0,2}$/i;
let ChatterService = ChatterService_1 = class ChatterService {
    prisma;
    mailService;
    activitiesService;
    logger = new common_1.Logger(ChatterService_1.name);
    constructor(prisma, mailService, activitiesService) {
        this.prisma = prisma;
        this.mailService = mailService;
        this.activitiesService = activitiesService;
    }
    async getDocumentFeed(actor, documentType, documentId) {
        if (!documentType || !documentId) {
            throw new common_1.BadRequestException('documentType and documentId are required');
        }
        (0, collaboration_access_1.assertDocumentAccess)(actor, documentType);
        const activities = await this.activitiesService.listActivities(actor, {
            documentType,
            documentId,
        });
        const rawMessages = await this.prisma.chatterMessage.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType,
                documentId,
            },
            orderBy: { createdAt: 'desc' },
            take: FEED_LIMIT,
            include: {
                author: { select: { id: true, fullName: true, email: true } },
                attachments: {
                    select: {
                        id: true,
                        fileName: true,
                        fileSize: true,
                        mimeType: true,
                        createdAt: true,
                        uploadedById: true,
                        uploadedBy: { select: { fullName: true } },
                    },
                },
            },
        });
        const messages = rawMessages.map((m) => {
            const authorName = m.author?.fullName || 'System';
            const authorInitials = authorName
                .split(/\s+/)
                .map((w) => w[0]?.toUpperCase())
                .slice(0, 2)
                .join('') || 'SY';
            return {
                id: m.id,
                companyId: m.companyId,
                documentType: m.documentType,
                documentId: m.documentId,
                messageType: m.messageType,
                body: m.body,
                trackingData: m.trackingData ?? null,
                authorId: m.authorId,
                authorName,
                authorInitials,
                attachments: m.attachments?.map((a) => ({
                    id: a.id,
                    companyId: m.companyId,
                    documentType: m.documentType,
                    documentId: m.documentId,
                    messageId: m.id,
                    fileName: a.fileName,
                    fileSize: a.fileSize,
                    mimeType: a.mimeType,
                    uploadedById: a.uploadedById,
                    uploadedByName: a.uploadedBy?.fullName || 'User',
                    createdAt: a.createdAt.toISOString(),
                })),
                createdAt: m.createdAt.toISOString(),
            };
        });
        const rawAttachments = await this.prisma.chatterAttachment.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType,
                documentId,
            },
            orderBy: { createdAt: 'desc' },
            take: FEED_LIMIT,
            select: {
                id: true,
                companyId: true,
                documentType: true,
                documentId: true,
                messageId: true,
                fileName: true,
                fileSize: true,
                mimeType: true,
                uploadedById: true,
                createdAt: true,
                uploadedBy: { select: { fullName: true } },
            },
        });
        const attachments = rawAttachments.map((a) => ({
            id: a.id,
            companyId: a.companyId,
            documentType: a.documentType,
            documentId: a.documentId,
            messageId: a.messageId,
            fileName: a.fileName,
            fileSize: a.fileSize,
            mimeType: a.mimeType,
            uploadedById: a.uploadedById,
            uploadedByName: a.uploadedBy?.fullName || 'User',
            createdAt: a.createdAt.toISOString(),
        }));
        const mailLogs = await this.mailService.getDocumentMailLogs(actor, documentType, documentId);
        return {
            documentType,
            documentId,
            activities,
            messages,
            attachments,
            mailLogs: mailLogs.map((ml) => ({
                id: ml.id,
                subject: ml.subject,
                recipientEmail: ml.recipientEmail,
                recipientName: ml.recipientName,
                sentAt: ml.sentAt,
                hasAttachment: ml.hasAttachment,
                attachmentName: ml.attachmentName,
            })),
        };
    }
    async createMessage(actor, dto) {
        if (!dto.documentType || !dto.documentId) {
            throw new common_1.BadRequestException('documentType and documentId are required');
        }
        (0, collaboration_access_1.assertDocumentAccess)(actor, dto.documentType);
        if (!dto.body?.trim()) {
            throw new common_1.BadRequestException('body is required');
        }
        const messageType = dto.messageType === 'MESSAGE' ? 'MESSAGE' : 'NOTE';
        const attachmentIds = Array.from(new Set((dto.attachmentIds ?? []).filter((v) => typeof v === 'string')));
        if (attachmentIds.length > 0) {
            const own = await this.prisma.chatterAttachment.count({
                where: { id: { in: attachmentIds }, tenantId: actor.tenantId, companyId: actor.companyId, documentType: dto.documentType, documentId: dto.documentId, messageId: null },
            });
            if (own !== attachmentIds.length)
                throw new common_1.BadRequestException('An attachment does not belong to this document or is already linked to a message');
        }
        const created = await this.prisma.chatterMessage.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType: dto.documentType,
                documentId: dto.documentId,
                messageType,
                body: dto.body.trim(),
                authorId: actor.userId,
            },
            include: {
                author: { select: { id: true, fullName: true, email: true } },
            },
        });
        if (attachmentIds.length > 0) {
            await this.prisma.chatterAttachment.updateMany({
                where: {
                    id: { in: attachmentIds },
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    documentType: dto.documentType,
                    documentId: dto.documentId,
                    messageId: null,
                },
                data: { messageId: created.id },
            });
        }
        const authorName = created.author?.fullName || 'User';
        const authorInitials = authorName
            .split(/\s+/)
            .map((w) => w[0]?.toUpperCase())
            .slice(0, 2)
            .join('') || 'U';
        return {
            id: created.id,
            companyId: created.companyId,
            documentType: created.documentType,
            documentId: created.documentId,
            messageType: created.messageType,
            body: created.body,
            trackingData: null,
            authorId: created.authorId,
            authorName,
            authorInitials,
            createdAt: created.createdAt.toISOString(),
        };
    }
    async trackChanges(actor, documentType, documentId, trackingItems, summaryText) {
        if (!trackingItems || trackingItems.length === 0)
            return null;
        const body = summaryText || 'Field changes recorded';
        const created = await this.prisma.chatterMessage.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType,
                documentId,
                messageType: 'TRACKING',
                body,
                trackingData: trackingItems,
                authorId: actor.userId,
            },
            include: {
                author: { select: { id: true, fullName: true, email: true } },
            },
        });
        const authorName = created.author?.fullName || 'System';
        return {
            id: created.id,
            companyId: created.companyId,
            documentType: created.documentType,
            documentId: created.documentId,
            messageType: 'TRACKING',
            body: created.body,
            trackingData: trackingItems,
            authorId: created.authorId,
            authorName,
            authorInitials: 'SY',
            createdAt: created.createdAt.toISOString(),
        };
    }
    async createAttachment(actor, dto) {
        if (!dto.documentType || !dto.documentId) {
            throw new common_1.BadRequestException('documentType and documentId are required');
        }
        (0, collaboration_access_1.assertDocumentAccess)(actor, dto.documentType);
        if (!dto.fileName?.trim()) {
            throw new common_1.BadRequestException('fileName is required');
        }
        if (!dto.fileData) {
            throw new common_1.BadRequestException('fileData is required');
        }
        if (typeof dto.fileData !== 'string' || dto.fileData.length > MAX_FILE_DATA_LENGTH || !DATA_URI.test(dto.fileData)) {
            throw new common_1.BadRequestException('The file has to be a base64 data URI of at most about 5 MB');
        }
        const heldFiles = await this.prisma.chatterAttachment.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId, documentType: dto.documentType, documentId: dto.documentId } });
        if (heldFiles >= MAX_ATTACHMENTS_PER_DOCUMENT)
            throw new common_1.BadRequestException(`A document keeps at most ${MAX_ATTACHMENTS_PER_DOCUMENT} files`);
        if (dto.messageId) {
            const message = await this.prisma.chatterMessage.count({ where: { id: dto.messageId, tenantId: actor.tenantId, companyId: actor.companyId, documentType: dto.documentType, documentId: dto.documentId } });
            if (!message)
                throw new common_1.BadRequestException('The message does not belong to this document');
        }
        const created = await this.prisma.chatterAttachment.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType: dto.documentType,
                documentId: dto.documentId,
                messageId: dto.messageId || null,
                fileName: dto.fileName.trim().slice(0, 255),
                fileSize: Math.max(0, Math.min(Math.floor(Number(dto.fileSize) || 0), MAX_FILE_DATA_LENGTH)),
                mimeType: dto.mimeType || 'application/octet-stream',
                fileData: dto.fileData,
                uploadedById: actor.userId,
            },
            include: {
                uploadedBy: { select: { fullName: true } },
            },
        });
        return {
            id: created.id,
            companyId: created.companyId,
            documentType: created.documentType,
            documentId: created.documentId,
            messageId: created.messageId,
            fileName: created.fileName,
            fileSize: created.fileSize,
            mimeType: created.mimeType,
            uploadedById: created.uploadedById,
            uploadedByName: created.uploadedBy?.fullName || 'User',
            createdAt: created.createdAt.toISOString(),
        };
    }
    async getAttachment(actor, id) {
        const a = await this.prisma.chatterAttachment.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { uploadedBy: { select: { fullName: true } } },
        });
        if (!a)
            throw new common_1.NotFoundException(`Attachment ${id} not found`);
        (0, collaboration_access_1.assertDocumentAccess)(actor, a.documentType);
        return {
            id: a.id,
            companyId: a.companyId,
            documentType: a.documentType,
            documentId: a.documentId,
            messageId: a.messageId,
            fileName: a.fileName,
            fileSize: a.fileSize,
            mimeType: a.mimeType,
            fileData: a.fileData,
            uploadedById: a.uploadedById,
            uploadedByName: a.uploadedBy?.fullName || 'User',
            createdAt: a.createdAt.toISOString(),
        };
    }
    async deleteAttachment(actor, id) {
        const existing = await this.prisma.chatterAttachment.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
        });
        if (!existing)
            throw new common_1.NotFoundException(`Attachment ${id} not found`);
        (0, collaboration_access_1.assertDocumentAccess)(actor, existing.documentType);
        if (actor.permissions && !actor.isSystemAdmin && existing.uploadedById !== actor.userId) {
            throw new common_1.ForbiddenException('Only the person who uploaded a file or a system administrator can delete it');
        }
        await this.prisma.chatterAttachment.delete({ where: { id } });
        return { success: true };
    }
};
exports.ChatterService = ChatterService;
exports.ChatterService = ChatterService = ChatterService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        mail_service_1.MailService,
        activities_service_1.ActivitiesService])
], ChatterService);
//# sourceMappingURL=chatter.service.js.map