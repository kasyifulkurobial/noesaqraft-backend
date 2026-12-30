import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { CreateUtmDto, UpdateUtmDto, UtmCampaignDto, UtmMediumDto, UtmSourceDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../prisma/prisma.service';
import { CommercialActor } from './sales-teams.service';

const DEFAULT_MEDIUMS = [
  'Banner',
  'Direct',
  'Email',
  'Facebook',
  'Google Adwords',
  'LinkedIn',
  'Phone',
  'Television',
  'Website',
  'X',
];
const DEFAULT_SOURCES = [
  'Search engine',
  'Lead Recall',
  'Newsletter',
  'Facebook',
  'X',
  'LinkedIn',
  'Monster',
  'Glassdoor',
  'Craigslist',
  'Referral',
];

@Injectable()
export class UtmService {
  constructor(private readonly prisma: PrismaService) {}

  private mapCampaign(r: {
    id: string;
    companyId: string;
    name: string;
    responsibleId: string | null;
    responsible?: { fullName: string } | null;
    stage: string;
    tags: string[];
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
  }): UtmCampaignDto {
    return {
      id: r.id,
      companyId: r.companyId,
      name: r.name,
      responsibleId: r.responsibleId || null,
      responsibleName: r.responsible?.fullName || null,
      stage: r.stage || 'New',
      tags: Array.isArray(r.tags) ? r.tags : [],
      isActive: r.isActive,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async ensureDefaults(tenantId: string, companyId: string): Promise<void> {
    const mediumCount = await this.prisma.utmMedium.count({ where: { companyId } });
    if (mediumCount === 0) {
      await this.prisma.utmMedium.createMany({
        data: DEFAULT_MEDIUMS.map((name) => ({ tenantId, companyId, name })),
        skipDuplicates: true,
      });
    }

    const sourceCount = await this.prisma.utmSource.count({ where: { companyId } });
    if (sourceCount === 0) {
      await this.prisma.utmSource.createMany({
        data: DEFAULT_SOURCES.map((name) => ({ tenantId, companyId, name })),
        skipDuplicates: true,
      });
    }
  }

  async listCampaigns(actor: CommercialActor, includeInactive = false): Promise<UtmCampaignDto[]> {
    const rows = await this.prisma.utmCampaign.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      include: { responsible: { select: { fullName: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => this.mapCampaign(r));
  }

  async createCampaign(actor: CommercialActor, dto: CreateUtmDto): Promise<UtmCampaignDto> {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Campaign name is required');
    const existing = await this.prisma.utmCampaign.findFirst({ where: { companyId: actor.companyId, name } });
    if (existing) throw new ConflictException(`Campaign "${name}" already exists`);

    const responsibleId = dto.responsibleId === undefined ? actor.userId : dto.responsibleId || null;
    if (responsibleId) {
      const member = await this.prisma.membership.findFirst({
        where: { tenantId: actor.tenantId, companyId: actor.companyId, userId: responsibleId, isActive: true },
        select: { id: true },
      });
      if (!member) throw new BadRequestException('Responsible user is not an active member of this company');
    }

    const cleanTags = Array.from(new Set((dto.tags ?? []).map((t) => t.trim()).filter(Boolean)));
    const created = await this.prisma.utmCampaign.create({
      data: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        name,
        responsibleId,
        stage: dto.stage?.trim() || 'New',
        tags: cleanTags,
        isActive: dto.isActive ?? true,
      },
      include: { responsible: { select: { fullName: true } } },
    });
    return this.mapCampaign(created);
  }

  async listMediums(actor: CommercialActor, includeInactive = false): Promise<UtmMediumDto[]> {
    await this.ensureDefaults(actor.tenantId, actor.companyId);
    const rows = await this.prisma.utmMedium.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() }));
  }

  async createMedium(actor: CommercialActor, dto: CreateUtmDto): Promise<UtmMediumDto> {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Medium name is required');
    const existing = await this.prisma.utmMedium.findFirst({ where: { companyId: actor.companyId, name } });
    if (existing) throw new ConflictException(`Medium "${name}" already exists`);

    const created = await this.prisma.utmMedium.create({
      data: { tenantId: actor.tenantId, companyId: actor.companyId, name, isActive: dto.isActive ?? true },
    });
    return { ...created, createdAt: created.createdAt.toISOString(), updatedAt: created.updatedAt.toISOString() };
  }

  async listSources(actor: CommercialActor, includeInactive = false): Promise<UtmSourceDto[]> {
    await this.ensureDefaults(actor.tenantId, actor.companyId);
    const rows = await this.prisma.utmSource.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() }));
  }

  async createSource(actor: CommercialActor, dto: CreateUtmDto): Promise<UtmSourceDto> {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Source name is required');
    const existing = await this.prisma.utmSource.findFirst({ where: { companyId: actor.companyId, name } });
    if (existing) throw new ConflictException(`Source "${name}" already exists`);

    const created = await this.prisma.utmSource.create({
      data: { tenantId: actor.tenantId, companyId: actor.companyId, name, isActive: dto.isActive ?? true },
    });
    return { ...created, createdAt: created.createdAt.toISOString(), updatedAt: created.updatedAt.toISOString() };
  }
}
