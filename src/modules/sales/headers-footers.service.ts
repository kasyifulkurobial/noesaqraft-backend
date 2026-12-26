import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { lockNames, sameName } from '../../common/unique-name';
import { packFile, unpackFile } from '../../common/uploads';
import { assertActorCompanyAccess } from '../../common/company-scope';
import type { SalesActor } from './quotation-templates.service';
import type {
  CreateQuotationDocumentInput,
  QuotationDocumentDto,
  QuotationDocumentType,
  UpdateQuotationDocumentInput,
} from '@nusa-erp/core-manifest';

const DOC_INCLUDE = {
  company: { select: { name: true } },
  templateLinks: {
    include: { template: { select: { id: true, name: true } } },
  },
};

function uniqueIds(values?: string[] | null): string[] {
  if (!values) return [];
  return Array.from(new Set(values.filter(Boolean)));
}

type PdfInput = { mimeType?: string | null; fileDataBase64?: string | null; fileName?: string | null };

/** The columns that change with the PDF: nothing when it was not sent, both empty when it is taken away */
async function pdfColumns(dto: PdfInput) {
  if (dto.fileDataBase64 === undefined) return {};
  if (dto.fileDataBase64 === null) return { fileDataBase64: null, fileContent: null };
  if (dto.mimeType && !dto.mimeType.toLowerCase().includes('pdf')) {
    throw new BadRequestException('Only PDF documents can be used as header or footer');
  }
  const data = Buffer.from(dto.fileDataBase64.replace(/^data:application\/pdf;base64,/, ''), 'base64');
  if (data.length < 5 || data.subarray(0, 4).toString('ascii') !== '%PDF') {
    throw new BadRequestException('Uploaded file is not a valid PDF document');
  }
  const { content } = await packFile({ fileName: dto.fileName ?? '', mimeType: 'application/pdf', data });
  return { fileDataBase64: null, fileContent: content };
}

@Injectable()
export class HeadersFootersService {
  constructor(private readonly prisma: PrismaService) {}

  private toDto(d: any): QuotationDocumentDto {
    const templates = (d.templateLinks ?? []).map((x: any) => x.template).filter(Boolean);
    return {
      id: d.id,
      companyId: d.companyId ?? null,
      companyName: d.company?.name ?? null,
      name: d.name,
      documentType: d.documentType as QuotationDocumentType,
      sequence: d.sequence,
      isActive: d.isActive,
      addByDefault: Boolean(d.addByDefault),
      fileName: d.fileName ?? null,
      mimeType: d.mimeType ?? null,
      hasPdf: Boolean(d.fileContent || d.fileDataBase64),
      htmlContent: d.htmlContent ?? null,
      quotationTemplateIds: templates.map((t: any) => t.id),
      quotationTemplates: templates,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
    };
  }

  private assertCompanyOwned(tx: Prisma.TransactionClient, actor: SalesActor, companyId?: string | null) {
    return assertActorCompanyAccess(tx, actor, companyId, { allowNull: true, resourceLabel: 'headers or footers' });
  }

  private async assertTemplatesOwned(
    tx: Prisma.TransactionClient,
    tenantId: string,
    companyId: string | null,
    templateIds: string[],
  ) {
    if (!templateIds.length) return;
    const found = await tx.quotationTemplate.findMany({
      where: {
        id: { in: templateIds },
        tenantId,
        ...(companyId ? { companyId } : {}),
      },
      select: { id: true },
    });
    if (found.length !== templateIds.length) {
      throw new BadRequestException('One or more selected quotation templates do not exist');
    }
  }

  private async assertNameFree(tx: Prisma.TransactionClient, tenantId: string, name: string, exceptId?: string) {
    await lockNames(tx, 'quotation-document', tenantId);
    const clash = await tx.quotationDocument.findFirst({
      where: {
        tenantId,
        name: sameName(name),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw new ConflictException(`Header/Footer "${name}" already exists`);
  }

  async list(actor: SalesActor): Promise<QuotationDocumentDto[]> {
    const rows = await this.prisma.quotationDocument.findMany({
      where: {
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      orderBy: [{ documentType: 'desc' }, { sequence: 'asc' }, { name: 'asc' }],
      include: DOC_INCLUDE,
    });
    return rows.map((r) => this.toDto(r));
  }

  async getById(actor: SalesActor, id: string): Promise<QuotationDocumentDto> {
    const doc = await this.prisma.quotationDocument.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      include: DOC_INCLUDE,
    });
    if (!doc) throw new NotFoundException('Header/Footer document not found');
    return this.toDto(doc);
  }

  async getPdfBuffer(actor: SalesActor, id: string): Promise<{ buffer: Buffer; fileName: string }> {
    const doc = await this.prisma.quotationDocument.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      select: { name: true, fileName: true, fileDataBase64: true, fileContent: true },
    });
    if (!doc || !(doc.fileContent || doc.fileDataBase64)) throw new NotFoundException('PDF attachment not found');
    return {
      buffer: await unpackFile({ content: doc.fileContent, fileData: doc.fileDataBase64 }),
      fileName: doc.fileName || `${doc.name}.pdf`,
    };
  }

