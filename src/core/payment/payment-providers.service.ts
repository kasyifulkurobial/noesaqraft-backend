import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { lockNames, sameName } from '../../common/unique-name';
import { assertActorCompanyAccess } from '../../common/company-scope';
import type {
  CreatePaymentProviderInput,
  PaymentProviderDto,
  PaymentProviderState,
  UpdatePaymentProviderInput,
} from '@nusa-erp/core-manifest';

export interface PaymentActor {
  tenantId: string;
  companyId: string;
  userId?: string;
  isSystemAdmin?: boolean;
  canManagePayment?: boolean;
}

const PROVIDER_INCLUDE = {
  company: { select: { name: true } },
  methodLinks: {
    include: {
      method: {
        select: {
          id: true,
          name: true,
          code: true,
          isActive: true,
          primaryMethodId: true,
          sequence: true,
        },
      },
    },
  },
};

const DEFAULT_PENDING_MSG = 'Your payment has been processed but is waiting for approval.';
const DEFAULT_AUTH_MSG = 'Your payment has been authorized.';
const DEFAULT_DONE_MSG = 'Your payment has been processed.';
const DEFAULT_CANCEL_MSG = 'Your payment has been cancelled.';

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

const MASKED_SECRET = '••••••••';

function isSecretCredentialKey(key: string): boolean {
  if (/^clientkey$/i.test(key) || /^merchantid$/i.test(key)) return false;
  return /secret|apikey|api_key|private|token|password|serverkey|server_key|webhook/i.test(key);
}

function sanitizeCredentials(
  raw?: Record<string, unknown> | null,
  existing?: Record<string, unknown> | null,
): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const prev = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k ?? '').trim().slice(0, 80);
    if (!key) continue;
    if (v === undefined || v === null) continue;
    const text = String(v).slice(0, 2000);
    if (text === MASKED_SECRET && isSecretCredentialKey(key)) {
      const prior = prev[key];
      if (typeof prior === 'string' && prior.trim()) {
        result[key] = prior.slice(0, 2000);
      }
      continue;
    }
    if (!text.trim()) continue;
    result[key] = text;
  }
  return result;
}

function presentCredentials(raw?: Record<string, unknown> | null): Record<string, string> {
  const clean = sanitizeCredentials(raw);
  const masked: Record<string, string> = {};
  for (const [k, v] of Object.entries(clean)) {
    masked[k] = isSecretCredentialKey(k) ? MASKED_SECRET : v;
  }
  return masked;
}

/**
 * Online Payment Providers (`payment.provider` in Odoo `payment`): shared across Sales, Invoicing, Subscriptions, and POS.
 */
@Injectable()
export class PaymentProvidersService {
  constructor(private readonly prisma: PrismaService) {}

