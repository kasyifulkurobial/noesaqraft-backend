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
import { DeliveryCarriersService, type DeliveryActor } from './delivery-carriers.service';
import { CreateDeliveryCarrierDto, UpdateDeliveryCarrierDto } from './dto/delivery.dto';

function toActor(user: AuthenticatedRequestUser): DeliveryActor {
  const companyId = user?.activeCompanyId;
  if (!companyId) {
    throw new BadRequestException('No active company found in your session');
  }
  return { tenantId: user.tenantId, companyId, userId: user.id };
}

@Controller('delivery-methods')
@UseGuards(AuthGuard, PermissionsGuard)
export class DeliveryCarriersController {
  constructor(private readonly service: DeliveryCarriersService) {}

  @Get()
  @RequireAnyPermission('sales.read', 'inventory.read', 'products.read', 'modules.manage')
  list(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.service.list(toActor(user));
  }

  @Get(':id')
  @RequireAnyPermission('sales.read', 'inventory.read', 'products.read', 'modules.manage')
  getById(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getById(toActor(user), id);
  }

  @Post()
  @RequireAnyPermission('sales.manage', 'inventory.manage', 'modules.manage')
  create(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateDeliveryCarrierDto) {
    return this.service.create(toActor(user), dto);
  }

  @Put(':id')
  @RequireAnyPermission('sales.manage', 'inventory.manage', 'modules.manage')
  update(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateDeliveryCarrierDto,
  ) {
    return this.service.update(toActor(user), id, dto);
  }

  @Delete(':id')
  @RequireAnyPermission('sales.manage', 'inventory.manage', 'modules.manage')
  delete(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.delete(toActor(user), id);
  }
}
