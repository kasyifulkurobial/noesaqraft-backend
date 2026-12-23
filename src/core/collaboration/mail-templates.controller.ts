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
import { RequireAnyPermission } from '../auth/decorators/require-permissions.decorator';
import { AnyModuleActiveGuard } from '../modules/module-active.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { MailTemplatesService, type MailTemplateActor } from './mail-templates.service';
import { CreateMailTemplateDto, UpdateMailTemplateDto } from './dto/mail-template.dto';

function toActor(user: AuthenticatedRequestUser): MailTemplateActor {
  const companyId = user?.activeCompanyId;
  if (!companyId) throw new BadRequestException('No active company found in your session');
  return {
    tenantId: user.tenantId,
    companyId,
    userId: user.id,
    isSystemAdmin: user.roles?.includes('system-admin') ?? false,
  };
}

export const CoreMailTemplatesActiveGuard = AnyModuleActiveGuard(
  ['sales', 'invoicing', 'crm', 'products'],
  'Email Templates',
);

@Controller('mail-templates')
@UseGuards(AuthGuard, PermissionsGuard, CoreMailTemplatesActiveGuard)
export class MailTemplatesController {
  constructor(private readonly service: MailTemplatesService) {}

  @Get()
  @RequireAnyPermission('sales.read', 'products.read', 'invoicing.read', 'crm.read')
  list(@CurrentUser() user: AuthenticatedRequestUser, @Query('model') model?: string) {
    return this.service.list(toActor(user), model);
  }

  @Get(':id')
  @RequireAnyPermission('sales.read', 'products.read', 'invoicing.read', 'crm.read')
  getById(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getById(toActor(user), id);
  }

  @Post()
  @RequireAnyPermission('sales.manage', 'products.update', 'invoicing.manage', 'crm.manage')
  create(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateMailTemplateDto) {
    return this.service.create(toActor(user), dto);
  }

  @Put(':id')
  @RequireAnyPermission('sales.manage', 'products.update', 'invoicing.manage', 'crm.manage')
  update(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateMailTemplateDto,
  ) {
    return this.service.update(toActor(user), id, dto);
  }

  @Delete(':id')
  @RequireAnyPermission('sales.manage', 'products.update', 'invoicing.manage', 'crm.manage')
  delete(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.delete(toActor(user), id);
  }
}
