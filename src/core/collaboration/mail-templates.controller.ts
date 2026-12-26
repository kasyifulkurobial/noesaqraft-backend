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
import { CreateMailTemplateAttachmentDto, CreateMailTemplateDto, UpdateMailTemplateDto } from './dto/mail-template.dto';

function toActor(user: AuthenticatedRequestUser): MailTemplateActor {
  const companyId = user?.activeCompanyId;
  if (!companyId) throw new BadRequestException('No active company found in your session');
  return {
    tenantId: user.tenantId,
    companyId,
    userId: user.id,
    isSystemAdmin: user.roles?.includes('system-admin') ?? false,
    permissions: user.permissions,
  };
}

export const CoreMailTemplatesActiveGuard = AnyModuleActiveGuard(
  ['sales', 'invoicing', 'crm', 'products'],
  'Email Templates',
);

// Follow-up levels use these templates, so the permissions of follow-ups count too
const READ = ['sales.read', 'products.read', 'invoicing.read', 'crm.read', 'accounting.read'];
const MANAGE = ['sales.manage', 'products.update', 'invoicing.manage', 'crm.manage', 'accounting.followups.manage'];

const uuid = new ParseUUIDPipe({ version: '4' });

@Controller('mail-templates')
@UseGuards(AuthGuard, PermissionsGuard, CoreMailTemplatesActiveGuard)
export class MailTemplatesController {
  constructor(private readonly service: MailTemplatesService) {}

  @Get()
  @RequireAnyPermission(...READ)
  list(@CurrentUser() user: AuthenticatedRequestUser, @Query('model') model?: string) {
    return this.service.list(toActor(user), model);
  }

  @Get(':id')
  @RequireAnyPermission(...READ)
  getById(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getById(toActor(user), id);
  }

  @Post()
  @RequireAnyPermission(...MANAGE)
  create(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateMailTemplateDto) {
    return this.service.create(toActor(user), dto);
  }

  @Put(':id')
  @RequireAnyPermission(...MANAGE)
  update(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateMailTemplateDto,
  ) {
    return this.service.update(toActor(user), id, dto);
  }

  @Delete(':id')
  @RequireAnyPermission(...MANAGE)
  delete(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.delete(toActor(user), id);
  }

  @Post(':id/reset')
  @RequireAnyPermission(...MANAGE)
  reset(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.service.reset(toActor(user), id);
  }

  @Get(':id/attachments')
  @RequireAnyPermission(...READ)
  attachments(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.service.listAttachments(toActor(user), id);
  }

  @Get(':id/attachments/:attachmentId')
  @RequireAnyPermission(...READ)
  attachment(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Param('attachmentId', uuid) attachmentId: string) {
    return this.service.getAttachment(toActor(user), id, attachmentId);
  }

  @Post(':id/attachments')
  @RequireAnyPermission(...MANAGE)
  addAttachment(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: CreateMailTemplateAttachmentDto) {
    return this.service.addAttachment(toActor(user), id, dto);
  }

  @Delete(':id/attachments/:attachmentId')
  @RequireAnyPermission(...MANAGE)
  deleteAttachment(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Param('attachmentId', uuid) attachmentId: string) {
    return this.service.deleteAttachment(toActor(user), id, attachmentId);
  }
}
