import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { lockNames, sameName } from '../../common/unique-name';
import { QUOTATION_VALIDITY_DAYS_MAX } from './dto/sales.dto';
import type {
  CreateQuotationTemplateInput,
  QuotationTemplateDto,
  QuotationTemplateLineDto,
  UpdateQuotationTemplateInput,
} from '@nusa-erp/core-manifest';

type QuotationTemplateLineInput = NonNullable<CreateQuotationTemplateInput['lines']>[number];

export interface SalesActor {
  tenantId: string;
  companyId: string;
  userId: string;
  isSystemAdmin?: boolean;
  permissions?: string[];
}

/** The DTO checks these first; they stay here for callers that reach the service without it */
function assertTemplateValues(dto: UpdateQuotationTemplateInput): void {
  if (dto.name !== undefined && dto.name.trim().length > 150) throw new BadRequestException('Template name must be at most 150 characters');
  if (dto.validityDays !== undefined && (!Number.isInteger(dto.validityDays) || dto.validityDays < 1 || dto.validityDays > QUOTATION_VALIDITY_DAYS_MAX)) {
    throw new BadRequestException(`Validity must be between 1 and ${QUOTATION_VALIDITY_DAYS_MAX} days`);
  }
  if (dto.prepaymentPercent !== undefined) {
    const pct = Number(dto.prepaymentPercent);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw new BadRequestException('Prepayment percentage must be between 0 and 100');
    }
  }
}

