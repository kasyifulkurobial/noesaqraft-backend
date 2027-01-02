import type { PartnerWarningDto } from './contacts.js';

export type ReceptionSteps = 'one_step' | 'two_steps' | 'three_steps';
export type DeliverySteps = 'ship_only' | 'pick_ship' | 'pick_pack_ship';

// Quantities are serialized as decimal strings to preserve precision.
export type StockLocationType = 'INTERNAL' | 'TRANSIT' | 'SUPPLIER' | 'CUSTOMER' | 'INVENTORY_ADJUSTMENT' | 'PRODUCTION';
/** PRODUCTION is posted only by the Manufacturing module, DROPSHIP comes from a purchase order; neither can be created from the stock screens */
export type StockOperationType = 'RECEIPT' | 'DELIVERY' | 'INTERNAL_TRANSFER' | 'ADJUSTMENT' | 'PRODUCTION' | 'DROPSHIP';
export type StockOperationStatus = 'DRAFT' | 'READY' | 'DONE' | 'CANCELLED';
export type StockAdjustmentReason = 'INITIAL_STOCK' | 'COUNT_CORRECTION' | 'DAMAGED' | 'LOSS' | 'OTHER';
/** `package` lists what sits in packages, `owner` the goods that belong to somebody else; the others count the company's own stock */
/** `detail`: one row per product, lot, package and owner at each location (Odoo's quants) */
export type StockReportGroupBy = 'product' | 'warehouse' | 'location' | 'package' | 'owner' | 'detail';