  async create(actor: SalesActor, dto: CreateQuotationDocumentInput): Promise<QuotationDocumentDto> {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Document name is required');
    const pdf = await pdfColumns(dto);

    const resolvedCompanyId = dto.companyId === undefined ? actor.companyId : dto.companyId;
    const templateIds = uniqueIds(dto.quotationTemplateIds);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertCompanyOwned(tx, actor, resolvedCompanyId);
      await this.assertNameFree(tx, actor.tenantId, name);
      await this.assertTemplatesOwned(tx, actor.tenantId, resolvedCompanyId, templateIds);

      return tx.quotationDocument.create({
        data: {
          tenantId: actor.tenantId,
          companyId: resolvedCompanyId,
          name,
          documentType: dto.documentType,
          sequence: dto.sequence ?? 10,
          isActive: dto.isActive ?? true,
          addByDefault: dto.addByDefault ?? false,
          fileName: dto.fileName?.trim() || null,
          mimeType: dto.mimeType?.trim() || null,
          ...pdf,
          htmlContent: dto.htmlContent?.trim() || null,
          templateLinks: templateIds.length ? { create: templateIds.map((templateId) => ({ templateId })) } : undefined,
        },
        include: DOC_INCLUDE,
      });
    });

    return this.toDto(created);
  }

  async update(actor: SalesActor, id: string, dto: UpdateQuotationDocumentInput): Promise<QuotationDocumentDto> {
    const existing = await this.prisma.quotationDocument.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      select: { id: true, companyId: true },
    });
    if (!existing) throw new NotFoundException('Header/Footer document not found');
    if (existing.companyId === null && actor.userId && actor.isSystemAdmin === false) {
      throw new BadRequestException('Only a system administrator can modify a tenant-wide header or footer');
    }
    const pdf = await pdfColumns(dto);

    const templateIds = dto.quotationTemplateIds !== undefined ? uniqueIds(dto.quotationTemplateIds) : undefined;
    const targetCompanyId = dto.companyId !== undefined ? dto.companyId : existing.companyId;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.companyId !== undefined) await this.assertCompanyOwned(tx, actor, dto.companyId);
      if (dto.name !== undefined) {
        const clean = dto.name.trim();
        if (!clean) throw new BadRequestException('Document name is required');
        await this.assertNameFree(tx, actor.tenantId, clean, id);
      }
      if (templateIds !== undefined) {
        await this.assertTemplatesOwned(tx, actor.tenantId, targetCompanyId, templateIds);
        await tx.quotationDocumentTemplateLink.deleteMany({ where: { documentId: id } });
      }

      return tx.quotationDocument.update({
        where: { id },
        data: {
          name: dto.name !== undefined ? dto.name.trim() : undefined,
          companyId: dto.companyId,
          documentType: dto.documentType,
          sequence: dto.sequence,
          isActive: dto.isActive,
          addByDefault: dto.addByDefault,
          fileName: dto.fileName !== undefined ? (dto.fileName?.trim() || null) : undefined,
          mimeType: dto.mimeType !== undefined ? (dto.mimeType?.trim() || null) : undefined,
          ...pdf,
          htmlContent: dto.htmlContent !== undefined ? (dto.htmlContent?.trim() || null) : undefined,
          templateLinks: templateIds?.length ? { create: templateIds.map((templateId) => ({ templateId })) } : undefined,
        },
        include: DOC_INCLUDE,
      });
    });

    return this.toDto(updated);
  }

  async delete(actor: SalesActor, id: string): Promise<{ success: boolean; id: string }> {
    const existing = await this.prisma.quotationDocument.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      select: { id: true, companyId: true },
    });
    if (!existing) throw new NotFoundException('Header/Footer document not found');
    if (existing.companyId === null && actor.userId && actor.isSystemAdmin === false) {
      throw new BadRequestException('Only a system administrator can delete a tenant-wide header or footer');
    }
    await this.prisma.quotationDocument.delete({ where: { id } });
    return { success: true, id };
  }
}
