import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { Public } from '../../core/auth/decorators/public.decorator';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { BookCourierDto, CancelShipmentDto } from './dto/inventory.dto';
import { InventoryActiveGuard, assertOperationPermission, toActor } from './inventory-access';
import type { OperationAction } from './inventory.constants';
import { ShipmentsService } from './shipments.service';
import { StockOperationsService } from './stock-operations.service';
import { sendPdf } from './stock-tools.controller';

const uuid = new ParseUUIDPipe();

@Controller('inventory/operations/:id/shipment')
@UseGuards(AuthGuard, PermissionsGuard, InventoryActiveGuard)
@RequirePermissions('inventory.read')
export class ShipmentsController {
  constructor(
    private readonly shipments: ShipmentsService,
    private readonly operations: StockOperationsService,
  ) {}

  @Get('options')
  async options(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.shipments.options(await this.allowed(user, id, 'validate'), id);
  }

  @Post()
  @HttpCode(200)
  async book(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: BookCourierDto) {
    return this.shipments.book(await this.allowed(user, id, 'validate'), id, dto);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.shipments.refresh(toActor(user), id);
  }

  @Post('cancel')
  @HttpCode(200)
  async cancel(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: CancelShipmentDto) {
    return this.shipments.cancel(await this.allowed(user, id, 'cancel'), id, dto.code, dto.reason);
  }

  @Get('label')
  async label(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Res() res: Response) {
    const { buffer, filename } = await this.shipments.label(toActor(user), id);
    sendPdf(res, buffer, filename);
  }

  private async allowed(user: AuthenticatedRequestUser, id: string, action: OperationAction) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.operations.getOperationType(actor, id), action);
    return actor;
  }
}

/** Called by the courier provider. The token says which delivery method it is for; the rest of the message is not trusted. */
@Controller('shipping-updates')
export class ShippingUpdatesController {
  constructor(private readonly shipments: ShipmentsService) {}

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @Post(':token')
  @HttpCode(200)
  async announced(@Param('token') token: string, @Body() body: Record<string, unknown> | undefined) {
    await this.shipments.announced(token, body?.order_id);
    return { received: true };
  }
}
