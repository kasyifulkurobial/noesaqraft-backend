import { resolveOrderBy } from '../../common/sorting';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { readImageUpload } from '../../common/uploads';
import type { PartnerWarningDto, PartnerWarningKind } from '@nusa-erp/core-manifest';
import { partnerWarnings } from '../../common/partner-warnings';
import { PrismaService } from '../../core/prisma/prisma.service';
import { assertOwned } from '../../core/commercial/ownership';
import { AuditService, providedFields } from '../../core/audit/audit.service';
import { ContactsRepository } from './contacts.repository';
import { CreateContactDto } from './dto/create-contact.dto';
import { UpdateContactDto } from './dto/update-contact.dto';
import { QueryContactsDto } from './dto/query-contacts.dto';
import { ContactListItemDto, TaxIdentity, TaxIdentityInput, validateTaxIdentity } from '@nusa-erp/core-manifest';
import { Prisma } from '@prisma/client';

const CONTACT_SORT: Record<string, string> = { name: 'name', type: 'type', createdAt: 'createdAt', updatedAt: 'updatedAt' };

@Injectable()
export class ContactsService {
  private readonly logger = new Logger(ContactsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly contactsRepo: ContactsRepository,
    private readonly audit: AuditService,
  ) {}

  warnings(companyId: string, id: string, kind: PartnerWarningKind): Promise<PartnerWarningDto[]> {
    return partnerWarnings(this.prisma, companyId, id, kind);
  }

  /**
   * Verify that the Contacts module is installed and active for the tenant
   */
  async assertModuleActive(tenantId: string): Promise<void> {
    const installation = await this.prisma.moduleInstallation.findUnique({
      where: {
        tenantId_moduleId: {
          tenantId,
          moduleId: 'contacts',
        },
      },
    });

    if (!installation || installation.status !== 'INSTALLED') {
      throw new ForbiddenException(
        'The Contacts module is not installed or is disabled for this company.',
      );
    }
  }

  /** Setting a credit limit or bank accounts is for contacts.financial; a user without it leaves both out of the request */
  private assertFinancialAccess(dto: { creditLimit?: number; bankAccounts?: unknown[] }, financial: boolean): void {
    if (!financial && (dto.creditLimit !== undefined || dto.bankAccounts !== undefined)) {
      throw new ForbiddenException('Setting a credit limit or bank accounts needs the permission contacts.financial.');
    }
  }

  private checkTaxIdentity(input: TaxIdentityInput): TaxIdentity {
    const r = validateTaxIdentity(input);
    if (!r.ok) throw new BadRequestException(r.error);
    return r.value;
  }

  /**
   * Validate parent contact relationship and prevent cycles
   */
  private async validateParentContact(
    tenantId: string,
    companyId: string,
    parentContactId: string,
    currentContactId?: string,
    db?: Prisma.TransactionClient,
  ): Promise<void> {
    if (currentContactId && parentContactId === currentContactId) {
      throw new BadRequestException('A contact cannot be its own parent.');
    }

    const parent = await this.contactsRepo.findParentCandidate(tenantId, companyId, parentContactId, db);
    if (!parent) {
      throw new BadRequestException(
        'The parent contact was not found in this company.',
      );
    }
    if (!parent.isActive) {
      throw new BadRequestException('The parent contact is archived: restore it first, or choose an active contact.');
    }

    // Traverse upwards to prevent circular ancestor chains (A -> B -> C -> A)
    if (currentContactId) {
      let ancestorId: string | null = parent.parentContactId;
      const visited = new Set<string>([currentContactId, parentContactId]);

      while (ancestorId) {
        if (ancestorId === currentContactId) {
          throw new BadRequestException(
            'Circular parent relationship: this contact is already a parent of the selected parent.',
          );
        }
        if (visited.has(ancestorId)) break;
        visited.add(ancestorId);

        const ancestor = await this.contactsRepo.findAncestor(ancestorId, db);
        ancestorId = ancestor?.parentContactId || null;
      }
    }
  }

