import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { RequireAnyPermission } from '../../core/auth/decorators/require-permissions.decorator';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { moduleActor } from '../../core/modules/module-active.guard';
import { ProductsActiveGuard } from './products-active.guard';
import { ProductTagsService } from './product-tags.service';
import { CreateProductTagDto, UpdateProductTagDto } from './dto/product-extras.dto';

const uuid = new ParseUUIDPipe({ version: '4' });
type User = AuthenticatedRequestUser;

@Controller('product-tags')
@UseGuards(AuthGuard, PermissionsGuard, ProductsActiveGuard)
export class ProductTagsController {
  constructor(private readonly service: ProductTagsService) {}

  @Get()
  @RequireAnyPermission('products.read', 'sales.read', 'pos.read', 'purchase.read')
  list(@CurrentUser() user: User) {
    return this.service.list(moduleActor(user));
  }

  @Get(':id')
  @RequireAnyPermission('products.read', 'sales.read', 'pos.read', 'purchase.read')
  getById(@CurrentUser() user: User, @Param('id', uuid) id: string) {
    return this.service.getById(moduleActor(user), id);
  }

  @Post()
  @RequireAnyPermission('products.update', 'products.create', 'sales.manage')
  create(@CurrentUser() user: User, @Body() dto: CreateProductTagDto) {
    return this.service.create(moduleActor(user), dto);
  }

  @Put(':id')
  @RequireAnyPermission('products.update', 'sales.manage')
  update(@CurrentUser() user: User, @Param('id', uuid) id: string, @Body() dto: UpdateProductTagDto) {
    return this.service.update(moduleActor(user), id, dto);
  }

  @Delete(':id')
  @RequireAnyPermission('products.update', 'sales.manage')
  delete(@CurrentUser() user: User, @Param('id', uuid) id: string) {
    return this.service.delete(moduleActor(user), id);
  }
}
