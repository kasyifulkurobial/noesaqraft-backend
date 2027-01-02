import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PurchaseAgreementStatus, PurchaseAgreementType } from '@prisma/client';
import type {
  PurchaseAgreementDetailDto,
  PurchaseAgreementListItemDto,
  PurchaseOrderDetailDto,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service';
import { distributionJson, readDistribution, validateDistribution } from '../../core/analytics/analytic-distribution';
import { nextCompanySequence } from '../../common/sql/company-sequence';
import { PurchaseService } from './purchase.service.js';
import type {
  CreatePurchaseAgreementDto,
  PurchaseAgreementLineDtoInput,
  UpdatePurchaseAgreementDto,
} from './dto/purchase-agreement.dto.js';

const AGREEMENT_INCLUDE = {
  vendor: { select: { id: true, name: true } },
  buyer: { select: { id: true, fullName: true } },
  lines: {
    orderBy: { sequence: 'asc' as const },
    include: { uom: { select: { conversionFactor: true } } },
  },
  _count: { select: { purchaseOrders: true } },
} satisfies Prisma.PurchaseAgreementInclude;

@Injectable()
export class PurchaseAgreementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(forwardRef(() => PurchaseService))
    private readonly purchaseService: PurchaseService,
  ) {}

  private checkDates(start?: string | Date | null, end?: string | Date | null) {
    if (!start || !end) return;
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    if (e < s) throw new BadRequestException('End date cannot be earlier than start date.');
  }

  private async validateRefs(
    tenantId: string,
    companyId: string,
    vendorId?: string | null,
    buyerId?: string | null,
  ) {
    if (vendorId) {
      const v = await this.prisma.contact.findFirst({
        where: { id: vendorId, tenantId, companyId, isActive: true },
        select: { id: true },
      });
      if (!v) throw new NotFoundException('Vendor not found or inactive');
    }
    if (buyerId) {
      const b = await this.prisma.user.findFirst({
        where: { id: buyerId, tenantId, isActive: true },
        select: { id: true },
      });
      if (!b) throw new NotFoundException('Buyer user not found or inactive');
    }
  }

  private async prepareLines(
    tenantId: string,
    companyId: string,
    lines: PurchaseAgreementLineDtoInput[],
  ) {
    const prodIds = [...new Set(lines.map((l) => l.productId))];
    const uomIds = [...new Set(lines.map((l) => l.uomId))];
    const [prods, uoms] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: prodIds }, tenantId, companyId },
        select: { id: true, name: true, internalReference: true, canBePurchased: true, isActive: true, baseUom: { select: { categoryId: true } } },
      }),
      this.prisma.uom.findMany({
        where: { id: { in: uomIds }, tenantId, isActive: true },
        select: { id: true, name: true, categoryId: true },
      }),
    ]);
    const prodMap = new Map(prods.map((p) => [p.id, p]));
    const uomMap = new Map(uoms.map((u) => [u.id, u]));

    const prepared = [];
    for (let idx = 0; idx < lines.length; idx++) {
      const raw = lines[idx]!;
      const p = prodMap.get(raw.productId);
      if (!p || !p.isActive) throw new NotFoundException(`Line ${idx + 1}: product not found or inactive`);
      if (!p.canBePurchased) throw new BadRequestException(`Line ${idx + 1}: "${p.name}" is not enabled for Purchase`);
      const u = uomMap.get(raw.uomId);
      if (!u) throw new NotFoundException(`Line ${idx + 1}: unit of measure not found or inactive`);
      if (u.categoryId !== p.baseUom.categoryId) {
        throw new BadRequestException(`Line ${idx + 1}: unit "${u.name}" belongs to a different category than "${p.name}"`);
      }
      const dist = raw.analyticDistribution ? await validateDistribution(this.prisma, tenantId, companyId, raw.analyticDistribution) : null;
      prepared.push({
        tenantId,
        companyId,
        sequence: idx + 1,
        productId: p.id,
        productNameSnapshot: p.name,
        productSkuSnapshot: p.internalReference ?? null,
        description: raw.description?.trim() || null,
        quantity: raw.quantity,
        uomId: u.id,
        uomNameSnapshot: u.name,
        unitPrice: raw.unitPrice,
        analyticDistribution: distributionJson(dist),
      });
    }
    return prepared;
  }

  private async orderedQtyByProduct(
    tenantId: string,
    companyId: string,
    agreementId: string,
    agreementLines: Array<{ productId: string; uom: { conversionFactor: Prisma.Decimal } }>,
  ): Promise<Map<string, number>> {
    const poLines = await this.prisma.purchaseOrderLine.findMany({
      where: {
        tenantId,
        companyId,
        productId: { not: null },
        purchaseOrder: { agreementId, status: 'CONFIRMED' },
      },
      select: {
        productId: true,
        quantity: true,
        uom: { select: { conversionFactor: true } },
      },
    });
    const lineFactor = new Map<string, number>();
    for (const al of agreementLines) {
      if (!lineFactor.has(al.productId)) {
        lineFactor.set(al.productId, Number(al.uom.conversionFactor) || 1);
      }
    }
    const sums = new Map<string, number>();
    for (const l of poLines) {
      if (!l.productId) continue;
      const targetFactor = lineFactor.get(l.productId) ?? 1;
      const srcFactor = Number(l.uom.conversionFactor) || 1;
      const converted = (Number(l.quantity) * srcFactor) / targetFactor;
      sums.set(l.productId, (sums.get(l.productId) ?? 0) + converted);
    }
    return sums;
  }

  private toListItem(
    a: any,
  ): PurchaseAgreementListItemDto {
    return {
      id: a.id,
      documentNumber: a.documentNumber,
      agreementType: a.agreementType,
      status: a.status,
      vendorId: a.vendorId ?? null,
      vendorName: a.vendor?.name ?? null,
      buyerId: a.buyerId ?? null,
      buyerName: a.buyer?.fullName ?? null,
      reference: a.reference ?? null,
      currencyCode: a.currencyCode,
      dateStart: a.dateStart ? a.dateStart.toISOString().slice(0, 10) : null,
      dateEnd: a.dateEnd ? a.dateEnd.toISOString().slice(0, 10) : null,
      orderCount: a._count?.purchaseOrders ?? 0,
      lineCount: a._count?.lines ?? a.lines?.length ?? 0,
      isActive: a.isActive,
      createdAt: a.createdAt.toISOString(),
    };
  }

  async list(
    tenantId: string,
    companyId: string,
    query: {
      agreementType?: PurchaseAgreementType;
      status?: PurchaseAgreementStatus;
      buyerId?: string;
      vendorId?: string;
      isActive?: string;
      search?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const where: Prisma.PurchaseAgreementWhereInput = {
      tenantId,
      companyId,
      ...(query.agreementType ? { agreementType: query.agreementType } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.buyerId ? { buyerId: query.buyerId } : {}),
      ...(query.vendorId ? { vendorId: query.vendorId } : {}),
      ...(query.isActive === 'all' ? {} : { isActive: query.isActive === 'false' ? false : true }),
      ...(query.search?.trim()
        ? {
            OR: [
              { documentNumber: { contains: query.search.trim(), mode: 'insensitive' } },
              { reference: { contains: query.search.trim(), mode: 'insensitive' } },
              { vendor: { name: { contains: query.search.trim(), mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.purchaseAgreement.count({ where }),
      this.prisma.purchaseAgreement.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ createdAt: 'desc' }],
        include: {
          vendor: { select: { id: true, name: true } },
          buyer: { select: { id: true, fullName: true } },
          _count: { select: { purchaseOrders: true, lines: true } },
        },
      }),
    ]);

    return {
      items: items.map((a) => this.toListItem(a)),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async findById(tenantId: string, companyId: string, id: string): Promise<PurchaseAgreementDetailDto> {
    const a = await this.prisma.purchaseAgreement.findFirst({
      where: { id, tenantId, companyId },
      include: AGREEMENT_INCLUDE,
    });
    if (!a) throw new NotFoundException('Purchase agreement not found');

    const qtyOrderedMap = await this.orderedQtyByProduct(tenantId, companyId, a.id, a.lines);
    const seen = new Set<string>();
    return {
      ...this.toListItem(a),
      notes: a.notes ?? null,
      createdById: a.createdById ?? null,
      updatedAt: a.updatedAt.toISOString(),
      lines: a.lines.map((l) => {
        const firstForProduct = !seen.has(l.productId);
        seen.add(l.productId);
        return {
          id: l.id,
          agreementId: l.agreementId,
          sequence: l.sequence,
          productId: l.productId,
          productNameSnapshot: l.productNameSnapshot,
          productSkuSnapshot: l.productSkuSnapshot,
          description: l.description,
          quantity: l.quantity.toString(),
          qtyOrdered: firstForProduct ? Math.round((qtyOrderedMap.get(l.productId) ?? 0) * 10_000) / 10_000 : 0,
          uomId: l.uomId,
          uomNameSnapshot: l.uomNameSnapshot,
          unitPrice: l.unitPrice.toString(),
          analyticDistribution: readDistribution(l.analyticDistribution),
        };
      }),
    };
  }

  async create(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreatePurchaseAgreementDto,
  ): Promise<PurchaseAgreementDetailDto> {
    const agreementType: PurchaseAgreementType = dto.agreementType ?? 'BLANKET_ORDER';
    if (agreementType === 'BLANKET_ORDER') this.checkDates(dto.dateStart, dto.dateEnd);
    await this.validateRefs(tenantId, companyId, dto.vendorId, dto.buyerId);
    const preparedLines = dto.lines?.length ? await this.prepareLines(tenantId, companyId, dto.lines) : [];

    const createdId = await this.prisma.$transaction(async (tx) => {
      const seqType = agreementType === 'BLANKET_ORDER' ? 'PURCHASE_BLANKET_ORDER' : 'PURCHASE_TEMPLATE';
      const prefix = agreementType === 'BLANKET_ORDER' ? 'BO' : 'PT';
      const year = new Date().getFullYear();
      const num = await nextCompanySequence(tx, tenantId, companyId, seqType, year);
      const documentNumber = `${prefix}/${year}/${String(num).padStart(6, '0')}`;

      const row = await tx.purchaseAgreement.create({
        data: {
          tenantId,
          companyId,
          documentNumber,
          agreementType,
          status: 'DRAFT',
          vendorId: dto.vendorId || null,
          buyerId: dto.buyerId ?? userId,
          reference: dto.reference?.trim() || null,
          currencyCode: (dto.currencyCode || 'IDR').toUpperCase(),
          dateStart: agreementType === 'BLANKET_ORDER' && dto.dateStart ? new Date(dto.dateStart.slice(0, 10)) : null,
          dateEnd: agreementType === 'BLANKET_ORDER' && dto.dateEnd ? new Date(dto.dateEnd.slice(0, 10)) : null,
          notes: dto.notes?.trim() || null,
          createdById: userId,
          updatedById: userId,
          lines: { create: preparedLines },
        },
      });
      return row.id;
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'purchase.agreement.created',
      entity: 'PurchaseAgreement',
      entityId: createdId,
    });
    return this.findById(tenantId, companyId, createdId);
  }

  async update(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: UpdatePurchaseAgreementDto,
  ): Promise<PurchaseAgreementDetailDto> {
    const existing = await this.prisma.purchaseAgreement.findFirst({
      where: { id, tenantId, companyId },
    });
    if (!existing) throw new NotFoundException('Purchase agreement not found');

    if (dto.agreementType && dto.agreementType !== existing.agreementType && existing.status !== 'DRAFT') {
      throw new BadRequestException('Cannot change the Agreement Type of a non-draft agreement.');
    }
    if (existing.status === 'CANCELLED') {
      throw new BadRequestException('Cancelled purchase agreements cannot be edited.');
    }

    const nextType = dto.agreementType ?? existing.agreementType;
    const nextStart = dto.dateStart !== undefined ? dto.dateStart : existing.dateStart;
    const nextEnd = dto.dateEnd !== undefined ? dto.dateEnd : existing.dateEnd;
    if (nextType === 'BLANKET_ORDER') this.checkDates(nextStart, nextEnd);

    await this.validateRefs(tenantId, companyId, dto.vendorId, dto.buyerId);
    const preparedLines = dto.lines !== undefined ? await this.prepareLines(tenantId, companyId, dto.lines) : undefined;
    if (preparedLines !== undefined && existing.status === 'DONE') {
      throw new BadRequestException('Cannot edit lines on a closed purchase agreement.');
    }

    await this.prisma.$transaction(async (tx) => {
      if (preparedLines !== undefined) {
        await tx.purchaseAgreementLine.deleteMany({ where: { agreementId: id } });
      }
      await tx.purchaseAgreement.update({
        where: { id },
        data: {
          agreementType: nextType,
          vendorId: dto.vendorId !== undefined ? dto.vendorId || null : undefined,
          buyerId: dto.buyerId !== undefined ? dto.buyerId || null : undefined,
          reference: dto.reference !== undefined ? dto.reference?.trim() || null : undefined,
          currencyCode: dto.currencyCode !== undefined ? dto.currencyCode.toUpperCase() : undefined,
          dateStart:
            nextType === 'PURCHASE_TEMPLATE'
              ? null
              : dto.dateStart !== undefined
                ? dto.dateStart
                  ? new Date(dto.dateStart.slice(0, 10))
                  : null
                : undefined,
          dateEnd:
            nextType === 'PURCHASE_TEMPLATE'
              ? null
              : dto.dateEnd !== undefined
                ? dto.dateEnd
                  ? new Date(dto.dateEnd.slice(0, 10))
                  : null
                : undefined,
          notes: dto.notes !== undefined ? dto.notes?.trim() || null : undefined,
          isActive: dto.isActive !== undefined ? dto.isActive : undefined,
          updatedById: userId,
          ...(preparedLines !== undefined ? { lines: { create: preparedLines } } : {}),
        },
      });
    });

    return this.findById(tenantId, companyId, id);
  }

  async confirm(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseAgreementDetailDto> {
    const a = await this.prisma.purchaseAgreement.findFirst({
      where: { id, tenantId, companyId },
      include: { lines: true },
    });
    if (!a) throw new NotFoundException('Purchase agreement not found');
    if (a.status !== 'DRAFT') throw new BadRequestException('Only draft agreements can be confirmed.');
    if (a.lines.length === 0) {
      throw new BadRequestException(`Cannot confirm agreement "${a.documentNumber}" without product lines.`);
    }
    if (a.agreementType === 'BLANKET_ORDER') {
      if (!a.vendorId) throw new BadRequestException('Select a vendor before confirming a Blanket Order.');
      for (const l of a.lines) {
        if (Number(l.unitPrice) <= 0) throw new BadRequestException('Blanket Order lines must have a unit price above 0.');
        if (Number(l.quantity) <= 0) throw new BadRequestException('Blanket Order lines must have a quantity above 0.');
      }
    }

    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.purchaseAgreement.updateMany({
        where: { id, tenantId, companyId, status: 'DRAFT' },
        data: { status: 'CONFIRMED', updatedById: userId },
      });
      if (moved.count === 0) throw new ConflictException('Agreement was updated concurrently.');

      // Sync negotiated prices to vendor pricelist with agreementReference (Odoo _create_supplier_info)
      if (a.agreementType === 'BLANKET_ORDER' && a.vendorId) {
        await tx.vendorProductPrice.deleteMany({
          where: { tenantId, companyId, vendorId: a.vendorId, agreementReference: a.documentNumber },
        });
        for (const l of a.lines) {
          await tx.vendorProductPrice.create({
            data: {
              tenantId,
              companyId,
              vendorId: a.vendorId,
              productId: l.productId,
              agreementReference: a.documentNumber,
              minQuantity: l.quantity,
              uomId: l.uomId,
              currencyCode: a.currencyCode,
              unitPrice: l.unitPrice,
              validFrom: a.dateStart,
              validTo: a.dateEnd,
              isActive: true,
            },
          });
        }
      }
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'purchase.agreement.confirmed',
      entity: 'PurchaseAgreement',
      entityId: id,
    });
    return this.findById(tenantId, companyId, id);
  }

  async close(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseAgreementDetailDto> {
    const a = await this.prisma.purchaseAgreement.findFirst({ where: { id, tenantId, companyId } });
    if (!a) throw new NotFoundException('Purchase agreement not found');
    if (a.status !== 'CONFIRMED') throw new BadRequestException('Only confirmed agreements can be closed.');

    const openRfqs = await this.prisma.purchaseOrder.count({
      where: { tenantId, companyId, agreementId: id, status: { in: ['DRAFT', 'RFQ_SENT', 'TO_APPROVE'] } },
    });
    if (openRfqs > 0) {
      throw new BadRequestException('Confirm or cancel related open RFQs before closing this agreement.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.purchaseAgreement.updateMany({
        where: { id, tenantId, companyId, status: 'CONFIRMED' },
        data: { status: 'DONE', updatedById: userId },
      });
      if (a.vendorId) {
        await tx.vendorProductPrice.deleteMany({
          where: { tenantId, companyId, vendorId: a.vendorId, agreementReference: a.documentNumber },
        });
      }
    });

    return this.findById(tenantId, companyId, id);
  }

  async cancel(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseAgreementDetailDto> {
    const a = await this.prisma.purchaseAgreement.findFirst({ where: { id, tenantId, companyId } });
    if (!a) throw new NotFoundException('Purchase agreement not found');
    if (a.status !== 'DRAFT' && a.status !== 'CONFIRMED') {
      throw new BadRequestException('Only draft or confirmed agreements can be cancelled.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.purchaseAgreement.updateMany({
        where: { id, tenantId, companyId, status: { in: ['DRAFT', 'CONFIRMED'] } },
        data: { status: 'CANCELLED', updatedById: userId },
      });
      if (a.vendorId) {
        await tx.vendorProductPrice.deleteMany({
          where: { tenantId, companyId, vendorId: a.vendorId, agreementReference: a.documentNumber },
        });
      }
    });

    return this.findById(tenantId, companyId, id);
  }

  async resetToDraft(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseAgreementDetailDto> {
    const a = await this.prisma.purchaseAgreement.findFirst({ where: { id, tenantId, companyId } });
    if (!a) throw new NotFoundException('Purchase agreement not found');
    if (a.status !== 'CANCELLED') throw new BadRequestException('Only cancelled agreements can be reset to draft.');
    await this.prisma.purchaseAgreement.updateMany({
      where: { id, tenantId, companyId, status: 'CANCELLED' },
      data: { status: 'DRAFT', updatedById: userId },
    });
    return this.findById(tenantId, companyId, id);
  }

  async remove(tenantId: string, companyId: string, id: string): Promise<{ success: boolean }> {
    const a = await this.prisma.purchaseAgreement.findFirst({ where: { id, tenantId, companyId } });
    if (!a) throw new NotFoundException('Purchase agreement not found');
    if (a.status !== 'DRAFT' && a.status !== 'CANCELLED') {
      throw new BadRequestException('You can only delete draft or cancelled agreements.');
    }
    await this.prisma.purchaseAgreement.deleteMany({ where: { id, tenantId, companyId } });
    return { success: true };
  }

  /** Create a new Draft RFQ pre-filled from a Confirmed Purchase Agreement (Odoo New Quotation). */
  async createQuotation(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    vendorIdOverride?: string,
  ): Promise<PurchaseOrderDetailDto> {
    const a = await this.findById(tenantId, companyId, id);
    if (a.status !== 'CONFIRMED') {
      throw new BadRequestException('Confirm the purchase agreement before creating a quotation from it.');
    }
    const vendorId = vendorIdOverride || a.vendorId;
    if (!vendorId) {
      throw new BadRequestException('Select a vendor for the quotation.');
    }
    if (a.lines.length === 0) {
      throw new BadRequestException('Add at least one product line to create a quotation.');
    }
    return this.purchaseService.createOrder(tenantId, companyId, userId, {
      vendorId,
      agreementId: a.id,
      buyerId: a.buyerId ?? userId,
      origin: a.documentNumber,
      currencyCode: a.currencyCode,
      notes: a.notes,
      lines: a.lines.map((l) => ({
        productId: l.productId,
        description: l.description,
        quantity: Math.max(0.0001, Number(l.quantity) - Number(l.qtyOrdered || 0)) || Number(l.quantity) || 1,
        uomId: l.uomId,
        unitPrice: Number(l.unitPrice) || 0,
        analyticDistribution: l.analyticDistribution ?? null,
      })),
    });
  }
}