  async findAll(
    tenantId: string,
    companyId: string,
    query: QueryContactsDto,
  ) {
    await this.assertModuleActive(tenantId);

    const {
      search,
      type,
      isCustomer,
      isVendor,
      tagId,
      isActive = true,
      page = 1,
      limit = 20,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = query;

    const skip = (Math.max(1, page) - 1) * Math.min(100, Math.max(1, limit));
    const take = Math.min(100, Math.max(1, limit));

    const where: Prisma.ContactWhereInput = {
      tenantId,
      companyId,
    };

    if (isActive !== undefined) {
      where.isActive = isActive;
    }

    if (type) {
      where.type = type;
    }

    if (isCustomer !== undefined) {
      where.isCustomer = isCustomer;
    }

    if (isVendor !== undefined) {
      where.isVendor = isVendor;
    }

    if (tagId) {
      where.tags = { some: { tagId } };
    }

    if (search && search.trim() !== '') {
      const q = search.trim();
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
        { mobile: { contains: q, mode: 'insensitive' } },
      ];
      // Tax numbers are stored as digits; "01.234.567.8-901.000" finds them too
      const taxDigits = q.replace(/[\s.\-/]/g, '');
      if (taxDigits.length >= 3) where.OR.push({ taxIdNumber: { contains: taxDigits } });
    }

    const orderBy = resolveOrderBy<Prisma.ContactOrderByWithRelationInput>(sortBy, sortOrder, CONTACT_SORT, 'createdAt');

    const [total, contacts] = await Promise.all([
      this.contactsRepo.count(where),
      this.contactsRepo.findMany({
        tenantId,
        companyId,
        skip,
        take,
        where,
        orderBy,
      }),
    ]);

    const data: ContactListItemDto[] = contacts.map((c) => ({
      id: c.id,
      companyId: c.companyId,
      type: c.type,
      name: c.name,
      email: c.email,
      phone: c.phone,
      mobile: c.mobile,
      website: c.website,
      parentContactId: c.parentContactId,
      parentContactName: c.parentContact?.name || null,
      isCustomer: c.isCustomer,
      isVendor: c.isVendor,
      notes: c.notes,
      isActive: c.isActive,
      primaryCity: c.addresses[0]?.city || null,
      imageUpdatedAt: c.image?.updatedAt.toISOString() ?? null,
      tags: c.tags.map((t) => t.tag),
      taxIdType: c.taxIdType,
      taxIdNumber: c.taxIdNumber,
      nitku: c.nitku,
      isPkp: c.isPkp,
      memberLevelId: c.memberLevelId ?? null,
      memberLevelName: c.memberLevel?.name ?? null,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    }));

    return {
      data,
      total,
      page,
      limit: take,
      totalPages: Math.ceil(total / take) || 1,
    };
  }

