import { BadRequestException, Injectable } from '@nestjs/common';
import type { TaxIdentity } from '@nusa-erp/core-manifest';
import { Prisma } from '@prisma/client';
import { documentDateOf } from '../../common/document-date';
import { PrismaService } from '../../core/prisma/prisma.service';
import { ContactProfileDto, CreateContactBankAccountDto, CreateContactDto } from './dto/create-contact.dto';
import { UpdateContactDto } from './dto/update-contact.dto';

export interface FindContactsOptions {
  tenantId: string;
  companyId: string;
  skip: number;
  take: number;
  where: Prisma.ContactWhereInput;
  orderBy: Prisma.ContactOrderByWithRelationInput;
}

/** Columns of the shared profile fields; what the request leaves out stays undefined, an empty text or null empties the column */
function profileColumns(dto: ContactProfileDto) {
  const text = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
  const ref = (v: string | null | undefined) => (v === undefined ? undefined : v || null);
  return {
    jobPosition: text(dto.jobPosition),
    industry: text(dto.industry),
    memberLevelId: ref(dto.memberLevelId),
    companyRegistry: text(dto.companyRegistry),
    salespersonId: ref(dto.salespersonId),
    customerPaymentTermId: ref(dto.customerPaymentTermId),
    customerPaymentMethod: text(dto.customerPaymentMethod),
    priceListId: ref(dto.priceListId),
    deliveryCarrierId: ref(dto.deliveryCarrierId),
    avalaraPartnerCode: text(dto.avalaraPartnerCode),
    avalaraExemption: ref(dto.avalaraExemption),
    buyerId: ref(dto.buyerId),
    receiptReminderEmail: dto.receiptReminderEmail,
    reminderDateBeforeReceipt: dto.reminderDateBeforeReceipt,
    supplierCurrency: text(dto.supplierCurrency),
    tax1099Box: ref(dto.tax1099Box),
    receivableAccountId: ref(dto.receivableAccountId),
    payableAccountId: ref(dto.payableAccountId),
    autopostBills: dto.autopostBills,
    ignoreAbnormalInvoiceAmount: dto.ignoreAbnormalInvoiceAmount,
    ignoreAbnormalInvoiceDate: dto.ignoreAbnormalInvoiceDate,
    invoiceSendingMethod: ref(dto.invoiceSendingMethod),
    invoiceEdiFormat: ref(dto.invoiceEdiFormat),
    usePartnerCreditLimit: dto.usePartnerCreditLimit,
    peppolScheme: ref(dto.peppolScheme),
    peppolId: text(dto.peppolId),
    saleWarning: text(dto.saleWarning),
    purchaseWarning: text(dto.purchaseWarning),
    transferWarning: text(dto.transferWarning),
    followUpMode: dto.followUpMode,
    followUpUserId: ref(dto.followUpUserId),
    nextFollowUpDate: dto.nextFollowUpDate ? documentDateOf(dto.nextFollowUpDate.slice(0, 10), 'next reminder date') : dto.nextFollowUpDate === undefined ? undefined : null,
  };
}

function normalizeBankAccounts(items: CreateContactBankAccountDto[]) {
  const valid = items
    .map((b) => ({
      bankId: b.bankId || null,
      bankName: b.bankName.trim(),
      accountNumber: b.accountNumber.trim(),
      accountHolder: b.accountHolder.trim(),
      branch: b.branch?.trim() || null,
      currency: b.currency?.trim() || 'IDR',
      allowOutPayment: b.allowOutPayment !== false,
      isPrimary: Boolean(b.isPrimary),
      isActive: b.isActive !== false,
    }))
    .filter((b) => b.bankName && b.accountNumber && b.accountHolder);

  if (valid.length === 0) return [];
  // The same account twice on one contact is refused (Odoo: unique sanitized account number per partner)
  const seen = new Set<string>();
  for (const b of valid) {
    const key = b.accountNumber.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
    if (seen.has(key)) throw new BadRequestException(`The bank account ${b.accountNumber} is listed twice for this contact`);
    seen.add(key);
  }
  const primaryIdx = valid.findIndex((b) => b.isPrimary);
  const effectivePrimaryIdx = primaryIdx >= 0 ? primaryIdx : 0;
  return valid.map((b, i) => ({
    ...b,
    isPrimary: i === effectivePrimaryIdx,
  }));
}

