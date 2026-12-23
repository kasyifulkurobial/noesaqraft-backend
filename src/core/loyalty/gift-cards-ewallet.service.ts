import { randomBytes, randomUUID } from 'crypto';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertActorCompanyAccess } from '../../common/company-scope';
import type {
  AdjustLoyaltyCardInput,
  CreateGiftCardProgramInput,
  GenerateLoyaltyCardsInput,
  GiftCardProgramDto,
  LoyaltyCardDto,
  SalesGiftCardProgramType,
  UpdateGiftCardProgramInput,
} from '@nusa-erp/core-manifest';

export interface LoyaltyActor {
  tenantId: string;
  companyId: string;
  userId?: string;
  isSystemAdmin?: boolean;
}

const GIFT_CARD_TYPES: SalesGiftCardProgramType[] = ['GIFT_CARD', 'EWALLET'];

function generateVoucherCode(prefix: string): string {
  const raw = randomBytes(6).toString('hex').toUpperCase();
  return `${prefix}-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

/**
 * Gift Cards & eWallet programs (`loyalty.program` / `loyalty.card` in Odoo `loyalty`):
 * shared independently across Sales, POS, and eCommerce.
 */
@Injectable()
export class GiftCardsEwalletService {
  constructor(private readonly prisma: PrismaService) {}

  private assertTargetCompany(actor: LoyaltyActor, companyId: string) {
    return assertActorCompanyAccess(this.prisma, actor, companyId, { allowNull: false, resourceLabel: 'loyalty program' });
  }

  private async assertMailTemplateOwned(tenantId: string, companyId: string, mailTemplateId?: string | null) {
    if (!mailTemplateId) return;
    const tpl = await this.prisma.mailTemplate.findFirst({
      where: {
        id: mailTemplateId,
        tenantId,
        OR: [{ companyId }, { companyId: null }],
      },
      select: { id: true },
    });
    if (!tpl) throw new BadRequestException('Selected email template does not exist');
  }

  private async assertProductsOwned(tenantId: string, companyId: string, productIds?: string[]) {
    const ids = Array.from(new Set((productIds ?? []).filter(Boolean)));
    if (!ids.length) return;
    const found = await this.prisma.product.findMany({
      where: { id: { in: ids }, tenantId, companyId },
      select: { id: true },
    });
    if (found.length !== ids.length) {
      throw new BadRequestException('One or more selected products do not belong to your company');
    }
  }

  private async assertPartnersOwned(tenantId: string, companyId: string, partnerIds: string[]) {
    const ids = Array.from(new Set(partnerIds.filter(Boolean)));
    if (!ids.length) return;
    const found = await this.prisma.contact.findMany({
      where: {
        id: { in: ids },
        tenantId,
        companyId,
      },
      select: { id: true },
    });
    if (found.length !== ids.length) {
      throw new BadRequestException('One or more selected customers do not belong to your company');
    }
  }

  private toCardDto(card: any): LoyaltyCardDto {
    return {
      id: card.id,
      programId: card.programId,
      programName: card.program?.name,
      programType: card.program?.programType as SalesGiftCardProgramType | undefined,
      partnerId: card.partnerId ?? null,
      partnerName: card.partner?.name ?? null,
      code: card.code,
      points: Number(card.points ?? 0),
      portalPointName: card.program?.portalPointName ?? 'Rp',
      expirationDate: card.expirationDate ? card.expirationDate.toISOString() : null,
      isActive: Boolean(card.isActive),
      histories: card.histories
        ? card.histories.map((h: any) => ({
            id: h.id,
            cardId: h.cardId,
            salesOrderId: h.salesOrderId ?? null,
            salesOrderNumber: h.salesOrder?.documentNumber ?? null,
            description: h.description,
            issued: Number(h.issued ?? 0),
            used: Number(h.used ?? 0),
            createdAt: h.createdAt.toISOString(),
          }))
        : undefined,
      createdAt: card.createdAt.toISOString(),
      updatedAt: card.updatedAt.toISOString(),
    };
  }

  private async hydrateProgram(program: any, includeCards = false): Promise<GiftCardProgramDto> {
    const triggerIds = program.triggerProductIds ?? [];
    const triggerProducts = triggerIds.length
      ? await this.prisma.product.findMany({
          where: { id: { in: triggerIds }, tenantId: program.tenantId, companyId: program.companyId },
          select: { id: true, name: true, internalReference: true },
        })
      : [];

    const cards: any[] = program.cards ?? [];
    const totalBalance = cards.reduce((sum, c) => sum + Number(c.points ?? 0), 0);

    return {
      id: program.id,
      companyId: program.companyId,
      companyName: program.company?.name ?? null,
      name: program.name,
      programType: program.programType as SalesGiftCardProgramType,
      portalPointName: program.portalPointName ?? 'Rp',
      mailTemplateId: program.mailTemplateId ?? null,
      mailTemplateName: program.mailTemplate?.name ?? null,
      triggerProductIds: triggerIds,
      triggerProducts,
      isActive: Boolean(program.isActive),
      startDate: program.startDate ? program.startDate.toISOString() : null,
      endDate: program.endDate ? program.endDate.toISOString() : null,
      cardCount: cards.length,
      totalBalance,
      cards: includeCards ? cards.map((c) => this.toCardDto(c)) : undefined,
      createdAt: program.createdAt.toISOString(),
      updatedAt: program.updatedAt.toISOString(),
    };
  }

  async list(actor: LoyaltyActor, programType?: SalesGiftCardProgramType): Promise<GiftCardProgramDto[]> {
    const types = programType && GIFT_CARD_TYPES.includes(programType) ? [programType] : GIFT_CARD_TYPES;

    const programs = await this.prisma.loyaltyProgram.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        programType: { in: types },
      },
      orderBy: [{ name: 'asc' }],
      include: {
        company: { select: { name: true } },
        mailTemplate: { select: { name: true } },
      },
    });
    if (programs.length === 0) return [];

    const programIds = programs.map((p) => p.id);
    const allTriggerIds = Array.from(new Set(programs.flatMap((p) => p.triggerProductIds ?? [])));

    const [cardStats, triggerProducts] = await Promise.all([
      this.prisma.loyaltyCard.groupBy({
        by: ['programId'],
        where: { programId: { in: programIds }, tenantId: actor.tenantId, companyId: actor.companyId },
        _count: { _all: true },
        _sum: { points: true },
      }),
      allTriggerIds.length > 0
        ? this.prisma.product.findMany({
            where: { id: { in: allTriggerIds }, tenantId: actor.tenantId, companyId: actor.companyId },
            select: { id: true, name: true, internalReference: true },
          })
        : Promise.resolve([]),
    ]);

    const statsByProgram = new Map(
      cardStats.map((s) => [s.programId, { count: s._count._all, balance: Number(s._sum.points ?? 0) }]),
    );
    const productById = new Map(triggerProducts.map((pr) => [pr.id, pr]));

    return programs.map((program) => {
      const triggerIds = program.triggerProductIds ?? [];
      const stats = statsByProgram.get(program.id);
      return {
        id: program.id,
        companyId: program.companyId,
        companyName: program.company?.name ?? null,
        name: program.name,
        programType: program.programType as SalesGiftCardProgramType,
        portalPointName: program.portalPointName ?? 'Rp',
        mailTemplateId: program.mailTemplateId ?? null,
        mailTemplateName: program.mailTemplate?.name ?? null,
        triggerProductIds: triggerIds,
        triggerProducts: triggerIds.map((id) => productById.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p)),
        isActive: Boolean(program.isActive),
        startDate: program.startDate ? program.startDate.toISOString() : null,
        endDate: program.endDate ? program.endDate.toISOString() : null,
        cardCount: stats?.count ?? 0,
        totalBalance: stats?.balance ?? 0,
        createdAt: program.createdAt.toISOString(),
        updatedAt: program.updatedAt.toISOString(),
      };
    });
  }

  async getById(actor: LoyaltyActor, id: string): Promise<GiftCardProgramDto> {
    const program = await this.prisma.loyaltyProgram.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        programType: { in: GIFT_CARD_TYPES },
      },
      include: {
        company: { select: { name: true } },
        mailTemplate: { select: { name: true } },
        cards: {
          orderBy: [{ createdAt: 'desc' }],
          include: {
            partner: { select: { name: true } },
            program: { select: { name: true, programType: true, portalPointName: true } },
          },
        },
      },
    });
    if (!program) throw new NotFoundException('Gift Card / eWallet program not found');
    return this.hydrateProgram(program, true);
  }

  async create(actor: LoyaltyActor, dto: CreateGiftCardProgramInput): Promise<GiftCardProgramDto> {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Program name is required');
    const programType: SalesGiftCardProgramType = dto.programType === 'EWALLET' ? 'EWALLET' : 'GIFT_CARD';
    const companyId = dto.companyId || actor.companyId;
    const triggerProductIds = Array.from(new Set((dto.triggerProductIds ?? []).filter(Boolean)));

    await this.assertTargetCompany(actor, companyId);
    await this.assertMailTemplateOwned(actor.tenantId, companyId, dto.mailTemplateId);
    await this.assertProductsOwned(actor.tenantId, companyId, triggerProductIds);

    const created = await this.prisma.loyaltyProgram.create({
      data: {
        tenantId: actor.tenantId,
        companyId,
        name,
        programType,
        rewardType: 'FIXED',
        rewardValue: 0,
        minPurchase: 0,
        portalPointName: dto.portalPointName?.trim() || 'Rp',
        mailTemplateId: dto.mailTemplateId ?? null,
        triggerProductIds,
        isActive: dto.isActive ?? true,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        endDate: dto.endDate ? new Date(dto.endDate) : null,
      },
    });

    return this.getById({ ...actor, companyId }, created.id);
  }

  async update(actor: LoyaltyActor, id: string, dto: UpdateGiftCardProgramInput): Promise<GiftCardProgramDto> {
    const existing = await this.prisma.loyaltyProgram.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        programType: { in: GIFT_CARD_TYPES },
      },
    });
    if (!existing) throw new NotFoundException('Gift Card / eWallet program not found');

    if (dto.mailTemplateId) {
      await this.assertMailTemplateOwned(actor.tenantId, existing.companyId, dto.mailTemplateId);
    }
    const triggerProductIds =
      dto.triggerProductIds !== undefined ? Array.from(new Set(dto.triggerProductIds.filter(Boolean))) : undefined;
    if (triggerProductIds !== undefined) {
      await this.assertProductsOwned(actor.tenantId, existing.companyId, triggerProductIds);
    }

    await this.prisma.loyaltyProgram.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.programType !== undefined ? { programType: dto.programType } : {}),
        ...(dto.portalPointName !== undefined ? { portalPointName: dto.portalPointName?.trim() || 'Rp' } : {}),
        ...(dto.mailTemplateId !== undefined ? { mailTemplateId: dto.mailTemplateId ?? null } : {}),
        ...(triggerProductIds !== undefined ? { triggerProductIds } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.startDate !== undefined ? { startDate: dto.startDate ? new Date(dto.startDate) : null } : {}),
        ...(dto.endDate !== undefined ? { endDate: dto.endDate ? new Date(dto.endDate) : null } : {}),
      },
    });

    return this.getById(actor, id);
  }

  async delete(actor: LoyaltyActor, id: string) {
    const existing = await this.prisma.loyaltyProgram.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        programType: { in: GIFT_CARD_TYPES },
      },
    });
    if (!existing) throw new NotFoundException('Gift Card / eWallet program not found');

    // Deleting a program cascades to its cards: customer balances and their history
    const { count } = await this.prisma.loyaltyProgram.deleteMany({ where: { id, cards: { none: {} } } });
    if (!count) throw new BadRequestException('This program has cards. Deactivate it instead of deleting it, to keep balances and history');
    return { deleted: true, id };
  }

  async generateCards(
    actor: LoyaltyActor,
    programId: string,
    dto: GenerateLoyaltyCardsInput,
  ): Promise<LoyaltyCardDto[]> {
    const program = await this.prisma.loyaltyProgram.findFirst({
      where: {
        id: programId,
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        programType: { in: GIFT_CARD_TYPES },
      },
    });
    if (!program) throw new NotFoundException('Gift Card / eWallet program not found');

    const points = Number(dto.points ?? 0);
    if (points < 0) throw new BadRequestException('Initial balance cannot be negative');

    const prefix = program.programType === 'EWALLET' ? 'EWAL' : 'GIFT';
    const expirationDate = dto.expirationDate ? new Date(dto.expirationDate) : null;
    const description =
      dto.description?.trim() ||
      (program.programType === 'EWALLET' ? 'eWallet initial top-up' : 'Gift card issued');

    const targets: Array<{ partnerId: string | null }> = [];
    if (dto.mode === 'SELECTED') {
      const partnerIds = Array.from(new Set(dto.partnerIds ?? []));
      if (partnerIds.length === 0) {
        throw new BadRequestException('Select at least one customer when generating customer cards');
      }
      await this.assertPartnersOwned(actor.tenantId, actor.companyId, partnerIds);
      for (const partnerId of partnerIds) {
        targets.push({ partnerId });
      }
    } else {
      const qty = Math.min(Math.max(Number(dto.quantity ?? 1), 1), 500);
      for (let i = 0; i < qty; i += 1) {
        targets.push({ partnerId: null });
      }
    }

    const prepared = targets.map((target) => ({
      id: randomUUID(),
      partnerId: target.partnerId,
      code: generateVoucherCode(prefix),
    }));
    const createdIds = prepared.map((p) => p.id);

    await this.prisma.$transaction(async (tx) => {
      await tx.loyaltyCard.createMany({
        data: prepared.map((p) => ({
          id: p.id,
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          programId: program.id,
          partnerId: p.partnerId,
          code: p.code,
          points,
          expirationDate,
          isActive: true,
        })),
      });
      await tx.loyaltyCardHistory.createMany({
        data: prepared.map((p) => ({
          tenantId: actor.tenantId,
          cardId: p.id,
          description,
          issued: points,
          used: 0,
        })),
      });
    });

    const cards = await this.prisma.loyaltyCard.findMany({
      where: { id: { in: createdIds } },
      include: {
        partner: { select: { name: true } },
        program: { select: { name: true, programType: true, portalPointName: true } },
        histories: {
          orderBy: { createdAt: 'desc' },
          include: { salesOrder: { select: { documentNumber: true } } },
        },
      },
    });
    return cards.map((c) => this.toCardDto(c));
  }

  async getCard(actor: LoyaltyActor, cardId: string): Promise<LoyaltyCardDto> {
    const card = await this.prisma.loyaltyCard.findFirst({
      where: {
        id: cardId,
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        program: { programType: { in: GIFT_CARD_TYPES } },
      },
      include: {
        partner: { select: { name: true } },
        program: { select: { name: true, programType: true, portalPointName: true } },
        histories: {
          orderBy: { createdAt: 'desc' },
          include: { salesOrder: { select: { documentNumber: true } } },
        },
      },
    });
    if (!card) throw new NotFoundException('Gift card / eWallet not found');
    return this.toCardDto(card);
  }

  async adjustCard(actor: LoyaltyActor, cardId: string, dto: AdjustLoyaltyCardInput): Promise<LoyaltyCardDto> {
    if (dto.partnerId) {
      await this.assertPartnersOwned(actor.tenantId, actor.companyId, [dto.partnerId]);
    }

    await this.prisma.$transaction(async (tx) => {
      // Lock the card row inside the transaction to prevent concurrent double-spend or lost balance updates
      const lockedRows = await tx.$queryRaw<Array<{ id: string; points: Prisma.Decimal | string | number }>>(
        Prisma.sql`
          SELECT c.id, c.points
          FROM mod_loyalty_cards c
          INNER JOIN mod_loyalty_programs p ON p.id = c."programId"
          WHERE c.id = ${cardId}
            AND c."tenantId" = ${actor.tenantId}
            AND c."companyId" = ${actor.companyId}
            AND p."programType"::text IN ('GIFT_CARD', 'EWALLET')
          FOR UPDATE OF c
        `,
      );
      if (!lockedRows.length) {
        throw new NotFoundException('Gift card / eWallet not found');
      }

      const currentPoints = Number(lockedRows[0].points ?? 0);
      let nextPoints = currentPoints;
      let delta = 0;

      if (dto.delta !== undefined) {
        delta = Number(dto.delta);
        if (!Number.isFinite(delta)) throw new BadRequestException('Invalid balance adjustment');
        nextPoints = currentPoints + delta;
      } else if (dto.points !== undefined) {
        nextPoints = Number(dto.points);
        if (!Number.isFinite(nextPoints)) throw new BadRequestException('Invalid balance');
        delta = nextPoints - currentPoints;
      }
      if (nextPoints < 0) throw new BadRequestException('Card / eWallet balance cannot be negative');

      await tx.loyaltyCard.update({
        where: { id: cardId },
        data: {
          ...(dto.partnerId !== undefined ? { partnerId: dto.partnerId ?? null } : {}),
          ...(dto.expirationDate !== undefined
            ? { expirationDate: dto.expirationDate ? new Date(dto.expirationDate) : null }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          points: nextPoints,
        },
      });

      if (delta !== 0) {
        await tx.loyaltyCardHistory.create({
          data: {
            tenantId: actor.tenantId,
            cardId,
            description:
              dto.description?.trim() || (delta > 0 ? 'Manual top-up / credit' : 'Manual deduction'),
            issued: delta > 0 ? delta : 0,
            used: delta < 0 ? Math.abs(delta) : 0,
          },
        });
      }
    });

    return this.getCard(actor, cardId);
  }

  async deleteCard(actor: LoyaltyActor, cardId: string) {
    const existing = await this.prisma.loyaltyCard.findFirst({
      where: {
        id: cardId,
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        program: { programType: { in: GIFT_CARD_TYPES } },
      },
    });
    if (!existing) throw new NotFoundException('Gift card / eWallet not found');
    const { count } = await this.prisma.loyaltyCard.deleteMany({ where: { id: cardId, points: { lte: 0 }, histories: { none: {} } } });
    if (!count) throw new BadRequestException('This card has a balance or history. Deactivate it instead of deleting it');
    return { deleted: true, id: cardId };
  }
}
