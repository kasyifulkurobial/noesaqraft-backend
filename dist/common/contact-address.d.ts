export type ContactAddressKind = 'CONTACT' | 'INVOICE' | 'DELIVERY' | 'OTHER';
export interface ContactAddressRow {
    type: string;
    isPrimary: boolean;
    street: string;
    street2?: string | null;
    city: string;
    province: string;
    postalCode: string;
}
export declare function pickAddress<T extends ContactAddressRow>(rows: T[], kind: ContactAddressKind): T | null;
export declare function addressLine(a: ContactAddressRow | null | undefined): string | null;
