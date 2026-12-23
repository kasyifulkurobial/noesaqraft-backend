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
import { AuthGuard } from '../auth/guards/auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequireAnyPermission } from '../auth/decorators/require-permissions.decorator';
import { CurrentUser, type AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { AnyModuleActiveGuard } from '../modules/module-active.guard';
import type { PaymentActor } from './payment-providers.service';
import { PaymentMethodsService } from './payment-methods.service';
import { CreatePaymentMethodDto, UpdatePaymentMethodDto } from './dto/payment.dto';

function toActor(user: AuthenticatedRequestUser): PaymentActor {
  const companyId = user?.activeCompanyId;
  if (!companyId) throw new BadRequestException('No active company found in your session');
  return {
    tenantId: user.tenantId,
    companyId,
    userId: user.id,
    isSystemAdmin: user.roles?.includes('system-admin') ?? false,
  };
}

export const CorePaymentMethodsActiveGuard = AnyModuleActiveGuard(
  ['sales', 'invoicing', 'pos'],
  'Payment Methods',
);

@Controller('payment-methods')
@UseGuards(AuthGuard, PermissionsGuard, CorePaymentMethodsActiveGuard)
export class PaymentMethodsController {
  constructor(private readonly service: PaymentMethodsService) {}

  @Get()
  @RequireAnyPermission('sales.read', 'invoicing.read', 'pos.read')
  list(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.service.list(toActor(user));
  }

  @Get(':id')
  @RequireAnyPermission('sales.read', 'invoicing.read', 'pos.read')
  getById(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.service.getById(toActor(user), id);
  }

  @Post()
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'pos.config.manage')
  create(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreatePaymentMethodDto) {
    return this.service.create(toActor(user), dto);
  }

  @Put(':id')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'pos.config.manage')
  update(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdatePaymentMethodDto,
  ) {
    return this.service.update(toActor(user), id, dto);
  }

  @Delete(':id')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'pos.config.manage')
  delete(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.service.delete(toActor(user), id);
  }
}
