import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PaginatedResult, QualityAlertDto, QualityAlertPriority, TrackingChangeItem } from '@nusa-erp/core-manifest';
import { AuditService } from '../../core/audit/audit.service';
import { ChatterService } from '../../core/collaboration/chatter.service';
import { assertOwned } from '../../core/commercial/ownership';
import { ProductionSupplyService } from '../../core/events/production-supply.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { InventoryActor } from './inventory-access';
import { QualityGateService, nextQualityNumber } from './quality-gate.service';
import { QualitySetupService } from './quality-setup.service';
import type { QueryQualityAlertsDto, SaveQualityAlertDto } from './dto/quality.dto';

const include = {
  stage: { select: { name: true, isDone: true } },
  team: { select: { name: true } },
  responsible: { select: { fullName: true } },
  rootCause: { select: { name: true } },
  product: { select: { name: true } },
  lot: { select: { lotNumber: true } },
  vendor: { select: { name: true } },
  check: { select: { number: true } },
  operation: { select: { documentNumber: true } },
} satisfies Prisma.QualityAlertInclude;
type Row = Prisma.QualityAlertGetPayload<{ include: typeof include }>;

const PRIORITY = ['Normal', 'Low', 'High', 'Very high'];
/** What is written in the history of an alert when it changes */
const TRACKED: Array<[field: string, label: string, value: (r: Row) => string | null]> = [
  ['stageId', 'Stage', (r) => r.stage.name],
  ['teamId', 'Team', (r) => r.team.name],
  ['responsibleId', 'Responsible', (r) => r.responsible?.fullName ?? null],
  ['priority', 'Priority', (r) => PRIORITY[r.priority] ?? null],
  ['rootCauseId', 'Root cause', (r) => r.rootCause?.name ?? null],
];

