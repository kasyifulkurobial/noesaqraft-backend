import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { lockNames, sameName } from '../../common/unique-name';
import type {
  CreatePaymentMethodInput,
  PaymentCapabilitySupport,
  PaymentMethodDto,
  PaymentProviderState,
  UpdatePaymentMethodInput,
} from '@nusa-erp/core-manifest';
import type { PaymentActor } from './payment-providers.service';

function buildMethodInclude(actor: PaymentActor) {
  return {
    primaryMethod: { select: { id: true, name: true } },
    brandMethods: {
      orderBy: [{ sequence: 'asc' as const }, { name: 'asc' as const }],
      select: {
        id: true,
        name: true,
        code: true,
        isActive: true,
        primaryMethodId: true,
      },
    },
    providerLinks: {
      where: {
        provider: {
          tenantId: actor.tenantId,
          OR: [{ companyId: actor.companyId }, { companyId: null }],
        },
      },
      include: {
        provider: {
          select: {
            id: true,
            name: true,
            code: true,
            state: true,
            sequence: true,
          },
        },
      },
    },
  };
}

function normalizeCodes(values?: string[] | null): string[] {
  if (!values) return [];
  return Array.from(
    new Set(
      values
        .map((v) => String(v ?? '').trim().toUpperCase())
        .filter(Boolean),
    ),
  );
}

function uniqueIds(values?: string[] | null): string[] {
  if (!values) return [];
  return Array.from(new Set(values.filter(Boolean)));
}

/**
 * Online Payment Methods (`payment.method` in Odoo `payment`): shared independently of Sales.
 */
@Injectable()
export class PaymentMethodsService {
  constructor(private readonly prisma: PrismaService) {}

  private toDto(m: any): PaymentMethodDto {
    const providers = (m.providerLinks ?? [])
      .map((link: any) => link.provider)
      .filter(Boolean)
      .sort((a: any, b: any) => (a.sequence ?? 10) - (b.sequence ?? 10) || a.name.localeCompare(b.name));

    return {
      id: m.id,
      name: m.name,
      code: m.code,
      sequence: m.sequence,
      isActive: Boolean(m.isActive),
      primaryMethodId: m.primaryMethodId ?? null,
      primaryMethodName: m.primaryMethod?.name ?? null,
      supportTokenization: Boolean(m.supportTokenization),
      supportExpressCheckout: Boolean(m.supportExpressCheckout),
      supportManualCapture: m.supportManualCapture as PaymentCapabilitySupport,
      supportRefund: m.supportRefund as PaymentCapabilitySupport,
      countryCodes: m.countryCodes ?? [],
      currencyCodes: m.currencyCodes ?? [],
      providerIds: providers.map((p: any) => p.id),
      providers: providers.map((p: any) => ({
        id: p.id,
        name: p.name,
        code: p.code,
        state: p.state as PaymentProviderState,
      })),
      brandMethods: (m.brandMethods ?? []).map((b: any) => ({
        id: b.id,
        name: b.name,
        code: b.code,
        isActive: Boolean(b.isActive),
        primaryMethodId: b.primaryMethodId ?? null,
      })),
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
    };
  }

  private async assertPrimaryValid(
    tx: Prisma.TransactionClient,
    tenantId: string,
    primaryMethodId?: string | null,
    selfId?: string,
  ) {
    if (!primaryMethodId) return;
    if (selfId && primaryMethodId === selfId) {
      throw new BadRequestException('A payment method cannot be its own primary payment method');
    }
    const parent = await tx.paymentMethod.findFirst({
      where: { id: primaryMethodId, tenantId },
      select: { id: true, primaryMethodId: true },
    });
    if (!parent) {
      throw new BadRequestException('Selected primary payment method does not exist');
    }
    if (parent.primaryMethodId) {
      throw new BadRequestException('Selected primary payment method is itself a child brand');
    }
    if (selfId) {
      const childCount = await tx.paymentMethod.count({
        where: { tenantId, primaryMethodId: selfId },
      });
      if (childCount > 0) {
        throw new BadRequestException('Cannot assign a primary method to a method that already has brand methods');
      }
    }
  }