@Injectable()
export class QuotationTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: SalesActor): Promise<QuotationTemplateDto[]> {
    const templates = await this.prisma.quotationTemplate.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
      },
      orderBy: [{ sequence: 'asc' }, { createdAt: 'desc' }],
      include: {
        company: { select: { name: true } },
        subscriptionPlan: { select: { id: true, name: true } },
        journal: { select: { id: true, name: true } },
        mailTemplate: { select: { id: true, name: true, subject: true, body: true } },
        _count: {
          select: { lines: true },
        },
      },
    });

    return templates.map((t) => ({
      id: t.id,
      companyId: t.companyId,
      companyName: t.company?.name ?? null,
      name: t.name,
      validityDays: t.validityDays,
      subscriptionPlanId: t.subscriptionPlanId ?? null,
      subscriptionPlanName: t.subscriptionPlan?.name ?? null,
      journalId: t.journalId ?? null,
      journalName: t.journal?.name ?? null,
      quoteCalculator: t.quoteCalculator ?? null,
      mailTemplateId: t.mailTemplateId ?? null,
      mailTemplateName: t.mailTemplate?.name ?? null,
      confirmationEmailSubject: t.confirmationEmailSubject ?? t.mailTemplate?.subject ?? null,
      confirmationEmailBody: t.confirmationEmailBody ?? t.mailTemplate?.body ?? null,
      requireSignature: Boolean(t.requireSignature),
      requirePayment: Boolean(t.requirePayment),
      prepaymentPercent: t.prepaymentPercent.toFixed(2),
      notes: t.notes,
      termsAndConditions: t.termsAndConditions,
      isActive: t.isActive,
      sequence: t.sequence,
      linesCount: t._count.lines,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    }));
  }

  async getById(actor: SalesActor, id: string): Promise<QuotationTemplateDto> {
    const template = await this.prisma.quotationTemplate.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        companyId: actor.companyId,
      },
      include: {
        company: { select: { name: true } },
        subscriptionPlan: { select: { id: true, name: true } },
        journal: { select: { id: true, name: true } },
        mailTemplate: { select: { id: true, name: true, subject: true, body: true } },
        lines: {
          orderBy: { sequence: 'asc' },
          include: {
            product: {
              select: {
                id: true,
                name: true,
                internalReference: true,
              },
            },
            uom: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    });

    if (!template) {
      throw new NotFoundException(`Quotation template with ID ${id} not found`);
    }

    const lines: QuotationTemplateLineDto[] = template.lines.map((l) => ({
      id: l.id,
      templateId: l.templateId,
      sequence: l.sequence,
      lineType: l.lineType as any,
      productId: l.productId,
      productName: l.product?.name ?? null,
      productSku: l.product?.internalReference ?? null,
      name: l.name,
      quantity: l.quantity.toString(),
      uomId: l.uomId,
      uomName: l.uom?.name ?? null,
      unitPrice: l.unitPrice ? l.unitPrice.toString() : null,
      discountPercent: l.discountPercent.toString(),
      isOptional: l.isOptional,
    }));

    return {
      id: template.id,
      companyId: template.companyId,
      companyName: template.company?.name ?? null,
      name: template.name,
      validityDays: template.validityDays,
      subscriptionPlanId: template.subscriptionPlanId ?? null,
      subscriptionPlanName: template.subscriptionPlan?.name ?? null,
      journalId: template.journalId ?? null,
      journalName: template.journal?.name ?? null,
      quoteCalculator: template.quoteCalculator ?? null,
      mailTemplateId: template.mailTemplateId ?? null,
      mailTemplateName: template.mailTemplate?.name ?? null,
      confirmationEmailSubject: template.confirmationEmailSubject ?? template.mailTemplate?.subject ?? null,
      confirmationEmailBody: template.confirmationEmailBody ?? template.mailTemplate?.body ?? null,
      requireSignature: Boolean(template.requireSignature),
      requirePayment: Boolean(template.requirePayment),
      prepaymentPercent: template.prepaymentPercent.toFixed(2),
      notes: template.notes,
      termsAndConditions: template.termsAndConditions,
      isActive: template.isActive,
      sequence: template.sequence,
      linesCount: lines.length,
      lines,
      createdAt: template.createdAt.toISOString(),
      updatedAt: template.updatedAt.toISOString(),
    };
  }

  private async assertReferences(actor: SalesActor, dto: CreateQuotationTemplateInput | UpdateQuotationTemplateInput) {
    if (dto.subscriptionPlanId) {
      const plan = await this.prisma.subscriptionPlan.findFirst({
        where: { id: dto.subscriptionPlanId, tenantId: actor.tenantId, companyId: actor.companyId },
        select: { id: true },
      });
      if (!plan) throw new BadRequestException('The selected subscription plan was not found in this company');
    }
    if (dto.journalId) {
      const journal = await this.prisma.financialJournal.findFirst({
        where: { id: dto.journalId, tenantId: actor.tenantId, companyId: actor.companyId, type: 'SALES', isActive: true },
        select: { id: true },
      });
      if (!journal) throw new BadRequestException('The selected invoicing journal must be an active Sales journal of this company');
    }
    if (dto.mailTemplateId) {
      const tpl = await this.prisma.mailTemplate.findFirst({
        where: {
          id: dto.mailTemplateId,
          tenantId: actor.tenantId,
          OR: [{ companyId: actor.companyId }, { companyId: null }],
        },
        select: { id: true },
      });
      if (!tpl) throw new BadRequestException('The selected confirmation email template was not found');
    }
  }

  /** Units of measure are tenant-wide rows: a unit id of another tenant must not be attached to a template line */
  private async assertUoms(actor: SalesActor, ids: Array<string | null | undefined>) {
    const wanted = Array.from(new Set(ids.filter((v): v is string => typeof v === 'string' && v.length > 0)));
    if (wanted.length === 0) return;
    const found = await this.prisma.uom.count({ where: { id: { in: wanted }, tenantId: actor.tenantId } });
    if (found !== wanted.length) throw new BadRequestException('The selected unit of measure was not found');
  }

  /**
   * Validates the lines and builds their rows. A product line must name its product (its unit comes from the product unless
   * another unit of the same category is chosen); a section or note must have text: a blank line would be copied into every quotation.
   */
  private async buildLines(actor: SalesActor, lines: QuotationTemplateLineInput[]) {
    lines.forEach((l, index) => {
      const n = index + 1;
      if (!l.name?.trim()) throw new BadRequestException(`Line ${n} needs a description`);
      if ((l.lineType ?? 'PRODUCT') === 'PRODUCT' && !l.productId) throw new BadRequestException(`Choose a product for line ${n}`);
    });
    await assertOwnedProducts(this.prisma, actor, lines.map((l) => l.productId));
    await this.assertUoms(actor, lines.map((l) => l.uomId));

    const productIds = Array.from(new Set(lines.map((l) => l.productId).filter((v): v is string => Boolean(v))));
    const products = await this.prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, baseUomId: true, baseUom: { select: { categoryId: true } } } });
    const productById = new Map(products.map((p) => [p.id, p]));
    const chosenUomIds = Array.from(new Set(lines.map((l) => l.uomId).filter((v): v is string => Boolean(v))));
    const chosenUoms = new Map((await this.prisma.uom.findMany({ where: { id: { in: chosenUomIds } }, select: { id: true, name: true, categoryId: true } })).map((u) => [u.id, u]));

    return lines.map((l, index) => {
      const product = l.productId ? productById.get(l.productId) : undefined;
      const chosen = l.uomId ? chosenUoms.get(l.uomId) : undefined;
      if (product && chosen && chosen.categoryId !== product.baseUom.categoryId) {
        throw new BadRequestException(`Unit "${chosen.name}" of line ${index + 1} does not match the unit category of its product`);
      }
      return {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        sequence: l.sequence ?? (index + 1) * 10,
        lineType: l.lineType ?? 'PRODUCT',
        productId: l.productId || null,
        name: l.name.trim(),
        quantity: new Prisma.Decimal(l.quantity || 1),
        uomId: l.uomId || product?.baseUomId || null,
        unitPrice: l.unitPrice != null ? new Prisma.Decimal(l.unitPrice) : null,
        discountPercent: new Prisma.Decimal(l.discountPercent || 0),
        isOptional: Boolean(l.isOptional),
      };
    });
  }

  /** A template name is unique per company, whatever its letter case: say so (409) instead of letting the unique index fail as a 500 */
  private async assertNameFree(tx: Prisma.TransactionClient, actor: SalesActor, name: string, exceptId?: string) {
    await lockNames(tx, 'quotation-template', actor.companyId);
    const clash = await tx.quotationTemplate.findFirst({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, name: sameName(name), ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (clash) throw new ConflictException(`A quotation template named "${name.trim()}" already exists`);
  }

  async create(actor: SalesActor, dto: CreateQuotationTemplateInput): Promise<QuotationTemplateDto> {
    if (!dto.name || !dto.name.trim()) {
      throw new BadRequestException('Template name is required');
    }
    assertTemplateValues(dto);
    await this.assertReferences(actor, dto);

    const linesData = await this.buildLines(actor, dto.lines || []);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertNameFree(tx, actor, dto.name);
      return tx.quotationTemplate.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          name: dto.name.trim(),
          validityDays: dto.validityDays ?? 30,
          subscriptionPlanId: dto.subscriptionPlanId || null,
          journalId: dto.journalId || null,
          quoteCalculator: dto.quoteCalculator?.trim() || null,
          mailTemplateId: dto.mailTemplateId || null,
          confirmationEmailSubject: dto.confirmationEmailSubject?.trim() || null,
          confirmationEmailBody: dto.confirmationEmailBody?.trim() || null,
          requireSignature: Boolean(dto.requireSignature),
          requirePayment: Boolean(dto.requirePayment),
          prepaymentPercent: new Prisma.Decimal(dto.prepaymentPercent ?? 100),
          notes: dto.notes?.trim() || null,
          termsAndConditions: dto.termsAndConditions?.trim() || null,
          isActive: dto.isActive ?? true,
          sequence: dto.sequence ?? 10,
          lines: {
            create: linesData,
          },
        },
      });
    });

    return this.getById(actor, created.id);
  }

  async update(actor: SalesActor, id: string, dto: UpdateQuotationTemplateInput): Promise<QuotationTemplateDto> {
    await this.getById(actor, id);
    if (dto.name !== undefined && !dto.name.trim()) throw new BadRequestException('Template name is required');
    assertTemplateValues(dto);
    await this.assertReferences(actor, dto);
    const linesData = dto.lines !== undefined ? await this.buildLines(actor, dto.lines) : undefined;

    const data: Prisma.QuotationTemplateUncheckedUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.validityDays !== undefined) data.validityDays = dto.validityDays;
    if (dto.subscriptionPlanId !== undefined) data.subscriptionPlanId = dto.subscriptionPlanId || null;
    if (dto.journalId !== undefined) data.journalId = dto.journalId || null;
    if (dto.quoteCalculator !== undefined) data.quoteCalculator = dto.quoteCalculator?.trim() || null;
    if (dto.mailTemplateId !== undefined) data.mailTemplateId = dto.mailTemplateId || null;
    if (dto.confirmationEmailSubject !== undefined) data.confirmationEmailSubject = dto.confirmationEmailSubject?.trim() || null;
    if (dto.confirmationEmailBody !== undefined) data.confirmationEmailBody = dto.confirmationEmailBody?.trim() || null;
    if (dto.requireSignature !== undefined) data.requireSignature = dto.requireSignature;
    if (dto.requirePayment !== undefined) data.requirePayment = dto.requirePayment;
    if (dto.prepaymentPercent !== undefined) data.prepaymentPercent = new Prisma.Decimal(dto.prepaymentPercent ?? 100);
    if (dto.notes !== undefined) data.notes = dto.notes?.trim() || null;
    if (dto.termsAndConditions !== undefined) data.termsAndConditions = dto.termsAndConditions?.trim() || null;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.sequence !== undefined) data.sequence = dto.sequence;

    await this.prisma.$transaction(async (tx) => {
      if (dto.name !== undefined) await this.assertNameFree(tx, actor, dto.name, id);
      await tx.quotationTemplate.update({
        where: { id },
        data,
      });

      if (linesData) {
        // Replace lines with updated array
        await tx.quotationTemplateLine.deleteMany({
          where: { templateId: id },
        });

        if (linesData.length > 0) {
          await tx.quotationTemplateLine.createMany({
            data: linesData.map((l) => ({ ...l, templateId: id })),
          });
        }
      }
    });

    return this.getById(actor, id);
  }

  async delete(actor: SalesActor, id: string): Promise<{ success: boolean; id: string }> {
    await this.getById(actor, id);

    await this.prisma.quotationTemplate.delete({
      where: { id },
    });

    return { success: true, id };
  }
}

/** Product ids of a template that are not products of the company are refused (assertOwned has no product kind: products are checked here). */
async function assertOwnedProducts(prisma: PrismaService, actor: SalesActor, ids: Array<string | null | undefined>): Promise<void> {
  const wanted = Array.from(new Set(ids.filter((v): v is string => typeof v === 'string' && v.length > 0)));
  if (wanted.length === 0) return;
  const found = await prisma.product.count({ where: { id: { in: wanted }, tenantId: actor.tenantId, companyId: actor.companyId } });
  if (found !== wanted.length) throw new BadRequestException('A product of the template was not found in the active company');
}
