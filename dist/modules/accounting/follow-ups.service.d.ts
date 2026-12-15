import type { DunningLevelDto, FollowUpLogDto, FollowUpPartnerDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { MailService } from '../../common/mail/mail.service';
import { PdfService } from '../../common/pdf/pdf.service';
import { CompanyProfileService } from '../../core/companies/company-profile.service';
import type { AccountingActor } from './accounts.service';
import type { SendFollowUpDto, UpdateDunningLevelDto } from './dto/analytic.dto';
export declare class FollowUpsService {
    private readonly prisma;
    private readonly audit;
    private readonly mail;
    private readonly pdf;
    private readonly companyProfile;
    constructor(prisma: PrismaService, audit: AuditService, mail: MailService, pdf: PdfService, companyProfile: CompanyProfileService);
    listLevels(actor: AccountingActor): Promise<DunningLevelDto[]>;
    updateLevel(actor: AccountingActor, id: string, dto: UpdateDunningLevelDto): Promise<DunningLevelDto>;
    list(actor: AccountingActor, search?: string): Promise<FollowUpPartnerDto[]>;
    send(actor: AccountingActor, partnerId: string, dto: SendFollowUpDto): Promise<FollowUpLogDto>;
    letter(actor: AccountingActor, partnerId: string, levelId?: string): Promise<{
        buffer: Buffer;
        filename: string;
    }>;
    private compose;
    logs(actor: AccountingActor, partnerId?: string): Promise<FollowUpLogDto[]>;
    private overdueInvoices;
}
