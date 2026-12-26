import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Currency, CurrencyRate, Prisma } from '@prisma/client';
import type { CurrencyDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService, providedFields } from '../audit/audit.service';
import { CreateCurrencyDto, CurrencyRateInputDto, UpdateCurrencyDto } from './currencies.dto';

export interface CurrencyActor {
  tenantId: string;
  companyId: string;
  userId: string;
}

/** ISO 4217 from the runtime; retired codes carry their years in the name and are left out. */
function isoCurrencies() {
  const names = new Intl.DisplayNames(['en'], { type: 'currency' });
  const codes = (Intl as unknown as { supportedValuesOf(key: 'currency'): string[] }).supportedValuesOf('currency');
  return codes.flatMap((code) => {
    const name = names.of(code) ?? code;
    if (/\(\d{4}/.test(name)) return [];
    const parts = new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).formatToParts(1);
    return [{ code, name, symbol: parts.find((p) => p.type === 'currency')?.value ?? code }];
  });
}

const day = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class CurrenciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** A tenant gets the ISO list once; only the currencies its companies use start active. */
  private async ensureDefaults(tenantId: string): Promise<void> {
    if (await this.prisma.currency.count({ where: { tenantId } })) return;
    const used = new Set((await this.prisma.company.findMany({ where: { tenantId }, select: { currency: true } })).map((c) => c.currency));
    await this.prisma.currency.createMany({ data: isoCurrencies().map((c) => ({ ...c, tenantId, isActive: used.has(c.code) })), skipDuplicates: true });
  }

  private async companyCurrency(actor: CurrencyActor): Promise<string> {
    const company = await this.prisma.company.findFirstOrThrow({ where: { id: actor.companyId, tenantId: actor.tenantId }, select: { currency: true } });
    return company.currency;
  }

  private toDto(c: Currency, own: string, latest?: CurrencyRate): CurrencyDto {
    const { id, code, name, symbol, unitLabel, subunitLabel, position, isActive } = c;
    const isCompanyCurrency = code === own;
    return {
      id,
      code,
      name,
      symbol,
      unitLabel,
      subunitLabel,
      position: position === 'after' ? 'after' : 'before',
      isActive: isActive || isCompanyCurrency,
      isCompanyCurrency,
      companyCurrency: own,
      rate: isCompanyCurrency ? 1 : latest ? Number(latest.rate) : null,
      lastUpdate: !isCompanyCurrency && latest ? day(latest.date) : null,
    };
  }

  async list(actor: CurrencyActor): Promise<CurrencyDto[]> {
    await this.ensureDefaults(actor.tenantId);
    const [own, rows] = await Promise.all([
      this.companyCurrency(actor),
      this.prisma.currency.findMany({
        where: { tenantId: actor.tenantId },
        include: { rates: { where: { companyId: actor.companyId, date: { lte: new Date() } }, orderBy: { date: 'desc' }, take: 1 } },
        orderBy: { code: 'asc' },
      }),
    ]);
    // Active first, the company currency on top (Odoo order)
    return rows.map((c) => this.toDto(c, own, c.rates[0])).sort((a, b) => Number(b.isCompanyCurrency) - Number(a.isCompanyCurrency) || Number(b.isActive) - Number(a.isActive) || a.code.localeCompare(b.code));
  }

  async get(actor: CurrencyActor, id: string): Promise<CurrencyDto> {
    const found = await this.prisma.currency.findFirst({
      where: { id, tenantId: actor.tenantId },
      include: { rates: { where: { companyId: actor.companyId }, orderBy: { date: 'desc' } } },
    });
    if (!found) throw new NotFoundException('Currency not found');
    const today = day(new Date());
    const dto = this.toDto(found, await this.companyCurrency(actor), found.rates.find((r) => day(r.date) <= today));
    return { ...dto, rates: found.rates.map((r) => ({ date: day(r.date), rate: Number(r.rate) })) };
  }

  async create(actor: CurrencyActor, dto: CreateCurrencyDto): Promise<CurrencyDto> {
    await this.ensureDefaults(actor.tenantId);
    const rates = this.ratesOf(actor, dto.rates ?? [], dto.code === (await this.companyCurrency(actor)));
    try {
      const created = await this.prisma.currency.create({
        data: { ...fields(dto), code: dto.code, name: dto.name.trim(), symbol: dto.symbol.trim(), tenantId: actor.tenantId, isActive: dto.isActive ?? true, rates: { create: rates } },
      });
      await this.log(actor, 'CURRENCY_CREATED', created.id, { code: dto.code });
      return this.get(actor, created.id);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`Currency ${dto.code} already exists`);
      throw err;
    }
  }

  async update(actor: CurrencyActor, id: string, dto: UpdateCurrencyDto): Promise<CurrencyDto> {
    const existing = await this.prisma.currency.findFirst({ where: { id, tenantId: actor.tenantId } });
    if (!existing) throw new NotFoundException('Currency not found');
    if (dto.isActive === false && (await this.prisma.company.count({ where: { tenantId: actor.tenantId, currency: existing.code } }))) {
      throw new BadRequestException('This currency is set on a company and cannot be deactivated');
    }
    const rates = dto.rates && this.ratesOf(actor, dto.rates, existing.code === (await this.companyCurrency(actor)));
    await this.prisma.$transaction(async (tx) => {
      await tx.currency.update({ where: { id }, data: fields(dto) });
      if (!rates) return;
      await tx.currencyRate.deleteMany({ where: { currencyId: id, companyId: actor.companyId } });
      await tx.currencyRate.createMany({ data: rates.map((r) => ({ ...r, currencyId: id })) });
    });
    await this.log(actor, 'CURRENCY_UPDATED', id, { code: existing.code, updatedFields: providedFields(dto) });
    return this.get(actor, id);
  }

  /** Documents and settings keep the ISO code as text, so there is no foreign key to stop this: look for it first. */
  async remove(actor: CurrencyActor, id: string): Promise<void> {
    const existing = await this.prisma.currency.findFirst({ where: { id, tenantId: actor.tenantId } });
    if (!existing) throw new NotFoundException('Currency not found');
    const { tenantId } = actor;
    const code = existing.code;
    const used = await Promise.all([
      this.prisma.company.count({ where: { tenantId, currency: code } }),
      this.prisma.product.count({ where: { tenantId, currencyCode: code } }),
      this.prisma.payment.count({ where: { tenantId, currencyCode: code } }),
      this.prisma.salesTeam.count({ where: { tenantId, currencyCode: code } }),
      this.prisma.paymentProvider.count({ where: { tenantId, currencyCodes: { has: code } } }),
      this.prisma.paymentMethod.count({ where: { tenantId, currencyCodes: { has: code } } }),
      this.prisma.loyaltyProgram.count({ where: { tenantId, currencyCode: code } }),
    ]);
    if (used.some(Boolean)) throw new BadRequestException(`Currency ${code} is in use and cannot be deleted. Archive it instead.`);
    await this.prisma.currency.delete({ where: { id } });
    await this.log(actor, 'CURRENCY_DELETED', id, { code });
  }

  private ratesOf(actor: CurrencyActor, rates: CurrencyRateInputDto[], isCompanyCurrency: boolean) {
    if (isCompanyCurrency && rates.length) throw new BadRequestException('The company currency has no rates: it is always 1');
    if (new Set(rates.map((r) => r.date)).size !== rates.length) throw new BadRequestException('Only one rate per date');
    return rates.map((r) => {
      const date = new Date(`${r.date}T00:00:00Z`);
      // "2026-02-30" parses to March; reject instead of saving another day
      if (Number.isNaN(date.getTime()) || day(date) !== r.date) throw new BadRequestException(`Invalid rate date ${r.date}`);
      return { companyId: actor.companyId, date, rate: r.rate };
    });
  }

  private log(actor: CurrencyActor, action: string, entityId: string, payload: Record<string, unknown>) {
    return this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'Currency', entityId, payload });
  }
}

/** The editable columns of an input; code, tenant and rates are handled by the caller. */
function fields(dto: UpdateCurrencyDto) {
  const text = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
  return {
    name: dto.name?.trim(),
    symbol: dto.symbol?.trim(),
    unitLabel: text(dto.unitLabel),
    subunitLabel: text(dto.subunitLabel),
    position: dto.position,
    isActive: dto.isActive,
  };
}
