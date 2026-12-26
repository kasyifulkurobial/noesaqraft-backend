import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { MailService } from '../../common/mail/mail.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { PdfService, taxRowsFor } from '../../common/pdf/pdf.service';
import { InvoicesService, InvoicingActor } from './invoices.service';
import { PaymentsService } from './payments.service';
import { BatchPaymentsService } from './batch-payments.service';
import { CompanyProfileService } from '../../core/companies/company-profile.service';
import { computePaymentSchedule, describeTaxId, type PaymentTermDelayType } from '@nusa-erp/core-manifest';
import { Prisma } from '@prisma/client';
import { SendInvoiceDto } from './dto/invoicing.dto';
import { formatIdr } from './invoicing.constants';
import { TaxesService } from '../../core/taxes/taxes.service';

const TITLES = {
  CUSTOMER_INVOICE: 'FAKTUR PENJUALAN',
  CUSTOMER_CREDIT_NOTE: 'NOTA KREDIT PELANGGAN',
  VENDOR_BILL: 'TAGIHAN VENDOR',
  VENDOR_CREDIT_NOTE: 'NOTA KREDIT VENDOR',
} as const;

const NOT_TAX_DOCUMENT = 'Dokumen ini bukan Faktur Pajak dan tidak memuat perhitungan PPN/PPh.';

const idDate = (iso: string) => new Date(iso).toLocaleDateString('id-ID', { year: 'numeric', month: 'long', day: 'numeric' });

