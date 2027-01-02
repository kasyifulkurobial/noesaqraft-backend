import { Prisma } from '@prisma/client';
import type { PartnerWarningDto, PartnerWarningKind } from '@nusa-erp/core-manifest';
import type { PrismaService } from '../core/prisma/prisma.service';

const select = { name: true, parentContactId: true, saleWarning: true, purchaseWarning: true, transferWarning: true } satisfies Prisma.ContactSelect;
const COLUMN = { sale: 'saleWarning', purchase: 'purchaseWarning', transfer: 'transferWarning' } as const;

/** The messages to show on a document of a contact: those of the company it belongs to first, then its own */
export async function partnerWarnings(db: Prisma.TransactionClient | PrismaService, companyId: string, contactId: string, kind: PartnerWarningKind): Promise<PartnerWarningDto[]> {
  const own = await db.contact.findFirst({ where: { id: contactId, companyId }, select });
  const parent = own?.parentContactId ? await db.contact.findFirst({ where: { id: own.parentContactId, companyId }, select }) : null;
  return [parent, own].flatMap((c) => {
    const message = c?.[COLUMN[kind]];
    return message ? [{ name: c.name, message }] : [];
  });
}
