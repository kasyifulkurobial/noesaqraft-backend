import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { TenantContext } from '@nusa-erp/core-manifest';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { ContactsService } from './contacts.service';
import { ContactsConfigService } from './contacts-config.service';
import {
  UpsertBankDto,
  UpsertCountryDto,
  UpsertCountryGroupDto,
  UpsertCountryStateDto,
  UpsertIndustryDto,
  UpsertPartnerBankAccountDto,
} from './dto/contacts-config.dto';

@Controller('contacts/config')
@UseGuards(AuthGuard, PermissionsGuard)
export class ContactsConfigController {
  constructor(
    private readonly contactsService: ContactsService,
    private readonly config: ContactsConfigService,
  ) {}

  private companyId(user: any): string {
    const id = user?.activeCompanyId || user?.companyId;
    if (!id) throw new BadRequestException('No active company found in your session.');
    return id;
  }

  @Get('member-levels')
  @RequirePermissions('contacts.read')
  async memberLevels(@CurrentUser() user: TenantContext) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.listMemberLevels(user.tenantId, this.companyId(user));
  }

  @Get('accounts')
  @RequirePermissions('contacts.read')
  async accounts(@CurrentUser() user: TenantContext) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.listAccounts(user.tenantId, this.companyId(user));
  }

  @Get('industries')
  @RequirePermissions('contacts.read')
  async listIndustries(@CurrentUser() user: TenantContext) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.listIndustries(user.tenantId, this.companyId(user));
  }

  @Post('industries')
  @RequirePermissions('contacts.create')
  async createIndustry(@CurrentUser() user: TenantContext, @Body() dto: UpsertIndustryDto) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.createIndustry(user.tenantId, this.companyId(user), dto);
  }

  @Patch('industries/:id')
  @RequirePermissions('contacts.update')
  async updateIndustry(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpsertIndustryDto) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.updateIndustry(user.tenantId, this.companyId(user), id, dto);
  }

  @Delete('industries/:id')
  @RequirePermissions('contacts.archive')
  async deleteIndustry(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.deleteIndustry(user.tenantId, this.companyId(user), id);
  }

  @Get('banks')
  @RequirePermissions('contacts.read')
  async listBanks(@CurrentUser() user: TenantContext) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.listBanks(user.tenantId, this.companyId(user));
  }

  @Get('banks/:id')
  @RequirePermissions('contacts.read')
  async getBank(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.getBankById(user.tenantId, this.companyId(user), id);
  }

  @Post('banks')
  @RequirePermissions('contacts.create')
  async createBank(@CurrentUser() user: TenantContext, @Body() dto: UpsertBankDto) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.createBank(user.tenantId, this.companyId(user), dto);
  }

  @Patch('banks/:id')
  @RequirePermissions('contacts.update')
  async updateBank(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpsertBankDto) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.updateBank(user.tenantId, this.companyId(user), id, dto);
  }

  @Delete('banks/:id')
  @RequirePermissions('contacts.archive')
  async deleteBank(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.deleteBank(user.tenantId, this.companyId(user), id);
  }

  @Get('bank-accounts')
  @RequirePermissions('contacts.financial')
  async listBankAccounts(@CurrentUser() user: TenantContext) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.listPartnerBankAccounts(user.tenantId, this.companyId(user));
  }

  @Get('bank-accounts/:id')
  @RequirePermissions('contacts.financial')
  async getBankAccount(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.getPartnerBankAccountById(user.tenantId, this.companyId(user), id);
  }

  @Post('bank-accounts')
  @RequirePermissions('contacts.financial')
  async createBankAccount(@CurrentUser() user: TenantContext, @Body() dto: UpsertPartnerBankAccountDto) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.createPartnerBankAccount(user.tenantId, this.companyId(user), dto);
  }

  @Patch('bank-accounts/:id')
  @RequirePermissions('contacts.financial')
  async updateBankAccount(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpsertPartnerBankAccountDto) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.updatePartnerBankAccount(user.tenantId, this.companyId(user), id, dto);
  }

  @Delete('bank-accounts/:id')
  @RequirePermissions('contacts.financial')
  async deleteBankAccount(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.deletePartnerBankAccount(user.tenantId, this.companyId(user), id);
  }

  @Get('countries')
  @RequirePermissions('contacts.read')
  async listCountries(@CurrentUser() user: TenantContext) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.listCountries(user.tenantId);
  }

  @Post('countries')
  @RequirePermissions('contacts.create')
  async createCountry(@CurrentUser() user: TenantContext, @Body() dto: UpsertCountryDto) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.createCountry(user.tenantId, dto);
  }

  @Patch('countries/:id')
  @RequirePermissions('contacts.update')
  async updateCountry(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpsertCountryDto) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.updateCountry(user.tenantId, id, dto);
  }

  @Get('states')
  @RequirePermissions('contacts.read')
  async listStates(@CurrentUser() user: TenantContext, @Query('countryId') countryId?: string) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.listStates(user.tenantId, countryId || undefined);
  }

  @Post('states')
  @RequirePermissions('contacts.create')
  async createState(@CurrentUser() user: TenantContext, @Body() dto: UpsertCountryStateDto) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.createState(user.tenantId, dto);
  }

  @Patch('states/:id')
  @RequirePermissions('contacts.update')
  async updateState(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpsertCountryStateDto) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.updateState(user.tenantId, id, dto);
  }

  @Delete('states/:id')
  @RequirePermissions('contacts.archive')
  async deleteState(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.deleteState(user.tenantId, id);
  }

  @Get('country-groups')
  @RequirePermissions('contacts.read')
  async listCountryGroups(@CurrentUser() user: TenantContext) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.listCountryGroups(user.tenantId, this.companyId(user));
  }

  @Get('country-groups/:id')
  @RequirePermissions('contacts.read')
  async getCountryGroup(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.getCountryGroupById(user.tenantId, this.companyId(user), id);
  }

  @Post('country-groups')
  @RequirePermissions('contacts.create')
  async createCountryGroup(@CurrentUser() user: TenantContext, @Body() dto: UpsertCountryGroupDto) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.createCountryGroup(user.tenantId, this.companyId(user), dto);
  }

  @Patch('country-groups/:id')
  @RequirePermissions('contacts.update')
  async updateCountryGroup(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpsertCountryGroupDto) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.updateCountryGroup(user.tenantId, this.companyId(user), id, dto);
  }

  @Delete('country-groups/:id')
  @RequirePermissions('contacts.archive')
  async deleteCountryGroup(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.contactsService.assertModuleActive(user.tenantId);
    return this.config.deleteCountryGroup(user.tenantId, this.companyId(user), id);
  }
}