/** PDFs are rendered from stored document snapshots, never from the current product catalog. */
@Injectable()
export class InvoicingPdfService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pdf: PdfService,
    private readonly invoices: InvoicesService,
    private readonly payments: PaymentsService,
    private readonly batches: BatchPaymentsService,
    private readonly companyProfile: CompanyProfileService,
    private readonly taxes: TaxesService,
    private readonly mail: MailService,
  ) {}

  /** Mail a posted document with its PDF; the history of the document shows who sent it to whom */
  async sendInvoice(actor: InvoicingActor, id: string, dto: SendInvoiceDto): Promise<{ sentAt: string }> {
    const inv = await this.invoices.get(actor, id);
    if (inv.status !== 'POSTED' || !inv.documentType.startsWith('CUSTOMER')) throw new BadRequestException('Only a posted invoice or credit note can be sent to the customer');
    const attachment = dto.attachPdf === false ? null : await this.invoicePdf(actor, id);
    const recipientName = dto.recipientName || inv.partnerName;
    const result = await this.mail.sendDocumentEmail(actor, {
      recipientEmail: dto.recipientEmail,
      recipientName,
      subject: dto.subject,
      bodyText: dto.bodyText,
      documentType: 'INVOICE',
      documentId: id,
      documentNumber: inv.documentNumber!,
      attachment,
    });
    await this.prisma.chatterMessage.create({
      data: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        documentType: 'INVOICE',
        documentId: id,
        messageType: 'MESSAGE',
        body: `Sent by email to ${recipientName} <${dto.recipientEmail}>\nSubject: ${dto.subject}${attachment ? `\nAttachment: ${attachment.filename}` : ''}`,
        authorId: actor.userId,
      },
    });
    return { sentAt: result.sentAt };
  }

  async invoicePdf(actor: InvoicingActor, id: string): Promise<{ buffer: Buffer; filename: string }> {
    const inv = await this.invoices.get(actor, id);
    const company = await this.company(actor);
    const isCustomer = inv.documentType.startsWith('CUSTOMER');
    const number = inv.documentNumber ?? 'DRAF';
    const buffer = await this.pdf.generateCommercialDocumentPdf({
      documentType: inv.documentType,
      documentTitle: inv.isDownPayment && inv.documentType === 'CUSTOMER_INVOICE' ? 'FAKTUR UANG MUKA' : inv.isReceipt ? 'KUITANSI PEMBELIAN' : TITLES[inv.documentType],
      documentNumber: inv.status === 'DRAFT' ? `${number} (BELUM DIPOSTING)` : inv.status === 'CANCELLED' ? `${number} (DIBATALKAN)` : number,
      date: idDate(inv.invoiceDate),
      validOrArrivalDateLabel: 'Jatuh Tempo',
      validOrArrivalDate: inv.dueDate ? idDate(inv.dueDate) : null,
      company,
      partner: {
        label: isCustomer ? 'Pelanggan' : 'Vendor',
        name: inv.partnerName,
        address: inv.partnerAddressSnapshot,
        reference: inv.vendorReference,
        taxId: describeTaxId(inv.partnerTaxIdTypeSnapshot, inv.partnerTaxIdSnapshot),
      },
      creatorName: inv.createdByName,
      currencyCode: inv.currencyCode,
      lines: inv.lines.map((l) => ({
        sequence: l.sequence,
        productName: l.productNameSnapshot,
        sku: l.productSkuSnapshot,
        description: l.description,
        quantity: Number(l.quantity),
        uom: l.uomNameSnapshot ?? '',
        unitPrice: Number(l.unitPrice),
        discountPercent: Number(l.discountPercent),
        totalAmount: Number(l.totalAmount),
      })),
      subtotal: Number(inv.subtotal),
      discountTotal: Number(inv.discountTotal),
      taxRows: taxRowsFor(inv.lines, inv.untaxedTotal),
      roundingAmount: Number(inv.cashRoundingAmount),
      totalAmount: Number(inv.totalAmount),
      summaryRows:
        inv.status === 'POSTED'
          ? [
              { label: 'Telah Dibayar / Dikreditkan:', amount: Number(inv.amountPaid) },
              { label: 'SISA TAGIHAN:', amount: Number(inv.amountDue), bold: true },
            ]
          : [],
      notes: [inv.originDocumentNumber ? `Dokumen sumber: ${inv.originDocumentNumber}` : null, inv.paymentReference ? `Referensi pembayaran: ${inv.paymentReference}` : null, inv.deliveryAddress ? `Alamat pengiriman: ${inv.deliveryAddress}` : null, inv.deliveryDate ? `Tanggal pengiriman: ${idDate(inv.deliveryDate)}` : null, inv.incoterm ? `Incoterm: ${[inv.incoterm, inv.incotermLocation].filter(Boolean).join(' ')}` : null, inv.notes, ...(await this.termNotes(actor, inv)), ...(await this.legalNotes(actor, inv.lines)), ...(isCustomer ? await this.positionNotes(actor, inv) : [])].filter(Boolean).join('\n') || null,
      footerNote: NOT_TAX_DOCUMENT,
    });
    return { buffer, filename: `${number.replace(/\//g, '-')}.pdf` };
  }

  /** The payment term's text, the early payment discount and, when asked for, the installment dates (Odoo invoice report) */
  private async termNotes(actor: InvoicingActor, inv: Awaited<ReturnType<InvoicesService['get']>>): Promise<string[]> {
    if (!inv.paymentTermId || inv.documentType.endsWith('CREDIT_NOTE')) return [];
    const term = await this.prisma.paymentTerm.findFirst({
      where: { id: inv.paymentTermId, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { lines: { orderBy: { sequence: 'asc' } } },
    });
    if (!term) return [];
    const discount = inv.earlyDiscount
      ? `Diskon bayar lebih awal: bayar ${formatIdr(new Prisma.Decimal(inv.earlyDiscount.due))} jika dibayar paling lambat ${idDate(inv.earlyDiscount.date)}.`
      : null;
    const installments =
      term.displayOnInvoice && term.lines.length > 1
        ? computePaymentSchedule({ lines: term.lines.map((l) => ({ ...l, value: l.value.toFixed(2), delayType: l.delayType as PaymentTermDelayType | null })) }, Number(inv.totalAmount), inv.invoiceDate).map(
            (s, i) => `Angsuran ${i + 1}: ${formatIdr(new Prisma.Decimal(s.amount))}, jatuh tempo ${idDate(s.dueDate)}.`,
          )
        : [];
    return [term.note, discount, ...installments].filter((n): n is string => Boolean(n));
  }

  /** Legal mentions of the taxes on the document, each once */
  private async legalNotes(actor: InvoicingActor, lines: Array<{ taxCodeId?: string | null }>): Promise<string[]> {
    const ids = lines.map((l) => l.taxCodeId).filter((v): v is string => Boolean(v));
    if (!ids.length) return [];
    const codes = await this.prisma.taxCode.findMany({ where: { companyId: actor.companyId, id: { in: ids }, legalNotes: { not: null } }, select: { legalNotes: true } });
    return [...new Set(codes.map((c) => c.legalNotes!))];
  }

  /** Foreign tax ID and legal note of the fiscal position of the document, or else of the customer */
  // shortcut: read from the current position like the tax legal notes, snapshot on posting if a reprint must never change
  private async positionNotes(actor: InvoicingActor, inv: { partnerId: string; fiscalPositionId: string | null }): Promise<string[]> {
    const position = inv.fiscalPositionId
      ? await this.prisma.fiscalPosition.findFirst({ where: { id: inv.fiscalPositionId, companyId: actor.companyId } })
      : (await this.taxes.fiscalMapper(actor.tenantId, actor.companyId, inv.partnerId)).position;
    return [position?.foreignVat ? `ID Pajak: ${position.foreignVat}` : null, position?.note ?? null].filter((n): n is string => Boolean(n));
  }

  async paymentPdf(actor: InvoicingActor, id: string): Promise<{ buffer: Buffer; filename: string }> {
    const p = await this.payments.get(actor, id);
    if (p.status === 'DRAFT') throw new BadRequestException('Confirm the payment before printing its receipt');
    const company = await this.company(actor);
    const active = p.allocations.filter((a) => a.status === 'ACTIVE' || p.status === 'CANCELLED');
    const buffer = await this.pdf.generateCommercialDocumentPdf({
      documentType: 'PAYMENT_RECEIPT',
      documentTitle: p.direction === 'INBOUND' ? 'TANDA TERIMA PEMBAYARAN' : 'BUKTI PENGELUARAN KAS/BANK',
      documentNumber: p.status === 'CANCELLED' ? `${p.paymentNumber} (DIBATALKAN)` : p.paymentNumber,
      date: idDate(p.paymentDate),
      validOrArrivalDateLabel: 'Jurnal',
      validOrArrivalDate: `${p.journalCode} — ${p.journalName}`,
      company,
      partner: { label: p.partnerType === 'CUSTOMER' ? 'Pelanggan' : 'Vendor', name: p.partnerName, reference: p.reference },
      creatorName: p.createdByName,
      currencyCode: 'IDR',
      lines: active.map((a, i) => ({
        sequence: i + 1,
        productName: `Pelunasan ${a.invoiceNumber ?? ''}`.trim(),
        quantity: 1,
        uom: '',
        unitPrice: Number(a.amount),
        discountPercent: 0,
        totalAmount: Number(a.amount),
      })),
      subtotal: Number(p.amount),
      discountTotal: 0,
      totalAmount: Number(p.amount),
      notes: 'Pembayaran tercatat di sistem. Dokumen ini tidak membuktikan dana telah diterima bank (belum direkonsiliasi).',
      footerNote: NOT_TAX_DOCUMENT,
    });
    return { buffer, filename: `${p.paymentNumber.replace(/\//g, '-')}.pdf` };
  }

  /** The list handed to the bank: who gets how much, on which account */
  async batchPdf(actor: InvoicingActor, id: string): Promise<{ buffer: Buffer; filename: string }> {
    const b = await this.batches.get(actor, id);
    const payments = b.payments.filter((p) => p.status !== 'CANCELLED');
    const accounts = await this.prisma.payment.findMany({ where: { id: { in: payments.map((p) => p.id) } }, select: { id: true, partnerBankAccount: true } });
    const accountOf = new Map(accounts.map((a) => [a.id, a.partnerBankAccount]));
    const amount = Number(b.amount);
    const buffer = await this.pdf.generateCommercialDocumentPdf({
      documentType: 'BATCH_PAYMENT',
      documentTitle: b.direction === 'OUTBOUND' ? 'DAFTAR PEMBAYARAN BANK' : 'DAFTAR PENERIMAAN BANK',
      documentNumber: b.name,
      date: idDate(b.date),
      validOrArrivalDateLabel: 'Metode',
      validOrArrivalDate: b.methodLine,
      company: await this.company(actor),
      partner: { label: 'Bank', name: `${b.journalCode} — ${b.journalName}` },
      creatorName: b.createdByName,
      currencyCode: 'IDR',
      lines: payments.map((p, i) => {
        const account = accountOf.get(p.id);
        return {
          sequence: i + 1,
          productName: p.partnerName,
          description: [p.paymentNumber, account ? `${account.bankName} ${account.accountNumber} a.n. ${account.accountHolder}` : null, p.reference].filter(Boolean).join(' · '),
          quantity: 1,
          uom: '',
          unitPrice: Number(p.amount),
          discountPercent: 0,
          totalAmount: Number(p.amount),
        };
      }),
      subtotal: amount,
      discountTotal: 0,
      totalAmount: amount,
      notes: null,
      footerNote: NOT_TAX_DOCUMENT,
    });
    return { buffer, filename: `${b.name.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf` };
  }

  private async company(actor: InvoicingActor) {
    const c = await this.companyProfile.documentHeader(actor.tenantId, actor.companyId);
    return { name: c.name, code: c.code, address: c.address, phone: c.phone, email: c.email, npwp: c.npwp, logo: c.logo };
  }
}