  private async assertProvidersOwned(tx: Prisma.TransactionClient, actor: PaymentActor, providerIds: string[]) {
    if (!providerIds.length) return;
    const found = await tx.paymentProvider.findMany({
      where: {
        id: { in: providerIds },
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      select: { id: true },
    });
    if (found.length !== providerIds.length) {
      throw new BadRequestException('One or more selected payment providers do not exist or are inaccessible');
    }
  }

  private async assertNameAndCodeFree(
    tx: Prisma.TransactionClient,
    tenantId: string,
    name: string,
    code: string,
    exceptId?: string,
  ) {
    await lockNames(tx, 'payment-method', tenantId);
    const clashName = await tx.paymentMethod.findFirst({
      where: {
        tenantId,
        name: sameName(name),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clashName) throw new ConflictException(`Payment method "${name}" already exists`);

    const clashCode = await tx.paymentMethod.findFirst({
      where: {
        tenantId,
        code: sameName(code),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clashCode) throw new ConflictException(`Payment method code "${code}" already exists`);
  }

  async list(actor: PaymentActor): Promise<PaymentMethodDto[]> {
    const rows = await this.prisma.paymentMethod.findMany({
      where: { tenantId: actor.tenantId },
      orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
      include: buildMethodInclude(actor),
    });
    return rows.map((r) => this.toDto(r));
  }

  async getById(actor: PaymentActor, id: string): Promise<PaymentMethodDto> {
    const method = await this.prisma.paymentMethod.findFirst({
      where: { id, tenantId: actor.tenantId },
      include: buildMethodInclude(actor),
    });
    if (!method) throw new NotFoundException('Payment method not found');
    return this.toDto(method);
  }

  /** A payment method belongs to the whole tenant: a change in one company would reach all of them */
  private assertSystemAdmin(actor: PaymentActor): void {
    if (actor.isSystemAdmin !== true) throw new ForbiddenException('Only a system administrator can change payment methods: every company shares them');
  }

  async create(actor: PaymentActor, dto: CreatePaymentMethodInput): Promise<PaymentMethodDto> {
    this.assertSystemAdmin(actor);
    const name = dto.name.trim();
    const code = dto.code.trim().toLowerCase();
    if (!name) throw new BadRequestException('Payment method name is required');
    if (!code) throw new BadRequestException('Payment method code is required');

    const providerIds = uniqueIds(dto.providerIds);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertPrimaryValid(tx, actor.tenantId, dto.primaryMethodId);
      await this.assertProvidersOwned(tx, actor, providerIds);
      await this.assertNameAndCodeFree(tx, actor.tenantId, name, code);

      return tx.paymentMethod.create({
        data: {
          tenantId: actor.tenantId,
          name,
          code,
          sequence: dto.sequence ?? 10,
          isActive: dto.isActive ?? true,
          primaryMethodId: dto.primaryMethodId ?? null,
          supportTokenization: dto.supportTokenization ?? false,
          supportExpressCheckout: dto.supportExpressCheckout ?? false,
          supportManualCapture: dto.supportManualCapture ?? 'NONE',
          supportRefund: dto.supportRefund ?? 'NONE',
          countryCodes: normalizeCodes(dto.countryCodes),
          currencyCodes: normalizeCodes(dto.currencyCodes),
          providerLinks: providerIds.length
            ? { create: providerIds.map((providerId) => ({ providerId })) }
            : undefined,
        },
        include: buildMethodInclude(actor),
      });
    });

    return this.toDto(created);
  }

  async update(actor: PaymentActor, id: string, dto: UpdatePaymentMethodInput): Promise<PaymentMethodDto> {
    this.assertSystemAdmin(actor);
    const existing = await this.prisma.paymentMethod.findFirst({
      where: { id, tenantId: actor.tenantId },
      select: { id: true, name: true, code: true },
    });
    if (!existing) throw new NotFoundException('Payment method not found');

    const providerIds = dto.providerIds !== undefined ? uniqueIds(dto.providerIds) : undefined;
    const nextName = dto.name !== undefined ? dto.name.trim() : existing.name;
    const nextCode = dto.code !== undefined ? dto.code.trim().toLowerCase() : existing.code;
    if (!nextName) throw new BadRequestException('Payment method name is required');
    if (!nextCode) throw new BadRequestException('Payment method code is required');

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.primaryMethodId !== undefined) {
        await this.assertPrimaryValid(tx, actor.tenantId, dto.primaryMethodId, id);
      }
      if (providerIds !== undefined) {
        await this.assertProvidersOwned(tx, actor, providerIds);
      }
      if (dto.name !== undefined || dto.code !== undefined) {
        await this.assertNameAndCodeFree(tx, actor.tenantId, nextName, nextCode, id);
      }

      if (providerIds !== undefined) {
        const visibleProviders = await tx.paymentProvider.findMany({
          where: {
            tenantId: actor.tenantId,
            OR: [{ companyId: actor.companyId }, { companyId: null }],
          },
          select: { id: true },
        });
        const visibleIds = visibleProviders.map((p) => p.id);
        await tx.paymentProviderMethodLink.deleteMany({
          where: { methodId: id, providerId: { in: visibleIds } },
        });
        if (providerIds.length) {
          await tx.paymentProviderMethodLink.createMany({
            data: providerIds.map((providerId) => ({ providerId, methodId: id })),
            skipDuplicates: true,
          });
        }
      }

      return tx.paymentMethod.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: nextName } : {}),
          ...(dto.code !== undefined ? { code: nextCode } : {}),
          ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.primaryMethodId !== undefined ? { primaryMethodId: dto.primaryMethodId } : {}),
          ...(dto.supportTokenization !== undefined ? { supportTokenization: dto.supportTokenization } : {}),
          ...(dto.supportExpressCheckout !== undefined
            ? { supportExpressCheckout: dto.supportExpressCheckout }
            : {}),
          ...(dto.supportManualCapture !== undefined
            ? { supportManualCapture: dto.supportManualCapture }
            : {}),
          ...(dto.supportRefund !== undefined ? { supportRefund: dto.supportRefund } : {}),
          ...(dto.countryCodes !== undefined ? { countryCodes: normalizeCodes(dto.countryCodes) } : {}),
          ...(dto.currencyCodes !== undefined ? { currencyCodes: normalizeCodes(dto.currencyCodes) } : {}),
        },
        include: buildMethodInclude(actor),
      });
    });

    return this.toDto(updated);
  }

  async delete(actor: PaymentActor, id: string): Promise<{ deleted: true; id: string }> {
    this.assertSystemAdmin(actor);
    const existing = await this.prisma.paymentMethod.findFirst({
      where: { id, tenantId: actor.tenantId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Payment method not found');

    await this.prisma.paymentMethod.delete({ where: { id } });
    return { deleted: true, id };
  }
}