  private toDto(p: any): PaymentProviderDto {
    const methods = (p.methodLinks ?? [])
      .map((link: any) => link.method)
      .filter(Boolean)
      .sort((a: any, b: any) => (a.sequence ?? 10) - (b.sequence ?? 10) || a.name.localeCompare(b.name));

    return {
      id: p.id,
      companyId: p.companyId ?? null,
      companyName: p.company?.name ?? null,
      name: p.name,
      code: p.code,
      state: p.state as PaymentProviderState,
      isPublished: Boolean(p.isPublished),
      sequence: p.sequence,
      allowTokenization: Boolean(p.allowTokenization),
      captureManually: Boolean(p.captureManually),
      allowExpressCheckout: Boolean(p.allowExpressCheckout),
      maximumAmount: p.maximumAmount != null ? Number(p.maximumAmount) : null,
      countryCodes: p.countryCodes ?? [],
      currencyCodes: p.currencyCodes ?? [],
      credentials: presentCredentials(p.credentials),
      preMsg: p.preMsg ?? null,
      pendingMsg: p.pendingMsg ?? null,
      authMsg: p.authMsg ?? null,
      doneMsg: p.doneMsg ?? null,
      cancelMsg: p.cancelMsg ?? null,
      paymentMethodIds: methods.map((m: any) => m.id),
      paymentMethods: methods.map((m: any) => ({
        id: m.id,
        name: m.name,
        code: m.code,
        isActive: Boolean(m.isActive),
        primaryMethodId: m.primaryMethodId ?? null,
      })),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  private assertCompanyOwned(
    tx: Prisma.TransactionClient,
    actor: PaymentActor,
    companyId?: string | null,
  ) {
    return assertActorCompanyAccess(tx, actor, companyId, { allowNull: true, resourceLabel: 'payment providers' });
  }

  private async assertMethodsOwned(tx: Prisma.TransactionClient, tenantId: string, methodIds: string[]) {
    if (!methodIds.length) return;
    const found = await tx.paymentMethod.findMany({
      where: { id: { in: methodIds }, tenantId },
      select: { id: true },
    });
    if (found.length !== methodIds.length) {
      throw new BadRequestException('One or more selected payment methods do not exist');
    }
  }

  private async assertNameFree(tx: Prisma.TransactionClient, tenantId: string, name: string, exceptId?: string) {
    await lockNames(tx, 'payment-provider', tenantId);
    const clash = await tx.paymentProvider.findFirst({
      where: {
        tenantId,
        name: sameName(name),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw new ConflictException(`Payment provider "${name}" already exists`);
  }

  async list(actor: PaymentActor): Promise<PaymentProviderDto[]> {
    const rows = await this.prisma.paymentProvider.findMany({
      where: {
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
      include: PROVIDER_INCLUDE,
    });
    return rows.map((r) => this.toDto(r));
  }

  async getById(actor: PaymentActor, id: string): Promise<PaymentProviderDto> {
    const provider = await this.prisma.paymentProvider.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      include: PROVIDER_INCLUDE,
    });
    if (!provider) throw new NotFoundException('Payment provider not found');
    return this.toDto(provider);
  }

  async create(actor: PaymentActor, dto: CreatePaymentProviderInput): Promise<PaymentProviderDto> {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Provider name is required');
    const code = (dto.code?.trim() || 'custom').toLowerCase();
    const resolvedCompanyId = dto.companyId === undefined ? actor.companyId : dto.companyId;
    const methodIds = uniqueIds(dto.paymentMethodIds);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertCompanyOwned(tx, actor, resolvedCompanyId);
      await this.assertMethodsOwned(tx, actor.tenantId, methodIds);
      await this.assertNameFree(tx, actor.tenantId, name);

      return tx.paymentProvider.create({
        data: {
          tenantId: actor.tenantId,
          companyId: resolvedCompanyId,
          name,
          code,
          state: dto.state ?? 'DISABLED',
          isPublished: dto.isPublished ?? false,
          sequence: dto.sequence ?? 10,
          allowTokenization: dto.allowTokenization ?? false,
          captureManually: dto.captureManually ?? false,
          allowExpressCheckout: dto.allowExpressCheckout ?? false,
          maximumAmount: dto.maximumAmount ?? null,
          countryCodes: normalizeCodes(dto.countryCodes),
          currencyCodes: normalizeCodes(dto.currencyCodes),
          credentials: sanitizeCredentials(dto.credentials),
          preMsg: dto.preMsg ?? null,
          pendingMsg: dto.pendingMsg !== undefined ? dto.pendingMsg : DEFAULT_PENDING_MSG,
          authMsg: dto.authMsg !== undefined ? dto.authMsg : DEFAULT_AUTH_MSG,
          doneMsg: dto.doneMsg !== undefined ? dto.doneMsg : DEFAULT_DONE_MSG,
          cancelMsg: dto.cancelMsg !== undefined ? dto.cancelMsg : DEFAULT_CANCEL_MSG,
          methodLinks: methodIds.length
            ? { create: methodIds.map((methodId) => ({ methodId })) }
            : undefined,
        },
        include: PROVIDER_INCLUDE,
      });
    });

    return this.toDto(created);
  }

  async update(actor: PaymentActor, id: string, dto: UpdatePaymentProviderInput): Promise<PaymentProviderDto> {
    const existing = await this.prisma.paymentProvider.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      select: { id: true, companyId: true, credentials: true },
    });
    if (!existing) throw new NotFoundException('Payment provider not found');
    if (existing.companyId === null && actor.userId && actor.isSystemAdmin === false) {
      throw new BadRequestException('Only a system administrator can modify a tenant-wide payment provider');
    }

    const methodIds = dto.paymentMethodIds !== undefined ? uniqueIds(dto.paymentMethodIds) : undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.companyId !== undefined) {
        await this.assertCompanyOwned(tx, actor, dto.companyId);
      }
      if (methodIds !== undefined) {
        await this.assertMethodsOwned(tx, actor.tenantId, methodIds);
      }
      if (dto.name !== undefined) {
        const trimmed = dto.name.trim();
        if (!trimmed) throw new BadRequestException('Provider name is required');
        await this.assertNameFree(tx, actor.tenantId, trimmed, id);
      }

      return tx.paymentProvider.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.code !== undefined ? { code: (dto.code.trim() || 'custom').toLowerCase() } : {}),
          ...(dto.state !== undefined ? { state: dto.state } : {}),
          ...(dto.isPublished !== undefined ? { isPublished: dto.isPublished } : {}),
          ...(dto.companyId !== undefined ? { companyId: dto.companyId } : {}),
          ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
          ...(dto.allowTokenization !== undefined ? { allowTokenization: dto.allowTokenization } : {}),
          ...(dto.captureManually !== undefined ? { captureManually: dto.captureManually } : {}),
          ...(dto.allowExpressCheckout !== undefined ? { allowExpressCheckout: dto.allowExpressCheckout } : {}),
          ...(dto.maximumAmount !== undefined ? { maximumAmount: dto.maximumAmount } : {}),
          ...(dto.countryCodes !== undefined ? { countryCodes: normalizeCodes(dto.countryCodes) } : {}),
          ...(dto.currencyCodes !== undefined ? { currencyCodes: normalizeCodes(dto.currencyCodes) } : {}),
          ...(dto.credentials !== undefined
            ? { credentials: sanitizeCredentials(dto.credentials, existing.credentials as Record<string, unknown> | null) }
            : {}),
          ...(dto.preMsg !== undefined ? { preMsg: dto.preMsg } : {}),
          ...(dto.pendingMsg !== undefined ? { pendingMsg: dto.pendingMsg } : {}),
          ...(dto.authMsg !== undefined ? { authMsg: dto.authMsg } : {}),
          ...(dto.doneMsg !== undefined ? { doneMsg: dto.doneMsg } : {}),
          ...(dto.cancelMsg !== undefined ? { cancelMsg: dto.cancelMsg } : {}),
          ...(methodIds !== undefined
            ? {
                methodLinks: {
                  deleteMany: {},
                  create: methodIds.map((methodId) => ({ methodId })),
                },
              }
            : {}),
        },
        include: PROVIDER_INCLUDE,
      });
    });

    return this.toDto(updated);
  }

  async delete(actor: PaymentActor, id: string): Promise<{ deleted: true; id: string }> {
    const existing = await this.prisma.paymentProvider.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      select: { id: true, companyId: true },
    });
    if (!existing) throw new NotFoundException('Payment provider not found');
    if (existing.companyId === null && actor.userId && actor.isSystemAdmin === false) {
      throw new BadRequestException('Only a system administrator can delete a tenant-wide payment provider');
    }

    await this.prisma.paymentProvider.delete({ where: { id } });
    return { deleted: true, id };
  }
}
