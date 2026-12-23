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
import { AuthGuard } from '../auth/guards/auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequireAnyPermission } from '../auth/decorators/require-permissions.decorator';
import { CurrentUser, type AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import type { SalesGiftCardProgramType } from '@nusa-erp/core-manifest';
import { AnyModuleActiveGuard } from '../modules/module-active.guard';
import { GiftCardsEwalletService, type LoyaltyActor } from './gift-cards-ewallet.service';
import {
  AdjustLoyaltyCardDto,
  CreateGiftCardProgramDto,
  GenerateLoyaltyCardsDto,
  UpdateGiftCardProgramDto,
} from './dto/loyalty-cards.dto';

function toActor(user: AuthenticatedRequestUser): LoyaltyActor {
  const companyId = user?.activeCompanyId;
  if (!companyId) throw new BadRequestException('No active company found in your session');
  return {
    tenantId: user.tenantId,
    companyId,
    userId: user.id,
    isSystemAdmin: user.roles?.includes('system-admin') ?? false,
  };
}

export const CoreGiftCardsActiveGuard = AnyModuleActiveGuard(['sales', 'pos'], 'Gift Cards & eWallet');

@Controller('loyalty/gift-cards-ewallet')
@UseGuards(AuthGuard, PermissionsGuard, CoreGiftCardsActiveGuard)
export class GiftCardsEwalletController {
  constructor(private readonly service: GiftCardsEwalletService) {}

  @Get()
  @RequireAnyPermission('sales.read', 'pos.read')
  list(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Query('programType') programType?: SalesGiftCardProgramType,
  ) {
    return this.service.list(toActor(user), programType);
  }

  @Get(':id')
  @RequireAnyPermission('sales.read', 'pos.read')
  getById(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getById(toActor(user), id);
  }

  @Post()
  @RequireAnyPermission('sales.manage', 'pos.config.manage')
  create(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateGiftCardProgramDto) {
    return this.service.create(toActor(user), dto);
  }

  @Put(':id')
  @RequireAnyPermission('sales.manage', 'pos.config.manage')
  update(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateGiftCardProgramDto,
  ) {
    return this.service.update(toActor(user), id, dto);
  }

  @Delete(':id')
  @RequireAnyPermission('sales.manage', 'pos.config.manage')
  delete(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.delete(toActor(user), id);
  }

  @Post(':id/cards/generate')
  @RequireAnyPermission('sales.manage', 'pos.config.manage')
  generateCards(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: GenerateLoyaltyCardsDto,
  ) {
    return this.service.generateCards(toActor(user), id, dto);
  }

  @Get('cards/:cardId')
  @RequireAnyPermission('sales.read', 'pos.read')
  getCard(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('cardId', new ParseUUIDPipe({ version: '4' })) cardId: string,
  ) {
    return this.service.getCard(toActor(user), cardId);
  }

  @Put('cards/:cardId')
  @RequireAnyPermission('sales.manage', 'pos.config.manage')
  adjustCard(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('cardId', new ParseUUIDPipe({ version: '4' })) cardId: string,
    @Body() dto: AdjustLoyaltyCardDto,
  ) {
    return this.service.adjustCard(toActor(user), cardId, dto);
  }

  @Delete('cards/:cardId')
  @RequireAnyPermission('sales.manage', 'pos.config.manage')
  deleteCard(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('cardId', new ParseUUIDPipe({ version: '4' })) cardId: string,
  ) {
    return this.service.deleteCard(toActor(user), cardId);
  }
}
