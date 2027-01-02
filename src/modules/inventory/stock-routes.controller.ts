import { Body, Controller, Delete, Get, Param, ParseArrayPipe, ParseEnumPipe, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { InventoryActiveGuard, toActor } from './inventory-access';
import { StockRoutesService } from './stock-routes.service';
import { ProductRoutesPayloadDto, QueryStockRoutesDto, RouteUse, SaveStockRouteDto } from './dto/stock-routes.dto';

@Controller('inventory')
@UseGuards(AuthGuard, PermissionsGuard, InventoryActiveGuard)
export class StockRoutesController {
  constructor(private readonly routes: StockRoutesService) {}

  @Get('routes')
  @RequirePermissions('inventory.read')
  list(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryStockRoutesDto) {
    return this.routes.list(toActor(user), q);
  }

  /** The routes one can choose on a product, a category, a warehouse or a sales line */
  @Get('routes/options')
  @RequireAnyPermission('inventory.read', 'sales.read')
  options(@CurrentUser() user: AuthenticatedRequestUser, @Query('for', new ParseEnumPipe(RouteUse)) use: RouteUse) {
    return this.routes.options(toActor(user), use);
  }

  @Get('routes/:id')
  @RequirePermissions('inventory.read')
  get(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.routes.get(toActor(user), id);
  }

  @Post('routes')
  @RequirePermissions('inventory.warehouses.manage')
  create(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: SaveStockRouteDto) {
    return this.routes.create(toActor(user), dto);
  }

  @Put('routes/:id')
  @RequirePermissions('inventory.warehouses.manage')
  update(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveStockRouteDto) {
    return this.routes.update(toActor(user), id, dto);
  }

  @Delete('routes/:id')
  @RequirePermissions('inventory.warehouses.manage')
  remove(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.routes.remove(toActor(user), id);
  }

  /** `routeIds` shows what the product would do with other routes, before they are saved */
  @Get('products/:id/routes')
  @RequirePermissions('inventory.read')
  productRoutes(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', ParseUUIDPipe) id: string, @Query('routeIds', new ParseArrayPipe({ items: String, separator: ',', optional: true })) routeIds?: string[]) {
    return this.routes.productRoutes(toActor(user), id, routeIds?.filter(Boolean));
  }

  @Put('products/:id/routes')
  @RequirePermissions('products.update')
  setProductRoutes(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProductRoutesPayloadDto) {
    return this.routes.setProductRoutes(toActor(user), id, dto.routeIds);
  }
}
