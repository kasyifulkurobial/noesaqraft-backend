import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { EntitlementsService } from '../../core/licensing/entitlements.service';
import { FollowUpsService } from './follow-ups.service';

/**
 * Sends the follow-up levels marked Automatic (Odoo runs it from a daily cron). Every FOLLOW_UP_INTERVAL_MINUTES (default 360,
 * 0 switches it off); a level goes out once per customer and overdue period, so running more often repeats nothing.
 */
@Injectable()
export class FollowUpScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FollowUpScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly followUps: FollowUpsService,
  ) {}

  onModuleInit(): void {
    const minutes = Number(process.env.FOLLOW_UP_INTERVAL_MINUTES ?? 360);
    if (!(minutes > 0)) return;
    this.timer = setInterval(() => void this.runOnce(), Math.max(1_000, minutes * 60_000));
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const scopes = await this.prisma.dunningLevel.findMany({
        where: { isActive: true, isAutomatic: true },
        distinct: ['tenantId', 'companyId'],
        select: { tenantId: true, companyId: true },
      });
      for (const scope of scopes) {
        try {
          const installed = await this.prisma.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId: scope.tenantId, moduleId: 'invoicing' } }, select: { status: true } });
          if (installed?.status !== 'INSTALLED') continue;
          await this.entitlements.assertModuleEntitlement('invoicing');
          const sent = await this.followUps.runAutomatic({ ...scope, userId: null });
          if (sent) this.logger.log(`Automatic follow-ups: ${sent} reminder(s) sent`);
        } catch (err) {
          this.logger.warn(`Automatic follow-ups skipped for company ${scope.companyId}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } finally {
      this.running = false;
    }
  }
}
