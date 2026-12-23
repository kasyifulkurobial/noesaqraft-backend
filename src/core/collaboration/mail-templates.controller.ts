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
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/guards/auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Authenticated } from '../auth/decorators/authenticated.decorator';
import { RequireAnyPermission } from '../auth/decorators/require-permissions.decorator';
import { CurrentUser, type AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { MailTemplatesService, type MailTemplateActor } from './mail-templates.service';
import { CreateMailTemplateDto, UpdateMailTemplateDto } from './dto/mail-template.dto';

function toActor(user: AuthenticatedRequestUser): MailTemplateActor {
  const companyId = user?.activeCompanyId;
  if (!companyId) throw new BadRequestException('No active company found in your session');
  return { tenantId: user.tenantId, companyId, userId: user.id };
}

@Controller('mail-templates')
@UseGuards(AuthGuard, PermissionsGuard)
export class MailTemplatesController {
  constructor(private readonly service: MailTemplatesService) {}

  @Authenticated()
  @Get()
  list(@CurrentUser() user: AuthenticatedRequestUser, @Query('model') model?: string) {
    return this.service.list(toActor(user), model);
  }

  @Authenticated()
  @Get(':id')
  getById(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getById(toActor(user), id);
  }

  @Post()
  @RequireAnyPermission('sales.manage', 'products.update', 'invoicing.manage', 'crm.manage', 'modules.manage')
  create(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateMailTemplateDto) {
    return this.service.create(toActor(user), dto);
  }

  @Put(':id')
  @RequireAnyPermission('sales.manage', 'products.update', 'invoicing.manage', 'crm.manage', 'modules.manage')
  update(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateMailTemplateDto,
  ) {
    return this.service.update(toActor(user), id, dto);
  }

  @Delete(':id')
  @RequireAnyPermission('sales.manage', 'products.update', 'invoicing.manage', 'crm.manage', 'modules.manage')
  delete(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.delete(toActor(user), id);
  }
}
