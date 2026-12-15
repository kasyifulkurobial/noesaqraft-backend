import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
type Db = PrismaService | Prisma.TransactionClient;
declare const COMPANY_OWNED: {
    readonly tag: "tag";
    readonly utmCampaign: "campaign";
    readonly utmMedium: "medium";
    readonly utmSource: "source";
    readonly crmLostReason: "lost reason";
    readonly crmStage: "stage";
    readonly salesTeam: "sales team";
    readonly priceList: "price list";
    readonly paymentTerm: "payment term";
    readonly quotationTemplate: "quotation template";
    readonly activityType: "activity type";
    readonly subscriptionPlan: "subscription plan";
    readonly warehouse: "warehouse";
    readonly contact: "contact";
};
export type CompanyOwnedModel = keyof typeof COMPANY_OWNED;
export type OwnedRefs = Partial<Record<CompanyOwnedModel | 'user', Array<string | null | undefined> | undefined>>;
export declare function assertOwned(db: Db, scope: {
    tenantId: string;
    companyId: string;
}, refs: OwnedRefs): Promise<void>;
export {};
