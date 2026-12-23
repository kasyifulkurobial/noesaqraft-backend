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
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { User } from '@prisma/client';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { ModuleActiveGuard } from '../../core/modules/module-active.guard';
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator';
import type { SalesActor } from './quotation-templates.service';
import { HeadersFootersService } from './headers-footers.service';
import { CreateQuotationDocumentDto, UpdateQuotationDocumentDto } from './dto/sales.dto';

function sanitizePdfDownloadName(raw: string): string {
  const clean = String(raw ?? '')
    .replace(/[\r\n\0"\\/;]/g, '_')
    .trim()
    .slice(0, 200);
  if (!clean) return 'document.pdf';
  return clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
}

function toActor(user: any): SalesActor {
  const companyId = user?.activeCompanyId || user?.companyId;
  if (!companyId) throw new BadRequestException('No active company found in your session');
  return {
    tenantId: user.tenantId,
    companyId,
    userId: user.userId || user.id,
    isSystemAdmin: user.roles?.includes('system-admin') ?? false,
  };
}

export const HeadersFootersActiveGuard = ModuleActiveGuard('sales', 'Sales');

@Controller('sales/headers-footers')
@UseGuards(AuthGuard, PermissionsGuard, HeadersFootersActiveGuard)
export class HeadersFootersController {
  constructor(private readonly service: HeadersFootersService) {}

  @Get()
  @RequirePermissions('sales.read')
  async list(@CurrentUser() user: User) {
    return this.service.list(toActor(user));
  }

  @Get(':id')
  @RequirePermissions('sales.read')
  async getById(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getById(toActor(user), id);
  }

  @Get(':id/pdf')
  @RequirePermissions('sales.read')
  async downloadPdf(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Res() res: Response,
  ) {
    const { buffer, fileName } = await this.service.getPdfBuffer(toActor(user), id);
    const safeName = sanitizePdfDownloadName(fileName);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${safeName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  @Post()
  @RequirePermissions('sales.manage')
  async create(@CurrentUser() user: User, @Body() dto: CreateQuotationDocumentDto) {
    return this.service.create(toActor(user), dto);
  }

  @Put(':id')
  @RequirePermissions('sales.manage')
  async update(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateQuotationDocumentDto,
  ) {
    return this.service.update(toActor(user), id, dto);
  }

  @Delete(':id')
  @RequirePermissions('sales.manage')
  async delete(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.delete(toActor(user), id);
  }
}