@Injectable()
export class ContactsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async count(where: Prisma.ContactWhereInput): Promise<number> {
    return this.prisma.contact.count({ where });
  }

  async findMany(options: FindContactsOptions) {
    return this.prisma.contact.findMany({
      where: options.where,
      skip: options.skip,
      take: options.take,
      orderBy: options.orderBy,
      include: {
        parentContact: {
          select: { id: true, name: true, type: true },
        },
        addresses: {
          where: { isPrimary: true },
          take: 1,
          select: { city: true, province: true, street: true },
        },
        tags: { select: { tag: { select: { id: true, name: true, colorHex: true } } } },
        memberLevel: { select: { id: true, name: true } },
        image: { select: { updatedAt: true } },
      },
    });
  }

  async findById(tenantId: string, companyId: string, id: string) {
    return this.prisma.contact.findFirst({
      where: {
        id,
        tenantId,
        companyId,
      },
      include: {
        addresses: {
          orderBy: { isPrimary: 'desc' },
        },
        bankAccounts: {
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        },
        vendorPaymentTerm: { select: { name: true } },
        customerPaymentTerm: { select: { name: true } },
        priceList: { select: { name: true } },
        deliveryCarrier: { select: { name: true } },
        fiscalPosition: { select: { name: true } },
        memberLevel: { select: { name: true } },
        salesperson: { select: { fullName: true } },
        buyer: { select: { fullName: true } },
        receivableAccount: { select: { code: true, name: true } },
        payableAccount: { select: { code: true, name: true } },
        followUpUser: { select: { fullName: true } },
        image: { select: { updatedAt: true } },
        parentContact: {
          select: { id: true, name: true, type: true, email: true, phone: true },
        },
        tags: { select: { tag: { select: { id: true, name: true, colorHex: true } } } },
        subContacts: {
          where: { isActive: true },
          select: {
            id: true,
            name: true,
            type: true,
            email: true,
            phone: true,
            mobile: true,
            jobPosition: true,
            isActive: true,
            image: { select: { updatedAt: true } },
          },
          orderBy: { name: 'asc' },
        },
      },
    });
  }

  async findParentCandidate(tenantId: string, companyId: string, id: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    return db.contact.findFirst({
      where: {
        id,
        tenantId,
        companyId,
      },
      select: {
        id: true,
        parentContactId: true,
        isActive: true,
      },
    });
  }

  async findAncestor(id: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    return db.contact.findUnique({
      where: { id },
      select: { parentContactId: true },
    });
  }

  async createWithAddress(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateContactDto,
    tax: TaxIdentity,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.contact.create({
        data: {
          tenantId,
          companyId,
          type: dto.type,
          name: dto.name.trim(),
          email: dto.email?.trim().toLowerCase() || null,
          phone: dto.phone?.trim() || null,
          mobile: dto.mobile?.trim() || null,
          website: dto.website?.trim() || null,
          parentContactId: dto.parentContactId || null,
          isCustomer: dto.isCustomer ?? false,
          isVendor: dto.isVendor ?? false,
          notes: dto.notes?.trim() || null,
          fiscalPositionId: dto.fiscalPositionId || null,
          internalReference: dto.internalReference?.trim() || null,
          vendorPaymentTermId: dto.vendorPaymentTermId || null,
          vendorPaymentMethod: dto.vendorPaymentMethod?.trim() || null,
          // A credit limit belongs to a customer
          creditLimit: new Prisma.Decimal(dto.isCustomer ? (dto.creditLimit ?? 0) : 0),
          ...profileColumns(dto),
          ...tax,
          isActive: true,
          createdById: userId,
        },
      });

      if (dto.address) {
        await tx.contactAddress.create({
          data: {
            tenantId,
            contactId: created.id,
            label: dto.address.label || 'Head office',
            street: dto.address.street.trim(),
            street2: dto.address.street2?.trim() || null,
            city: dto.address.city.trim(),
            province: (dto.address.province ?? '').trim(),
            postalCode: (dto.address.postalCode ?? '').trim(),
            countryCode: dto.address.countryCode || 'ID',
            // The main address is the primary one; further addresses go in extraAddresses
            isPrimary: true,
          },
        });
      }

      if (dto.extraAddresses?.length) {
        await tx.contactAddress.createMany({ data: dto.extraAddresses.map((a) => ({
                tenantId,
                contactId: created.id,
                type: a.type ?? 'CONTACT',
                label: a.label || 'Address',
                street: a.street.trim(),
                street2: a.street2?.trim() || null,
                city: a.city.trim(),
                province: (a.province ?? '').trim(),
                postalCode: (a.postalCode ?? '').trim(),
                countryCode: a.countryCode || 'ID',
                isPrimary: false,
              })) });
      }
      if (dto.tagIds?.length) {
        await tx.contactTag.createMany({ data: Array.from(new Set(dto.tagIds)).map((tagId) => ({ contactId: created.id, tagId })) });
      }

      if (dto.bankAccounts && dto.bankAccounts.length > 0) {
        const normalized = normalizeBankAccounts(dto.bankAccounts);
        if (normalized.length > 0) {
          await tx.contactBankAccount.createMany({
            data: normalized.map((b) => ({
              tenantId,
              companyId,
              contactId: created.id,
              bankId: b.bankId,
              bankName: b.bankName,
              accountNumber: b.accountNumber,
              accountHolder: b.accountHolder,
              branch: b.branch,
              currency: b.currency,
              allowOutPayment: b.allowOutPayment,
              isPrimary: b.isPrimary,
              isActive: b.isActive,
            })),
          });
        }
      }

      return created;
    });
  }

  async updateWithAddress(
    tenantId: string,
    companyId: string,
    id: string,
    userId: string,
    dto: UpdateContactDto,
    tax?: TaxIdentity,
    /** Runs first inside the transaction, after the parent-change lock (the cycle check lives here) */
    guard?: (tx: Prisma.TransactionClient) => Promise<void>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      if (guard) {
        // Parent changes of one company are serialised: two updates (A under B, B under A) can no longer both pass the cycle check
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`contact-parent:${tenantId}:${companyId}`}))`;
      }
      // Lock the contact row so concurrent updates to its primary address or bank accounts cannot see stale primary state
      await tx.$queryRaw`SELECT "id" FROM "mod_contacts" WHERE "id" = ${id} AND "tenantId" = ${tenantId} AND "companyId" = ${companyId} FOR UPDATE`;
      if (guard) {
        await guard(tx);
      }
      const updateData: Prisma.ContactUncheckedUpdateInput = {
        updatedById: userId,
        ...profileColumns(dto),
      };

      if (dto.type !== undefined) updateData.type = dto.type;
      if (dto.name !== undefined) updateData.name = dto.name.trim();
      if (dto.email !== undefined) updateData.email = dto.email ? dto.email.trim().toLowerCase() : null;
      if (dto.phone !== undefined) updateData.phone = dto.phone ? dto.phone.trim() : null;
      if (dto.mobile !== undefined) updateData.mobile = dto.mobile ? dto.mobile.trim() : null;
      if (dto.website !== undefined) updateData.website = dto.website ? dto.website.trim() : null;
      if (dto.parentContactId !== undefined) updateData.parentContactId = dto.parentContactId || null;
      if (dto.isCustomer !== undefined) updateData.isCustomer = dto.isCustomer;
      if (dto.isVendor !== undefined) updateData.isVendor = dto.isVendor;
      if (dto.notes !== undefined) updateData.notes = dto.notes ? dto.notes.trim() : null;
      if (dto.creditLimit !== undefined) updateData.creditLimit = new Prisma.Decimal(dto.creditLimit);
      if (dto.internalReference !== undefined) updateData.internalReference = dto.internalReference?.trim() || null;
      if (dto.vendorPaymentMethod !== undefined) updateData.vendorPaymentMethod = dto.vendorPaymentMethod?.trim() || null;
      if (dto.vendorPaymentTermId !== undefined) updateData.vendorPaymentTermId = dto.vendorPaymentTermId || null;
      if (dto.fiscalPositionId !== undefined) updateData.fiscalPositionId = dto.fiscalPositionId || null;
      if (tax) Object.assign(updateData, tax);

      const updated = await tx.contact.update({
        where: { id, tenantId, companyId },
        data: updateData,
      });

      // An explicit null clears the main address (an empty address box in the form)
      if (dto.address === null) {
        await tx.contactAddress.deleteMany({ where: { tenantId, contactId: id, isPrimary: true } });
      } else if (dto.address) {
        const existingPrimary = await tx.contactAddress.findFirst({
          where: { contactId: id, isPrimary: true },
        });

        if (existingPrimary) {
          await tx.contactAddress.update({
            where: { id: existingPrimary.id },
            data: {
              label: dto.address.label || existingPrimary.label,
              street: dto.address.street.trim(),
              street2: dto.address.street2?.trim() || null,
              city: dto.address.city.trim(),
              province: (dto.address.province ?? '').trim(),
              postalCode: (dto.address.postalCode ?? '').trim(),
              countryCode: dto.address.countryCode || 'ID',
            },
          });
        } else {
          await tx.contactAddress.create({
            data: {
              tenantId,
              contactId: id,
              label: dto.address.label || 'Head office',
              street: dto.address.street.trim(),
              street2: dto.address.street2?.trim() || null,
              city: dto.address.city.trim(),
              province: (dto.address.province ?? '').trim(),
              postalCode: (dto.address.postalCode ?? '').trim(),
              countryCode: dto.address.countryCode || 'ID',
              isPrimary: true,
            },
          });
        }
      }

      if (dto.extraAddresses !== undefined) {
        // An address that is still listed keeps its row (id and creation date); removed ones go, new ones are added
        const wanted = dto.extraAddresses.map((a) => ({
          type: a.type ?? 'CONTACT',
          label: a.label || 'Address',
          street: a.street.trim(),
          street2: a.street2?.trim() || null,
          city: a.city.trim(),
          province: (a.province ?? '').trim(),
          postalCode: (a.postalCode ?? '').trim(),
          countryCode: a.countryCode || 'ID',
        }));
        const keyOf = (a: { type: string; label: string; street: string; street2: string | null; city: string; province: string; postalCode: string; countryCode: string }) =>
          [a.type, a.label, a.street, a.street2 ?? '', a.city, a.province, a.postalCode, a.countryCode].join('\u0001').toLowerCase();
        const currentExtra = await tx.contactAddress.findMany({ where: { tenantId, contactId: id, isPrimary: false }, orderBy: { createdAt: 'asc' } });
        const available = new Map<string, string[]>();
        for (const c of currentExtra) {
          const k = keyOf(c);
          available.set(k, [...(available.get(k) ?? []), c.id]);
        }
        const toCreate: typeof wanted = [];
        for (const w of wanted) {
          const ids = available.get(keyOf(w));
          if (ids?.length) ids.shift();
          else toCreate.push(w);
        }
        const stale = [...available.values()].flat();
        if (stale.length) await tx.contactAddress.deleteMany({ where: { tenantId, contactId: id, isPrimary: false, id: { in: stale } } });
        if (toCreate.length) await tx.contactAddress.createMany({ data: toCreate.map((a) => ({ tenantId, contactId: id, ...a, isPrimary: false })) });
      }
      if (dto.tagIds !== undefined) {
        const wantedTags = new Set(dto.tagIds);
        const currentTags = await tx.contactTag.findMany({ where: { contactId: id }, select: { tagId: true } });
        const have = new Set(currentTags.map((t) => t.tagId));
        const gone = [...have].filter((t) => !wantedTags.has(t));
        const added = [...wantedTags].filter((t) => !have.has(t));
        if (gone.length) await tx.contactTag.deleteMany({ where: { contactId: id, tagId: { in: gone } } });
        if (added.length) await tx.contactTag.createMany({ data: added.map((tagId) => ({ contactId: id, tagId })) });
      }

      if (dto.bankAccounts !== undefined) {
        // An account that is still listed keeps its row (id and creation date); removed ones go, new ones are added
        const normalized = normalizeBankAccounts(dto.bankAccounts);
        const current = await tx.contactBankAccount.findMany({ where: { tenantId, companyId, contactId: id } });
        const keyOf = (n: string) => n.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
        const byKey = new Map(current.map((c) => [keyOf(c.accountNumber), c]));
        const keep = new Set<string>();
        for (const b of normalized) {
          const found = byKey.get(keyOf(b.accountNumber));
          if (found) {
            keep.add(found.id);
            await tx.contactBankAccount.update({
              where: { id: found.id },
              data: {
                bankId: b.bankId,
                bankName: b.bankName,
                accountNumber: b.accountNumber,
                accountHolder: b.accountHolder,
                branch: b.branch,
                currency: b.currency,
                allowOutPayment: b.allowOutPayment,
                isPrimary: b.isPrimary,
                isActive: b.isActive,
              },
            });
          } else {
            await tx.contactBankAccount.create({
              data: {
                tenantId,
                companyId,
                contactId: id,
                bankId: b.bankId,
                bankName: b.bankName,
                accountNumber: b.accountNumber,
                accountHolder: b.accountHolder,
                branch: b.branch,
                currency: b.currency,
                allowOutPayment: b.allowOutPayment,
                isPrimary: b.isPrimary,
                isActive: b.isActive,
              },
            });
          }
        }
        await tx.contactBankAccount.deleteMany({ where: { tenantId, companyId, contactId: id, id: { in: current.filter((c) => !keep.has(c.id)).map((c) => c.id) } } });
      }

      return updated;
    });
  }

  /** Scoped to the active company as well, so the write cannot reach another company even if a caller forgets to check first */
  async setActiveState(tenantId: string, companyId: string, id: string, isActive: boolean, userId: string) {
    const { count } = await this.prisma.contact.updateMany({
      where: { id, tenantId, companyId },
      data: { isActive, updatedById: userId },
    });
    return count;
  }
}
