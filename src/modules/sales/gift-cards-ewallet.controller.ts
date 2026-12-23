import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { ModuleActiveGuard } from '../../core/modules/module-active.guard';
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator';
import type { SalesGiftCardProgramType } from '@nusa-erp/core-manifest';
import type { SalesActor } from './quotation-templates.service';
import { GiftCardsEwalletService } from '../../core/loyalty/gift-cards-ewallet.service';
import {
  AdjustLoyaltyCardDto,
  CreateGiftCardProgramDto,
  GenerateLoyaltyCardsDto,
  UpdateGiftCardProgramDto,
} from '../../core/loyalty/dto/loyalty-cards.dto';

function toActor(user: any): SalesActor {
  const companyId = user?.activeCompanyId || user?.companyId;
  if (!companyId) throw new BadRequestException('No active company found in your session');
  return {
    tenantId: user.tenantId,
    companyId,
    userId: user.userId || user.id,
    isSystemAdmin: user?.roles?.includes('system-admin') ?? false,
  };
}

export const GiftCardsEwalletActiveGuard = ModuleActiveGuard('sales', 'Sales');

@Controller('sales/gift-cards-ewallet')
@UseGuards(AuthGuard, PermissionsGuard, GiftCardsEwalletActiveGuard)
export class GiftCardsEwalletController {
  constructor(private readonly service: GiftCardsEwalletService) {}

  @Get()
  @RequirePermissions('sales.read')
  async list(
    @CurrentUser() user: User,
    @Query('programType') programType?: SalesGiftCardProgramType,
  ) {
    return this.service.list(toActor(user), programType);
  }

  @Get(':id')
  @RequirePermissions('sales.read')
  async getById(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getById(toActor(user), id);
  }

  @Post()
  @RequirePermissions('sales.manage')
  async create(@CurrentUser() user: User, @Body() dto: CreateGiftCardProgramDto) {
    return this.service.create(toActor(user), dto);
  }

  @Put(':id')
  @RequirePermissions('sales.manage')
  async update(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateGiftCardProgramDto,
  ) {
    return this.service.update(toActor(user), id, dto);
  }

  @Delete(':id')
  @RequirePermissions('sales.manage')
  async delete(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.delete(toActor(user), id);
  }

  @Post(':id/cards/generate')
  @RequirePermissions('sales.manage')
  async generateCards(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: GenerateLoyaltyCardsDto,
  ) {
    return this.service.generateCards(toActor(user), id, dto);
  }

  @Get('cards/:cardId')
  @RequirePermissions('sales.read')
  async getCard(
    @CurrentUser() user: User,
    @Param('cardId', new ParseUUIDPipe({ version: '4' })) cardId: string,
  ) {
    return this.service.getCard(toActor(user), cardId);
  }

  @Put('cards/:cardId')
  @RequirePermissions('sales.manage')
  async adjustCard(
    @CurrentUser() user: User,
    @Param('cardId', new ParseUUIDPipe({ version: '4' })) cardId: string,
    @Body() dto: AdjustLoyaltyCardDto,
  ) {
    return this.service.adjustCard(toActor(user), cardId, dto);
  }

  @Delete('cards/:cardId')
  @RequirePermissions('sales.manage')
  async deleteCard(
    @CurrentUser() user: User,
    @Param('cardId', new ParseUUIDPipe({ version: '4' })) cardId: string,
  ) {
    return this.service.deleteCard(toActor(user), cardId);
  }
}