/** Location types whose balances count as stock owned by the company. */
export const OWNED_STOCK_LOCATION_TYPES: readonly StockLocationType[] = ['INTERNAL', 'TRANSIT'];

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface WarehouseDto {
  id: string;
  name: string;
  code: string;
  address: string | null;
  /** Where a courier picks up; null follows the company */
  postalCode: string | null;
  phone: string | null;
  isActive: boolean;
  stockLocationId: string | null;
  stockLocationCode: string | null;
  receptionSteps: ReceptionSteps;
  deliverySteps: DeliverySteps;
  inputLocationId: string | null;
  inputLocationCode?: string | null;
  qualityLocationId: string | null;
  qualityLocationCode?: string | null;
  packingLocationId: string | null;
  packingLocationCode?: string | null;
  outputLocationId: string | null;
  outputLocationCode?: string | null;
  /** Warehouses this one can be restocked from */
  resupplyFrom: Array<{ id: string; code: string; name: string }>;
  locationCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateWarehousePayload {
  name: string;
  code: string;
  address?: string | null;
  postalCode?: string | null;
  phone?: string | null;
  receptionSteps?: ReceptionSteps;
  deliverySteps?: DeliverySteps;
  resupplyFromIds?: string[];
}

export interface UpdateWarehousePayload {
  name?: string;
  address?: string | null;
  postalCode?: string | null;
  phone?: string | null;
  isActive?: boolean;
  receptionSteps?: ReceptionSteps;
  deliverySteps?: DeliverySteps;
  resupplyFromIds?: string[];
}

/** Which lots leave first: earliest expiry, oldest, or newest */
export type RemovalStrategy = 'FEFO' | 'FIFO' | 'LIFO';

export interface StockLocationDto {
  id: string;
  warehouseId: string | null;
  warehouseCode: string | null;
  parentId: string | null;
  parentCode: string | null;
  /** Odoo storage category: what the location may hold */
  storageCategoryId?: string | null;
  name: string;
  code: string;
  type: StockLocationType;
  barcode?: string | null;
  /** Null: follows the parent location, then FEFO */
  removalStrategy?: RemovalStrategy | null;
  /** Cyclic count in days; 0 = only the annual count of 31 December */
  countEveryDays?: number;
  lastCountDate?: string | null;
  nextCountDate?: string | null;
  countDue?: boolean;
  isSystem: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateStockLocationPayload {
  name: string;
  /** Short segment; the stored code is prefixed with the parent or warehouse code. */
  code: string;
  type: StockLocationType;
  warehouseId?: string | null;
  parentId?: string | null;
  storageCategoryId?: string | null;
  barcode?: string | null;
  removalStrategy?: RemovalStrategy | null;
  countEveryDays?: number;
}

export interface UpdateStockLocationPayload {
  name?: string;
  parentId?: string | null;
  storageCategoryId?: string | null;
  barcode?: string | null;
  removalStrategy?: RemovalStrategy | null;
  countEveryDays?: number;
  isActive?: boolean;
}

export interface StockOperationLineDto {
  id: string;
  sequence: number;
  productId: string;
  productName: string;
  productSku: string | null;
  /** The line is a component of this kit, sold on the order; null otherwise */
  kitName: string | null;
  uomId: string;
  uomSymbol: string;
  plannedQuantity: string;
  doneQuantity: string;
  countedQuantity: string | null;
  /** A count: what the books expect at the location now; null on a blind count, or when this is not an open count */
  expectedQuantity: string | null;
  /** Reserved quantity expressed in the line UoM (0 when not reserved). */
  reservedQuantity: string;
  /**
   * Posted base quantity once validated (null before). Signed for adjustments:
   * positive adds stock to the counted location, negative removes it.
   */
  postedBaseQuantity: string | null;
  baseUomSymbol: string;
  purchaseOrderLineId: string | null;
  salesOrderLineId: string | null;
  returnOfLineId?: string | null;
  /** Quantity already returned by non-cancelled return operations (in the line UoM) */
  returnedQuantity?: string;
  /** Product tracking metadata so the detail view knows whether lot/serial & expiry inputs apply */
  trackingMethod?: 'NONE' | 'LOT' | 'SERIAL';
  useExpirationDate?: boolean;
  /** Instruction of the product for this kind of transfer */
  productNote?: string | null;
  lotId?: string | null;
  lotNumberSnapshot?: string | null;
  /** Expiry typed for a lot that is received here for the first time */
  expirationDate: string | null;
  /** The (sub-)location the line takes its stock from (null = the source of the operation) */
  sourceLocationId: string | null;
  sourceLocationCode: string | null;
  destinationLocationCode: string | null;
  unitCost?: string | null;
  totalValue?: string | null;
  /** The location a putaway rule stored the goods at (null = the destination of the operation) */
  destinationLocationId?: string | null;
  /** Taken out of this package: chosen on the line, else found by the reservation */
  packageId?: string | null;
  packageNumber?: string | null;
  /** Put into this package */
  resultPackageId?: string | null;
  resultPackageNumber?: string | null;
  /** The package that the package of this line is in */
  containerId?: string | null;
  containerNumber?: string | null;
}

export interface StockOperationListItemDto {
  id: string;
  documentNumber: string;
  type: StockOperationType;
  status: StockOperationStatus;
  sourceLocationId: string;
  sourceLocationCode: string;
  destinationLocationId: string;
  destinationLocationCode: string;
  partnerId?: string | null;
  partnerName: string | null;
  /** Whose goods these are (consignment); null = the company's own */
  ownerId?: string | null;
  ownerName?: string | null;
  originDocumentNumber: string | null;
  origin?: string | null;
  returnOfId?: string | null;
  scheduledDate: string;
  validatedAt: string | null;
  lineCount: number;
  /** A draft that asked for stock and could not reserve all of it: it reserves again when stock arrives */
  isWaiting: boolean;
  isUrgent: boolean;
  deadline: string | null;
  responsibleName: string | null;
  batchId: string | null;
  batchNumber: string | null;
  createdAt: string;
}

/** DIRECT ships what is available, ONE ships everything at once */
export type ShippingPolicy = 'DIRECT' | 'ONE';

/** Header details that stay editable while the operation is being worked on */
export interface StockOperationInfoPayload {
  isUrgent?: boolean;
  deadline?: string | null;
  responsibleId?: string | null;
  /** Null follows the operation type */
  shippingPolicy?: ShippingPolicy | null;
  carrierId?: string | null;
  trackingReference?: string | null;
  shippingWeight?: number | null;
  origin?: string | null;
  notes?: string | null;
}

export interface LinkedOperationRef {
  id: string;
  documentNumber: string;
  status: StockOperationStatus;
  type: StockOperationType;
}

export interface ShipmentStatusInfo {
  label: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  /** More news can come: it is still asked for */
  open?: boolean;
  cancellable?: boolean;
  /** The parcel is not on its way any more: another courier can be booked */
  over?: boolean;
}

export const SHIPMENT_STATUS: Record<string, ShipmentStatusInfo> = {
  BOOKING: { label: 'Waiting for the courier', tone: 'warning' },
  CONFIRMED: { label: 'Booked', tone: 'info', open: true, cancellable: true },
  SCHEDULED: { label: 'Pickup scheduled', tone: 'info', open: true, cancellable: true },
  ALLOCATED: { label: 'Courier assigned', tone: 'info', open: true, cancellable: true },
  PICKING_UP: { label: 'Courier on the way', tone: 'info', open: true, cancellable: true },
  PICKED: { label: 'Picked up', tone: 'info', open: true },
  IN_TRANSIT: { label: 'In transit', tone: 'info', open: true },
  DROPPING_OFF: { label: 'Out for delivery', tone: 'info', open: true },
  ON_HOLD: { label: 'On hold', tone: 'warning', open: true },
  DELIVERED: { label: 'Delivered', tone: 'success' },
  RETURN_IN_TRANSIT: { label: 'Coming back', tone: 'warning', open: true },
  RETURNED: { label: 'Returned to sender', tone: 'error', over: true },
  REJECTED: { label: 'Rejected', tone: 'error', over: true },
  DISPOSED: { label: 'Disposed', tone: 'error', over: true },
  COURIER_NOT_FOUND: { label: 'No courier found', tone: 'error', over: true },
  CANCELLED: { label: 'Cancelled', tone: 'error', over: true },
};
/** A status a provider made up since is shown as it is and followed further */
export const shipmentStatus = (status: string): ShipmentStatusInfo =>
  SHIPMENT_STATUS[status] ?? { label: status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' '), tone: 'info', open: true };

export type ShipmentCancelReason = 'change_courier' | 'pickup_delay' | 'change_address' | 'others';

export interface ShipmentDto {
  id: string;
  carrierId: string | null;
  carrierName: string | null;
  /** "jne/reg" */
  service: string;
  serviceName: string;
  status: string;
  waybill: string | null;
  trackingLink: string | null;
  driverName: string | null;
  driverPhone: string | null;
  /** Kg */
  weight: string;
  /** What the courier charges, insurance included */
  price: string | null;
  isTest: boolean;
  history: Array<{ status: string; note: string | null; at: string | null }>;
  /** Why it is not known whether the courier took the booking */
  problem: string | null;
  checkedAt: string;
}

export interface StockOperationDetailDto extends StockOperationListItemDto {
  warehouseId: string | null;
  operationTypeId?: string | null;
  operationTypeName: string | null;
  backorderPolicy?: BackorderPolicy;
  responsibleId: string | null;
  /** The policy set on the operation itself; null follows its type */
  shippingPolicy: ShippingPolicy | null;
  effectiveShippingPolicy: ShippingPolicy;
  carrierId: string | null;
  carrierName: string | null;
  trackingReference: string | null;
  /** The service chosen at the courier, such as "JNE Reguler" */
  courierServiceName: string | null;
  /** The carrier's tracking page for this reference */
  trackingUrl: string | null;
  /** The last time the goods were handed to a courier, also when it was cancelled */
  shipment: ShipmentDto | null;
  /** A courier can be booked for it now */
  canBookCourier: boolean;
  /** Weight of the products, from their weight per unit */
  weight: string;
  shippingWeight: string | null;
  /** Open the slip after validation */
  autoPrintSlip: boolean;
  /** What else is printed by itself */
  autoPrints: AutoPrint[];
  /** Open the allocation page after validation when other documents need the goods */
  autoAllocation: boolean;
  /** Messages set on the partner (or its company) for whoever handles a transfer */
  warnings: PartnerWarningDto[];
  /** Who signed for the goods; the picture is at /operations/:id/signature */
  signature: { signerName: string; signedAt: string } | null;
  partnerId: string | null;
  purchaseOrderId: string | null;
  purchaseOrderNumber?: string | null;
  salesOrderId: string | null;
  salesOrderNumber?: string | null;
  /** Dropship: the customer the vendor ships to (the partner is the vendor) */
  dropshipContactId?: string | null;
  dropshipContactName?: string | null;
  backorderOf: LinkedOperationRef | null;
  backorders: LinkedOperationRef[];
  returnOf?: LinkedOperationRef | null;
  returns?: LinkedOperationRef[];
  /** The route that made this document, when it is not the standard one of the warehouse */
  routeName?: string | null;
  /** What was bought or made for the sale this operation serves */
  supplies?: OperationSupplyDto[];
  chainedPredecessorId?: string | null;
  chainedPredecessor?: LinkedOperationRef | null;
  chainedSuccessors?: LinkedOperationRef[];
  stepNumber?: number;
  totalSteps?: number;
  adjustmentReason: StockAdjustmentReason | null;
  /** A count: false hides what the books expect from the person counting */
  showExpected: boolean;
  notes: string | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  version: number;
  createdByName: string | null;
  validatedByName: string | null;
  isReserved: boolean;
  journalEntryId?: string | null;
  journalEntryNumber?: string | null;
  totalValuation?: string | null;
  lines: StockOperationLineDto[];
}

export interface StockOperationLinePayload {
  productId: string;
  uomId: string;
  plannedQuantity: number;
  doneQuantity?: number;
  /** null: on the list, not counted yet */
  countedQuantity?: number | null;
  lotId?: string | null;
  lotNumber?: string | null;
  expirationDate?: string | null;
  packageId?: string | null;
  resultPackageId?: string | null;
}

export interface CreateStockOperationPayload extends StockOperationInfoPayload {
  type: StockOperationType;
  warehouseId?: string | null;
  operationTypeId?: string | null;
  sourceLocationId?: string;
  destinationLocationId?: string;
  partnerId?: string | null;
  ownerId?: string | null;
  scheduledDate?: string;
  adjustmentReason?: StockAdjustmentReason;
  lines: StockOperationLinePayload[];
}

export interface UpdateStockOperationPayload extends StockOperationInfoPayload {
  version: number;
  sourceLocationId?: string;
  destinationLocationId?: string;
  partnerId?: string | null;
  ownerId?: string | null;
  scheduledDate?: string;
  adjustmentReason?: StockAdjustmentReason;
  lines?: StockOperationLinePayload[];
}

export interface ValidateStockOperationPayload {
  version: number;
  /** Done quantities to post, keyed by line id. Omitted lines keep their stored done quantity. */
  lines?: Array<{
    lineId: string;
    doneQuantity: number;
    lotId?: string | null;
    lotNumber?: string | null;
    expirationDate?: string | null;
  }>;
  createBackorder?: boolean;
  /** Confirms delivering expired lots or lots past their removal date */
  confirmExpired?: boolean;
}

export interface StockOperationVersionPayload {
  version: number;
}

export interface CancelStockOperationPayload {
  version: number;
  reason: string;
}

export interface SignOperationPayload {
  signerName: string;
  /** The drawing as a PNG data URI */
  image: string;
}

export interface ValidateStockOperationResult {
  operation: StockOperationDetailDto;
  backorder: LinkedOperationRef | null;
}

// Batch and wave transfers
export type StockBatchStatus = 'DRAFT' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';

export interface StockBatchListItemDto {
  id: string;
  documentNumber: string;
  /** A wave holds single lines that were picked out of their transfers */
  isWave: boolean;
  status: StockBatchStatus;
  type: StockOperationType;
  warehouseId: string | null;
  warehouseCode: string | null;
  responsibleId: string | null;
  responsibleName: string | null;
  scheduledDate: string | null;
  transferCount: number;
  doneCount: number;
  readyCount: number;
  createdAt: string;
}

export interface StockBatchProductDto {
  productId: string;
  productName: string;
  productSku: string | null;
  lotNumber: string | null;
  packageNumber?: string | null;
  sourceLocationCode: string;
  destinationLocationCode: string;
  quantity: string;
  uomSymbol: string;
  /** Transfers that ask for it */
  operations: string[];
}

export interface StockBatchDetailDto extends StockBatchListItemDto {
  notes: string | null;
  operations: StockOperationListItemDto[];
  /** Everything to handle, added up per product, lot and location: the picking list of the batch */
  products: StockBatchProductDto[];
}

export interface SaveStockBatchPayload {
  responsibleId?: string | null;
  scheduledDate?: string | null;
  notes?: string | null;
}

export interface CreateStockBatchPayload extends SaveStockBatchPayload {
  /** Whole transfers (a batch) */
  operationIds?: string[];
  /** Single lines (a wave) */
  lineIds?: string[];
}

export interface ValidateStockBatchResult {
  batch: StockBatchDetailDto;
  results: Array<{ operationId: string; documentNumber: string; ok: boolean; message: string | null; backorderNumber: string | null }>;
}

/** An open transfer line that can go into a wave */
export interface WaveCandidateLineDto {
  lineId: string;
  operationId: string;
  documentNumber: string;
  partnerName: string | null;
  scheduledDate: string;
  productId: string;
  productName: string;
  productSku: string | null;
  categoryName: string | null;
  lotNumber: string | null;
  sourceLocationCode: string;
  destinationLocationCode: string;
  quantity: string;
  uomSymbol: string;
}

export interface StockMovementDto {
  id: string;
  effectiveAt: string;
  productId: string;
  productName: string;
  productSku: string | null;
  sourceLocationCode: string;
  destinationLocationCode: string;
  direction?: 'IN' | 'OUT' | 'INTERNAL';
  doneByName?: string | null;
  quantity: string;
  uomSymbol: string;
  baseQuantity: string;
  baseUomSymbol: string;
  operationId: string;
  operationNumber: string;
  operationType: StockOperationType;
  lotId?: string | null;
  lotNumberSnapshot?: string | null;
  ownerName?: string | null;
  packageNumber?: string | null;
  resultPackageNumber?: string | null;
  unitCost?: string;
  totalValue?: string;
}

export interface StockBalanceRowDto {
  key: string;
  productId: string | null;
  productName: string | null;
  productSku: string | null;
  baseUomSymbol: string | null;
  warehouseId: string | null;
  warehouseCode: string | null;
  warehouseName: string | null;
  locationId: string | null;
  locationCode: string | null;
  lotId?: string | null;
  lotNumber?: string | null;
  packageId?: string | null;
  packageNumber?: string | null;
  ownerId?: string | null;
  ownerName?: string | null;
  onHand: string;
  reserved: string;
  available: string;
  incoming?: string;
  outgoing?: string;
  forecasted?: string;
  unitCost?: string;
  value?: string;
}

// Barcode scanning

export type ScanMatchKind = 'operation' | 'batch' | 'operation-type' | 'location' | 'product' | 'lot' | 'package';

/** What a scanned code is */
export interface ScanMatchDto {
  kind: ScanMatchKind;
  id: string;
  title: string;
  subtitle: string | null;
  operationType: StockOperationType | null;
  isWave: boolean;
  /** Where it is, or what is there (not for documents and operation types) */
  stock: StockBalanceRowDto[];
}

/** What the scan page shows before anything is scanned */
export interface ScanHomeDto {
  /** Counts assigned to me or to nobody, due today or earlier */
  counts: Array<LinkedOperationRef & { locationCode: string; scheduledDate: string; lineCount: number; countedCount: number; responsibleName: string | null }>;
  /** Transfers somebody started to pick and did not finish */
  started: Array<LinkedOperationRef & { partnerName: string | null; sourceLocationCode: string; destinationLocationCode: string }>;
  operationTypes: Array<{ id: string; name: string; type: StockOperationType; warehouseName: string | null; ready: number }>;
}

/** Start a transfer of an operation type, move goods out of a location, or count a location */
export type StartScanPayload = { operationTypeId: string } | { sourceLocationId: string } | { countLocationId: string };

/** A scanned tracked product waits for its lot or serial number */
export interface ScanAwaitingLot {
  productId: string;
  productName: string;
  trackingMethod: 'LOT' | 'SERIAL';
  /** Base units the scan stands for (a pack of 12 is 12) */
  quantity: string;
}

export interface ScanPayload {
  code: string;
  /** The location the goods are taken from, scanned before */
  sourceLocationId?: string | null;
  awaiting?: { productId: string; quantity: number } | null;
  /** Lines scanned since the last location: a destination that is scanned now is for them */
  recentLineIds?: string[];
}

export interface ScanResultDto {
  /** `count-elsewhere`: a count is open and another location was scanned */
  outcome: 'done' | 'need-lot' | 'source' | 'destination' | 'packed' | 'count-elsewhere';
  message: string;
  lineIds: string[];
  location: { id: string; code: string } | null;
  awaiting: ScanAwaitingLot | null;
  operation: StockOperationDetailDto;
}

export interface SetScannedLinePayload {
  /** In the unit of the line; null on a count = not counted */
  quantity: number | null;
  lotNumber?: string | null;
  expirationDate?: string | null;
}

// Daily stock tools

export interface StockRowRef {
  productId: string;
  locationId: string;
  lotId?: string | null;
  packageId?: string | null;
  ownerId?: string | null;
}

export interface RelocateStockPayload {
  /** Base units; a row without a quantity moves everything that is free */
  rows: Array<StockRowRef & { quantity?: number }>;
  /** Without a location the goods stay where they are (they only change package) */
  destinationLocationId?: string | null;
  /** Put everything into this package, or into a new one */
  packageId?: string | null;
  newPackage?: boolean;
  reason?: string | null;
}

export interface RequestCountPayload {
  /** What to count; a whole location when only `locationIds` is given */
  rows?: StockRowRef[];
  locationIds?: string[];
  date: string;
  responsibleId?: string | null;
  showExpected?: boolean;
}

export type ProductLabelFormat = 'a4-2x7' | 'a4-4x7' | 'a4-4x12' | 'roll';

/** Base unit quantities for a product list */
export interface ProductQuantityDto {
  productId: string;
  onHand: string;
  forecasted: string;
}

export interface ProductStockSummaryDto {
  productId: string;
  isStockable: boolean;
  baseUomSymbol: string;
  onHand: string;
  reserved: string;
  available: string;
  movementCount: number;
}

export interface LinkedOperationsSummaryDto {
  count: number;
  open: number;
  done: number;
  cancelled: number;
  operations: LinkedOperationRef[];
}

/**
 * Scheduled-date buckets used by the operation dashboard graph
 * (Odoo 19 parity: stock.picking calculate_date_category).
 */
export type OperationScheduleBucket = 'before' | 'yesterday' | 'today' | 'day_1' | 'day_2' | 'after';
export const OPERATION_SCHEDULE_BUCKETS: readonly OperationScheduleBucket[] = ['before', 'yesterday', 'today', 'day_1', 'day_2', 'after'];

export interface OperationGraphPointDto {
  bucket: OperationScheduleBucket;
  label: string;
  /** Past buckets are overdue, present is today, future is upcoming. */
  kind: 'past' | 'present' | 'future';
  count: number;
}

export interface OperationTypeCardDto {
  id: string;
  operationTypeId?: string | null;
  warehouseId: string | null;
  warehouseName: string;
  warehouseCode: string;
  type: StockOperationType;
  title: string;
  code: string;
  actionLabel: string;
  toProcessCount: number;
  readyCount: number;
  waitingCount: number;
  lateCount: number;
  backordersCount: number;
  batchesCount: number;
  /** Open operations per scheduled-date bucket, always 6 points in bucket order. */
  graph: OperationGraphPointDto[];
}

export interface InventoryOverviewDto {
  warehouseCount: number;
  stockedProductCount: number;
  pendingReceipts: number;
  pendingDeliveries: number;
  pendingTransfers: number;
  pendingAdjustments: number;
  pendingDropships?: number;
  recentMovements: StockMovementDto[];
  operationCards: OperationTypeCardDto[];
  /** Cards that exist in all; `operationCards` holds the first ones only (see the `limit` query) */
  operationCardsTotal: number;
}

export interface StockValuationRowDto {
  productId: string;
  productName: string;
  productSku: string | null;
  categoryId: string | null;
  categoryName: string | null;
  costingMethod: 'AVCO' | 'FIFO' | 'STANDARD';
  valuationMode: 'AUTOMATED' | 'MANUAL';
  baseUomSymbol: string;
  onHand: string;
  unitCost: string;
  totalValue: string;
}

export interface StockValuationResponseDto {
  items: StockValuationRowDto[];
  totalInventoryValue: string;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface StockValuationLayerDto {
  id: string;
  createdAt: string;
  productId: string;
  productName: string;
  productSku: string | null;
  baseUomSymbol: string;
  operationId: string;
  operationNumber: string;
  operationType: StockOperationType;
  quantity: string;
  remainingQty: string;
  unitCost: string;
  totalValue: string;
  journalEntryId: string | null;
  journalEntryNumber: string | null;
  description: string | null;
}

// Lots and Serial Numbers
export type LotExpirationStatus = 'GOOD' | 'EXPIRING_SOON' | 'EXPIRED' | 'NO_EXPIRY';

export interface LotLocationBreakdownDto {
  locationId: string;
  locationCode: string;
  locationName: string;
  quantity: string;
  uomSymbol: string;
}

export interface LotSerialDto {
  id: string;
  companyId: string;
  productId: string;
  productName: string;
  productSku: string | null;
  baseUomSymbol: string;
  lotNumber: string;
  reference: string | null;
  trackingMethod: 'NONE' | 'LOT' | 'SERIAL';
  useExpirationDate: boolean;
  expirationDate: string | null;
  useDate: string | null;
  removalDate: string | null;
  alertDate: string | null;
  notes: string | null;
  onHandQuantity: string;
  expirationStatus: LotExpirationStatus;
  locations?: LotLocationBreakdownDto[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateLotSerialPayload {
  productId: string;
  lotNumber: string;
  reference?: string | null;
  expirationDate?: string | null;
  useDate?: string | null;
  removalDate?: string | null;
  alertDate?: string | null;
  notes?: string | null;
}

export interface UpdateLotSerialPayload {
  lotNumber?: string;
  reference?: string | null;
  expirationDate?: string | null;
  useDate?: string | null;
  removalDate?: string | null;
  alertDate?: string | null;
  notes?: string | null;
}

export interface LotTraceabilityRowDto {
  movementId: string;
  effectiveAt: string;
  operationId: string;
  operationNumber: string;
  operationType: StockOperationType;
  sourceLocationCode: string;
  destinationLocationCode: string;
  quantity: string;
  uomSymbol: string;
  originDocumentNumber: string | null;
  partnerName: string | null;
  /** IN = received from a supplier, OUT = delivered to a customer, INTERNAL = moved inside the company */
  direction?: 'IN' | 'OUT' | 'INTERNAL';
}

/** One end of the chain of a lot: where it came from, or where it went (Odoo traceability upstream / downstream). */
export interface LotTraceEventDto {
  operationId: string;
  operationNumber: string;
  effectiveAt: string;
  /** Vendor (upstream) or customer (downstream) */
  partnerName: string | null;
  /** Purchase order (upstream) or sales order (downstream) */
  originDocumentNumber: string | null;
  quantity: string;
  uomSymbol: string;
  /** Where it was put away (upstream) or taken from (downstream) */
  locationCode: string;
}

export interface LotTraceabilityReportDto {
  lot: LotSerialDto;
  movements: LotTraceabilityRowDto[];
  upstream?: LotTraceEventDto[];
  downstream?: LotTraceEventDto[];
}

// Reordering Rules & Automated Replenishment
/** AUTOMATIC: the scheduler orders it, MANUAL: it waits on the Replenishment page */
export type ReorderingTrigger = 'AUTOMATIC' | 'MANUAL';

/** What the scheduler did the last time the rule was short of stock */
export interface ReorderingRunDto {
  at: string;
  message: string;
  failed: boolean;
}

export interface ReorderingRuleDto {
  id: string;
  companyId: string;
  productId: string;
  productName: string;
  productSku: string | null;
  baseUomSymbol: string;
  locationId: string;
  locationCode: string;
  locationName: string;
  warehouseId: string | null;
  warehouseCode: string | null;
  warehouseName: string | null;
  vendorId: string | null;
  vendorName: string | null;
  /** Restocked with a transfer from this warehouse instead of a purchase */
  resupplyWarehouseId: string | null;
  resupplyWarehouseCode: string | null;
  minQuantity: string;
  maxQuantity: string;
  multipleQuantity: string;
  leadTimeDays: number;
  currentOnHand: string;
  currentForecasted: string;
  trigger: ReorderingTrigger;
  /** Left out of the replenishment until this day (YYYY-MM-DD); null when it is not snoozed */
  snoozedUntil: string | null;
  lastRun: ReorderingRunDto | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateReorderingRulePayload {
  productId: string;
  locationId: string;
  warehouseId?: string | null;
  vendorId?: string | null;
  resupplyWarehouseId?: string | null;
  minQuantity: number | string;
  maxQuantity: number | string;
  multipleQuantity?: number | string;
  leadTimeDays?: number;
  trigger?: ReorderingTrigger;
}

export interface UpdateReorderingRulePayload {
  trigger?: ReorderingTrigger;
  /** YYYY-MM-DD; null shows it again */
  snoozedUntil?: string | null;
  vendorId?: string | null;
  resupplyWarehouseId?: string | null;
  minQuantity?: number | string;
  maxQuantity?: number | string;
  multipleQuantity?: number | string;
  leadTimeDays?: number;
  isActive?: boolean;
}

export interface ReplenishmentSuggestionDto {
  ruleId: string;
  productId: string;
  productName: string;
  productSku: string | null;
  baseUomSymbol: string;
  locationId: string;
  locationCode: string;
  warehouseId: string | null;
  warehouseCode: string | null;
  vendorId: string | null;
  vendorName: string | null;
  resupplyWarehouseId: string | null;
  resupplyWarehouseCode: string | null;
  /** Free stock at the warehouse it is restocked from */
  resupplyAvailable: string | null;
  minQuantity: string;
  maxQuantity: string;
  multipleQuantity: string;
  leadTimeDays: number;
  onHandQuantity: string;
  reservedQuantity: string;
  incomingQuantity: string;
  forecastedQuantity: string;
  toOrderQuantity: string;
  trigger: ReorderingTrigger;
  snoozedUntil: string | null;
  lastRun: ReorderingRunDto | null;
}

export interface RunReplenishmentItemPayload {
  ruleId: string;
  quantity?: number | string;
  vendorId?: string | null;
}

export interface RunReplenishmentPayload {
  items: RunReplenishmentItemPayload[];
}

export interface GeneratedRfqRef {
  purchaseOrderId: string;
  documentNumber: string;
  vendorName: string;
  itemCount: number;
}

export interface GeneratedTransferRef {
  operationId: string;
  documentNumber: string;
  fromWarehouseCode: string;
  toLocationCode: string;
  itemCount: number;
}

export interface RunReplenishmentResultDto {
  generatedRfqs: GeneratedRfqRef[];
  generatedTransfers: GeneratedTransferRef[];
}

export interface AutomaticReplenishmentResultDto extends RunReplenishmentResultDto {
  /** Products that could not be ordered, and why */
  skipped: Array<{ ruleId: string; productName: string; reason: string }>;
}

export type ScrapStatus = 'DRAFT' | 'VALIDATED' | 'CANCELLED';

export interface ScrapOrderDto {
  id: string;
  companyId: string;
  scrapNumber: string;
  productId: string;
  productName: string;
  productSku: string | null;
  lotId: string | null;
  lotNumber: string | null;
  sourceLocationId: string;
  sourceLocationCode: string;
  sourceLocationName: string;
  scrapLocationId: string;
  scrapLocationCode: string;
  scrapLocationName: string;
  quantity: string;
  uomId: string;
  uomSymbol: string;
  /** Null for a user who may not see costs (inventory.reports.read or inventory.manage) */
  unitCost: string | null;
  totalCost: string | null;
  reason: string | null;
  /** Orders the scrapped quantity again through the reordering rule of the product */
  shouldReplenish: boolean;
  /** Set by the validation that ordered it: an RFQ or a transfer, or why nothing was ordered */
  replenishment?: string | null;
  status: ScrapStatus;
  origin: string | null;
  stockOperationId: string | null;
  stockOperationNumber: string | null;
  stockMovementId: string | null;
  createdById: string | null;
  validatedById: string | null;
  validatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateScrapOrderPayload {
  productId: string;
  lotId?: string | null;
  sourceLocationId?: string | null;
  scrapLocationId?: string | null;
  quantity: number | string;
  uomId?: string | null;
  reason?: string | null;
  origin?: string | null;
  shouldReplenish?: boolean;
  autoValidate?: boolean;
}

export interface ValidateScrapOrderPayload {
  reason?: string | null;
}

export interface QueryScrapOrdersPayload {
  search?: string;
  status?: ScrapStatus;
  productId?: string;
  locationId?: string;
  page?: number;
  limit?: number;
}

export interface CreateReturnLinePayload {
  lineId: string;
  quantity: number;
  lotNumber?: string | null;
}

export interface CreateReturnOperationPayload {
  lines: CreateReturnLinePayload[];
  notes?: string | null;
  /** Dropship only: the customer sends the goods to this warehouse instead of back to the vendor */
  toWarehouseId?: string | null;
}

export type BackorderPolicy = 'ASK' | 'ALWAYS' | 'NEVER';
export type ReservationMethod = 'AT_CONFIRM' | 'MANUAL' | 'BY_DATE';
export type BatchGroupBy = 'PARTNER' | 'COUNTRY' | 'SOURCE' | 'DESTINATION';

export interface OperationTypeConfigDto {
  id: string;
  warehouseId: string | null;
  warehouseName: string | null;
  warehouseCode: string | null;
  type: StockOperationType;
  name: string;
  sequencePrefix: string;
  defaultSourceLocationId: string | null;
  defaultSourceLocationCode: string | null;
  defaultSourceLocationName: string | null;
  defaultDestinationLocationId: string | null;
  defaultDestinationLocationCode: string | null;
  defaultDestinationLocationName: string | null;
  returnOperationTypeId?: string | null;
  returnOperationTypeName?: string | null;
  createBackorder: BackorderPolicy;
  reservationMethod: ReservationMethod;
  reservationDaysBefore: number;
  useCreateLots: boolean;
  useExistingLots: boolean;
  showOnDashboard: boolean;
  shippingPolicy: ShippingPolicy;
  autoPrintSlip: boolean;
  autoPrints: AutoPrint[];
  productLabelFormat: ProductLabelFormat;
  lotLabelFormat: ProductLabelFormat;
  autoAllocation: boolean;
  /** Ready transfers are grouped into batches by themselves */
  autoBatch: boolean;
  batchGroupBy: BatchGroupBy[];
  /** 0 = no limit */
  batchMaxTransfers: number;
  batchMaxLines: number;
  isActive: boolean;
  sequence: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateOperationTypeConfigPayload {
  warehouseId?: string | null;
  type: StockOperationType;
  name: string;
  sequencePrefix: string;
  defaultSourceLocationId?: string | null;
  defaultDestinationLocationId?: string | null;
  returnOperationTypeId?: string | null;
  createBackorder?: BackorderPolicy;
  reservationMethod?: ReservationMethod;
  reservationDaysBefore?: number;
  useCreateLots?: boolean;
  useExistingLots?: boolean;
  showOnDashboard?: boolean;
  shippingPolicy?: ShippingPolicy;
  autoPrintSlip?: boolean;
  autoPrints?: AutoPrint[];
  productLabelFormat?: ProductLabelFormat;
  lotLabelFormat?: ProductLabelFormat;
  autoAllocation?: boolean;
  autoBatch?: boolean;
  batchGroupBy?: BatchGroupBy[];
  batchMaxTransfers?: number;
  batchMaxLines?: number;
  isActive?: boolean;
  sequence?: number;
}

export interface UpdateOperationTypeConfigPayload {
  name?: string;
  sequencePrefix?: string;
  defaultSourceLocationId?: string | null;
  defaultDestinationLocationId?: string | null;
  returnOperationTypeId?: string | null;
  createBackorder?: BackorderPolicy;
  reservationMethod?: ReservationMethod;
  reservationDaysBefore?: number;
  useCreateLots?: boolean;
  useExistingLots?: boolean;
  showOnDashboard?: boolean;
  shippingPolicy?: ShippingPolicy;
  autoPrintSlip?: boolean;
  autoPrints?: AutoPrint[];
  productLabelFormat?: ProductLabelFormat;
  lotLabelFormat?: ProductLabelFormat;
  autoAllocation?: boolean;
  autoBatch?: boolean;
  batchGroupBy?: BatchGroupBy[];
  batchMaxTransfers?: number;
  batchMaxLines?: number;
  isActive?: boolean;
  sequence?: number;
}

// Stock Moves Analysis & Reporting (Odoo 19 stock parity)
export interface QueryMovesAnalysisParams {
  startDate?: string;
  endDate?: string;
  warehouseId?: string;
  categoryId?: string;
  groupBy?: 'month' | 'category' | 'warehouse' | 'product';
}

export interface InventoryAnalysisKpis {
  totalMovements: number;
  totalInQty: number;
  totalOutQty: number;
  netChangeQty: number;
  turnoverRate: number;
}

export interface InventoryTrajectoryPoint {
  period: string; // e.g. "2026-06"
  inQty: number;
  outQty: number;
  netQty: number;
}

export interface InventoryCategoryBreakdown {
  categoryId: string;
  categoryName: string;
  totalMovements: number;
  inQty: number;
  outQty: number;
  totalQty: number;
  percentage: number;
}

export interface InventoryProductBreakdown {
  productId: string;
  productName: string;
  sku: string | null;
  inQty: number;
  outQty: number;
  netQty: number;
}

export interface InventoryWarehouseBreakdown {
  warehouseId: string;
  warehouseName: string;
  warehouseCode: string;
  totalMovements: number;
  inQty: number;
  outQty: number;
}

export interface StockMovesAnalysisDto {
  kpis: InventoryAnalysisKpis;
  monthlyTrajectory: InventoryTrajectoryPoint[];
  categoryBreakdown: InventoryCategoryBreakdown[];
  productBreakdown: InventoryProductBreakdown[];
  warehouseBreakdown: InventoryWarehouseBreakdown[];
}

/** Odoo putaway rule: goods arriving at `locationIn` (or below it) are stored at `locationOut` */
/** LAST_USED: where the product was stored last; CLOSEST: the first place of a storage category that has room */
export type PutawaySublocation = 'NO' | 'LAST_USED' | 'CLOSEST';

export interface PutawayRuleDto {
  id: string;
  locationInId: string;
  locationInCode: string;
  locationOutId: string;
  locationOutCode: string;
  productId: string | null;
  productName: string | null;
  productSku: string | null;
  categoryId: string | null;
  categoryName: string | null;
  /** Only goods in a package of one of these types; empty = any goods */
  packageTypes: Array<{ id: string; name: string }>;
  sublocation: PutawaySublocation;
  storageCategoryId: string | null;
  storageCategoryName: string | null;
  sequence: number;
  isActive: boolean;
}

/** A revaluation of the stock on hand (standard price or costing method changed) */
export interface StockRevaluationDto {
  id: string;
  createdAt: string;
  productId: string;
  productName: string;
  productSku: string | null;
  trigger: 'STANDARD_PRICE' | 'COSTING_METHOD' | 'MANUAL';
  quantity: string;
  bookValue: string;
  newValue: string;
  difference: string;
  reason: string;
  journalEntryId: string | null;
  journalEntryNumber: string | null;
}

export type StorageAllowNewProduct = 'EMPTY' | 'SAME' | 'MIXED';

/** Odoo storage category: capacity per product and whether products may be mixed at a location */
export interface StorageCategoryDto {
  id: string;
  name: string;
  allowNewProduct: StorageAllowNewProduct;
  /** Kilograms, all products together; null = no limit */
  maxWeight?: string | null;
  isActive: boolean;
  /** Capacity in the base unit of each product */
  capacities: Array<{ productId: string; productName: string; productSku: string | null; baseUomSymbol: string; quantity: string }>;
  /** How many packages of a type fit */
  packageCapacities: Array<{ packageTypeId: string; packageTypeName: string; quantity: string }>;
  locationCount: number;
}

/** Odoo stock.package.type. Sizes in millimetres, weights in kilograms */
export interface PackageTypeDto {
  id: string;
  name: string;
  sequence: number;
  barcode: string | null;
  length: string;
  width: string;
  height: string;
  baseWeight: string;
  /** 0 = no limit */
  maxWeight: string;
  isActive: boolean;
  packageCount: number;
  version: number;
}

export interface SavePackageTypePayload {
  name?: string;
  sequence?: number;
  barcode?: string | null;
  length?: number;
  width?: number;
  height?: number;
  baseWeight?: number;
  maxWeight?: number;
  isActive?: boolean;
  version?: number;
}

export interface StockPackageListItemDto {
  id: string;
  number: string;
  packageTypeId: string | null;
  packageTypeName: string | null;
  packDate: string;
  /** Where the package is now; null = empty */
  locationId: string | null;
  locationCode: string | null;
  /** INTERNAL and TRANSIT are ours, CUSTOMER and SUPPLIER have left */
  locationType: StockLocationType | null;
  ownerName: string | null;
  /** e.g. "Meja Kayu × 4, Kursi × 2" */
  contentSummary: string;
  productCount: number;
  /** The package (pallet, crate) this one is in */
  containerId: string | null;
  containerNumber: string | null;
  /** Packages directly inside this one */
  packageCount: number;
}

export interface StockPackageContentDto {
  productId: string;
  productName: string;
  productSku: string | null;
  lotId: string | null;
  lotNumber: string | null;
  ownerId: string | null;
  quantity: string;
  reserved: string;
  baseUomId: string;
  baseUomSymbol: string;
}

export interface StockPackageDetailDto extends StockPackageListItemDto {
  notes: string | null;
  /** Typed by hand; null = follows the contents */
  shippingWeight: string | null;
  /** The empty package plus what is inside, in kilograms */
  computedWeight: string;
  maxWeight: string;
  version: number;
  /** What is in this package itself; what is in the packages inside it is listed there */
  contents: StockPackageContentDto[];
  packages: StockPackageListItemDto[];
  /** Documents that moved it, the newest first */
  transfers: Array<LinkedOperationRef & { date: string; sourceLocationCode: string; destinationLocationCode: string }>;
}

export interface UpdateStockPackagePayload {
  version: number;
  packageTypeId?: string | null;
  shippingWeight?: number | null;
  packDate?: string;
  notes?: string | null;
}

/** The document that took the goods out; null when only packages came out of it */
export interface UnpackResultDto {
  operation: LinkedOperationRef | null;
}

/** Puts packages into another package, or takes them out of the one they are in */
export interface ContainPackagesPayload {
  packageIds: string[];
  to: 'new' | 'existing' | 'none';
  /** With `existing` */
  containerId?: string | null;
  /** With `new` */
  packageTypeId?: string | null;
  shippingWeight?: number | null;
}

/** "Put in pack": the chosen quantities of a transfer go into a new package, or into an existing one */
export interface PackOperationPayload {
  version: number;
  lines: Array<{ lineId: string; quantity: number }>;
  packageId?: string | null;
  packageTypeId?: string | null;
  shippingWeight?: number | null;
}

export interface UnpackOperationLinesPayload {
  version: number;
  lineIds: string[];
}

export type StockRuleAction = 'PULL' | 'PUSH' | 'PULL_PUSH' | 'BUY' | 'MANUFACTURE';
/** STOCK: take what is there. ORDER: another rule brings it first. STOCK_ELSE_ORDER: only what is missing is brought */
export type StockRuleSupply = 'STOCK' | 'ORDER' | 'STOCK_ELSE_ORDER';

/** One rule of a route. Built-in routes have computed rules, without an id. */
export interface StockRuleDto {
  id: string | null;
  sequence: number;
  action: StockRuleAction;
  sourceLocationId: string | null;
  sourceLocationCode: string | null;
  destinationLocationId: string;
  destinationLocationCode: string;
  operationTypeId: string | null;
  operationTypeName: string | null;
  supply: StockRuleSupply;
  leadDays: number;
  /** Push: the goods go straight to the destination, without a transfer of their own */
  isAutomatic: boolean;
  warehouseId: string | null;
  warehouseCode: string | null;
}

export interface StockRouteListItemDto {
  id: string;
  name: string;
  sequence: number;
  isActive: boolean;
  /** Built in: MTO, BUY, MANUFACTURE, CROSS_DOCK or RESUPPLY; null = made by a user */
  kind: 'MTO' | 'BUY' | 'MANUFACTURE' | 'CROSS_DOCK' | 'RESUPPLY' | null;
  forProduct: boolean;
  forCategory: boolean;
  forWarehouse: boolean;
  forSale: boolean;
  productCount: number;
  categoryCount: number;
  warehouseCount: number;
  rules: StockRuleDto[];
}

export interface StockRouteDetailDto extends StockRouteListItemDto {
  /** The first 200 */
  products: Array<{ id: string; name: string; sku: string | null }>;
  categories: Array<{ id: string; name: string }>;
  warehouses: Array<{ id: string; code: string; name: string }>;
}

export interface StockRouteOptionDto {
  id: string;
  name: string;
  kind: StockRouteListItemDto['kind'];
}

/** How a product reaches the customer from one warehouse */
export interface ProductFlowDto {
  warehouseId: string;
  warehouseCode: string;
  stops: Array<{ kind: 'vendor' | 'production' | 'location' | 'customer'; label: string }>;
  /** What is ordered for each sale; null = taken from stock */
  action: 'BUY' | 'MANUFACTURE' | 'DROPSHIP' | null;
  /** The whole quantity is ordered; false = only what stock cannot cover */
  waits: boolean;
  /** Why a sale of this product could not be confirmed */
  problem: string | null;
}

export interface ProductRoutesDto {
  routes: StockRouteOptionDto[];
  /** Followed because of its category */
  inherited: Array<StockRouteOptionDto & { categoryName: string }>;
  options: StockRouteOptionDto[];
  flows: ProductFlowDto[];
}

/** What an open delivery or transfer waits for, per product */
export interface OperationSupplyDto {
  productId: string;
  productName: string;
  /** ALLOCATE: incoming goods were set aside for it on the allocation page */
  action: 'BUY' | 'MANUFACTURE' | 'ALLOCATE';
  /** In the base unit */
  ordered: string;
  arrived: string;
  uomSymbol: string;
  /** False: any stock will do */
  waits: boolean;
  documents: Array<{ kind: 'PURCHASE' | 'PRODUCTION' | 'TRANSFER'; id: string; number: string; status: string; partnerName: string | null; expectedAt: string | null }>;
}

// ------------------------------------------------------------ Allocation (Odoo reception report)

export type AllocationKind = 'TRANSFER' | 'PRODUCTION';

/** The document whose goods are allocated: one transfer, every transfer of a batch, or a manufacturing order */
export type AllocationSource = { operationId: string } | { batchId: string } | { productionId: string };

/** What comes in of one product, in its base unit */
export interface AllocationSupplyDto {
  productId: string;
  productName: string;
  productSku: string | null;
  uomSymbol: string;
  quantity: string;
  /** Bought or made for a sale already */
  ordered: string;
  allocated: string;
  free: string;
  /** False: still on its way */
  arrived: boolean;
}

export interface AllocationNeedDto {
  productId: string;
  productName: string;
  uomSymbol: string;
  needed: string;
  /** Held for it now, from any stock */
  reserved: string;
  /** Set aside for it from these goods */
  allocated: string;
  /** What these goods can still give it, before looking at what is left of them */
  wanted: string;
}

export interface AllocationDemandDto {
  kind: AllocationKind;
  id: string;
  number: string;
  type: StockOperationType;
  isDone: boolean;
  isUrgent: boolean;
  partnerName: string | null;
  /** The order behind it, or what a manufacturing order makes */
  reference: string | null;
  scheduledDate: string;
  locationCode: string;
  products: AllocationNeedDto[];
}

export interface AllocationReportDto {
  /** The document the page was opened for */
  number: string;
  partnerName: string | null;
  /** Where the goods are allocated from: the document itself, or the next step they went on with */
  documents: Array<{ kind: AllocationKind; id: string; number: string; isDone: boolean }>;
  supplies: AllocationSupplyDto[];
  demands: AllocationDemandDto[];
}

export interface AllocationLinePayload {
  demandId: string;
  productId: string;
  quantity: number;
}

export type AllocatePayload = AllocationSource & { lines: AllocationLinePayload[] };
/** Without a product: everything these goods were set aside for that document */
export type DeallocatePayload = AllocationSource & { demandId: string; productId?: string };

// ------------------------------------------------------------ Prints

export type OperationPrint = 'SLIP' | 'RETURN_SLIP' | 'PRODUCT_LABELS' | 'LOT_LABELS' | 'PACKAGE_LABELS' | 'ALLOCATION' | 'ALLOCATION_LABELS';
/** PACK_LABEL: the sticker of a package, right after Put in pack */
export type AutoPrint = Exclude<OperationPrint, 'SLIP'> | 'PACK_LABEL';

/** What an operation type can print by itself */
export const AUTO_PRINTS: ReadonlyArray<{ value: AutoPrint; title: string; types: readonly StockOperationType[] }> = [
  { value: 'RETURN_SLIP', title: 'Return slip', types: ['DELIVERY', 'DROPSHIP'] },
  { value: 'PRODUCT_LABELS', title: 'Product labels', types: ['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER'] },
  { value: 'LOT_LABELS', title: 'Lot and serial labels', types: ['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER'] },
  { value: 'PACKAGE_LABELS', title: 'Labels of the packages, with their contents', types: ['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER'] },
  { value: 'ALLOCATION', title: 'Allocation list', types: ['RECEIPT', 'INTERNAL_TRANSFER'] },
  { value: 'ALLOCATION_LABELS', title: 'Allocation labels', types: ['RECEIPT', 'INTERNAL_TRANSFER'] },
  { value: 'PACK_LABEL', title: 'Package label right after Put in pack', types: ['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER'] },
];

/** A document that can be printed for a transfer, and whether its operation type prints it by itself */
export interface OperationPrintDto {
  print: OperationPrint;
  automatic: boolean;
  /** The label sheet of the operation type */
  format?: ProductLabelFormat;
}

/** The day every stock location is counted once a year; month null = no annual count */
export interface AnnualCountDto {
  month: number | null;
  day: number;
}

// ------------------------------------------------------------ Quality

export type QualityControlPer = 'OPERATION' | 'PRODUCT' | 'QUANTITY';
export type QualityFrequency = 'ALL' | 'RANDOM' | 'PERIODICAL' | 'ON_DEMAND';
export type QualityPeriodUnit = 'DAY' | 'WEEK' | 'MONTH';
export type QualityTestType = 'INSTRUCTIONS' | 'PICTURE' | 'PASS_FAIL' | 'MEASURE';
export type QualityCheckStatus = 'TODO' | 'PASSED' | 'FAILED';
/** 0 normal, 1 low, 2 high, 3 very high */
export type QualityAlertPriority = 0 | 1 | 2 | 3;

export interface QualityTeamDto {
  id: string;
  name: string;
  checksToDo: number;
  openAlerts: number;
}

export interface QualityStageDto {
  id: string;
  name: string;
  isFolded: boolean;
  /** An alert that enters this stage is closed */
  isDone: boolean;
  /** Empty = the stage is for every team */
  teamIds: string[];
}

export interface QualityTermDto {
  id: string;
  name: string;
}

/** The lists quality works with; the order is the order of the array */
export interface QualitySetupDto {
  teams: QualityTeamDto[];
  stages: QualityStageDto[];
  reasons: QualityTermDto[];
  tags: QualityTermDto[];
}

export type QualitySetupKind = 'teams' | 'stages' | 'reasons' | 'tags';

/** The whole list: an item without an id is new, one that is left out is deleted */
export interface SaveQualitySetupPayload {
  items: Array<{ id?: string; name: string; isFolded?: boolean; isDone?: boolean; teamIds?: string[] }>;
}

/** What is asked of whoever does a check */
export interface QualityTestDto {
  title: string;
  controlPer: QualityControlPer;
  testType: QualityTestType;
  instructions: string | null;
  failureMessage: string | null;
  norm: string | null;
  toleranceMin: string | null;
  toleranceMax: string | null;
  normUnit: string;
  lotTestPercent: string;
  teamId: string;
  teamName: string;
  responsibleId: string | null;
  responsibleName: string | null;
  failureLocations: Array<{ id: string; code: string }>;
}

export interface QualityPointDto extends QualityTestDto {
  id: string;
  number: string;
  sequence: number;
  isActive: boolean;
  operationTypes: Array<{ id: string; name: string }>;
  forProduction: boolean;
  products: Array<{ id: string; name: string; sku: string | null }>;
  categories: Array<{ id: string; name: string }>;
  frequency: QualityFrequency;
  randomPercent: string;
  everyValue: number;
  everyUnit: QualityPeriodUnit;
  notes: string | null;
  checksToDo: number;
  passed: number;
  failed: number;
}

export interface QualityPointDetailDto extends QualityPointDto {
  /** Of the measures of the finished checks */
  average: number | null;
  deviation: number | null;
  /** The last 60, oldest first */
  measures: Array<{ checkId: string; number: string; value: number; status: QualityCheckStatus; checkedAt: string }>;
}

export interface QualityPointPayload {
  title: string;
  sequence?: number;
  isActive?: boolean;
  teamId: string;
  responsibleId?: string | null;
  operationTypeIds: string[];
  forProduction?: boolean;
  productIds?: string[];
  categoryIds?: string[];
  controlPer: QualityControlPer;
  frequency: QualityFrequency;
  randomPercent?: number;
  everyValue?: number;
  everyUnit?: QualityPeriodUnit;
  testType: QualityTestType;
  lotTestPercent?: number;
  norm?: number | null;
  toleranceMin?: number | null;
  toleranceMax?: number | null;
  normUnit?: string;
  instructions?: string | null;
  failureMessage?: string | null;
  failureLocationIds?: string[];
  notes?: string | null;
}

export interface QualityCheckDto extends QualityTestDto {
  id: string;
  number: string;
  status: QualityCheckStatus;
  pointId: string | null;
  pointNumber: string | null;
  operationId: string | null;
  operationNumber: string | null;
  operationType: StockOperationType | null;
  partnerName: string | null;
  productionId: string | null;
  productionNumber: string | null;
  productId: string | null;
  productName: string | null;
  lotId: string | null;
  lotNumber: string | null;
  /** What the check is about, in `uomSymbol`; null for a whole document */
  quantity: string | null;
  quantityToTest: string | null;
  quantityTested: string | null;
  quantityFailed: string | null;
  uomSymbol: string | null;
  measure: string | null;
  hasPicture: boolean;
  note: string | null;
  checkedAt: string | null;
  checkedByName: string | null;
  failureLocationCode: string | null;
  /** The transfer that took the failed goods away */
  rejectOperationId: string | null;
  rejectOperationNumber: string | null;
  /** The document is still open, so the result can be corrected */
  canCorrect: boolean;
  /** Failed goods can be sent to a failure location */
  canMoveFailed: boolean;
  /** Added by hand and not done yet */
  canRemove: boolean;
  alertCount: number;
  createdAt: string;
}

export interface QualityCheckResultPayload {
  /** Not for a measure: the tolerance decides */
  result?: 'PASSED' | 'FAILED';
  measure?: number;
  quantityTested?: number;
  /** Only for a check per quantity; left out = everything */
  quantityFailed?: number;
  failureLocationId?: string | null;
  note?: string;
  /** PNG or JPEG data URI */
  picture?: string;
}

/** A check added by hand: for a control point "on demand", or described here */
export interface CreateQualityCheckPayload {
  operationId?: string | null;
  productionId?: string | null;
  pointId?: string | null;
  productId?: string | null;
  lotId?: string | null;
  title?: string;
  testType?: QualityTestType;
  instructions?: string | null;
  toleranceMin?: number | null;
  toleranceMax?: number | null;
  normUnit?: string;
  teamId?: string;
}

/** Everything about quality on one transfer, one batch or one manufacturing order */
export interface QualityOfDocumentDto {
  checks: QualityCheckDto[];
  alerts: QualityAlertDto[];
  /** Control points "on demand" that fit the document */
  onDemand: Array<{ id: string; number: string; title: string }>;
  /** The document is open, and checks can be added */
  isOpen: boolean;
}

export interface QualityAlertDto {
  id: string;
  number: string;
  title: string;
  description: string | null;
  stageId: string;
  stageName: string;
  isClosed: boolean;
  teamId: string;
  teamName: string;
  responsibleId: string | null;
  responsibleName: string | null;
  priority: QualityAlertPriority;
  tags: QualityTermDto[];
  rootCauseId: string | null;
  rootCauseName: string | null;
  productId: string | null;
  productName: string | null;
  lotId: string | null;
  lotNumber: string | null;
  vendorId: string | null;
  vendorName: string | null;
  checkId: string | null;
  checkNumber: string | null;
  operationId: string | null;
  operationNumber: string | null;
  productionId: string | null;
  productionNumber: string | null;
  correctiveAction: string | null;
  preventiveAction: string | null;
  createdAt: string;
  closedAt: string | null;
}

export interface QualityAlertPayload {
  title?: string;
  description?: string | null;
  stageId?: string;
  teamId?: string;
  responsibleId?: string | null;
  priority?: QualityAlertPriority;
  tagIds?: string[];
  rootCauseId?: string | null;
  productId?: string | null;
  lotId?: string | null;
  vendorId?: string | null;
  checkId?: string | null;
  operationId?: string | null;
  productionId?: string | null;
  correctiveAction?: string | null;
  preventiveAction?: string | null;
}

export type QualityCheckGroup = 'product' | 'point' | 'vendor' | 'person' | 'team' | 'month';
export type QualityAlertGroup = 'reason' | 'stage' | 'product' | 'vendor' | 'team' | 'month';

export interface QualityAnalysisDto {
  checks: { passed: number; failed: number; rows: Array<{ id: string | null; label: string; passed: number; failed: number }> };
  alerts: { opened: number; closed: number; averageDaysToClose: number | null; rows: Array<{ id: string | null; label: string; open: number; closed: number }> };
}

/** What the smart buttons of a product or a lot show */
export interface QualityCountsDto {
  points: number;
  passed: number;
  failed: number;
  todo: number;
  alerts: number;
}
