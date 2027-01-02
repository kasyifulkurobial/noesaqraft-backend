import {
  Controller,
  Delete,
  Get,
  Post,
  Patch,
  Put,
  Req,
  Res,
  Param,
  Query,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
  BadRequestException,
  ParseUUIDPipe,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { TenantContext } from '@nusa-erp/core-manifest';
import { ContactsService } from './contacts.service';
import { ContactMergeService } from './contact-merge.service';
import { MergeContactsDto, QueryContactDuplicatesDto } from './dto/merge-contacts.dto';
import { CreateContactDto } from './dto/create-contact.dto';
import { UpdateContactDto } from './dto/update-contact.dto';
import { QueryContactWarningsDto, QueryContactsDto } from './dto/query-contacts.dto';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { canSeeContactFinancials } from './contacts-access';

@Controller('contacts')
@UseGuards(AuthGuard, PermissionsGuard)
export class ContactsController {
  constructor(
    private readonly contactsService: ContactsService,
    private readonly mergeService: ContactMergeService,
  ) {}

  private getActiveCompanyId(user: any): string {
    const companyId = user?.activeCompanyId || user?.companyId;
    if (!companyId) {
      throw new BadRequestException('No active company found in your session.');
    }
    return companyId;
  }

  @Get()
  @RequirePermissions('contacts.read')
  async findAll(
    @CurrentUser() user: TenantContext,
    @Query() query: QueryContactsDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.contactsService.findAll(user.tenantId, companyId, query);
  }

  /**
   * Filtered convenience endpoint: List customers
   */
  @Get('customers')
  @RequirePermissions('contacts.read')
  async findCustomers(
    @CurrentUser() user: TenantContext,
    @Query() query: QueryContactsDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    query.isCustomer = true;
    return this.contactsService.findAll(user.tenantId, companyId, query);
  }

  /**
   * Filtered convenience endpoint: List vendors
   */
  @Get('vendors')
  @RequirePermissions('contacts.read')
  async findVendors(
    @CurrentUser() user: TenantContext,
    @Query() query: QueryContactsDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    query.isVendor = true;
    return this.contactsService.findAll(user.tenantId, companyId, query);
  }

  /**
   * Contacts that already have this email, tax number or name (warning when a contact is entered)
   */
  @Get('duplicates')
  @RequirePermissions('contacts.read')
  async duplicates(
    @CurrentUser() user: TenantContext,
    @Query() query: QueryContactDuplicatesDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.mergeService.findDuplicates(user.tenantId, companyId, query);
  }

  /** What to show on a document of this contact: its own warning and the one of its company */
  @Get(':id/warnings')
  @RequireAnyPermission('contacts.read', 'sales.read', 'purchase.read', 'invoicing.read', 'inventory.read')
  warnings(@CurrentUser() user: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: QueryContactWarningsDto) {
    return this.contactsService.warnings(this.getActiveCompanyId(user), id, q.kind);
  }

  @Get(':id')
  @RequirePermissions('contacts.read')
  async findOne(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.contactsService.findOne(user.tenantId, companyId, id, canSeeContactFinancials(user));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('contacts.create')
  async create(
    @CurrentUser() user: TenantContext,
    @Body() dto: CreateContactDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.contactsService.create(user.tenantId, companyId, user.userId, dto, canSeeContactFinancials(user));
  }

  @Patch(':id')
  @RequirePermissions('contacts.update')
  async update(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateContactDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.contactsService.update(user.tenantId, companyId, user.userId, id, dto, canSeeContactFinancials(user));
  }

  @Get(':id/image')
  @RequirePermissions('contacts.read')
  async getImage(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() res: Response,
  ) {
    const image = await this.contactsService.getImage(user.tenantId, this.getActiveCompanyId(user), id);
    res.set({
      'Content-Type': image.mimeType,
      'Cache-Control': 'private, max-age=300',
      'Content-Length': String(image.data.length),
      'Cross-Origin-Resource-Policy': 'same-site',
    });
    res.end(Buffer.from(image.data));
  }

  @Put(':id/image')
  @RequirePermissions('contacts.update')
  async setImage(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Request,
  ) {
    return this.contactsService.setImage(user.tenantId, this.getActiveCompanyId(user), id, req.body, user.userId);
  }

  @Delete(':id/image')
  @RequirePermissions('contacts.update')
  async removeImage(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.contactsService.removeImage(user.tenantId, this.getActiveCompanyId(user), id, user.userId);
  }

  /**
   * Merge duplicate contacts into this one (they are archived; their records move here)
   */
  @Post(':id/merge')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('contacts.update', 'contacts.archive')
  async merge(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: MergeContactsDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.mergeService.merge(user.tenantId, companyId, user.userId, id, dto.sourceIds, canSeeContactFinancials(user));
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('contacts.archive')
  async archive(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.contactsService.archive(user.tenantId, companyId, user.userId, id);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('contacts.archive')
  async restore(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.contactsService.restore(user.tenantId, companyId, user.userId, id);
  }
}
