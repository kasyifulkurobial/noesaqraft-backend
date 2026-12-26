import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InvoicesService } from './invoices.service';

/** Posts the drafts set to post themselves, every INVOICE_AUTO_POST_INTERVAL_MINUTES (default 60, 0 switches it off). */
@Injectable()
export class AutoPostScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutoPostScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly invoices: InvoicesService) {}

  onModuleInit(): void {
    const minutes = Number(process.env.INVOICE_AUTO_POST_INTERVAL_MINUTES ?? 60);
    if (!(minutes > 0)) return;
    this.timer = setInterval(() => void this.runOnce(), Math.max(1_000, minutes * 60_000));
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const posted = await this.invoices.postDue();
      if (posted > 0) this.logger.log(`${posted} document(s) posted automatically`);
    } catch (err) {
      this.logger.error(`Automatic posting stopped: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.running = false;
    }
  }
}
