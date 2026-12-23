import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../core/auth/decorators/require-permissions.decorator';
import { moduleActor } from '../../core/modules/module-active.guard';
import { ProductsActiveGuard } from './products-active.guard';
import { ProductPriceListsService } from './product-price-lists.service';
import { PriceListDto, PriceListItemInputDto } from './dto/price-list.dto';

const uuid = new ParseUUIDPipe();
const optionalUuid = new ParseUUIDPipe({ optional: true });
type User = AuthenticatedRequestUser;

/**
 * Own prefix (`product-price-lists`, like `product-categories` and `product-variants`) so it never collides
 * with `products/:id` and works independently whenever `products` is installed (Sales, POS, Retail).
 */
@Controller('product-price-lists')
@UseGuards(AuthGuard, PermissionsGuard, ProductsActiveGuard)
export class ProductPriceListsController {
  constructor(private readonly priceListsService: ProductPriceListsService) {}

  @Get()
  @RequireAnyPermission('products.read', 'sales.read', 'retail.read', 'pos.read')
  list(@CurrentUser() user: User) {
    return this.priceListsService.priceLists(moduleActor(user));
  }

  @Get('rules')
  @RequireAnyPermission('products.read', 'sales.read', 'retail.read', 'pos.read')
  rules(
    @CurrentUser() user: User,
    @Query('productId', optionalUuid) productId?: string,
    @Query('templateId', optionalUuid) templateId?: string,
    @Query('categoryId', optionalUuid) categoryId?: string,
  ) {
    return this.priceListsService.getRulesForTarget(moduleActor(user), { productId, templateId, categoryId });
  }

  @Get(':id')
  @RequireAnyPermission('products.read', 'sales.read', 'retail.read', 'pos.read')
  get(@CurrentUser() user: User, @Param('id', uuid) id: string) {
    return this.priceListsService.priceList(moduleActor(user), id);
  }

  @Post()
  @RequireAnyPermission('products.pricelists.manage', 'sales.manage', 'retail.pricelists.manage')
  create(@CurrentUser() user: User, @Body() dto: PriceListDto) {
    return this.priceListsService.savePriceList(moduleActor(user), null, dto);
  }

  @Put(':id')
  @RequireAnyPermission('products.pricelists.manage', 'sales.manage', 'retail.pricelists.manage')
  update(@CurrentUser() user: User, @Param('id', uuid) id: string, @Body() dto: PriceListDto) {
    return this.priceListsService.savePriceList(moduleActor(user), id, dto);
  }

  @Post(':id/duplicate')
  @RequireAnyPermission('products.pricelists.manage', 'sales.manage', 'retail.pricelists.manage')
  duplicate(@CurrentUser() user: User, @Param('id', uuid) id: string) {
    return this.priceListsService.duplicatePriceList(moduleActor(user), id);
  }

  @Delete(':id')
  @RequireAnyPermission('products.pricelists.manage', 'sales.manage', 'retail.pricelists.manage')
  remove(@CurrentUser() user: User, @Param('id', uuid) id: string) {
    return this.priceListsService.deletePriceList(moduleActor(user), id);
  }

  @Post(':id/rules')
  @RequireAnyPermission('products.pricelists.manage', 'sales.manage', 'retail.pricelists.manage')
  addRule(@CurrentUser() user: User, @Param('id', uuid) id: string, @Body() dto: PriceListItemInputDto) {
    return this.priceListsService.addRuleToPriceList(moduleActor(user), id, dto);
  }

  @Delete(':id/rules/:ruleId')
  @RequireAnyPermission('products.pricelists.manage', 'sales.manage', 'retail.pricelists.manage')
  deleteRule(
    @CurrentUser() user: User,
    @Param('id', uuid) id: string,
    @Param('ruleId', uuid) ruleId: string,
  ) {
    return this.priceListsService.deleteRuleFromPriceList(moduleActor(user), id, ruleId);
  }
}
