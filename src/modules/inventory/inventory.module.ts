import { TaxesModule } from '../../core/taxes/taxes.module';
import { InventoryReferenceGuardService } from './inventory-reference-guard.service';
import { Module } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { LotsController } from './lots.controller';
import { LotsService } from './lots.service';
import { LotFefoService } from './lot-fefo.service';
import { StockHoldService } from './stock-hold.service';
import { ReorderingRulesController } from './reordering-rules.controller';
import { ReorderingRulesService } from './reordering-rules.service';
import { ScrapController } from './scrap.controller';
import { LandedCostsController } from './landed-costs.controller';
import { LandedCostsService } from './landed-costs.service';
import { ScrapService } from './scrap.service';
import { OperationTypesController } from './operation-types.controller';
import { AutoBatchService } from './auto-batch.service';
import { StockBatchesController } from './stock-batches.controller';
import { StockBatchesService } from './stock-batches.service';
import { PutawayRulesController } from './putaway-rules.controller';
import { StorageCategoriesController } from './storage-categories.controller';
import { StorageCategoriesService } from './storage-categories.service';
import { PutawayRulesService } from './putaway-rules.service';
import { OperationTypesService } from './operation-types.service';
import { InventoryActiveGuard } from './inventory-access';
import { DropshipService } from './dropship.service';
import { KitLinesService } from './kit-lines.service';
import { PackageLedgerService } from './package-ledger.service';
import { PackagesController } from './packages.controller';
import { PackagesService } from './packages.service';
import { WarehousesService } from './warehouses.service';
import { StockOperationsService } from './stock-operations.service';
import { StockOperationsRepository } from './stock-operations.repository';
import { StockLedgerRepository } from './stock-ledger.repository';
import { InventoryReportsService } from './inventory-reports.service';
import { InventoryIntegrationListener } from './inventory-integration.listener';
import { InventoryReservationScheduler } from './inventory-reservation.scheduler';
import { InventoryValuationService } from './inventory-valuation.service';
import { InventoryRevaluationService } from './inventory-revaluation.service';
import { InventoryPdfService } from './inventory-pdf.service';
import { DeliveryProofService } from './delivery-proof.service';
import { ShipmentTrackingScheduler } from './shipment-tracking.scheduler';
import { ShipmentsController, ShippingUpdatesController } from './shipments.controller';
import { ShipmentsService } from './shipments.service';
import { ShippingLabelService } from './shipping-label.service';
import { ScanService } from './scan.service';
import { StockRoutesController } from './stock-routes.controller';
import { StockRoutesService } from './stock-routes.service';
import { StockSupplyService } from './stock-supply.service';
import { QualityController } from './quality.controller';
import { QualityAlertsService } from './quality-alerts.service';
import { QualityAnalysisService } from './quality-analysis.service';
import { QualityChecksService } from './quality-checks.service';
import { QualityGateService } from './quality-gate.service';
import { QualityPointsService } from './quality-points.service';
import { QualitySetupService } from './quality-setup.service';
import { StockToolsController } from './stock-tools.controller';
import { StockToolsService } from './stock-tools.service';
import { StockLabelsService } from './stock-labels.service';
import { StockAllocationController } from './stock-allocation.controller';
import { StockAllocationLedgerService } from './stock-allocation-ledger.service';
import { StockAllocationService } from './stock-allocation.service';
import { ReorderingScheduler } from './reordering.scheduler';
import { MailService } from '../../common/mail/mail.service';
import { CollaborationModule } from '../../core/collaboration/collaboration.module';
import { CompaniesModule } from '../../core/companies/companies.module';
import { DeliveryModule } from '../../core/delivery/delivery.module';
import { InvoicingModule } from '../invoicing/invoicing.module';
import { PurchaseModule } from '../purchase/purchase.module';

// PrismaModule, AuditModule and DomainEventsModule are global
@Module({
  imports: [CollaborationModule, CompaniesModule, DeliveryModule, InvoicingModule, PurchaseModule, TaxesModule],
  controllers: [InventoryController, LotsController, ReorderingRulesController, ScrapController, OperationTypesController, LandedCostsController, PutawayRulesController, StorageCategoriesController, StockBatchesController, PackagesController, StockToolsController, StockAllocationController, StockRoutesController, QualityController, ShipmentsController, ShippingUpdatesController],
  providers: [
    InventoryActiveGuard,
    InventoryReferenceGuardService,
    LotsService,
    LotFefoService,
    StockHoldService,
    ReorderingRulesService,
    ScrapService,
    LandedCostsService,
    OperationTypesService,
    PutawayRulesService,
    StorageCategoriesService,
    WarehousesService,
    StockOperationsService,
    DropshipService,
    StockRoutesService,
    StockSupplyService,
    QualityGateService,
    QualitySetupService,
    QualityPointsService,
    QualityChecksService,
    QualityAlertsService,
    QualityAnalysisService,
    KitLinesService,
    PackageLedgerService,
    PackagesService,
    AutoBatchService,
    StockBatchesService,
    StockOperationsRepository,
    StockLedgerRepository,
    InventoryReportsService,
    InventoryValuationService,
    InventoryRevaluationService,
    InventoryPdfService,
    InventoryIntegrationListener,
    InventoryReservationScheduler,
    ReorderingScheduler,
    DeliveryProofService,
    ShipmentsService,
    ShippingLabelService,
    ShipmentTrackingScheduler,
    ScanService,
    StockToolsService,
    StockLabelsService,
    StockAllocationLedgerService,
    StockAllocationService,
    MailService,
  ],
  // Other modules post stock only through these services (POS: postImmediate, availability)
  exports: [StockOperationsService, KitLinesService, StockLedgerRepository, WarehousesService, InventoryValuationService, LotsService, LotFefoService, StockHoldService, StockAllocationLedgerService, ReorderingRulesService, ScrapService, OperationTypesService, PutawayRulesService, QualityGateService],
})
export class InventoryModule {}
