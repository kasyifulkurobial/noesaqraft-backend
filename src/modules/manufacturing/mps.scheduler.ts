import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { isModuleInstalled, type ModuleActor } from '../../core/modules/module-active.guard';
import { PrismaService } from '../../core/prisma/prisma.service';
import { MpsService } from './mps.service';

/**
 * Orders the products whose schedule replenishes automatically (Odoo cron "MPS: replenish automated schedules"). Runs every
 * MPS_REPLENISH_INTERVAL_MINUTES (default 60, 0 switches it off); what is already ordered counts as on its way, so it never repeats.
 */
@Injectable()
export class MpsScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MpsScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mps: MpsService,
  ) {}

  onModuleInit(): void {
    const minutes = Number(process.env.MPS_REPLENISH_INTERVAL_MINUTES ?? 60);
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
      // The documents are made in the name of whoever scheduled the product: a purchase order needs a buyer
      const owners = await this.prisma.mpsSchedule.groupBy({ by: ['tenantId', 'companyId', 'createdById'], where: { trigger: 'AUTOMATIC' } });
      for (const { tenantId, companyId, createdById } of owners) {
        try {
          if (!(await isModuleInstalled(this.prisma, tenantId, 'manufacturing'))) continue;
          const actor: ModuleActor = { tenantId, companyId, userId: createdById, can: () => true };
          const done = await this.mps.replenish(actor, { scale: 'MONTH', mode: 'DUE' }, (row) => row.trigger === 'AUTOMATIC' && row.createdById === createdById);
          if (done.documents.length) this.logger.log(`Master production schedule: ${done.documents.map((d) => d.number).join(', ')} created`);
          for (const s of done.skipped) this.logger.warn(`Master production schedule: ${s.productName} was not ordered: ${s.reason}`);
        } catch (err) {
          this.logger.warn(`Master production schedule of company ${companyId} failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } finally {
      this.running = false;
    }
  }
}
