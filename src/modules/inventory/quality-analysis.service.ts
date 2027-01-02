import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { QualityAlertGroup, QualityAnalysisDto, QualityCheckGroup } from '@nusa-erp/core-manifest';
import { endOfLocalDay, startOfLocalDay } from '../../common/date-range';
import { utcTimestamp } from '../../common/sql/utc-timestamp';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { InventoryActor } from './inventory-access';
import type { QualityAnalysisQueryDto } from './dto/quality.dto';

const sql = Prisma.sql;
const month = (column: Prisma.Sql) => ({ id: sql`NULL::text`, label: sql`to_char(${column} + interval '7 hours', 'YYYY-MM')` });
/** Group and label of the finished checks, for the columns selected in `analysis` */
const CHECKS: Record<QualityCheckGroup, { id: Prisma.Sql; label: Prisma.Sql }> = {
  product: { id: sql`c."productId"`, label: sql`p.name` },
  point: { id: sql`c."pointId"`, label: sql`COALESCE(q.number || ' ' || q.title, 'Added by hand')` },
  vendor: { id: sql`CASE WHEN o.type IN ('RECEIPT', 'DROPSHIP') THEN o."partnerId" END`, label: sql`CASE WHEN o.type IN ('RECEIPT', 'DROPSHIP') THEN v.name END` },
  person: { id: sql`c."checkedById"`, label: sql`u."fullName"` },
  team: { id: sql`c."teamId"`, label: sql`t.name` },
  month: month(sql`c."checkedAt"`),
};
const ALERTS: Record<QualityAlertGroup, { id: Prisma.Sql; label: Prisma.Sql }> = {
  reason: { id: sql`a."rootCauseId"`, label: sql`r.name` },
  stage: { id: sql`a."stageId"`, label: sql`s.name` },
  product: { id: sql`a."productId"`, label: sql`p.name` },
  vendor: { id: sql`a."vendorId"`, label: sql`v.name` },
  team: { id: sql`a."teamId"`, label: sql`t.name` },
  month: month(sql`a."createdAt"`),
};

/** Quality reporting (Odoo: Quality Checks Analysis and Quality Alerts Analysis) */
@Injectable()
export class QualityAnalysisService {
  constructor(private readonly prisma: PrismaService) {}

  async analysis(actor: InventoryActor, q: QualityAnalysisQueryDto): Promise<QualityAnalysisDto> {
    const from = utcTimestamp(startOfLocalDay(q.from));
    const to = utcTimestamp(endOfLocalDay(q.to));
    const check = CHECKS[q.checksBy];
    const alert = ALERTS[q.alertsBy];
    const [checks, alerts, [time]] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string | null; label: string | null; passed: number; failed: number }>>`
        SELECT ${check.id} AS id, ${check.label} AS label, COUNT(*) FILTER (WHERE c.status = 'PASSED')::int AS passed, COUNT(*) FILTER (WHERE c.status = 'FAILED')::int AS failed
        FROM mod_inventory_quality_checks c
        JOIN mod_inventory_quality_teams t ON t.id = c."teamId"
        LEFT JOIN mod_inventory_quality_points q ON q.id = c."pointId"
        LEFT JOIN mod_inventory_operations o ON o.id = c."operationId"
        LEFT JOIN mod_products p ON p.id = c."productId"
        LEFT JOIN mod_contacts v ON v.id = o."partnerId"
        LEFT JOIN core_users u ON u.id = c."checkedById"
        WHERE c."tenantId" = ${actor.tenantId} AND c."companyId" = ${actor.companyId} AND c.status <> 'TODO' AND c."checkedAt" >= ${from} AND c."checkedAt" <= ${to}
          AND (${q.teamId ?? null}::text IS NULL OR c."teamId" = ${q.teamId ?? null})
        GROUP BY 1, 2`,
      this.prisma.$queryRaw<Array<{ id: string | null; label: string | null; open: number; closed: number }>>`
        SELECT ${alert.id} AS id, ${alert.label} AS label, COUNT(*) FILTER (WHERE NOT s."isDone")::int AS open, COUNT(*) FILTER (WHERE s."isDone")::int AS closed
        FROM mod_inventory_quality_alerts a
        JOIN mod_inventory_quality_teams t ON t.id = a."teamId"
        JOIN mod_inventory_quality_alert_stages s ON s.id = a."stageId"
        LEFT JOIN mod_inventory_quality_terms r ON r.id = a."rootCauseId"
        LEFT JOIN mod_products p ON p.id = a."productId"
        LEFT JOIN mod_contacts v ON v.id = a."vendorId"
        WHERE a."tenantId" = ${actor.tenantId} AND a."companyId" = ${actor.companyId} AND a."createdAt" >= ${from} AND a."createdAt" <= ${to}
          AND (${q.teamId ?? null}::text IS NULL OR a."teamId" = ${q.teamId ?? null})
        GROUP BY 1, 2`,
      this.prisma.$queryRaw<Array<{ days: number | null }>>`
        SELECT AVG(EXTRACT(EPOCH FROM a."closedAt" - a."createdAt") / 86400)::float AS days
        FROM mod_inventory_quality_alerts a
        WHERE a."tenantId" = ${actor.tenantId} AND a."companyId" = ${actor.companyId} AND a."closedAt" IS NOT NULL AND a."createdAt" >= ${from} AND a."createdAt" <= ${to}
          AND (${q.teamId ?? null}::text IS NULL OR a."teamId" = ${q.teamId ?? null})`,
    ]);
    const sum = <T>(rows: T[], of: (r: T) => number) => rows.reduce((a, r) => a + of(r), 0);
    const none = { product: 'No product', point: 'Added by hand', vendor: 'Not from a vendor', person: 'Unknown', reason: 'No root cause yet', stage: '', team: '', month: '' };
    const named = <T extends { label: string | null }>(rows: T[], by: keyof typeof none, size: (r: T) => number) =>
      rows
        .map((r) => ({ ...r, label: r.label ?? none[by] }))
        .sort((a, b) => (by === 'month' ? a.label.localeCompare(b.label) : size(b) - size(a) || a.label.localeCompare(b.label)));
    return {
      // What fails most comes first: that is what the report is for
      checks: { passed: sum(checks, (r) => r.passed), failed: sum(checks, (r) => r.failed), rows: named(checks, q.checksBy, (r) => r.failed * 1e6 + r.passed) },
      alerts: { opened: sum(alerts, (r) => r.open + r.closed), closed: sum(alerts, (r) => r.closed), averageDaysToClose: time?.days ?? null, rows: named(alerts, q.alertsBy, (r) => r.open + r.closed) },
    };
  }
}
