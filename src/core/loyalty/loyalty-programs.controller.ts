import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { TenantContext } from '@nusa-erp/core-manifest';
import { AuthGuard } from '../auth/guards/auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { RequireAnyPermission } from '../auth/decorators/require-permissions.decorator';
import { AnyModuleActiveGuard } from '../modules/module-active.guard';
import { LoyaltyProgramsService } from './loyalty-programs.service';
import { CreateLoyaltyProgramDto, QueryLoyaltyProgramDto } from './dto/loyalty-program.dto';

export const CoreLoyaltyActiveGuard = AnyModuleActiveGuard(['sales', 'pos'], 'Discount & Loyalty');

@Controller('loyalty/programs')
@UseGuards(AuthGuard, PermissionsGuard, CoreLoyaltyActiveGuard)
export class LoyaltyProgramsController {
  constructor(private readonly loyaltyPrograms: LoyaltyProgramsService) {}

  private getActiveCompanyId(user: any): string {
    const companyId = user?.activeCompanyId || user?.companyId;
    if (!companyId) throw new BadRequestException('No active company found in your session');
    return companyId;
  }

  private scopeOptions(user: AuthenticatedRequestUser) {
    return {
      permissions: user.permissions ?? [],
      isSystemAdmin: user.roles?.includes('system-admin') ?? false,
    };
  }

  @Get()
  @RequireAnyPermission('sales.read', 'pos.read')
  findAll(@CurrentUser() user: AuthenticatedRequestUser, @Query() query: QueryLoyaltyProgramDto) {
    return this.loyaltyPrograms.findAll(user.tenantId, this.getActiveCompanyId(user), query);
  }

  @Post()
  @RequireAnyPermission('sales.manage', 'pos.config.manage')
  create(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateLoyaltyProgramDto) {
    return this.loyaltyPrograms.create(
      user.tenantId,
      this.getActiveCompanyId(user),
      user.id,
      dto,
      this.scopeOptions(user),
    );
  }

  @Get(':id')
  @RequireAnyPermission('sales.read', 'pos.read')
  get(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.loyaltyPrograms.get(user.tenantId, this.getActiveCompanyId(user), id);
  }

  @Patch(':id')
  @RequireAnyPermission('sales.manage', 'pos.config.manage')
  update(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateLoyaltyProgramDto,
  ) {
    return this.loyaltyPrograms.update(
      user.tenantId,
      this.getActiveCompanyId(user),
      user.id,
      id,
      dto,
      this.scopeOptions(user),
    );
  }

  @Delete(':id')
  @RequireAnyPermission('sales.manage', 'pos.config.manage')
  delete(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.loyaltyPrograms.delete(
      user.tenantId,
      this.getActiveCompanyId(user),
      user.id,
      id,
      this.scopeOptions(user),
    );
  }
}
