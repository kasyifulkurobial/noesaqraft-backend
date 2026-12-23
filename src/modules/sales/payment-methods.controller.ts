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
  UseGuards,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { ModuleActiveGuard } from '../../core/modules/module-active.guard';
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator';
import type { SalesActor } from './quotation-templates.service';
import { PaymentMethodsService } from '../../core/payment/payment-methods.service';
import { CreatePaymentMethodDto, UpdatePaymentMethodDto } from '../../core/payment/dto/payment.dto';

function toActor(user: any): SalesActor {
  const companyId = user?.activeCompanyId || user?.companyId;
  if (!companyId) throw new BadRequestException('No active company found in your session');
  return { tenantId: user.tenantId, companyId, userId: user.userId || user.id, isSystemAdmin: user.roles?.includes('system-admin') ?? false };
}

export const PaymentMethodsActiveGuard = ModuleActiveGuard('sales', 'Sales');

@Controller('sales/payment-methods')
@UseGuards(AuthGuard, PermissionsGuard, PaymentMethodsActiveGuard)
export class PaymentMethodsController {
  constructor(private readonly service: PaymentMethodsService) {}

  @Get()
  @RequirePermissions('sales.read')
  async list(@CurrentUser() user: User) {
    return this.service.list(toActor(user));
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
  async create(@CurrentUser() user: User, @Body() dto: CreatePaymentMethodDto) {
    return this.service.create(toActor(user), dto);
  }

  @Put(':id')
  @RequirePermissions('sales.manage')
  async update(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdatePaymentMethodDto,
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
}
