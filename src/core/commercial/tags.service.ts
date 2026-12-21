import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Tag } from '@prisma/client';
import type { TagDto } from '@nusa-erp/core-manifest';
import { lockNames, sameName } from '../../common/unique-name';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CommercialActor } from './sales-teams.service';
import { CreateTagDto, HEX_COLOR, TAG_NAME_MAX, UpdateTagDto } from './dto/commercial.dto';

function toDto(t: Tag): TagDto {
  return {
    id: t.id,
    companyId: t.companyId,
    name: t.name,
    colorHex: t.colorHex,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

/** The DTO checks these first; they stay here for callers that reach the service without it */
function assertTagValues(dto: UpdateTagDto): void {
  if (dto.name !== undefined && dto.name.trim().length > TAG_NAME_MAX) {
    throw new BadRequestException(`Tag name must be at most ${TAG_NAME_MAX} characters`);
  }
  if (dto.colorHex != null && !HEX_COLOR.test(dto.colorHex.trim())) {
    throw new BadRequestException('Color must be a hex code like #1664C0');
  }
}

@Injectable()
export class TagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(actor: CommercialActor): Promise<TagDto[]> {
    const rows = await this.prisma.tag.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId },
      orderBy: { name: 'asc' },
    });
    return rows.map(toDto);
  }

  private async assertNameFree(tx: Prisma.TransactionClient, companyId: string, name: string, exceptId?: string) {
    await lockNames(tx, 'tag', companyId);
    const existing = await tx.tag.findFirst({ where: { companyId, name: sameName(name), ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (existing) throw new ConflictException(`Tag "${name}" already exists`);
  }

  async create(actor: CommercialActor, dto: CreateTagDto): Promise<TagDto> {
    assertTagValues(dto);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Tag name is required');

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertNameFree(tx, actor.companyId, name);
      return tx.tag.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          name,
          colorHex: dto.colorHex?.trim() || null,
        },
      });
    });

    return toDto(created);
  }

  async update(actor: CommercialActor, id: string, dto: UpdateTagDto): Promise<TagDto> {
    const tag = await this.prisma.tag.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!tag) throw new NotFoundException(`Tag with id ${id} not found`);
    assertTagValues(dto);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.name) await this.assertNameFree(tx, actor.companyId, dto.name.trim(), id);
      return tx.tag.update({
        where: { id },
        data: {
          ...(dto.name ? { name: dto.name.trim() } : {}),
          ...(dto.colorHex !== undefined ? { colorHex: dto.colorHex?.trim() || null } : {}),
        },
      });
    });

    return toDto(updated);
  }

  async delete(actor: CommercialActor, id: string): Promise<void> {
    const tag = await this.prisma.tag.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!tag) throw new NotFoundException(`Tag with id ${id} not found`);

    await this.prisma.tag.delete({ where: { id } });
  }
}
