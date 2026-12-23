import {
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { PrismaService } from '../../core/prisma/prisma.service';
import { EntitlementsService } from '../../core/licensing/entitlements.service';
import { ModuleActiveGuard, moduleActor } from '../../core/modules/module-active.guard';
import { ProductPriceListsService } from '../products/product-price-lists.service';
import { RetailService } from './retail.service';
import { PriceListDto, PriceListItemInputDto, RetailCatalogQueryDto } from './dto/retail.dto';

export const RetailActiveGuard = ModuleActiveGuard('retail', 'Retail');

/**
 * Price lists belong to Sales, Retail, and POS: allow access whenever any of those modules is installed for the tenant.
 */
@Injectable()
export class PriceListActiveGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest().user as AuthenticatedRequestUser | undefined;
    if (!user) throw new ForbiddenException('Access denied: authentication required');
    const active = await this.prisma.moduleInstallation.findFirst({
      where: {
        tenantId: user.tenantId,
        moduleId: { in: ['sales', 'retail', 'pos'] },
        status: 'INSTALLED',
      },
      select: { moduleId: true },
    });
    if (!active) {
      throw new ForbiddenException('Install Sales, Retail, or POS to access Price Lists.');
    }
    await this.entitlements.assertModuleEntitlement(active.moduleId);
    return true;
  }
}

const uuid = new ParseUUIDPipe();
const optionalUuid = new ParseUUIDPipe({ optional: true });
type User = AuthenticatedRequestUser;

@Controller('retail')
@UseGuards(AuthGuard, PermissionsGuard)
export class RetailController {
  constructor(
    private readonly retail: RetailService,
    private readonly priceListsService: ProductPriceListsService,
  ) {}

  @Get('catalog')
  @UseGuards(RetailActiveGuard)
  @RequirePermissions('retail.read')
  catalog(@CurrentUser() user: User, @Query() q: RetailCatalogQueryDto) {
    return this.retail.catalog(moduleActor(user), q);
  }

  @Get('lookup')
  @UseGuards(RetailActiveGuard)
  @RequirePermissions('retail.read')
  lookup(@CurrentUser() user: User, @Query('code') code: string, @Query('registerId', optionalUuid) registerId?: string) {
    return this.retail.lookup(moduleActor(user), String(code ?? '').slice(0, 100), registerId ?? null);
  }

  @Get('price-preview')
  @UseGuards(RetailActiveGuard)
  @RequirePermissions('retail.read')
  pricePreview(@CurrentUser() user: User, @Query('productId', uuid) productId: string, @Query('registerId', optionalUuid) registerId?: string) {
    return this.retail.pricePreview(moduleActor(user), productId, registerId ?? null);
  }

  @Get('price-lists')
  @UseGuards(PriceListActiveGuard)
  @RequireAnyPermission('retail.read', 'sales.read', 'pos.read', 'products.read')
  priceLists(@CurrentUser() user: User) {
    return this.priceListsService.priceLists(moduleActor(user));
  }

  @Get('price-lists/rules')
  @UseGuards(PriceListActiveGuard)
  @RequireAnyPermission('retail.read', 'sales.read', 'products.read')
  priceListRules(
    @CurrentUser() user: User,
    @Query('productId', optionalUuid) productId?: string,
    @Query('templateId', optionalUuid) templateId?: string,
    @Query('categoryId', optionalUuid) categoryId?: string,
  ) {
    return this.priceListsService.getRulesForTarget(moduleActor(user), { productId, templateId, categoryId });
  }

  @Get('price-lists/:id')
  @UseGuards(PriceListActiveGuard)
  @RequireAnyPermission('retail.read', 'sales.read', 'pos.read', 'products.read')
  priceList(@CurrentUser() user: User, @Param('id', uuid) id: string) {
    return this.priceListsService.priceList(moduleActor(user), id);
  }

  @Post('price-lists')
  @UseGuards(PriceListActiveGuard)
  @RequireAnyPermission('retail.pricelists.manage', 'sales.manage', 'products.pricelists.manage')
  createPriceList(@CurrentUser() user: User, @Body() dto: PriceListDto) {
    return this.priceListsService.savePriceList(moduleActor(user), null, dto, 'retail.pricelist');
  }

  @Put('price-lists/:id')
  @UseGuards(PriceListActiveGuard)
  @RequireAnyPermission('retail.pricelists.manage', 'sales.manage', 'products.pricelists.manage')
  updatePriceList(@CurrentUser() user: User, @Param('id', uuid) id: string, @Body() dto: PriceListDto) {
    return this.priceListsService.savePriceList(moduleActor(user), id, dto, 'retail.pricelist');
  }

  @Post('price-lists/:id/duplicate')
  @UseGuards(PriceListActiveGuard)
  @RequireAnyPermission('retail.pricelists.manage', 'sales.manage', 'products.pricelists.manage')
  duplicatePriceList(@CurrentUser() user: User, @Param('id', uuid) id: string) {
    return this.priceListsService.duplicatePriceList(moduleActor(user), id, 'retail.pricelist');
  }

  @Delete('price-lists/:id')
  @UseGuards(PriceListActiveGuard)
  @RequireAnyPermission('retail.pricelists.manage', 'sales.manage', 'products.pricelists.manage')
  deletePriceList(@CurrentUser() user: User, @Param('id', uuid) id: string) {
    return this.priceListsService.deletePriceList(moduleActor(user), id, 'retail.pricelist');
  }

  @Post('price-lists/:id/rules')
  @UseGuards(PriceListActiveGuard)
  @RequireAnyPermission('retail.pricelists.manage', 'sales.manage', 'products.pricelists.manage')
  addRule(@CurrentUser() user: User, @Param('id', uuid) id: string, @Body() dto: PriceListItemInputDto) {
    return this.priceListsService.addRuleToPriceList(moduleActor(user), id, dto);
  }

  @Delete('price-lists/:id/rules/:ruleId')
  @UseGuards(PriceListActiveGuard)
  @RequireAnyPermission('retail.pricelists.manage', 'sales.manage', 'products.pricelists.manage')
  deleteRule(
    @CurrentUser() user: User,
    @Param('id', uuid) id: string,
    @Param('ruleId', uuid) ruleId: string,
  ) {
    return this.priceListsService.deleteRuleFromPriceList(moduleActor(user), id, ruleId);
  }
}
