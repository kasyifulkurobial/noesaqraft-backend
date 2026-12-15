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
var MailService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MailService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
let MailService = MailService_1 = class MailService {
    prisma;
    logger = new common_1.Logger(MailService_1.name);
    constructor(prisma) {
        this.prisma = prisma;
    }
    async sendDocumentEmail(actor, options) {
        const hasAttachment = Boolean(options.attachment && options.attachment.buffer && options.attachment.buffer.length > 0);
        const attachmentName = hasAttachment ? (options.attachment?.filename ?? null) : null;
        this.logger.log(`[MailService] Dispatching email to <${options.recipientEmail}> regarding ${options.documentType} #${options.documentNumber}. Subject: "${options.subject}". Attachment: ${attachmentName || 'None'}`);
        const log = await this.prisma.mailLog.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                recipientEmail: options.recipientEmail.trim(),
                recipientName: options.recipientName?.trim() || null,
                subject: options.subject.trim(),
                bodyText: options.bodyText.trim(),
                documentType: options.documentType,
                documentId: options.documentId,
                documentNumber: options.documentNumber,
                hasAttachment,
                attachmentName,
                status: 'SENT',
                sentAt: new Date(),
                createdById: actor.userId || null,
            },
        });
        return {
            id: log.id,
            recipientEmail: log.recipientEmail,
            subject: log.subject,
            status: log.status,
            hasAttachment: log.hasAttachment,
            attachmentName: log.attachmentName,
            sentAt: log.sentAt.toISOString(),
        };
    }
    async getDocumentMailLogs(actor, documentType, documentId) {
        const logs = await this.prisma.mailLog.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType,
                documentId,
            },
            orderBy: { sentAt: 'desc' },
            include: {
                createdBy: {
                    select: {
                        id: true,
                        fullName: true,
                        email: true,
                    },
                },
            },
        });
        return logs.map((l) => ({
            id: l.id,
            recipientEmail: l.recipientEmail,
            recipientName: l.recipientName,
            subject: l.subject,
            bodyText: l.bodyText,
            documentType: l.documentType,
            documentId: l.documentId,
            documentNumber: l.documentNumber,
            hasAttachment: l.hasAttachment,
            attachmentName: l.attachmentName,
            status: l.status,
            sentAt: l.sentAt.toISOString(),
            senderName: l.createdBy?.fullName || 'System',
        }));
    }
};
exports.MailService = MailService;
exports.MailService = MailService = MailService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], MailService);
//# sourceMappingURL=mail.service.js.map