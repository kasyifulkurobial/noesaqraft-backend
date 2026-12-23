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
import { PaymentProvidersService, type PaymentActor } from './payment-providers.service';
import { CreatePaymentProviderDto, UpdatePaymentProviderDto } from './dto/payment.dto';

function toActor(user: AuthenticatedRequestUser): PaymentActor {
  const companyId = user?.activeCompanyId;
  if (!companyId) throw new BadRequestException('No active company found in your session');
  return { tenantId: user.tenantId, companyId, userId: user.id };
}

@Controller('payment-providers')
@UseGuards(AuthGuard, PermissionsGuard)
export class PaymentProvidersController {
  constructor(private readonly service: PaymentProvidersService) {}

  @Get()
  @RequireAnyPermission('sales.read', 'invoicing.read', 'pos.read', 'modules.manage')
  list(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.service.list(toActor(user));
  }

  @Get(':id')
  @RequireAnyPermission('sales.read', 'invoicing.read', 'pos.read', 'modules.manage')
  getById(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.service.getById(toActor(user), id);
  }

  @Post()
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'pos.config.manage', 'modules.manage')
  create(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreatePaymentProviderDto) {
    return this.service.create(toActor(user), dto);
  }

  @Put(':id')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'pos.config.manage', 'modules.manage')
  update(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdatePaymentProviderDto,
  ) {
    return this.service.update(toActor(user), id, dto);
  }

  @Delete(':id')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'pos.config.manage', 'modules.manage')
  delete(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.service.delete(toActor(user), id);
  }
}
