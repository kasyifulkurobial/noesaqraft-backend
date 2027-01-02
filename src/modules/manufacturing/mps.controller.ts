import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { moduleActor } from '../../core/modules/module-active.guard';
import { ManufacturingActiveGuard } from './manufacturing.controller';
import { MpsService } from './mps.service';
import { CreateMpsScheduleDto, MpsReplenishDto, QueryMpsDocumentsDto, QueryMpsDto, SaveMpsCellsDto, UpdateMpsScheduleDto } from './dto/mps.dto';

const uuid = new ParseUUIDPipe();
type User = AuthenticatedRequestUser;

@Controller('manufacturing/mps')
@UseGuards(AuthGuard, PermissionsGuard, ManufacturingActiveGuard)
export class MpsController {
  constructor(private readonly mps: MpsService) {}

  @Get()
  @RequirePermissions('manufacturing.read')
  plan(@CurrentUser() user: User, @Query() q: QueryMpsDto) {
    return this.mps.plan(moduleActor(user), q);
  }

  @Post()
  @RequirePermissions('manufacturing.orders.manage')
  create(@CurrentUser() user: User, @Body() dto: CreateMpsScheduleDto) {
    return this.mps.create(moduleActor(user), dto);
  }

  // Buying and moving also need the permission of the document that is made: the service checks it per product
  @Post('replenish')
  @RequirePermissions('manufacturing.orders.manage')
  replenish(@CurrentUser() user: User, @Body() dto: MpsReplenishDto) {
    return this.mps.replenish(moduleActor(user), dto);
  }

  @Get(':id')
  @RequirePermissions('manufacturing.read')
  get(@CurrentUser() user: User, @Param('id', uuid) id: string) {
    return this.mps.get(moduleActor(user), id);
  }

  @Put(':id')
  @RequirePermissions('manufacturing.orders.manage')
  update(@CurrentUser() user: User, @Param('id', uuid) id: string, @Body() dto: UpdateMpsScheduleDto) {
    return this.mps.update(moduleActor(user), id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('manufacturing.orders.manage')
  remove(@CurrentUser() user: User, @Param('id', uuid) id: string) {
    return this.mps.remove(moduleActor(user), id);
  }

  @Put(':id/cells')
  @RequirePermissions('manufacturing.orders.manage')
  saveCells(@CurrentUser() user: User, @Param('id', uuid) id: string, @Body() dto: SaveMpsCellsDto) {
    return this.mps.saveCells(moduleActor(user), id, dto);
  }

  @Get(':id/documents')
  @RequirePermissions('manufacturing.read')
  documents(@CurrentUser() user: User, @Param('id', uuid) id: string, @Query() q: QueryMpsDocumentsDto) {
    return this.mps.documents(moduleActor(user), id, q);
  }
}
