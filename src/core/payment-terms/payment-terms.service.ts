import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PaymentTerm, PaymentTermLine, PaymentTermValueType, Prisma } from '@prisma/client';
import { delayOfLine, type PaymentTermDto, type PaymentTermLineDto } from '@nusa-erp/core-manifest';
import type { CreatePaymentTermDto, UpdatePaymentTermDto } from './dto/payment-term.dto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService, providedFields } from '../audit/audit.service';
import { assertEarlyDiscount, assertPaymentTermLines } from './payment-term-rules';
import { lockNames, sameName } from '../../common/unique-name';

export interface CommercialActor {
  tenantId: string;
  companyId: string;
  userId: string;
}

const DEFAULT_TERMS: Array<{
  name: string;
  note: string;
  sequence: number;
  lines: Array<{ valueType: PaymentTermValueType; value: number; days: number; endOfMonth: boolean; delayType?: string; sequence: number }>;
}> = [
  {
    name: 'Immediate Payment',
    note: 'Payment due upon receipt of invoice.',
    sequence: 10,
    lines: [{ valueType: 'BALANCE', value: 100, days: 0, endOfMonth: false, sequence: 10 }],
  },
  {
    name: '15 Days',
    note: 'Payment due within 15 days.',
    sequence: 20,
    lines: [{ valueType: 'BALANCE', value: 100, days: 15, endOfMonth: false, sequence: 10 }],
  },
  {
    name: '30 Days',
    note: 'Payment due within 30 days.',
    sequence: 30,
    lines: [{ valueType: 'BALANCE', value: 100, days: 30, endOfMonth: false, sequence: 10 }],
  },
  {
    name: 'End of Following Month',
    note: 'Payment due on the last day of the following month.',
    sequence: 40,
    lines: [{ valueType: 'BALANCE', value: 100, days: 0, endOfMonth: false, delayType: 'days_after_end_of_next_month', sequence: 10 }],
  },
  {
    name: '50% Advance, 50% on Delivery',
    note: '50% upfront down payment, remainder 50% net 30 days.',
    sequence: 50,
    lines: [
      { valueType: 'PERCENT', value: 50, days: 0, endOfMonth: false, sequence: 10 },
      { valueType: 'BALANCE', value: 50, days: 30, endOfMonth: false, sequence: 20 },
    ],
  },
];

function toLineDto(l: PaymentTermLine): PaymentTermLineDto {
  return {
    id: l.id,
    paymentTermId: l.paymentTermId,
    valueType: l.valueType as any,
    value: l.value.toFixed(2),
    days: l.days,
    endOfMonth: l.endOfMonth,
    ...delayOfLine(l as Parameters<typeof delayOfLine>[0]),
    sequence: l.sequence,
  };
}

