import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CrmActivitiesAnalysisGroupDto,
  CrmActivitiesAnalysisReportDto,
  CrmAnalysisGroupDto,
  CrmAnalysisReportDto,
  CrmLeadGenerationChannel,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CrmService } from './crm.service';
import { CrmActivitiesAnalysisQueryDto, CrmAnalysisQueryDto } from './dto/crm-reports.dto';

interface Bucket {
  key: string;
  label: string;
  /** Sort position for chronological / sequence ordered dimensions; undefined = order by count */
  order?: number | string;
}

const NONE = 'none';
const SEP = '|~|';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STATUS_LABEL: Record<string, string> = { ACTIVE: 'Active', WON: 'Won', LOST: 'Lost', ARCHIVED: 'Archived' };
const PRIORITY_LABEL: Record<string, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', URGENT: 'Urgent' };
const STATE_ORDER: Record<string, number> = { overdue: 0, today: 1, planned: 2, done: 3 };
const STATE_LABEL: Record<string, string> = { overdue: 'Overdue', today: 'Today', planned: 'Planned', done: 'Done' };
const CRM_ACT_TYPE_LABEL: Record<string, string> = {
  CALL: 'Phone call',
  EMAIL: 'Email',
  MEETING: 'Meeting',
  TODO: 'To-do',
};
const LEAD_GEN_LABEL: Record<CrmLeadGenerationChannel, string> = {
  LEAD_MINING: 'Lead Mining',
  VISIT_RULE: 'Visits to Leads',
  ORGANIC: 'Direct & Organic',
};
const LEAD_GEN_ORDER: Record<CrmLeadGenerationChannel, string> = {
  LEAD_MINING: '0',
  VISIT_RULE: '1',
  ORGANIC: '2',
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Pure classifier used by CRM reporting and tests to identify Lead Mining vs Visits to Leads vs Organic records. */
export function classifyLeadGeneration(r: {
  leadMiningRequestId?: string | null;
  visitRuleId?: string | null;
  source?: string | null;
}): CrmLeadGenerationChannel {
  const src = r.source?.trim().toLowerCase();
  if (r.leadMiningRequestId || src === 'lead mining') return 'LEAD_MINING';
  if (r.visitRuleId || src === 'website visit') return 'VISIT_RULE';
  return 'ORGANIC';
}

/** Resolves a CRM record's Member Level ID from partner tier first, falling back to salesperson team tier. */
export function resolveRecordMemberLevelId(
  r: { contactMemberLevelId?: string | null; teamId?: string | null; ownerId?: string | null },
  byTeamUser: Map<string, string>,
  byUser: Map<string, string>,
): string | null {
  if (r.contactMemberLevelId) return r.contactMemberLevelId;
  if (r.teamId && r.ownerId) {
    const exact = byTeamUser.get(`${r.teamId}:${r.ownerId}`);
    if (exact) return exact;
  }
  if (r.ownerId) return byUser.get(r.ownerId) ?? null;
  return null;
}

/** Maps a universal ActivityType row to one of the 4 CRM activity filter codes when filtering by type. */
export function inferCrmActivityCode(t: { name: string; category?: string | null }): 'CALL' | 'EMAIL' | 'MEETING' | 'TODO' {
  const cat = (t.category ?? '').toUpperCase();
  const n = t.name.trim().toLowerCase();
  if (cat === 'PHONECALL' || n.includes('call') || n.includes('phone')) return 'CALL';
  if (cat === 'MEETING' || n.includes('meet')) return 'MEETING';
  if (n.includes('mail')) return 'EMAIL';
  return 'TODO';
}

/** Period bucket of a date (UTC calendar, like the dates are stored); no date gives the "none" bucket. */
function periodBucket(kind: 'month' | 'quarter' | 'year', date: Date | null, noneLabel: string): Bucket {
  if (!date) return { key: NONE, label: noneLabel, order: 'zzzz' };
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  if (kind === 'year') return { key: String(y), label: String(y), order: String(y) };
  if (kind === 'quarter') {
    const q = Math.floor(m / 3) + 1;
    return { key: `${y}-Q${q}`, label: `Q${q} ${y}`, order: `${y}-Q${q}` };
  }
  const key = `${y}-${String(m + 1).padStart(2, '0')}`;
  return { key, label: `${MONTHS[m]} ${y}`, order: key };
}

function dayStart(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);
}