/** Quality alerts (Odoo quality.alert): a problem with goods, followed from report to solution */
@Injectable()
export class QualityAlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly chatter: ChatterService,
    private readonly gate: QualityGateService,
    private readonly setup: QualitySetupService,
    private readonly productions: ProductionSupplyService,
  ) {}

  async list(actor: InventoryActor, q: QueryQualityAlertsDto): Promise<PaginatedResult<QualityAlertDto>> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const contains = { contains: q.search?.trim(), mode: 'insensitive' as const };
    const where: Prisma.QualityAlertWhereInput = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      ...(q.teamId ? { teamId: q.teamId } : {}),
      ...(q.stageId ? { stageId: q.stageId } : {}),
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.lotId ? { lotId: q.lotId } : {}),
      ...(q.checkId ? { checkId: q.checkId } : {}),
      ...(q.mine ? { responsibleId: actor.userId ?? '' } : {}),
      ...(q.open === undefined ? {} : { stage: { isDone: !q.open } }),
      ...(contains.contains ? { OR: [{ number: contains }, { title: contains }, { product: { name: contains } }, { vendor: { name: contains } }, { lot: { lotNumber: contains } }, { operation: { documentNumber: contains } }] } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.qualityAlert.count({ where }),
      this.prisma.qualityAlert.findMany({ where, include, orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * limit, take: limit }),
    ]);
    return { items: await this.toDtos(rows), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async ofDocument(where: Prisma.QualityAlertWhereInput): Promise<QualityAlertDto[]> {
    return this.toDtos(await this.prisma.qualityAlert.findMany({ where, include, orderBy: { createdAt: 'desc' } }));
  }

  async get(actor: InventoryActor, id: string): Promise<QualityAlertDto> {
    return (await this.toDtos([await this.find(actor, id)]))[0]!;
  }

  /** What is known already is filled in: from the check that failed, and from the transfer it was on */
  async create(actor: InventoryActor, dto: SaveQualityAlertDto): Promise<QualityAlertDto> {
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    await this.setup.ensureDefaults(scope);
    const check = dto.checkId ? await this.prisma.qualityCheck.findFirst({ where: { ...scope, id: dto.checkId } }) : null;
    if (dto.checkId && !check) throw new BadRequestException('Quality check not found');
    const operationId = dto.operationId ?? check?.operationId ?? null;
    const productId = dto.productId === undefined ? (check?.productId ?? null) : dto.productId;
    // Goods that came from a vendor are their problem too
    const receipt = operationId ? await this.prisma.stockOperation.findFirst({ where: { ...scope, id: operationId, type: { in: ['RECEIPT', 'DROPSHIP'] }, returnOfId: null }, select: { partnerId: true } }) : null;
    const title = dto.title ?? (check ? `${check.title} failed` : undefined);
    if (!title) throw new BadRequestException('Describe the problem in a few words');
    const known = {
      ...dto, title, operationId, productId, teamId: dto.teamId ?? check?.teamId,
      lotId: dto.lotId === undefined ? (check?.lotId ?? null) : dto.lotId,
      vendorId: dto.vendorId === undefined ? (receipt?.partnerId ?? null) : dto.vendorId,
      productionId: dto.productionId ?? check?.productionId ?? null,
      responsibleId: dto.responsibleId === undefined ? actor.userId : dto.responsibleId,
    };
    const { teamId, stageId, ...data } = await this.checked(actor, known);
    const team = teamId ?? (await this.prisma.qualityTeam.findFirstOrThrow({ where: scope, orderBy: { sequence: 'asc' }, select: { id: true } })).id;
    const stage = stageId
      ? await this.prisma.qualityAlertStage.findUniqueOrThrow({ where: { id: stageId } })
      : await this.prisma.qualityAlertStage.findFirst({ where: { ...scope, isDone: false, OR: [{ teamIds: { isEmpty: true } }, { teamIds: { has: team } }] }, orderBy: { sequence: 'asc' } });
    if (!stage) throw new BadRequestException('There is no open stage for this team. Add one in the quality setup');
    const id = await this.prisma.$transaction(async (tx) => {
      const row = await tx.qualityAlert.create({
        data: { ...data, title, ...scope, number: await nextQualityNumber(tx, scope, 'QA'), teamId: team, stageId: stage.id, closedAt: stage.isDone ? new Date() : null },
        select: { id: true },
      });
      return row.id;
    });
    await this.log(actor, 'created', id, { title });
    return this.get(actor, id);
  }

  async update(actor: InventoryActor, id: string, dto: SaveQualityAlertDto): Promise<QualityAlertDto> {
    const before = await this.find(actor, id);
    const data = await this.checked(actor, dto, before);
    const stage = data.stageId && data.stageId !== before.stageId ? await this.prisma.qualityAlertStage.findUniqueOrThrow({ where: { id: data.stageId }, select: { isDone: true } }) : null;
    await this.prisma.qualityAlert.update({ where: { id }, data: { ...data, ...(stage && stage.isDone !== before.stage.isDone ? { closedAt: stage.isDone ? new Date() : null } : {}) } });
    const after = await this.find(actor, id);
    const changes: TrackingChangeItem[] = TRACKED.flatMap(([field, label, value]) => (value(before) === value(after) ? [] : [{ field, label, oldValue: value(before), newValue: value(after) }]));
    if (actor.userId) await this.chatter.trackChanges({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId }, 'QUALITY_ALERT', id, changes, `${after.number} updated`);
    await this.log(actor, 'updated', id, { ...dto });
    return (await this.toDtos([after]))[0]!;
  }

  async remove(actor: InventoryActor, id: string): Promise<void> {
    const row = await this.find(actor, id);
    await this.prisma.qualityAlert.delete({ where: { id } });
    await this.log(actor, 'deleted', id, { number: row.number, title: row.title });
  }

  private async find(actor: InventoryActor, id: string): Promise<Row> {
    const row = await this.prisma.qualityAlert.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include });
    if (!row) throw new NotFoundException('Quality alert not found');
    return row;
  }

  /** Everything a client points at belongs to this company and fits together */
  private async checked(actor: InventoryActor, dto: SaveQualityAlertDto, before?: Row) {
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    const { title, description, stageId, teamId, responsibleId, priority, tagIds, rootCauseId, productId, lotId, vendorId, checkId, operationId, productionId, correctiveAction, preventiveAction } = dto;
    await assertOwned(this.prisma, scope, { user: [responsibleId], contact: [vendorId] });
    const product = productId === undefined ? before?.productId : productId;
    const tags = tagIds && Array.from(new Set(tagIds));
    const missing = async (found: Promise<number>, wanted: number, what: string) => {
      if ((await found) !== wanted) throw new BadRequestException(`The selected ${what} was not found`);
    };
    if (teamId) await missing(this.prisma.qualityTeam.count({ where: { ...scope, id: teamId } }), 1, 'team');
    if (tags) await missing(this.prisma.qualityTerm.count({ where: { ...scope, kind: 'TAG', id: { in: tags } } }), tags.length, 'tag');
    if (rootCauseId) await missing(this.prisma.qualityTerm.count({ where: { ...scope, kind: 'REASON', id: rootCauseId } }), 1, 'root cause');
    if (productId) await missing(this.prisma.product.count({ where: { ...scope, id: productId } }), 1, 'product');
    if (checkId) await missing(this.prisma.qualityCheck.count({ where: { ...scope, id: checkId } }), 1, 'check');
    if (operationId) await missing(this.prisma.stockOperation.count({ where: { ...scope, id: operationId } }), 1, 'transfer');
    if (stageId) {
      const stage = await this.prisma.qualityAlertStage.findFirst({ where: { ...scope, id: stageId }, select: { name: true, teamIds: true } });
      const team = teamId ?? before?.teamId;
      if (!stage) throw new BadRequestException('The selected stage was not found');
      if (team && stage.teamIds.length > 0 && !stage.teamIds.includes(team)) throw new BadRequestException(`The stage "${stage.name}" is not used by this team`);
    }
    // Another product: the lot of the old one goes with it
    const lot = lotId === undefined && productId !== undefined && productId !== before?.productId ? null : lotId;
    if (lot) await missing(this.prisma.lotSerial.count({ where: { ...scope, id: lot, productId: product ?? '' } }), 1, 'lot of this product');
    const production = productionId ? (await this.productions.documents(this.prisma, scope, [productionId]))[0] : undefined;
    if (productionId && !production) throw new BadRequestException('The selected manufacturing order was not found');
    return {
      title, description, stageId, teamId, responsibleId, priority, tagIds: tags, rootCauseId, productId, lotId: lot, vendorId, checkId, operationId, correctiveAction, preventiveAction,
      ...(productionId === undefined ? {} : { productionId, productionNumber: production?.number ?? null }),
    };
  }

  private async toDtos(rows: Row[]): Promise<QualityAlertDto[]> {
    const tags = await this.prisma.qualityTerm.findMany({ where: { id: { in: Array.from(new Set(rows.flatMap((r) => r.tagIds))) }, kind: 'TAG' }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
    return rows.map((r) => ({
      id: r.id,
      number: r.number,
      title: r.title,
      description: r.description,
      stageId: r.stageId,
      stageName: r.stage.name,
      isClosed: r.stage.isDone,
      teamId: r.teamId,
      teamName: r.team.name,
      responsibleId: r.responsibleId,
      responsibleName: r.responsible?.fullName ?? null,
      priority: r.priority as QualityAlertPriority,
      tags: tags.filter((t) => r.tagIds.includes(t.id)),
      rootCauseId: r.rootCauseId,
      rootCauseName: r.rootCause?.name ?? null,
      productId: r.productId,
      productName: r.product?.name ?? null,
      lotId: r.lotId,
      lotNumber: r.lot?.lotNumber ?? null,
      vendorId: r.vendorId,
      vendorName: r.vendor?.name ?? null,
      checkId: r.checkId,
      checkNumber: r.check?.number ?? null,
      operationId: r.operationId,
      operationNumber: r.operation?.documentNumber ?? null,
      productionId: r.productionId,
      productionNumber: r.productionNumber,
      correctiveAction: r.correctiveAction,
      preventiveAction: r.preventiveAction,
      createdAt: r.createdAt.toISOString(),
      closedAt: r.closedAt?.toISOString() ?? null,
    }));
  }

  private async log(actor: InventoryActor, action: string, id: string, payload: object): Promise<void> {
    await this.audit.log({ ...actor, action: `inventory.quality-alert.${action}`, entity: 'QualityAlert', entityId: id, payload: { ...payload } });
  }
}
