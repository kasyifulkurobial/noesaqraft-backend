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
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireAnyPermission } from '../auth/decorators/require-permissions.decorator';
import { LoyaltyProgramsService } from './loyalty-programs.service';
import { CreateLoyaltyProgramDto, QueryLoyaltyProgramDto } from './dto/loyalty-program.dto';

@Controller('loyalty/programs')
@UseGuards(AuthGuard, PermissionsGuard)
export class LoyaltyProgramsController {
  constructor(private readonly loyaltyPrograms: LoyaltyProgramsService) {}

  private getActiveCompanyId(user: any): string {
    const companyId = user?.activeCompanyId || user?.companyId;
    if (!companyId) throw new BadRequestException('No active company found in your session');
    return companyId;
  }

  @Get()
  @RequireAnyPermission('sales.read', 'pos.read', 'modules.manage')
  findAll(@CurrentUser() user: TenantContext, @Query() query: QueryLoyaltyProgramDto) {
    return this.loyaltyPrograms.findAll(user.tenantId, this.getActiveCompanyId(user), query);
  }

  @Post()
  @RequireAnyPermission('sales.manage', 'pos.config.manage', 'modules.manage')
  create(@CurrentUser() user: TenantContext, @Body() dto: CreateLoyaltyProgramDto) {
    return this.loyaltyPrograms.create(user.tenantId, this.getActiveCompanyId(user), user.userId, dto);
  }

  @Get(':id')
  @RequireAnyPermission('sales.read', 'pos.read', 'modules.manage')
  get(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.loyaltyPrograms.get(user.tenantId, this.getActiveCompanyId(user), id);
  }

  @Patch(':id')
  @RequireAnyPermission('sales.manage', 'pos.config.manage', 'modules.manage')
  update(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateLoyaltyProgramDto,
  ) {
    return this.loyaltyPrograms.update(user.tenantId, this.getActiveCompanyId(user), user.userId, id, dto);
  }

  @Delete(':id')
  @RequireAnyPermission('sales.manage', 'pos.config.manage', 'modules.manage')
  delete(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.loyaltyPrograms.delete(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
  }
}