/** A date-only dateTo is inclusive: the range ends before the next day. */
function rangeOf(dateFrom?: string, dateTo?: string): { gte?: Date; lt?: Date } | undefined {
  if (!dateFrom && !dateTo) return undefined;
  const gte = dateFrom ? dayStart(dateFrom) : undefined;
  const lt = dateTo ? new Date(dayStart(dateTo).getTime() + 86_400_000) : undefined;
  if (gte && lt && gte >= lt) throw new BadRequestException('dateFrom must not be after dateTo');
  return { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
}

/** Bucket keys in display order: ordered dimensions ascending, the others by descending count; "none" always last. */
function orderBuckets(buckets: Map<string, Bucket>, counts: Map<string, number>): string[] {
  const list = Array.from(buckets.values());
  list.sort((a, b) => {
    if (a.key === NONE && b.key !== NONE) return 1;
    if (b.key === NONE && a.key !== NONE) return -1;
    if (a.order !== undefined && b.order !== undefined) {
      if (a.order !== b.order) return a.order < b.order ? -1 : 1;
    } else {
      const diff = (counts.get(b.key) ?? 0) - (counts.get(a.key) ?? 0);
      if (diff !== 0) return diff;
    }
    return a.label.localeCompare(b.label);
  });
  return list.map((b) => b.key);
}

@Injectable()
export class CrmReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crm: CrmService,
  ) {}

  /**
   * Pivot of the pipeline, the leads or the forecast. Records are read as lean scalar columns (one query plus one small lookup per
   * dimension) and summed in memory. A record with several tags counts once under each tag, so tag totals can exceed the record count.
   */
  async analysis(tenantId: string, companyId: string, q: CrmAnalysisQueryDto): Promise<CrmAnalysisReportDto> {
    await this.crm.assertModuleActive(tenantId);
    if (q.colBy && q.colBy === q.rowBy) throw new BadRequestException('colBy must differ from rowBy');
    if (q.dataset === 'forecast' && q.status && q.status !== 'ACTIVE' && q.status !== 'WON') {
      throw new BadRequestException('The forecast only covers open and won opportunities');
    }
    const isForecast = q.dataset === 'forecast';
    const range = rangeOf(q.dateFrom, q.dateTo);

    const where: Prisma.CrmRecordWhereInput = {
      tenantId,
      companyId,
      recordType: q.dataset === 'leads' ? 'LEAD' : 'OPPORTUNITY',
      ...(q.status ? { status: q.status } : isForecast ? { status: { in: ['ACTIVE', 'WON'] } } : {}),
      ...(q.priority ? { priority: q.priority } : {}),
      ...(q.source ? { source: { equals: q.source.trim(), mode: 'insensitive' } } : {}),
      ...(q.stageId ? { stageId: q.stageId } : {}),
      ...(q.teamId ? { teamId: q.teamId } : {}),
      ...(q.ownerId ? { ownerId: q.ownerId } : {}),
      ...(range ? (isForecast ? { expectedClosingDate: range } : { createdAt: range }) : {}),
    };

    const rawRows = await this.prisma.crmRecord.findMany({
      where,
      select: {
        id: true, stageId: true, ownerId: true, teamId: true, contactId: true,
        source: true, utmSourceId: true, utmCampaignId: true,
        leadMiningRequestId: true, visitRuleId: true, country: true, city: true,
        lostReasonId: true, status: true, priority: true, createdAt: true, expectedClosingDate: true,
        expectedRevenue: true, probability: true,
        contact: { select: { memberLevelId: true } },
      },
    });

    const dims = [q.rowBy, ...(q.colBy ? [q.colBy] : [])];
    const needsLevels = dims.includes('memberLevel') || !!q.memberLevelId;
    const lookups = await this.loadLookups(tenantId, companyId, rawRows, dims, needsLevels);

    const rows = rawRows.filter((r) => {
      if (q.leadGeneration && classifyLeadGeneration(r) !== q.leadGeneration) return false;
      if (q.memberLevelId) {
        const levelId = resolveRecordMemberLevelId(
          { contactMemberLevelId: r.contact?.memberLevelId, teamId: r.teamId, ownerId: r.ownerId },
          lookups.memberLevelByTeamUser,
          lookups.memberLevelByUser,
        );
        if (levelId !== q.memberLevelId) return false;
      }
      return true;
    });

    type Row = (typeof rows)[number];
    const dateOf = (r: Row) => (isForecast ? r.expectedClosingDate : r.createdAt);
    const noneLabel = isForecast ? 'No closing date' : 'No date';

    const bucketsOf = (dim: string, r: Row): Bucket[] => {
      const named = (id: string | null, map: Map<string, string>, none: string): Bucket[] =>
        id ? [{ key: id, label: map.get(id) ?? 'Unknown' }] : [{ key: NONE, label: none }];
      switch (dim) {
        case 'stage': {
          const s = r.stageId ? lookups.stages.get(r.stageId) : undefined;
          return r.stageId
            ? [{ key: r.stageId, label: s?.name ?? 'Unknown', order: String(s?.sequence ?? 0).padStart(8, '0') }]
            : [{ key: NONE, label: 'No stage' }];
        }
        case 'salesperson': return named(r.ownerId, lookups.users, 'Unassigned');
        case 'team': return named(r.teamId, lookups.teams, 'No team');
        case 'memberLevel': {
          const levelId = resolveRecordMemberLevelId(
            { contactMemberLevelId: r.contact?.memberLevelId, teamId: r.teamId, ownerId: r.ownerId },
            lookups.memberLevelByTeamUser,
            lookups.memberLevelByUser,
          );
          const lv = levelId ? lookups.memberLevels.get(levelId) : undefined;
          return levelId && lv
            ? [{ key: levelId, label: lv.name, order: String(lv.sequence).padStart(8, '0') }]
            : [{ key: NONE, label: 'No level' }];
        }
        case 'leadGeneration': {
          const ch = classifyLeadGeneration(r);
          return [{ key: ch, label: LEAD_GEN_LABEL[ch], order: LEAD_GEN_ORDER[ch] }];
        }
        case 'campaign': return named(r.utmCampaignId, lookups.campaigns, 'No campaign');
        case 'lostReason': return named(r.lostReasonId, lookups.lostReasons, 'No lost reason');
        case 'source': {
          const name = (r.utmSourceId ? lookups.sources.get(r.utmSourceId) : undefined) ?? r.source?.trim();
          return name ? [{ key: `src:${name.toLowerCase()}`, label: name }] : [{ key: NONE, label: 'No source' }];
        }
        case 'country': {
          const c = r.country?.trim();
          return c ? [{ key: `country:${c.toLowerCase()}`, label: c }] : [{ key: NONE, label: 'No country' }];
        }
        case 'city': {
          const c = r.city?.trim();
          return c ? [{ key: `city:${c.toLowerCase()}`, label: c }] : [{ key: NONE, label: 'No city' }];
        }
        case 'tag': {
          const tags = lookups.tagsByRecord.get(r.id) ?? [];
          return tags.length ? tags.map((t) => ({ key: t.id, label: t.name })) : [{ key: NONE, label: 'No tag' }];
        }
        case 'status': return [{ key: r.status, label: STATUS_LABEL[r.status] ?? r.status }];
        case 'priority': return [{ key: r.priority, label: PRIORITY_LABEL[r.priority] ?? r.priority }];
        default: return [periodBucket(dim as 'month' | 'quarter' | 'year', dateOf(r), noneLabel)];
      }
    };

    const rowBuckets = new Map<string, Bucket>();
    const colBuckets = new Map<string, Bucket>();
    const rowCounts = new Map<string, number>();
    const colCounts = new Map<string, number>();
    const cells = new Map<string, { count: number; revenue: number; weighted: number; won: number; lost: number }>();

    for (const r of rows) {
      const revenue = Number(r.expectedRevenue) || 0;
      const weighted = (revenue * r.probability) / 100;
      const cs: Array<Bucket | null> = q.colBy ? bucketsOf(q.colBy, r) : [null];
      for (const rb of bucketsOf(q.rowBy, r)) {
        rowBuckets.set(rb.key, rb);
        rowCounts.set(rb.key, (rowCounts.get(rb.key) ?? 0) + 1);
        for (const cb of cs) {
          if (cb) {
            colBuckets.set(cb.key, cb);
            colCounts.set(cb.key, (colCounts.get(cb.key) ?? 0) + 1);
          }
          const id = `${rb.key}${SEP}${cb?.key ?? ''}`;
          const cell = cells.get(id) ?? { count: 0, revenue: 0, weighted: 0, won: 0, lost: 0 };
          cell.count += 1;
          cell.revenue += revenue;
          cell.weighted += weighted;
          if (r.status === 'WON') cell.won += 1;
          if (r.status === 'LOST') cell.lost += 1;
          cells.set(id, cell);
        }
      }
    }

    const rowOrder = orderBuckets(rowBuckets, rowCounts);
    const colOrder: Array<string | null> = q.colBy ? orderBuckets(colBuckets, colCounts) : [null];
    const groups: CrmAnalysisGroupDto[] = [];
    for (const rk of rowOrder) {
      for (const ck of colOrder) {
        const cell = cells.get(`${rk}${SEP}${ck ?? ''}`);
        if (!cell) continue;
        groups.push({
          rowKey: rk,
          rowLabel: rowBuckets.get(rk)!.label,
          colKey: ck,
          colLabel: ck ? colBuckets.get(ck)!.label : null,
          count: cell.count,
          expectedRevenue: round2(cell.revenue),
          weightedRevenue: round2(cell.weighted),
          wonCount: cell.won,
          lostCount: cell.lost,
        });
      }
    }
    return { dataset: q.dataset, rowBy: q.rowBy, colBy: q.colBy ?? null, groups };
  }

  private async loadLookups(
    tenantId: string,
    companyId: string,
    rows: Array<{
      id: string; stageId: string | null; ownerId: string | null; teamId: string | null;
      utmSourceId: string | null; utmCampaignId: string | null; lostReasonId: string | null;
      contact?: { memberLevelId: string | null } | null;
    }>,
    dims: string[],
    needsLevels: boolean,
  ) {
    type R = (typeof rows)[number];
    const ids = (pick: (r: R) => string | null) => Array.from(new Set(rows.map(pick).filter((v): v is string => !!v)));
    const has = (d: string) => dims.includes(d);
    const scope = { tenantId, companyId };
    const ownerIds = ids((r) => r.ownerId);

    const [stages, users, teams, campaigns, sources, lostReasons, tagLinks, memberLevels, teamMembers] = await Promise.all([
      has('stage') ? this.prisma.crmStage.findMany({ where: { ...scope, id: { in: ids((r) => r.stageId) } }, select: { id: true, name: true, sequence: true } }) : [],
      has('salesperson') ? this.prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, fullName: true } }) : [],
      has('team') ? this.prisma.salesTeam.findMany({ where: { ...scope, id: { in: ids((r) => r.teamId) } }, select: { id: true, name: true } }) : [],
      has('campaign') ? this.prisma.utmCampaign.findMany({ where: { ...scope, id: { in: ids((r) => r.utmCampaignId) } }, select: { id: true, name: true } }) : [],
      has('source') ? this.prisma.utmSource.findMany({ where: { ...scope, id: { in: ids((r) => r.utmSourceId) } }, select: { id: true, name: true } }) : [],
      has('lostReason') ? this.prisma.crmLostReason.findMany({ where: { ...scope, id: { in: ids((r) => r.lostReasonId) } }, select: { id: true, name: true } }) : [],
      has('tag') && rows.length
        ? this.prisma.crmRecordTag.findMany({ where: { crmRecordId: { in: rows.map((r) => r.id) }, tag: scope }, select: { crmRecordId: true, tag: { select: { id: true, name: true } } } })
        : [],
      needsLevels
        ? this.prisma.crmMemberLevel.findMany({ where: scope, select: { id: true, name: true, sequence: true } })
        : [],
      needsLevels && ownerIds.length
        ? this.prisma.salesTeamMember.findMany({
            where: { ...scope, userId: { in: ownerIds }, levelId: { not: null } },
            select: { teamId: true, userId: true, levelId: true },
          })
        : [],
    ]);
    const tagsByRecord = new Map<string, Array<{ id: string; name: string }>>();
    for (const l of tagLinks) {
      const list = tagsByRecord.get(l.crmRecordId) ?? [];
      list.push(l.tag);
      tagsByRecord.set(l.crmRecordId, list);
    }
    const memberLevelByTeamUser = new Map<string, string>();
    const memberLevelByUser = new Map<string, string>();
    for (const tm of teamMembers) {
      if (!tm.levelId) continue;
      memberLevelByTeamUser.set(`${tm.teamId}:${tm.userId}`, tm.levelId);
      if (!memberLevelByUser.has(tm.userId)) memberLevelByUser.set(tm.userId, tm.levelId);
    }
    return {
      stages: new Map(stages.map((s) => [s.id, s])),
      users: new Map(users.map((u) => [u.id, u.fullName])),
      teams: new Map(teams.map((t) => [t.id, t.name])),
      campaigns: new Map(campaigns.map((c) => [c.id, c.name])),
      sources: new Map(sources.map((s) => [s.id, s.name])),
      lostReasons: new Map(lostReasons.map((l) => [l.id, l.name])),
      tagsByRecord,
      memberLevels: new Map(memberLevels.map((lv) => [lv.id, lv])),
      memberLevelByTeamUser,
      memberLevelByUser,
    };
  }

  /**
   * Pivot of scheduled and completed CRM activities across both universal RecordActivity (CRM_RECORD)
   * and CRM module CrmActivity rows, so List, Graph and Pivot views always reflect identical totals.
   */
  async activitiesAnalysis(tenantId: string, companyId: string, q: CrmActivitiesAnalysisQueryDto): Promise<CrmActivitiesAnalysisReportDto> {
    await this.crm.assertModuleActive(tenantId);
    if (q.colBy && q.colBy === q.rowBy) throw new BadRequestException('colBy must differ from rowBy');
    const range = rangeOf(q.dateFrom, q.dateTo);

    const [recordGrouped, crmGrouped] = await Promise.all([
      this.prisma.recordActivity.groupBy({
        by: ['activityTypeId', 'assignedToId', 'status', 'dueDate'],
        where: {
          tenantId,
          companyId,
          documentType: 'CRM_RECORD',
          status: { in: ['PLANNED', 'DONE'] },
          ...(q.userId ? { assignedToId: q.userId } : {}),
          ...(q.typeId ? { activityTypeId: q.typeId } : {}),
          ...(range ? { dueDate: range } : {}),
        },
        _count: { _all: true },
      }),
      q.typeId
        ? []
        : this.prisma.crmActivity.groupBy({
            by: ['type', 'assignedToId', 'status', 'dueAt'],
            where: {
              tenantId,
              companyId,
              status: { in: ['PENDING', 'COMPLETED'] },
              ...(q.userId ? { assignedToId: q.userId } : {}),
              ...(q.type ? { type: q.type } : {}),
              ...(range ? { dueAt: range } : {}),
            },
            _count: { _all: true },
          }),
    ]);

    const dims = [q.rowBy, ...(q.colBy ? [q.colBy] : [])];
    const typeIds = Array.from(new Set(recordGrouped.map((g) => g.activityTypeId)));
    const userIds = Array.from(
      new Set([
        ...recordGrouped.map((g) => g.assignedToId),
        ...crmGrouped.map((g) => g.assignedToId).filter((v): v is string => !!v),
      ]),
    );

    const [types, users] = await Promise.all([
      (dims.includes('type') || !!q.type) && typeIds.length
        ? this.prisma.activityType.findMany({ where: { tenantId, companyId, id: { in: typeIds } }, select: { id: true, name: true, category: true } })
        : [],
      dims.includes('user') && userIds.length
        ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } })
        : [],
    ]);
    const typeById = new Map(types.map((t) => [t.id, t]));
    const userNames = new Map(users.map((u) => [u.id, u.fullName]));
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);

    const matchesStateFilter = (state: string) => {
      if (!q.state) return true;
      if (q.state === 'completed') return state === 'done';
      if (q.state === 'overdue') return state === 'overdue';
      return state !== 'done';
    };

    interface UnifiedSample {
      typeLabel: string;
      userId: string | null;
      dueDate: Date;
      state: 'overdue' | 'today' | 'planned' | 'done';
      count: number;
    }

    const samples: UnifiedSample[] = [];
    for (const g of recordGrouped) {
      const tMeta = typeById.get(g.activityTypeId);
      if (q.type && (!tMeta || inferCrmActivityCode(tMeta) !== q.type)) continue;
      const d = g.dueDate.toISOString().slice(0, 10);
      const state = g.status === 'DONE' ? 'done' : d < todayStr ? 'overdue' : d === todayStr ? 'today' : 'planned';
      if (!matchesStateFilter(state)) continue;
      const rawName = tMeta?.name ?? 'Activity';
      const canonical =
        rawName.toLowerCase() === 'call' ? 'Phone call' : rawName.toLowerCase() === 'to-do' || rawName.toLowerCase() === 'todo' ? 'To-do' : rawName;
      samples.push({
        typeLabel: canonical,
        userId: g.assignedToId,
        dueDate: g.dueDate,
        state,
        count: g._count._all,
      });
    }

    for (const g of crmGrouped) {
      const d = g.dueAt.toISOString().slice(0, 10);
      const state = g.status === 'COMPLETED' ? 'done' : g.dueAt < now ? 'overdue' : d === todayStr ? 'today' : 'planned';
      if (!matchesStateFilter(state)) continue;
      samples.push({
        typeLabel: CRM_ACT_TYPE_LABEL[g.type] ?? g.type,
        userId: g.assignedToId,
        dueDate: g.dueAt,
        state,
        count: g._count._all,
      });
    }

    const bucketOf = (dim: string, s: UnifiedSample): Bucket => {
      switch (dim) {
        case 'type':
          return { key: `type:${s.typeLabel.toLowerCase()}`, label: s.typeLabel };
        case 'user':
          return s.userId ? { key: s.userId, label: userNames.get(s.userId) ?? 'Unknown' } : { key: NONE, label: 'Unassigned' };
        case 'state':
          return { key: s.state, label: STATE_LABEL[s.state]!, order: STATE_ORDER[s.state] };
        default:
          return periodBucket('month', s.dueDate, 'No date');
      }
    };

    const rowBuckets = new Map<string, Bucket>();
    const colBuckets = new Map<string, Bucket>();
    const rowCounts = new Map<string, number>();
    const colCounts = new Map<string, number>();
    const cells = new Map<string, { count: number; done: number; overdue: number }>();

    for (const s of samples) {
      const rb = bucketOf(q.rowBy, s);
      const cb = q.colBy ? bucketOf(q.colBy, s) : null;
      rowBuckets.set(rb.key, rb);
      rowCounts.set(rb.key, (rowCounts.get(rb.key) ?? 0) + s.count);
      if (cb) {
        colBuckets.set(cb.key, cb);
        colCounts.set(cb.key, (colCounts.get(cb.key) ?? 0) + s.count);
      }
      const id = `${rb.key}${SEP}${cb?.key ?? ''}`;
      const cell = cells.get(id) ?? { count: 0, done: 0, overdue: 0 };
      cell.count += s.count;
      if (s.state === 'done') cell.done += s.count;
      if (s.state === 'overdue') cell.overdue += s.count;
      cells.set(id, cell);
    }

    const rowOrder = orderBuckets(rowBuckets, rowCounts);
    const colOrder: Array<string | null> = q.colBy ? orderBuckets(colBuckets, colCounts) : [null];
    const groups: CrmActivitiesAnalysisGroupDto[] = [];
    for (const rk of rowOrder) {
      for (const ck of colOrder) {
        const cell = cells.get(`${rk}${SEP}${ck ?? ''}`);
        if (!cell) continue;
        groups.push({
          rowKey: rk,
          rowLabel: rowBuckets.get(rk)!.label,
          colKey: ck,
          colLabel: ck ? colBuckets.get(ck)!.label : null,
          count: cell.count,
          doneCount: cell.done,
          overdueCount: cell.overdue,
        });
      }
    }
    return { rowBy: q.rowBy, colBy: q.colBy ?? null, groups };
  }
}
