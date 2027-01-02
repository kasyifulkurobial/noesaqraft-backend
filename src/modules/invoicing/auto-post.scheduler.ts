import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DeferralsService } from './deferrals.service';
import { InvoicesService } from './invoices.service';

const FIRST_RUN_MS = 30_000;

/** Posts the drafts set to post themselves and books the deferred expenses of months that have ended, every INVOICE_AUTO_POST_INTERVAL_MINUTES (default 60, 0 switches it off). */
@Injectable()
export class AutoPostScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutoPostScheduler.name);
  private timer?: NodeJS.Timeout;
  private first?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly invoices: InvoicesService,
    private readonly deferrals: DeferralsService,
  ) {}

  onModuleInit(): void {
    const minutes = Number(process.env.INVOICE_AUTO_POST_INTERVAL_MINUTES ?? 60);
    if (!(minutes > 0)) return;
    const interval = Math.max(1_000, minutes * 60_000);
    this.timer = setInterval(() => void this.runOnce(), interval);
    this.timer.unref();
    // What came due while the server was down does not wait another interval, and frequent restarts do not put it off for ever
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
      const posted = await this.invoices.postDue();
      if (posted > 0) this.logger.log(`${posted} document(s) posted automatically`);
      const deferred = await this.deferrals.postDue();
      if (deferred > 0) this.logger.log(`Deferred expenses of ${deferred} document(s) booked`);
    } catch (err) {
      this.logger.error(`Automatic posting stopped: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.running = false;
    }
  }
}
