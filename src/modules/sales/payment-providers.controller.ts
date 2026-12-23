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
import { PaymentProvidersService, type PaymentActor } from '../../core/payment/payment-providers.service';
import { CreatePaymentProviderDto, UpdatePaymentProviderDto } from '../../core/payment/dto/payment.dto';

function toActor(user: any): PaymentActor {
  const companyId = user?.activeCompanyId || user?.companyId;
  if (!companyId) throw new BadRequestException('No active company found in your session');
  const perms = new Set(user?.permissions ?? []);
  return {
    tenantId: user.tenantId,
    companyId,
    userId: user.userId || user.id,
    isSystemAdmin: user?.roles?.includes('system-admin') ?? false,
    canManagePayment: perms.has('sales.manage') || perms.has('invoicing.manage') || perms.has('pos.config.manage'),
  };
}

export const PaymentProvidersActiveGuard = ModuleActiveGuard('sales', 'Sales');

@Controller('sales/payment-providers')
@UseGuards(AuthGuard, PermissionsGuard, PaymentProvidersActiveGuard)
export class PaymentProvidersController {
  constructor(private readonly service: PaymentProvidersService) {}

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
  async create(@CurrentUser() user: User, @Body() dto: CreatePaymentProviderDto) {
    return this.service.create(toActor(user), dto);
  }

  @Put(':id')
  @RequirePermissions('sales.manage')
  async update(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdatePaymentProviderDto,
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
