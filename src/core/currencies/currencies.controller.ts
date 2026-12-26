import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { Authenticated } from '../auth/decorators/authenticated.decorator';
import { AuthGuard } from '../auth/guards/auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { CurrentUser, AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { CurrenciesService, CurrencyActor } from './currencies.service';
import { CreateCurrencyDto, UpdateCurrencyDto } from './currencies.dto';

const actorOf = (u: AuthenticatedRequestUser): CurrencyActor => ({ tenantId: u.tenantId, companyId: u.activeCompanyId, userId: u.id });

@Controller('currencies')
@UseGuards(AuthGuard, PermissionsGuard)
export class CurrenciesController {
  constructor(private readonly currencies: CurrenciesService) {}

  @Authenticated()
  @Get()
  list(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.currencies.list(actorOf(user));
  }

  @Authenticated()
  @Get(':id')
  get(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.currencies.get(actorOf(user), id);
  }

  @Post()
  @RequirePermissions('invoicing.manage')
  create(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateCurrencyDto) {
    return this.currencies.create(actorOf(user), dto);
  }

  @Patch(':id')
  @RequirePermissions('invoicing.manage')
  update(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateCurrencyDto) {
    return this.currencies.update(actorOf(user), id, dto);
  }

  @Delete(':id')
  @RequirePermissions('invoicing.manage')
  remove(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.currencies.remove(actorOf(user), id);
  }
}
