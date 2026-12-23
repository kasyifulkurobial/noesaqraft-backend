import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Param,
  Query,
  Body,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
  BadRequestException,
  ParseUUIDPipe,
  UseInterceptors,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { TenantContext } from '@nusa-erp/core-manifest';
import { ProductsService } from './products.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { QueryProductsDto } from './dto/query-products.dto';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { ProductsActiveGuard } from './products-active.guard';
import { CostVisibilityInterceptor } from '../../common/cost-visibility.interceptor';
import { ProductCostVisibility } from './product-cost-access';
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';

@Controller('products')
@UseGuards(AuthGuard, PermissionsGuard, ProductsActiveGuard)
@UseInterceptors(CostVisibilityInterceptor)
@ProductCostVisibility()
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  private getActiveCompanyId(user: any): string {
    const companyId = user?.activeCompanyId || user?.companyId;
    if (!companyId) {
      throw new BadRequestException('No active company found in your session.');
    }
    return companyId;
  }

  /**
   * List products with search, pagination, category & type filters
   */
  @Get()
  @RequirePermissions('products.read')
  async findAll(
    @CurrentUser() user: TenantContext,
    @Query() query: QueryProductsDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.productsService.findAll(user.tenantId, companyId, query);
  }

  /**
   * Get single product detail
   */
  @Get(':id')
  @RequirePermissions('products.read')
  async findById(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.productsService.findById(user.tenantId, companyId, id);
  }

  /**
   * Create product
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('products.create')
  async create(
    @CurrentUser() user: TenantContext,
    @Body() dto: CreateProductDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.productsService.create(user.tenantId, companyId, user.userId, dto);
  }

  /**
   * Update product
   */
  @Patch(':id')
  @RequirePermissions('products.update')
  async update(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateProductDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.productsService.update(user.tenantId, companyId, user.userId, id, dto);
  }

  /**
   * Archive product (soft-delete)
   */
  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products.archive')
  async archive(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.productsService.archive(user.tenantId, companyId, user.userId, id);
  }

  /**
   * Restore archived product
   */
  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products.archive')
  async restore(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.productsService.restore(user.tenantId, companyId, user.userId, id);
  }

  /**
   * Duplicate a product (Odoo 19 ProductTemplate.copy())
   */
  @Post(':id/duplicate')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('products.create')
  async duplicate(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.productsService.duplicate(user.tenantId, companyId, user.userId, id);
  }

  /**
   * Permanently delete an unused product (refuses if referenced by documents or stock)
   */
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products.archive')
  async remove(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.productsService.remove(user.tenantId, companyId, user.userId, id);
  }

  @Get(':id/image')
  @RequirePermissions('products.read')
  async getImage(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() res: Response,
  ) {
    const companyId = this.getActiveCompanyId(user);
    const image = await this.productsService.getImage(user.tenantId, companyId, id);
    res.set({
      'Content-Type': image.mimeType,
      'Cache-Control': 'private, max-age=300',
      'Content-Length': String(image.data.length),
      'Cross-Origin-Resource-Policy': 'same-site',
    });
    res.end(Buffer.from(image.data));
  }

  @Put(':id/image')
  @RequirePermissions('products.update')
  async setImage(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Request,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.productsService.setImage(user.tenantId, companyId, id, req.body, user.userId);
  }

  @Delete(':id/image')
  @RequirePermissions('products.update')
  async removeImage(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.productsService.removeImage(user.tenantId, companyId, id, user.userId);
  }
}
