import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CashRoundingDto as CashRoundingView } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { CashRoundingDto } from './dto/invoicing.dto';
import { CONTROL_ACCOUNT_ROLES } from './invoicing.constants';
import { InvoicingActor } from './invoices.service';
import { LedgerService } from './ledger.service';

const withAccounts = {
  profitAccount: { select: { code: true, name: true } },
  lossAccount: { select: { code: true, name: true } },
} satisfies Prisma.CashRoundingInclude;

type Row = Prisma.CashRoundingGetPayload<{ include: typeof withAccounts }>;

const accountName = (a: { code: string; name: string } | null) => (a ? `${a.code} ${a.name}` : null);

const toDto = (r: Row): CashRoundingView => ({
  id: r.id,
  name: r.name,
  rounding: r.rounding.toFixed(2),
  strategy: r.strategy as CashRoundingView['strategy'],
  method: r.method as CashRoundingView['method'],
  profitAccountId: r.profitAccountId,
  profitAccountName: accountName(r.profitAccount),
  lossAccountId: r.lossAccountId,
  lossAccountName: accountName(r.lossAccount),
});

@Injectable()
export class CashRoundingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
  ) {}

  async list(actor: InvoicingActor): Promise<CashRoundingView[]> {
    const rows = await this.prisma.cashRounding.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId }, include: withAccounts, orderBy: { name: 'asc' } });
    return rows.map(toDto);
  }

  async get(actor: InvoicingActor, id: string): Promise<CashRoundingView> {
    const row = await this.prisma.cashRounding.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: withAccounts });
    if (!row) throw new NotFoundException('Cash rounding not found');
    return toDto(row);
  }

  async create(actor: InvoicingActor, dto: CashRoundingDto): Promise<CashRoundingView> {
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    const data = await this.fields(actor, dto);
    const row = await this.prisma.cashRounding.create({ data: { ...data, tenantId: actor.tenantId, companyId: actor.companyId } });
    await this.log(actor, 'invoicing.cash_rounding.created', row.id, data.name);
    return this.get(actor, row.id);
  }

  async update(actor: InvoicingActor, id: string, dto: CashRoundingDto): Promise<CashRoundingView> {
    await this.get(actor, id);
    const data = await this.fields(actor, dto);
    await this.prisma.cashRounding.update({ where: { id }, data });
    await this.log(actor, 'invoicing.cash_rounding.updated', id, data.name);
    return this.get(actor, id);
  }

  async remove(actor: InvoicingActor, id: string): Promise<void> {
    const found = await this.get(actor, id);
    if (await this.prisma.invoice.count({ where: { cashRoundingId: id } })) {
      throw new BadRequestException(`"${found.name}" is used on documents and cannot be deleted`);
    }
    await this.prisma.cashRounding.delete({ where: { id } });
    await this.log(actor, 'invoicing.cash_rounding.deleted', id, found.name);
  }

  /** Odoo: a rounding line needs both accounts (never receivable or payable); "Modify tax amount" has none */
  private async fields(actor: InvoicingActor, dto: CashRoundingDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Name is required');
    const needsAccounts = dto.strategy === 'add_invoice_line';
    const ids = needsAccounts ? [dto.profitAccountId, dto.lossAccountId] : [];
    if (needsAccounts && ids.some((v) => !v)) throw new BadRequestException('A rounding line needs a profit account and a loss account');
    if (ids.length) {
      const accounts = await this.prisma.financialAccount.findMany({
        where: { id: { in: ids as string[] }, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true },
        select: { id: true, role: true },
      });
      if (ids.some((v) => !accounts.some((a) => a.id === v))) throw new BadRequestException('Account not found or inactive');
      if (accounts.some((a) => (CONTROL_ACCOUNT_ROLES as readonly (string | null)[]).includes(a.role))) {
        throw new BadRequestException('A receivable or payable account cannot take rounding differences');
      }
    }
    return {
      name,
      rounding: dto.rounding,
      strategy: dto.strategy,
      method: dto.method,
      profitAccountId: needsAccounts ? dto.profitAccountId : null,
      lossAccountId: needsAccounts ? dto.lossAccountId : null,
    };
  }

  private log(actor: InvoicingActor, action: string, entityId: string, name: string) {
    return this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'CashRounding', entityId, payload: { name } });
  }
}