  async findOne(tenantId: string, companyId: string, id: string, financial: boolean) {
    await this.assertModuleActive(tenantId);

    const contact = await this.contactsRepo.findById(tenantId, companyId, id);
    if (!contact) {
      throw new NotFoundException(`Contact "${id}" was not found in the active company.`);
    }

    return {
      id: contact.id,
      companyId: contact.companyId,
      type: contact.type,
      name: contact.name,
      email: contact.email,
      phone: contact.phone,
      mobile: contact.mobile,
      website: contact.website,
      parentContactId: contact.parentContactId,
      parentContactName: contact.parentContact?.name || null,
      parentContact: contact.parentContact,
      isCustomer: contact.isCustomer,
      isVendor: contact.isVendor,
      notes: contact.notes,
      isActive: contact.isActive,
      addresses: contact.addresses,
      tags: contact.tags.map((t) => t.tag),
      subContacts: contact.subContacts.map(({ image, ...c }) => ({ ...c, imageUpdatedAt: image?.updatedAt.toISOString() ?? null })),
      imageUpdatedAt: contact.image?.updatedAt.toISOString() ?? null,
      taxIdType: contact.taxIdType,
      taxIdNumber: contact.taxIdNumber,
      nitku: contact.nitku,
      isPkp: contact.isPkp,
      fiscalPositionId: contact.fiscalPositionId,
      internalReference: contact.internalReference,
      vendorPaymentTermId: contact.vendorPaymentTermId,
      vendorPaymentTermName: contact.vendorPaymentTerm?.name ?? null,
      vendorPaymentMethod: contact.vendorPaymentMethod,
      fiscalPositionName: contact.fiscalPosition?.name ?? null,
      jobPosition: contact.jobPosition,
      industry: contact.industry,
      memberLevelId: contact.memberLevelId ?? null,
      memberLevelName: contact.memberLevel?.name ?? null,
      companyRegistry: contact.companyRegistry,
      salespersonId: contact.salespersonId,
      salespersonName: contact.salesperson?.fullName ?? null,
      buyerId: contact.buyerId ?? null,
      buyerName: contact.buyer?.fullName ?? null,
      receiptReminderEmail: Boolean(contact.receiptReminderEmail),
      reminderDateBeforeReceipt: contact.reminderDateBeforeReceipt ?? 1,
      supplierCurrency: contact.supplierCurrency ?? null,
      receivableAccountId: contact.receivableAccountId ?? null,
      receivableAccountName: contact.receivableAccount ? `${contact.receivableAccount.code} ${contact.receivableAccount.name}` : null,
      payableAccountId: contact.payableAccountId ?? null,
      payableAccountName: contact.payableAccount ? `${contact.payableAccount.code} ${contact.payableAccount.name}` : null,
      autopostBills: (contact.autopostBills as 'ALWAYS' | 'ASK' | 'NEVER') || 'ASK',
      ignoreAbnormalInvoiceAmount: Boolean(contact.ignoreAbnormalInvoiceAmount),
      ignoreAbnormalInvoiceDate: Boolean(contact.ignoreAbnormalInvoiceDate),
      invoiceSendingMethod: (contact.invoiceSendingMethod as 'EMAIL' | 'POST' | 'EINVOICE' | null) ?? null,
      invoiceEdiFormat: contact.invoiceEdiFormat ?? null,
      usePartnerCreditLimit: Boolean(contact.usePartnerCreditLimit || contact.creditLimit?.gt(0)),
      customerPaymentTermId: contact.customerPaymentTermId,
      customerPaymentTermName: contact.customerPaymentTerm?.name ?? null,
      customerPaymentMethod: contact.customerPaymentMethod,
      priceListId: contact.priceListId,
      priceListName: contact.priceList?.name ?? null,
      deliveryCarrierId: contact.deliveryCarrierId,
      deliveryCarrierName: contact.deliveryCarrier?.name ?? null,
      avalaraPartnerCode: contact.avalaraPartnerCode,
      avalaraExemption: contact.avalaraExemption,
      tax1099Box: contact.tax1099Box,
      peppolScheme: contact.peppolScheme,
      peppolId: contact.peppolId,
      saleWarning: contact.saleWarning,
      purchaseWarning: contact.purchaseWarning,
      transferWarning: contact.transferWarning,
      followUpMode: contact.followUpMode as 'AUTOMATIC' | 'MANUAL',
      followUpUserId: contact.followUpUserId,
      followUpUserName: contact.followUpUser?.fullName ?? null,
      nextFollowUpDate: contact.nextFollowUpDate?.toISOString() ?? null,
      // Bank accounts and the credit limit are left out of the reply for a user without contacts.financial
      ...(financial
        ? {
            creditLimit: contact.creditLimit ? contact.creditLimit.toFixed(2) : '0.00',
            bankAccounts: contact.bankAccounts.map((b) => ({
              id: b.id,
              contactId: b.contactId,
              bankId: b.bankId ?? null,
              bankName: b.bankName,
              accountNumber: b.accountNumber,
              accountHolder: b.accountHolder,
              branch: b.branch,
              currency: b.currency || 'IDR',
              allowOutPayment: b.allowOutPayment !== false,
              isPrimary: b.isPrimary,
              isActive: b.isActive !== false,
            })),
          }
        : {}),
      createdAt: contact.createdAt.toISOString(),
      updatedAt: contact.updatedAt.toISOString(),
    };
  }