function toDto(t: PaymentTerm & { lines: PaymentTermLine[] }): PaymentTermDto {
  return {
    id: t.id,
    companyId: t.companyId,
    name: t.name,
    note: t.note,
    sequence: t.sequence,
    isActive: t.isActive,
    earlyDiscount: t.earlyDiscount,
    discountPercent: t.discountPercent.toFixed(2),
    discountDays: t.discountDays,
    discountComputation: t.discountComputation as PaymentTermDto['discountComputation'],
    displayOnInvoice: t.displayOnInvoice,
    lines: (t.lines || []).map(toLineDto),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

function lineData(l: CreatePaymentTermDto['lines'][number], idx: number) {
  return {
    valueType: l.valueType,
    value: new Prisma.Decimal(l.value || 0),
    days: l.days || 0,
    endOfMonth: Boolean(l.endOfMonth),
    delayType: l.delayType ?? null,
    daysNextMonth: l.daysNextMonth ?? 10,
    sequence: l.sequence ?? (idx + 1) * 10,
  };
}

/** Only the discount fields that were sent */
function discountData(dto: UpdatePaymentTermDto) {
  return {
    earlyDiscount: dto.earlyDiscount,
    discountPercent: dto.discountPercent === undefined ? undefined : new Prisma.Decimal(dto.discountPercent),
    discountDays: dto.discountDays,
    discountComputation: dto.discountComputation,
    displayOnInvoice: dto.displayOnInvoice,
  };
}

@Injectable()
export class PaymentTermsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async ensureDefaults(tenantId: string, companyId: string): Promise<void> {
    const count = await this.prisma.paymentTerm.count({ where: { companyId } });
    if (count > 0) return;

    for (const def of DEFAULT_TERMS) {
      await this.prisma.paymentTerm.create({
        data: {
          tenantId,
          companyId,
          name: def.name,
          note: def.note,
          sequence: def.sequence,
          lines: {
            create: def.lines.map((l) => ({
              valueType: l.valueType,
              value: new Prisma.Decimal(l.value),
              days: l.days,
              endOfMonth: l.endOfMonth,
              delayType: l.delayType,
              sequence: l.sequence,
            })),
          },
        },
      });
    }
  }

  async list(actor: CommercialActor, includeInactive = false): Promise<PaymentTermDto[]> {
    await this.ensureDefaults(actor.tenantId, actor.companyId);
    const rows = await this.prisma.paymentTerm.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      include: {
        lines: { orderBy: { sequence: 'asc' } },
      },
      orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
    });

    return rows.map(toDto);
  }

  async get(actor: CommercialActor, id: string): Promise<PaymentTermDto> {
    const row = await this.prisma.paymentTerm.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { lines: { orderBy: { sequence: 'asc' } } },
    });
    if (!row) throw new NotFoundException(`Payment term with id ${id} not found`);
    return toDto(row);
  }

  private async assertNameFree(tx: Prisma.TransactionClient, companyId: string, name: string, exceptId?: string) {
    await lockNames(tx, 'payment-term', companyId);
    const existing = await tx.paymentTerm.findFirst({ where: { companyId, name: sameName(name), ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (existing) throw new ConflictException(`Payment term "${name}" already exists`);
  }

  async create(actor: CommercialActor, dto: CreatePaymentTermDto): Promise<PaymentTermDto> {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Payment term name is required');
    if (!dto.lines || dto.lines.length === 0) {
      throw new BadRequestException('Payment term must have at least one line');
    }
    assertPaymentTermLines(dto.lines);
    assertEarlyDiscount(dto.earlyDiscount ?? false, dto.discountPercent ?? 2, dto.discountDays ?? 10, dto.lines);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertNameFree(tx, actor.companyId, name);
      return tx.paymentTerm.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          name,
          note: dto.note?.trim() || null,
          sequence: dto.sequence ?? 10,
          isActive: dto.isActive ?? true,
          ...discountData(dto),
          createdById: actor.userId,
          lines: {
            create: dto.lines.map(lineData),
          },
        },
        include: { lines: { orderBy: { sequence: 'asc' } } },
      });
    });

    await this.audit.log({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      userId: actor.userId,
      action: 'payment-term.created',
      entity: 'PaymentTerm',
      entityId: created.id,
      payload: { name: created.name, lineCount: created.lines.length },
    });

    return toDto(created);
  }

  async update(actor: CommercialActor, id: string, dto: UpdatePaymentTermDto): Promise<PaymentTermDto> {
    const term = await this.prisma.paymentTerm.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { lines: true },
    });
    if (!term) throw new NotFoundException(`Payment term with id ${id} not found`);

    if (dto.lines) assertPaymentTermLines(dto.lines);
    assertEarlyDiscount(
      dto.earlyDiscount ?? term.earlyDiscount,
      dto.discountPercent ?? Number(term.discountPercent),
      dto.discountDays ?? term.discountDays,
      dto.lines ?? term.lines.map((l) => ({ valueType: l.valueType, value: Number(l.value) })),
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.name) await this.assertNameFree(tx, actor.companyId, dto.name.trim(), id);
      if (dto.lines) {
        await tx.paymentTermLine.deleteMany({ where: { paymentTermId: id } });
        await tx.paymentTermLine.createMany({
          data: dto.lines.map((l, idx) => ({ paymentTermId: id, ...lineData(l, idx) })),
        });
      }

      return tx.paymentTerm.update({
        where: { id },
        data: {
          ...(dto.name ? { name: dto.name.trim() } : {}),
          ...(dto.note !== undefined ? { note: dto.note?.trim() || null } : {}),
          ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...discountData(dto),
          version: { increment: 1 },
        },
        include: { lines: { orderBy: { sequence: 'asc' } } },
      });
    });

    await this.audit.log({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      userId: actor.userId,
      action: 'payment-term.updated',
      entity: 'PaymentTerm',
      entityId: updated.id,
      payload: { changes: providedFields(dto) },
    });

    return toDto(updated);
  }

  async delete(actor: CommercialActor, id: string): Promise<void> {
    const term = await this.prisma.paymentTerm.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!term) throw new NotFoundException(`Payment term with id ${id} not found`);

    // Odoo: a payment term documents refer to is archived, not deleted
    const used = { paymentTermId: id };
    const uses = await Promise.all([
      this.prisma.invoice.count({ where: used }),
      this.prisma.salesOrder.count({ where: used }),
      this.prisma.purchaseOrder.count({ where: used }),
    ]);
    if (uses.some((n) => n > 0)) {
      throw new ConflictException('This payment term is used on documents and cannot be deleted. Archive it instead.');
    }
    await this.prisma.paymentTerm.delete({ where: { id } });

    await this.audit.log({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      userId: actor.userId,
      action: 'payment-term.deleted',
      entity: 'PaymentTerm',
      entityId: id,
      payload: { name: term.name },
    });
  }
}
