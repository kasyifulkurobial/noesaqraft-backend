import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser';
import { addressList } from '../../common/journal-settings';
import { UPLOAD_MAX_BYTES } from '@nusa-erp/core-manifest';
import { MailService } from '../../common/mail/mail.service';
import { packFile } from '../../common/uploads';
import { DomainEventsService, type OrderLifecycleEvent } from '../../core/events/domain-events.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { aliasesOf, incomingMailDomain } from './incoming-mail';
import { InvoicingPdfService } from './invoicing-pdf.service';
import { InvoicesService } from './invoices.service';

/** Larger messages are left in the mailbox; larger or other attachments are not stored */
const MAX_MESSAGE_BYTES = 20_000_000;
const ATTACHMENT_TYPES = /^(application\/pdf|image\/(png|jpe?g|gif|webp))$/;

const addressesOf = (value: AddressObject | AddressObject[] | undefined): string[] =>
  [value ?? []].flat().flatMap((o) => o.value.map((v) => v.address ?? '')).filter(Boolean);

/**
 * The email side of the sales and purchase journals (Odoo): "Send Copy To" mails a copy of posted and received documents, and the
 * journal's alias turns mail from a known vendor into a draft vendor bill with the files attached. Nothing is ever posted from mail.
 */
@Injectable()
export class JournalMailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JournalMailService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventsService,
    private readonly invoices: InvoicesService,
    private readonly pdf: InvoicingPdfService,
    private readonly mail: MailService,
  ) {}

  onModuleInit() {
    // Not awaited: posting must not wait for, or fail with, the mail server
    this.events.on('invoicing.document.posted', async (event) => {
      void this.sendPostedCopy(event).catch((err) => this.logger.warn(`Copy of document ${event.orderId} not sent: ${err?.message}`));
    });
    this.events.on('accounting.entry.posted', async (event) => {
      void this.sendEntryCopy(event).catch((err) => this.logger.warn(`Copy of journal entry ${event.orderId} not sent: ${err?.message}`));
    });
    if (!incomingMailDomain()) return;
    const minutes = Number(process.env.IMAP_POLL_MINUTES) || 5;
    this.timer = setInterval(() => void this.poll(), Math.max(1, minutes) * 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async sendPostedCopy({ tenantId, companyId, userId, orderId }: OrderLifecycleEvent): Promise<void> {
    const actor = { tenantId, companyId, userId };
    const doc = await this.prisma.invoice.findFirst({ where: { id: orderId, tenantId, companyId }, select: { documentType: true, documentNumber: true, journal: { select: { copyTo: true } } } });
    if (!doc) return;
    const customer = doc.documentType.startsWith('CUSTOMER');
    const journal = doc.journal ?? (await this.prisma.financialJournal.findFirst({ where: { companyId, code: customer ? 'INV' : 'BILL' }, select: { copyTo: true } }));
    const recipients = addressList(journal?.copyTo);
    if (!recipients.length) return;
    const { buffer, filename } = await this.pdf.invoicePdf(actor, orderId);
    await this.sendCopies(actor, recipients, orderId, doc.documentNumber ?? 'DRAFT', customer, 'has been posted', { buffer, filename });
  }

  private async sendEntryCopy({ tenantId, companyId, userId, orderId }: OrderLifecycleEvent): Promise<void> {
    const entry = await this.prisma.manualEntry.findFirst({
      where: { id: orderId, tenantId, companyId },
      include: { journal: { select: { code: true, copyTo: true } }, journalEntry: { select: { entryNumber: true } }, lines: { orderBy: { sequence: 'asc' }, include: { account: { select: { code: true, name: true } } } } },
    });
    const recipients = addressList(entry?.journal.copyTo);
    if (!entry || !recipients.length) return;
    const number = entry.journalEntry?.entryNumber ?? entry.journal.code;
    const bodyText = [
      `Journal entry ${number} (${entry.reference}) has been posted.`,
      ...entry.lines.map((l) => `${l.account.code} ${l.account.name}: debit ${l.debit.toFixed(2)}, credit ${l.credit.toFixed(2)}`),
    ].join('\n');
    for (const recipientEmail of recipients) {
      await this.mail.sendDocumentEmail({ tenantId, companyId, userId }, { recipientEmail, subject: `Journal entry ${number}`, bodyText, documentType: 'JOURNAL_ENTRY', documentId: orderId, documentNumber: number });
    }
  }

  private async sendCopies(
    actor: { tenantId: string; companyId: string; userId: string | null },
    recipients: string[],
    documentId: string,
    documentNumber: string,
    customer: boolean,
    what: string,
    attachment: { buffer: Buffer; filename: string } | null,
  ): Promise<void> {
    for (const recipientEmail of recipients) {
      try {
        await this.mail.sendDocumentEmail(actor, {
          recipientEmail,
          subject: `${customer ? 'Invoice' : 'Vendor bill'} ${documentNumber}`,
          bodyText: `${customer ? 'Invoice' : 'Vendor bill'} ${documentNumber} ${what}.`,
          documentType: customer ? 'INVOICE' : 'VENDOR_BILL',
          documentId,
          documentNumber,
          attachment,
        });
      } catch (err) {
        // The failure is already in the mail log; the other addresses still get their copy
        this.logger.warn(`Copy of ${documentNumber} to <${recipientEmail}> not sent: ${err instanceof Error ? err.message : err}`);
      }
    }
  }

  /** Reads the unread mail of the mailbox. A message is marked read only once its bill exists. */
  async poll(): Promise<void> {
    const domain = incomingMailDomain();
    if (!domain || this.running) return;
    this.running = true;
    const port = Number(process.env.IMAP_PORT) || 993;
    const client = new ImapFlow({
      host: process.env.IMAP_HOST!.trim(),
      port,
      secure: process.env.IMAP_SECURE ? process.env.IMAP_SECURE === 'true' : port === 993,
      auth: { user: process.env.IMAP_USER ?? '', pass: process.env.IMAP_PASS ?? '' },
      logger: false,
    });
    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');
      try {
        const unread = (await client.search({ seen: false }, { uid: true })) || [];
        for (const uid of unread) {
          try {
            const size = await client.fetchOne(String(uid), { size: true }, { uid: true });
            if (!size || (size.size ?? 0) > MAX_MESSAGE_BYTES) continue;
            const message = await client.fetchOne(String(uid), { source: true }, { uid: true });
            if (!message || !message.source) continue;
            if (await this.receive(await simpleParser(message.source), domain)) await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
          } catch (err) {
            this.logger.error(`Incoming message ${uid} failed: ${err instanceof Error ? err.message : err}`);
          }
        }
      } finally {
        lock.release();
      }
      await client.logout();
    } catch (err) {
      this.logger.error(`Incoming mail not read: ${err instanceof Error ? err.message : err}`);
    } finally {
      client.close();
      this.running = false;
    }
  }

  /**
   * One message. True when it became (or already is) a draft bill; false leaves it unread: not for an alias, or from nobody we know
   * (adding the sender's address to the vendor lets the next run pick it up).
   */
  async receive(message: ParsedMail, domain: string): Promise<boolean> {
    const delivered = message.headers.get('delivered-to');
    const recipients = [...addressesOf(message.to), ...addressesOf(message.cc), ...(typeof delivered === 'string' ? [delivered] : addressesOf(delivered as AddressObject | undefined))];
    const names = aliasesOf(recipients, domain);
    if (!names.length) return false;
    const journal = await this.prisma.financialJournal.findFirst({ where: { aliasName: { in: names }, type: 'PURCHASE', isActive: true } });
    if (!journal?.aliasOwnerId) return false;

    const sender = addressesOf(message.from)[0];
    const vendor = sender
      ? await this.prisma.contact.findFirst({
          where: { companyId: journal.companyId, isVendor: true, isActive: true, email: { equals: sender, mode: 'insensitive' } },
          orderBy: { createdAt: 'asc' },
        })
      : null;
    if (!vendor) {
      this.logger.warn(`Mail to ${names[0]}@${domain} from <${sender ?? 'unknown'}> left unread: no vendor has that email address`);
      return false;
    }

    const actor = { tenantId: journal.tenantId, companyId: journal.companyId, userId: journal.aliasOwnerId };
    const requestKey = `mail:${createHash('sha256').update(message.messageId ?? `${sender}|${message.subject}|${message.date?.toISOString()}`).digest('hex').slice(0, 64)}`;
    const existing = await this.prisma.invoice.findUnique({ where: { companyId_requestKey: { companyId: actor.companyId, requestKey } }, select: { id: true } });
    const billId =
      existing?.id ??
      (await this.invoices.create(actor, { documentType: 'VENDOR_BILL', partnerId: vendor.id, journalId: journal.id, lines: [], notes: `Received by email from ${sender}: ${message.subject ?? '(no subject)'}`.slice(0, 1000) }, requestKey)).id;

    const files = message.attachments.filter((a) => ATTACHMENT_TYPES.test(a.contentType) && a.size <= UPLOAD_MAX_BYTES).slice(0, 10);
    const stored = await this.prisma.chatterAttachment.count({ where: { companyId: actor.companyId, documentType: 'VENDOR_BILL', documentId: billId } });
    if (!stored && files.length) {
      await this.prisma.chatterAttachment.createMany({
        data: await Promise.all(files.map(async (f, i) => ({
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          documentType: 'VENDOR_BILL',
          documentId: billId,
          ...(await packFile({ fileName: f.filename ?? `attachment-${i + 1}`, mimeType: f.contentType, data: f.content })),
          uploadedById: actor.userId,
        }))),
      });
    }
    if (!existing) {
      const pdf = files.find((f) => f.contentType === 'application/pdf');
      void this.sendCopies(actor, addressList(journal.copyTo), billId, 'DRAFT', false, `was received from ${sender}`, pdf ? { buffer: pdf.content, filename: pdf.filename ?? 'bill.pdf' } : null);
    }
    return true;
  }
}
