import { PrismaService } from '../../core/prisma/prisma.service';
export interface MailActor {
    tenantId: string;
    companyId: string;
    userId?: string | null;
}
export interface SendMailOptions {
    recipientEmail: string;
    recipientName?: string | null;
    subject: string;
    bodyText: string;
    documentType: string;
    documentId: string;
    documentNumber: string;
    attachment?: {
        buffer: Buffer;
        filename: string;
    } | null;
}
export interface SendMailResult {
    id: string;
    recipientEmail: string;
    subject: string;
    status: string;
    hasAttachment: boolean;
    attachmentName: string | null;
    sentAt: string;
}
export declare class MailService {
    private readonly prisma;
    private readonly logger;
    constructor(prisma: PrismaService);
    sendDocumentEmail(actor: MailActor, options: SendMailOptions): Promise<SendMailResult>;
    getDocumentMailLogs(actor: MailActor, documentType: string, documentId: string): Promise<{
        id: string;
        recipientEmail: string;
        recipientName: string | null;
        subject: string;
        bodyText: string;
        documentType: string;
        documentId: string;
        documentNumber: string;
        hasAttachment: boolean;
        attachmentName: string | null;
        status: string;
        sentAt: string;
        senderName: string;
    }[]>;
}
