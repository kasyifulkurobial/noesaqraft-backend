import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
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
  documentType: string; // e.g. 'SALES_ORDER', 'INVOICE'
  documentId: string;
  documentNumber: string;
  attachment?: {
    buffer: Buffer;
    filename: string;
  } | null;
  /** More PDFs next to `attachment` */
  extraAttachments?: Array<{ buffer: Buffer; filename: string; contentType?: string }>;
  /** Copies of the mail */
  cc?: string[];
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

/** What the SMTP settings of the environment give: the server, who the mail is from and where replies go */
interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user: string | null;
  pass: string | null;
  from: string | { name: string; address: string };
  replyTo: string | null;
}

/**
 * Outbound email over SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM, EMAIL_REPLY_TO; SMTP_SECURE=true forces TLS from the
 * first byte, which is the default on port 465). A mail is logged SENT only after the server accepted it; a refused or unreachable
 * server is logged FAILED and the caller gets an error, so a document is never reported as sent when it was not.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter: Transporter | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** The SMTP settings of the environment (read at each send, the connection is reused); null when the server is not configured */
  private settings(): SmtpSettings | null {
    const host = process.env.SMTP_HOST?.trim();
    const port = Number(process.env.SMTP_PORT);
    if (!host || !Number.isInteger(port) || port <= 0) return null;
    const user = process.env.SMTP_USER?.trim() || null;
    const pass = process.env.SMTP_PASS ?? null;
    const fromEnv = process.env.EMAIL_FROM?.trim() || '';
    // EMAIL_FROM is an address ("billing@x.com" or "Name <billing@x.com>") or only a display name: then the address is the SMTP login
    let from: SmtpSettings['from'];
    if (fromEnv.includes('@')) from = fromEnv;
    else if (user && user.includes('@')) from = fromEnv ? { name: fromEnv, address: user } : user;
    else from = fromEnv || 'no-reply@localhost';
    return {
      host,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
      user,
      pass,
      from,
      replyTo: process.env.EMAIL_REPLY_TO?.trim() || null,
    };
  }

  private transport(settings: SmtpSettings): Transporter {
    if (!this.transporter) {
      this.transporter = nodemailer.createTransport({
        host: settings.host,
        port: settings.port,
        secure: settings.secure,
        ...(settings.user && settings.pass ? { auth: { user: settings.user, pass: settings.pass } } : {}),
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 30_000,
      });
    }
    return this.transporter;
  }

  isConfigured(): boolean {
    return this.settings() !== null;
  }

  /**
   * Sends an outbound commercial email with an optional PDF attachment and records a MailLog entry (SENT or FAILED) for auditing and
   * customer communication tracking. Throws when the mail was not accepted by the SMTP server.
   */
  async sendDocumentEmail(actor: MailActor, options: SendMailOptions): Promise<SendMailResult> {
    const files = [options.attachment, ...(options.extraAttachments ?? [])].filter((f): f is { buffer: Buffer; filename: string; contentType?: string } => Boolean(f?.buffer?.length));
    const hasAttachment = files.length > 0;
    const attachmentName = hasAttachment ? files.map((f) => f.filename).join(', ').slice(0, 255) : null;
    const recipientEmail = options.recipientEmail.trim();
    const recipientName = options.recipientName?.trim() || null;
    const subject = options.subject.trim();

    const record = (status: 'SENT' | 'FAILED') =>
      this.prisma.mailLog.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          recipientEmail,
          recipientName,
          subject,
          bodyText: options.bodyText.trim(),
          documentType: options.documentType,
          documentId: options.documentId,
          documentNumber: options.documentNumber,
          hasAttachment,
          attachmentName,
          status,
          sentAt: new Date(),
          createdById: actor.userId || null,
        },
      });

    const settings = this.settings();
    if (!settings) {
      await record('FAILED');
      this.logger.error(`Email to <${recipientEmail}> not sent: SMTP_HOST and SMTP_PORT are not set`);
      throw new ServiceUnavailableException('Email is not configured on this server. Set the SMTP settings (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS) and try again.');
    }

    try {
      const info = await this.transport(settings).sendMail({
        from: settings.from,
        ...(settings.replyTo ? { replyTo: settings.replyTo } : {}),
        to: recipientName ? { name: recipientName, address: recipientEmail } : recipientEmail,
        subject,
        text: options.bodyText.trim(),
        ...(options.cc?.length ? { cc: options.cc } : {}),
        ...(hasAttachment ? { attachments: files.map((f) => ({ filename: f.filename, content: f.buffer, contentType: f.contentType ?? 'application/pdf' })) } : {}),
      });
      if (info.rejected?.length) throw new Error(`rejected: ${info.rejected.join(', ')}`);
    } catch (error) {
      await record('FAILED');
      // The server's own words (host names, login hints) go to the log, not to the user
      this.logger.error(`Email to <${recipientEmail}> (${options.documentType} ${options.documentNumber}) failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new BadGatewayException('The email could not be sent. Check the recipient address and the SMTP settings, then try again.');
    }

    const log = await record('SENT');
    this.logger.log(`Email sent to <${recipientEmail}> regarding ${options.documentType} #${options.documentNumber}`);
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

  /**
   * Retrieves the outbound email history for a given business document.
   */
  async getDocumentMailLogs(actor: MailActor, documentType: string, documentId: string) {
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
}
