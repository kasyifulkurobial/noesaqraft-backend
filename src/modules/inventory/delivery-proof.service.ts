import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { StockOperationDetailDto } from '@nusa-erp/core-manifest';
import { MailService } from '../../common/mail/mail.service';
import { readDataUri, readImageUpload } from '../../common/uploads';
import { AuditService } from '../../core/audit/audit.service';
import { ChatterService } from '../../core/collaboration/chatter.service';
import { CompanyProfileService } from '../../core/companies/company-profile.service';
import { DomainEventsService } from '../../core/events/domain-events.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { SignOperationDto } from './dto/inventory.dto';
import type { InventoryActor } from './inventory-access';
import { InventoryPdfService } from './inventory-pdf.service';
import { ShipmentsService } from './shipments.service';
import { StockOperationsService } from './stock-operations.service';

const DOCUMENT_TYPE = 'STOCK_OPERATION';

function slipEmailBody(op: StockOperationDetailDto, recipient: string, companyName: string): string {
  const details = [
    `- No. Surat Jalan: ${op.documentNumber}`,
    ...(op.salesOrderNumber ? [`- No. Pesanan: ${op.salesOrderNumber}`] : []),
    ...(op.carrierName ? [`- Pengiriman: ${op.carrierName}`] : []),
    ...(op.trackingReference ? [`- No. Resi: ${op.trackingReference}`] : []),
    ...(op.trackingUrl ? [`- Lacak kiriman: ${op.trackingUrl}`] : []),
  ].join('\n');
  return `Yth. Bapak/Ibu ${recipient},\n\nPesanan Anda sudah kami kirim dengan rincian berikut. Surat jalan terlampir.\n${details}\n\nTerima kasih.\n\nSalam hormat,\n${companyName}`;
}

/** Proof of a delivery: the signature of who received it and the delivery slip emailed to the customer (Odoo stock.picking) */
@Injectable()
export class DeliveryProofService implements OnModuleInit {
  private readonly logger = new Logger(DeliveryProofService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: DomainEventsService,
    private readonly operations: StockOperationsService,
    private readonly pdf: InventoryPdfService,
    private readonly chatter: ChatterService,
    private readonly mail: MailService,
    private readonly companyProfile: CompanyProfileService,
    private readonly shipments: ShipmentsService,
  ) {}

  onModuleInit(): void {
    this.events.on('inventory.operation.validated', async (e) => {
      // First, so that the slip and its email carry the tracking number
      await this.shipments.bookOnValidation(e, e.orderId);
      const op = await this.prisma.stockOperation.findFirst({ where: { id: e.orderId, companyId: e.companyId }, select: { type: true, returnOfId: true, partnerId: true } });
      // A return to a vendor is a delivery too, but not one a customer waits for
      if (op?.type !== 'DELIVERY' || op.returnOfId || !op.partnerId) return;
      // Not awaited: the mail server may take seconds, and the stock is posted either way
      void this.sendSlip(e, e.orderId).catch((err) => this.reportUnsent(e, e.orderId, err));
    });
  }

  async sign(actor: InventoryActor, id: string, dto: SignOperationDto): Promise<StockOperationDetailDto> {
    const op = await this.operations.getOperation(actor, id);
    if (op.type !== 'DELIVERY') throw new BadRequestException('Only a delivery can be signed for');
    if (op.status === 'CANCELLED') throw new BadRequestException('A cancelled delivery cannot be signed');
    const { data } = await readImageUpload(readDataUri(dto.image).data, 'signature');
    try {
      await this.prisma.stockOperationSignature.create({ data: { operationId: id, signerName: dto.signerName, image: data, createdById: actor.userId } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('This delivery is already signed');
      throw err;
    }
    await this.audit.log({ ...actor, action: 'inventory.operation.signed', entity: 'StockOperation', entityId: id, payload: { documentNumber: op.documentNumber, signerName: dto.signerName } });
    await this.attachSignedSlip(actor, op, dto.signerName);
    return this.operations.getOperation(actor, id);
  }

  async signatureImage(actor: InventoryActor, id: string): Promise<Buffer> {
    const row = await this.prisma.stockOperationSignature.findFirst({ where: { operationId: id, operation: { tenantId: actor.tenantId, companyId: actor.companyId } }, select: { image: true } });
    if (!row) throw new NotFoundException('This delivery is not signed');
    return Buffer.from(row.image);
  }

  /** Emails the delivery slip to the customer, or to the company the contact belongs to when it has no address of its own */
  async sendSlip(actor: InventoryActor, id: string): Promise<{ recipientEmail: string }> {
    const op = await this.operations.getOperation(actor, id);
    if (op.type !== 'DELIVERY' || op.status !== 'DONE') throw new BadRequestException('Only a delivery that is done can be emailed');
    const partner = op.partnerId
      ? await this.prisma.contact.findFirst({ where: { id: op.partnerId, companyId: actor.companyId }, select: { name: true, email: true, parentContact: { select: { email: true } } } })
      : null;
    const recipientEmail = partner?.email?.trim() || partner?.parentContact?.email?.trim();
    if (!partner || !recipientEmail) throw new BadRequestException('The customer has no email address. Add one to the contact and send it again');
    const [company, attachment] = await Promise.all([this.companyProfile.documentHeader(actor.tenantId, actor.companyId), this.pdf.operationPdf(actor, id, 'delivery')]);
    await this.mail.sendDocumentEmail(actor, {
      recipientEmail,
      recipientName: partner.name,
      subject: `Surat Jalan ${op.documentNumber} - ${company.name}`,
      bodyText: slipEmailBody(op, partner.name, company.name),
      documentType: DOCUMENT_TYPE,
      documentId: id,
      documentNumber: op.documentNumber,
      attachment,
    });
    await this.audit.log({ ...actor, action: 'inventory.operation.emailed', entity: 'StockOperation', entityId: id, payload: { documentNumber: op.documentNumber, recipientEmail } });
    return { recipientEmail };
  }

  /** What was signed for, as it was at that moment. The signature itself counts when this copy cannot be made. */
  private async attachSignedSlip(actor: InventoryActor, op: StockOperationDetailDto, signerName: string): Promise<void> {
    try {
      const author = { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId! };
      const on = { documentType: DOCUMENT_TYPE, documentId: op.id };
      const { buffer, filename } = await this.pdf.operationPdf(actor, op.id, 'delivery');
      const file = await this.chatter.createAttachment(author, { ...on, fileName: filename.replace('.pdf', '-signed.pdf'), fileSize: buffer.length, mimeType: 'application/pdf', fileData: `data:application/pdf;base64,${buffer.toString('base64')}` });
      await this.chatter.createMessage(author, { ...on, messageType: 'NOTE', body: `Delivery signed by ${signerName}`, attachmentIds: [file.id] });
    } catch (err) {
      this.logger.error(`Signed slip of ${op.documentNumber} was not attached: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** A mail the server refused is in the mail log already; a customer without an address is not */
  private async reportUnsent(actor: InventoryActor, id: string, err: unknown): Promise<void> {
    if (!(err instanceof BadRequestException)) {
      this.logger.warn(`Delivery slip of operation ${id} was not emailed: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    await this.prisma.chatterMessage
      .create({ data: { tenantId: actor.tenantId, companyId: actor.companyId, documentType: DOCUMENT_TYPE, documentId: id, messageType: 'NOTE', body: `The delivery slip was not emailed. ${err.message}.`, authorId: null } })
      .catch((e) => this.logger.error(`Note on operation ${id} failed: ${e instanceof Error ? e.message : String(e)}`));
  }
}