  /** Every record the request points at must be the company's own */
  private async assertReferences(tenantId: string, companyId: string, dto: CreateContactDto | UpdateContactDto): Promise<void> {
    await assertOwned(this.prisma, { tenantId, companyId }, {
      tag: dto.tagIds,
      paymentTerm: [dto.vendorPaymentTermId, dto.customerPaymentTermId],
      priceList: [dto.priceListId],
      user: [dto.salespersonId, dto.followUpUserId, dto.buyerId],
    });
    if (dto.memberLevelId && !(await this.prisma.crmMemberLevel.count({ where: { id: dto.memberLevelId, tenantId, companyId } }))) {
      throw new BadRequestException('Partner level not found');
    }
    if (dto.receivableAccountId && !(await this.prisma.financialAccount.count({ where: { id: dto.receivableAccountId, tenantId, companyId } }))) {
      throw new BadRequestException('Receivable account not found');
    }
    if (dto.payableAccountId && !(await this.prisma.financialAccount.count({ where: { id: dto.payableAccountId, tenantId, companyId } }))) {
      throw new BadRequestException('Payable account not found');
    }
    // A delivery method without a company is shared by all companies of the tenant
    if (dto.deliveryCarrierId && !(await this.prisma.deliveryCarrier.count({ where: { id: dto.deliveryCarrierId, tenantId, OR: [{ companyId }, { companyId: null }] } }))) {
      throw new BadRequestException('Delivery method not found');
    }
    const id = dto.fiscalPositionId;
    if (id && !(await this.prisma.fiscalPosition.findFirst({ where: { id, tenantId, companyId }, select: { id: true } }))) {
      throw new BadRequestException('Fiscal position not found');
    }
  }

