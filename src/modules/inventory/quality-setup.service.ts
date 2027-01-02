import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { QualitySetupDto, QualitySetupKind } from '@nusa-erp/core-manifest';
import { AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { InventoryActor } from './inventory-access';
import { QualityGateService } from './quality-gate.service';
import type { SaveQualityItemDto } from './dto/quality.dto';

type Tx = Prisma.TransactionClient;
type Scope = { tenantId: string; companyId: string };

/** What Odoo installs with the module */
const FIRST_TEAM = 'Main Quality Team';
const FIRST_STAGES = [
  { name: 'New', sequence: 1 },
  { name: 'Confirmed', sequence: 2 },
  { name: 'Action Proposed', sequence: 3 },
  { name: 'Solved', sequence: 4, isFolded: true, isDone: true },
];
const FIRST_REASONS = ['Workcenter Failure', 'Parts Quality', 'Work Operation', 'Others'];
const LABEL: Record<QualitySetupKind, string> = { teams: 'team', stages: 'stage', reasons: 'root cause', tags: 'tag' };

/** The lists quality works with (Odoo: Quality Teams, Alert Stages, root causes and Tags) */
@Injectable()
export class QualitySetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly gate: QualityGateService,
  ) {}

  async get(actor: InventoryActor): Promise<QualitySetupDto> {
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    await this.ensureDefaults(scope);
    await this.gate.sync(scope);
    const byOrder = [{ sequence: 'asc' as const }, { name: 'asc' as const }];
    const [teams, stages, terms] = await Promise.all([
      this.prisma.qualityTeam.findMany({
        where: scope,
        orderBy: byOrder,
        select: { id: true, name: true, _count: { select: { checks: { where: { status: 'TODO' } }, alerts: { where: { stage: { isDone: false } } } } } },
      }),
      this.prisma.qualityAlertStage.findMany({ where: scope, orderBy: byOrder, select: { id: true, name: true, isFolded: true, isDone: true, teamIds: true } }),
      this.prisma.qualityTerm.findMany({ where: scope, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true } }),
    ]);
    const ofKind = (kind: string) => terms.filter((t) => t.kind === kind).map(({ id, name }) => ({ id, name }));
    return { teams: teams.map((t) => ({ id: t.id, name: t.name, checksToDo: t._count.checks, openAlerts: t._count.alerts })), stages, reasons: ofKind('REASON'), tags: ofKind('TAG') };
  }

  /** Every check and alert belongs to a team, and every alert is in a stage: there is always at least one of each */
  async ensureDefaults({ tenantId, companyId }: Scope): Promise<void> {
    const scope = { tenantId, companyId };
    if ((await this.prisma.qualityTeam.count({ where: scope })) > 0) return;
    await this.prisma.$transaction(async (tx) => {
      await this.gate.lock(tx, scope.companyId);
      if ((await tx.qualityTeam.count({ where: scope })) > 0) return;
      await tx.qualityTeam.create({ data: { ...scope, name: FIRST_TEAM } });
      await tx.qualityAlertStage.createMany({ data: FIRST_STAGES.map((s) => ({ ...scope, ...s })) });
      await tx.qualityTerm.createMany({ data: FIRST_REASONS.map((name) => ({ ...scope, kind: 'REASON', name })) });
    });
  }

  /** Saves a whole list: the order is the order given, an item without an id is new, one that is left out is deleted */
  async save(actor: InventoryActor, kind: QualitySetupKind, items: SaveQualityItemDto[]): Promise<QualitySetupDto> {
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    await this.ensureDefaults(scope);
    const names = items.map((i) => i.name.toLowerCase());
    const twice = items.find((i, n) => names.indexOf(i.name.toLowerCase()) !== n);
    if (twice) throw new BadRequestException(`"${twice.name}" is in the list twice`);
    if (kind === 'teams' && items.length === 0) throw new BadRequestException('Keep at least one team');
    if (kind === 'stages') {
      if (!items.some((i) => !i.isDone && !i.teamIds?.length)) throw new BadRequestException('Keep at least one open stage for every team: new alerts start there');
      if (!items.some((i) => i.isDone && !i.teamIds?.length)) throw new BadRequestException('Keep at least one stage that closes an alert, for every team');
    }
    await this.prisma.$transaction(async (tx) => {
      await this.gate.lock(tx, scope.companyId);
      const keep = items.flatMap((i) => i.id ?? []);
      await this.removeOthers(tx, scope, kind, keep);
      // A name can move from one item to another in one save, and names are unique: they are freed first
      for (const id of keep) await this.write(tx, scope, kind, { id, name: `~${id}` }, 0);
      for (const [i, item] of items.entries()) await this.write(tx, scope, kind, item, i + 1);
    });
    await this.audit.log({ ...actor, action: `inventory.quality.${kind}-saved`, entity: 'QualitySetup', entityId: actor.companyId, payload: { names: items.map((i) => i.name) } });
    return this.get(actor);
  }

  private async removeOthers(tx: Tx, scope: Scope, kind: QualitySetupKind, keep: string[]): Promise<void> {
    const gone = { ...scope, id: { notIn: keep } };
    if (kind === 'teams') {
      const used = await tx.qualityTeam.findFirst({ where: { ...gone, OR: [{ points: { some: {} } }, { checks: { some: {} } }, { alerts: { some: {} } }] }, select: { name: true } });
      if (used) throw new BadRequestException(`The team "${used.name}" has control points, checks or alerts and cannot be deleted`);
      await tx.qualityTeam.deleteMany({ where: gone });
    } else if (kind === 'stages') {
      const used = await tx.qualityAlertStage.findFirst({ where: { ...gone, alerts: { some: {} } }, select: { name: true } });
      if (used) throw new BadRequestException(`There are alerts in the stage "${used.name}": move them first`);
      await tx.qualityAlertStage.deleteMany({ where: gone });
    } else {
      // An alert without its root cause or tag is still an alert
      await tx.qualityTerm.deleteMany({ where: { ...gone, kind: this.termKind(kind) } });
    }
  }

  private async write(tx: Tx, scope: Scope, kind: QualitySetupKind, item: SaveQualityItemDto, sequence: number): Promise<void> {
    const where = { ...scope, id: item.id ?? '' };
    let changed = { count: 1 };
    if (kind === 'teams') {
      const data = { name: item.name, sequence };
      if (item.id) changed = await tx.qualityTeam.updateMany({ where, data });
      else await tx.qualityTeam.create({ data: { ...scope, ...data } });
    } else if (kind === 'stages') {
      const data = { name: item.name, sequence, isFolded: item.isFolded ?? false, isDone: item.isDone ?? false, teamIds: item.teamIds ?? [] };
      if (item.id) changed = await tx.qualityAlertStage.updateMany({ where, data });
      else await tx.qualityAlertStage.create({ data: { ...scope, ...data } });
      // The alerts already in the stage are closed or open from now on, as the stage says
      if (item.id && sequence > 0) await tx.qualityAlert.updateMany({ where: { stageId: item.id, closedAt: data.isDone ? null : { not: null } }, data: { closedAt: data.isDone ? new Date() : null } });
    } else {
      const data = { name: item.name, kind: this.termKind(kind) };
      if (item.id) changed = await tx.qualityTerm.updateMany({ where: { ...where, kind: data.kind }, data });
      else await tx.qualityTerm.create({ data: { ...scope, ...data } });
    }
    if (changed.count === 0) throw new BadRequestException(`A ${LABEL[kind]} was deleted by someone else. Reload and try again.`);
  }

  private termKind(kind: QualitySetupKind): 'REASON' | 'TAG' {
    return kind === 'reasons' ? 'REASON' : 'TAG';
  }
}
