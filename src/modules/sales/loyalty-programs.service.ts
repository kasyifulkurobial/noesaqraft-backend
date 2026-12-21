import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { isModuleInstalled } from '../../core/modules/module-active.guard';
import { assertPromoCodeFree, normalizePromoCode } from '../../common/loyalty-promo-code';
import { programDateIso, programDateOf } from '../../common/loyalty-program-days';
import { CreateLoyaltyProgramDto } from './dto/loyalty-program.dto';

const POS_ONLY_MESSAGE = 'Loyalty cards, eWallets and point rewards are managed in the Point of Sale';
const isPosOnly = (programType: string, rewardType: string) => programType === 'LOYALTY_CARD' || programType === 'EWALLET' || rewardType === 'POINTS';

const present = (p: Prisma.LoyaltyProgramGetPayload<object>) => ({
  ...p,
  rewardValue: Number(p.rewardValue),
  minPurchase: Number(p.minPurchase),
  startDate: programDateIso(p.startDate),
  endDate: programDateIso(p.endDate),
});

/** Sales side of Discount & Loyalty: the same rows the Point of Sale applies, so they are held to the same rules as its own admin. */
@Injectable()
export class LoyaltyProgramsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(tenantId: string, companyId: string, userId: string, dto: CreateLoyaltyProgramDto) {
    await this.assertSales(tenantId);
    const { name, code, start, end } = this.validated(dto);
    if (isPosOnly(dto.programType, dto.rewardType)) throw new BadRequestException(POS_ONLY_MESSAGE);

    const created = await this.prisma.$transaction(async (tx) => {
      if (code) {
        // Two creates of the same code at once both pass the check: the lock lets the second one see the first
        await this.lockCodes(tx, companyId);
        await assertPromoCodeFree(tx, tenantId, companyId, code);
      }
      return tx.loyaltyProgram.create({ data: { tenantId, companyId, ...this.fields(dto, name, code, start, end), isActive: dto.isActive ?? true } });
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.loyalty_program.created',
      entity: 'LoyaltyProgram',
      entityId: created.id,
      payload: { name, programType: dto.programType, rewardType: dto.rewardType, rewardValue: String(dto.rewardValue), promoCode: code },
    });
    return present(created);
  }

  async get(tenantId: string, companyId: string, id: string) {
    await this.assertSales(tenantId);
    const program = await this.prisma.loyaltyProgram.findFirst({ where: { id, tenantId, companyId } });
    if (!program) throw new NotFoundException('Loyalty program not found');
    return present(program);
  }

  /**
   * Replaces every field of a promotion or voucher. Sales orders keep working: a reward already on a confirmed order is a frozen line,
   * and a draft order re-evaluates the program the next time it changes.
   */
  async update(tenantId: string, companyId: string, userId: string, id: string, dto: CreateLoyaltyProgramDto) {
    await this.assertSales(tenantId);
    const { name, code, start, end } = this.validated(dto);

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockCodes(tx, companyId);
      const current = await tx.loyaltyProgram.findFirst({ where: { id, tenantId, companyId } });
      if (!current) throw new NotFoundException('Loyalty program not found');
      if (isPosOnly(current.programType, current.rewardType) || isPosOnly(dto.programType, dto.rewardType)) throw new BadRequestException(POS_ONLY_MESSAGE);
      if (code) await assertPromoCodeFree(tx, tenantId, companyId, code, id);
      return tx.loyaltyProgram.update({
        where: { id },
        data: { ...this.fields(dto, name, code, start, end), ...(dto.isActive === undefined ? {} : { isActive: dto.isActive }) },
      });
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.loyalty_program.updated',
      entity: 'LoyaltyProgram',
      entityId: id,
      payload: { name, programType: dto.programType, rewardType: dto.rewardType, rewardValue: String(dto.rewardValue), promoCode: code, isActive: updated.isActive },
    });
    return present(updated);
  }

  private async assertSales(tenantId: string) {
    if (!(await isModuleInstalled(this.prisma, tenantId, 'sales'))) {
      throw new ForbiddenException('The Sales module is not installed or is disabled for this company');
    }
  }

  private lockCodes(tx: Prisma.TransactionClient, companyId: string) {
    return tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`loyalty-code:${companyId}`}, 0))::text AS locked`;
  }

  private validated(dto: CreateLoyaltyProgramDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Program name is required');
    const code = normalizePromoCode(dto.promoCode, dto.programType);
    if (dto.rewardType === 'PERCENT' && Number(dto.rewardValue) > 100) throw new BadRequestException('A percentage reward cannot be more than 100');
    if ([dto.startDate, dto.endDate].some((v) => v && Number.isNaN(new Date(v).getTime()))) throw new BadRequestException('The start and end dates must be valid dates');
    const start = programDateOf(dto.startDate);
    const end = programDateOf(dto.endDate);
    if (start && end && end < start) throw new BadRequestException('The end date cannot be before the start date');
    return { name, code, start, end };
  }

  private fields(dto: CreateLoyaltyProgramDto, name: string, code: string | null, start: Date | null, end: Date | null) {
    return {
      name,
      programType: dto.programType,
      rewardType: dto.rewardType,
      rewardValue: new Prisma.Decimal(dto.rewardValue),
      minPurchase: new Prisma.Decimal(dto.minPurchase),
      promoCode: code,
      usageLimit: dto.usageLimit ?? null,
      perCustomerLimit: dto.perCustomerLimit ?? null,
      startDate: start,
      endDate: end,
    };
  }
}