  async create(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateContactDto,
    financial: boolean,
  ) {
    await this.assertModuleActive(tenantId);
    this.assertFinancialAccess(dto, financial);

    if (dto.parentContactId) {
      await this.validateParentContact(tenantId, companyId, dto.parentContactId);
    }
    await this.assertReferences(tenantId, companyId, dto);
    const tax = this.checkTaxIdentity(dto);

    const contact = await this.contactsRepo.createWithAddress(
      tenantId,
      companyId,
      userId,
      dto,
      tax,
    );

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CONTACT_CREATED',
      entity: 'Contact',
      entityId: contact.id,
      payload: { name: contact.name, type: contact.type, isCustomer: contact.isCustomer, isVendor: contact.isVendor },
    });

    return this.findOne(tenantId, companyId, contact.id, financial);
  }

  async update(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: UpdateContactDto,
    financial: boolean,
  ) {
    await this.assertModuleActive(tenantId);
    this.assertFinancialAccess(dto, financial);

    const existing = await this.contactsRepo.findById(tenantId, companyId, id);
    if (!existing) {
      throw new NotFoundException(`Contact "${id}" was not found in the active company.`);
    }

    // The parent (archived, cycle) is checked inside the write transaction, under a per-company lock, so two concurrent changes cannot form a cycle
    const parentChanged = dto.parentContactId !== undefined && dto.parentContactId !== null && dto.parentContactId !== existing.parentContactId;

    await this.assertReferences(tenantId, companyId, dto);

    // Tax identity is validated as a whole; stored values fill in the fields the request leaves out
    const taxTouched = dto.taxIdType !== undefined || dto.taxIdNumber !== undefined || dto.nitku !== undefined || dto.isPkp !== undefined;
    const tax = taxTouched
      ? this.checkTaxIdentity({
          taxIdType: dto.taxIdType !== undefined ? dto.taxIdType : existing.taxIdType,
          taxIdNumber: dto.taxIdNumber !== undefined ? dto.taxIdNumber : existing.taxIdNumber,
          nitku: dto.nitku !== undefined ? dto.nitku : existing.nitku,
          isPkp: dto.isPkp ?? existing.isPkp,
        })
      : undefined;

    // The audit lists what the request carried; a credit limit reset below is a consequence, not something the user sent
    const updatedFields = providedFields(dto);

    // A credit limit belongs to a customer: a contact that is not one (any more) has none
    const effective: UpdateContactDto = { ...dto };
    const clearsLimit = !(dto.isCustomer ?? existing.isCustomer) && (dto.creditLimit !== undefined || existing.creditLimit.gt(0));
    // Otherwise unticking and ticking "customer" again removes a limit without the permission to set one
    if (clearsLimit && existing.creditLimit.gt(0) && !financial) {
      throw new ForbiddenException('This contact has a credit limit: removing its customer flag needs the permission contacts.financial.');
    }
    if (clearsLimit) effective.creditLimit = 0;

    await this.contactsRepo.updateWithAddress(
      tenantId,
      companyId,
      id,
      userId,
      effective,
      tax,
      parentChanged ? (tx) => this.validateParentContact(tenantId, companyId, dto.parentContactId as string, id, tx) : undefined,
    );

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CONTACT_UPDATED',
      entity: 'Contact',
      entityId: id,
      payload: { updatedFields, ...(clearsLimit ? { creditLimitCleared: true } : {}) },
    });

    return this.findOne(tenantId, companyId, id, financial);
  }

  async archive(tenantId: string, companyId: string, userId: string, id: string) {
    await this.assertModuleActive(tenantId);

    const contact = await this.contactsRepo.findById(tenantId, companyId, id);
    if (!contact) {
      throw new NotFoundException(`Contact "${id}" was not found in the active company.`);
    }

    await this.contactsRepo.setActiveState(tenantId, companyId, id, false, userId);

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CONTACT_ARCHIVED',
      entity: 'Contact',
      entityId: id,
      payload: { name: contact.name },
    });

    return {
      success: true,
      message: `Contact "${contact.name}" archived.`,
      isActive: false,
    };
  }

  async restore(tenantId: string, companyId: string, userId: string, id: string) {
    await this.assertModuleActive(tenantId);

    const contact = await this.contactsRepo.findById(tenantId, companyId, id);
    if (!contact) {
      throw new NotFoundException(`Contact "${id}" was not found in the active company.`);
    }

    // The same rule as when a parent is chosen: an archived contact cannot be the parent of an active one
    if (contact.parentContactId) {
      const parent = await this.contactsRepo.findParentCandidate(tenantId, companyId, contact.parentContactId);
      if (parent && !parent.isActive) {
        throw new BadRequestException('The parent contact is archived: restore it first, or remove the parent from this contact');
      }
    }

    await this.contactsRepo.setActiveState(tenantId, companyId, id, true, userId);

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CONTACT_RESTORED',
      entity: 'Contact',
      entityId: id,
      payload: { name: contact.name },
    });

    return {
      success: true,
      message: `Contact "${contact.name}" restored.`,
      isActive: true,
    };
  }

  async getImage(tenantId: string, companyId: string, id: string) {
    await this.assertModuleActive(tenantId);
    const image = await this.prisma.contactImage.findFirst({ where: { contactId: id, tenantId, contact: { companyId } } });
    if (!image) throw new NotFoundException('Contact image not found');
    return image;
  }

  async setImage(tenantId: string, companyId: string, id: string, body: unknown, userId: string) {
    await this.assertModuleActive(tenantId);
    await this.assertOwnContact(tenantId, companyId, id);
    const { mimeType, data } = await readImageUpload(body, 'contact image');
    const image = await this.prisma.contactImage.upsert({
      where: { contactId: id },
      create: { contactId: id, tenantId, mimeType, data },
      update: { mimeType, data },
      select: { updatedAt: true },
    });
    await this.audit.log({ tenantId, companyId, userId, action: 'CONTACT_IMAGE_UPDATED', entity: 'Contact', entityId: id, payload: { mimeType, bytes: data.length } });
    return { imageUpdatedAt: image.updatedAt.toISOString() };
  }

  async removeImage(tenantId: string, companyId: string, id: string, userId: string) {
    await this.assertModuleActive(tenantId);
    await this.assertOwnContact(tenantId, companyId, id);
    const { count } = await this.prisma.contactImage.deleteMany({ where: { contactId: id, tenantId } });
    if (count) await this.audit.log({ tenantId, companyId, userId, action: 'CONTACT_IMAGE_REMOVED', entity: 'Contact', entityId: id });
    return { imageUpdatedAt: null };
  }

  private async assertOwnContact(tenantId: string, companyId: string, id: string): Promise<void> {
    if (!(await this.prisma.contact.count({ where: { id, tenantId, companyId } }))) throw new NotFoundException('Contact not found');
  }
}
