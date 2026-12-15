import { PrismaService } from '../../core/prisma/prisma.service';
import { PdfService } from '../../common/pdf/pdf.service';
import { InvoicesService, InvoicingActor } from './invoices.service';
import { PaymentsService } from './payments.service';
import { CompanyProfileService } from '../../core/companies/company-profile.service';
export declare class InvoicingPdfService {
    private readonly prisma;
    private readonly pdf;
    private readonly invoices;
    private readonly payments;
    private readonly companyProfile;
    constructor(prisma: PrismaService, pdf: PdfService, invoices: InvoicesService, payments: PaymentsService, companyProfile: CompanyProfileService);
    invoicePdf(actor: InvoicingActor, id: string): Promise<{
        buffer: Buffer;
        filename: string;
    }>;
    paymentPdf(actor: InvoicingActor, id: string): Promise<{
        buffer: Buffer;
        filename: string;
    }>;
    private company;
}
