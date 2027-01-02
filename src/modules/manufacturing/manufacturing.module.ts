import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { BomService } from './bom.service';
import { ManufacturingActiveGuard, ManufacturingController } from './manufacturing.controller';
import { ManufacturingIntegrationListener } from './manufacturing-integration.listener';
import { MpsController } from './mps.controller';
import { MpsRepository } from './mps.repository';
import { MpsScheduler } from './mps.scheduler';
import { MpsService } from './mps.service';
import { ProductionsService } from './productions.service';
import { SubcontractingService } from './subcontracting.service';

// Stock and cost postings go through Inventory (StockOperationsService.postProduction); Manufacturing owns recipes and orders
@Module({
  imports: [InventoryModule],
  controllers: [ManufacturingController, MpsController],
  providers: [ManufacturingActiveGuard, BomService, ProductionsService, ManufacturingIntegrationListener, SubcontractingService, MpsRepository, MpsService, MpsScheduler],
})
export class ManufacturingModule {}
