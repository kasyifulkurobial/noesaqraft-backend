import { PrismaService } from '../prisma/prisma.service';
export interface CompanyDocumentHeader {
    name: string;
    code: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    npwp: string | null;
    isPkp: boolean;
    logo: Buffer | null;
    receiptHeader: string | null;
    receiptFooter: string | null;
}
type AddressParts = {
    street: string | null;
    street2: string | null;
    city: string | null;
    province: string | null;
    postalCode: string | null;
};
export declare function companyAddress(c: AddressParts): string | null;
export declare class CompanyProfileService {
    private readonly prisma;
    constructor(prisma: PrismaService);
    documentHeader(tenantId: string, companyId: string): Promise<CompanyDocumentHeader>;
}
export {};
