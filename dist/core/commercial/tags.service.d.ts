import type { CreateTagDto, TagDto, UpdateTagDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CommercialActor } from './sales-teams.service';
export declare class TagsService {
    private readonly prisma;
    private readonly audit;
    constructor(prisma: PrismaService, audit: AuditService);
    list(actor: CommercialActor): Promise<TagDto[]>;
    create(actor: CommercialActor, dto: CreateTagDto): Promise<TagDto>;
    update(actor: CommercialActor, id: string, dto: UpdateTagDto): Promise<TagDto>;
    delete(actor: CommercialActor, id: string): Promise<void>;
}
