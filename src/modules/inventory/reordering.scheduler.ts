import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { isModuleInstalled } from '../../core/modules/module-active.guard';
import { PrismaService } from '../../core/prisma/prisma.service';
import { INVENTORY_MODULE_ID } from './inventory.constants';
import { ReorderingRulesService } from './reordering-rules.service';

const FIRST_RUN_MS = 60_000;

/** Orders what the automatic reordering rules are short of, every REORDERING_INTERVAL_MINUTES (default 60, 0 switches it off). */
@Injectable()
export class ReorderingScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReorderingScheduler.name);
  private timer?: NodeJS.Timeout;
  private first?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: ReorderingRulesService,
  ) {}

  onModuleInit(): void {
    const minutes = Number(process.env.REORDERING_INTERVAL_MINUTES ?? 60);
    if (!(minutes > 0)) return;
    const interval = Math.max(1_000, minutes * 60_000);
    this.timer = setInterval(() => void this.runOnce(), interval);
    this.timer.unref();
    // Frequent restarts must not put it off for ever
    this.first = setTimeout(() => void this.runOnce(), Math.min(interval, FIRST_RUN_MS));
    this.first.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
    clearTimeout(this.first);
  }

  private async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const companies = await this.prisma.reorderingRule.groupBy({ by: ['tenantId', 'companyId'], where: { trigger: 'AUTOMATIC', isActive: true } });
      for (const { tenantId, companyId } of companies) {
        try {
          if (!(await isModuleInstalled(this.prisma, tenantId, INVENTORY_MODULE_ID))) continue;
          const done = await this.rules.runAutomatic({ tenantId, companyId });
          const documents = [...done.generatedRfqs, ...done.generatedTransfers];
          if (documents.length) this.logger.log(`Automatic replenishment: ${documents.map((d) => d.documentNumber).join(', ')}`);
          for (const s of done.skipped) this.logger.warn(`Automatic replenishment: ${s.productName} was not ordered: ${s.reason}`);
        } catch (err) {
          this.logger.error(`Automatic replenishment of company ${companyId} failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } catch (err) {
      this.logger.error(`Automatic replenishment stopped: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.running = false;
    }
  }
}
