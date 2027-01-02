import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ShipmentsService } from './shipments.service';

/** Every SHIPMENT_TRACKING_INTERVAL_MINUTES (default 60, 0 switches it off) the couriers are asked about the parcels that are on their way */
@Injectable()
export class ShipmentTrackingScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ShipmentTrackingScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly shipments: ShipmentsService) {}

  onModuleInit(): void {
    const minutes = Number(process.env.SHIPMENT_TRACKING_INTERVAL_MINUTES ?? 60);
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
      const changed = await this.shipments.followOpen();
      if (changed > 0) this.logger.log(`Shipments followed: ${changed} with news`);
    } catch (err) {
      this.logger.warn(`Following the shipments failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.running = false;
    }
  }
}
