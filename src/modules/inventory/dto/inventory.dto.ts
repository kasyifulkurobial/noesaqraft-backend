import {
  IsString,
  IsOptional,
  IsNotEmpty,
  IsNumber,
  IsInt,
  IsIn,
  IsUUID,
  IsBoolean,
  IsArray,
  IsDateString,
  ValidateIf,
  ValidateNested,
  ArrayMinSize,
  MaxLength,
  MinLength,
  Matches,
  Min,
  Max,
  ArrayMaxSize,
  ArrayUnique,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { AUTO_PRINTS, type AutoPrint, type ProductLabelFormat, type ShipmentCancelReason } from '@nusa-erp/core-manifest';

const LOCATION_TYPES = ['INTERNAL', 'TRANSIT', 'SUPPLIER', 'CUSTOMER', 'INVENTORY_ADJUSTMENT'] as const;
const OPERATION_TYPES = ['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER', 'ADJUSTMENT'] as const;
const QUERY_OPERATION_TYPES = ['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER', 'ADJUSTMENT', 'PRODUCTION', 'DROPSHIP'] as const;
const OPERATION_STATUSES = ['DRAFT', 'READY', 'DONE', 'CANCELLED'] as const;
const ADJUSTMENT_REASONS = ['INITIAL_STOCK', 'COUNT_CORRECTION', 'DAMAGED', 'LOSS', 'OTHER'] as const;
const SHIPPING_POLICIES = ['DIRECT', 'ONE'] as const;
const BATCH_GROUPS = ['PARTNER', 'COUNTRY', 'SOURCE', 'DESTINATION'] as const;
const LABEL_FORMATS = ['a4-2x7', 'a4-4x7', 'a4-4x12', 'roll'] as const;
const BATCH_STATUSES = ['DRAFT', 'IN_PROGRESS', 'DONE', 'CANCELLED'] as const;
const SCHEDULE_BUCKETS = ['before', 'yesterday', 'today', 'day_1', 'day_2', 'after'] as const;
/** Reordering rule columns are Decimal(15,4) and an Int: stay far below what they hold */
const RULE_QTY_MAX = 999999999;
const RULE_LEAD_TIME_MAX = 9999;
const QTY = { maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false };

const toInt = ({ value }: { value: unknown }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));

/** month null: no annual count */
export class AnnualCountSettingDto {
  @ValidateIf((o: AnnualCountSettingDto) => o.month !== null)
  @IsInt({ message: 'Choose a month' })
  @Min(1)
  @Max(12)
  month: number | null;

  @IsInt({ message: 'Choose a day' })
  @Min(1)
  @Max(31)
  day: number;
}

export class CreateWarehouseDto {
  @IsNotEmpty({ message: 'Warehouse name is required' })
  @IsString()
  @MaxLength(120)
  name: string;

  @IsNotEmpty({ message: 'Warehouse code is required' })
  @Matches(/^[A-Za-z0-9-]{1,10}$/, { message: 'Warehouse code must be 1–10 characters: letters, digits or hyphens' })
  code: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^\s*(\d{5})?\s*$/, { message: 'The postcode has 5 digits' })
  postalCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @IsIn(['one_step', 'two_steps', 'three_steps'])
  receptionSteps?: 'one_step' | 'two_steps' | 'three_steps';

  @IsOptional()
  @IsString()
  @IsIn(['ship_only', 'pick_ship', 'pick_pack_ship'])
  deliverySteps?: 'ship_only' | 'pick_ship' | 'pick_pack_ship';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  resupplyFromIds?: string[];
}

export class UpdateWarehouseDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^\s*(\d{5})?\s*$/, { message: 'The postcode has 5 digits' })
  postalCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  @IsIn(['one_step', 'two_steps', 'three_steps'])
  receptionSteps?: 'one_step' | 'two_steps' | 'three_steps';

  @IsOptional()
  @IsString()
  @IsIn(['ship_only', 'pick_ship', 'pick_pack_ship'])
  deliverySteps?: 'ship_only' | 'pick_ship' | 'pick_pack_ship';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  resupplyFromIds?: string[];
}

export class CreateStockLocationDto {
  @IsNotEmpty({ message: 'Location name is required' })
  @IsString()
  @MaxLength(120)
  name: string;

  @IsNotEmpty({ message: 'Location code is required' })
  @Matches(/^[A-Za-z0-9-]{1,20}$/, { message: 'Location code must be 1–20 characters: letters, digits or hyphens' })
  code: string;

  @IsIn(LOCATION_TYPES, { message: 'Invalid location type' })
  type: (typeof LOCATION_TYPES)[number];

  @IsOptional()
  @IsUUID('all', { message: 'Invalid warehouse ID' })
  warehouseId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid parent location ID' })
  parentId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid storage category ID' })
  storageCategoryId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  barcode?: string | null;

  @IsOptional()
  @IsIn(['FEFO', 'FIFO', 'LIFO'])
  removalStrategy?: 'FEFO' | 'FIFO' | 'LIFO' | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3650)
  countEveryDays?: number;
}

export class UpdateStockLocationDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid parent location ID' })
  parentId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid storage category ID' })
  storageCategoryId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  barcode?: string | null;

  @IsOptional()
  @IsIn(['FEFO', 'FIFO', 'LIFO'])
  removalStrategy?: 'FEFO' | 'FIFO' | 'LIFO' | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3650)
  countEveryDays?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class QueryLocationsDto {
  @IsOptional()
  @IsIn(LOCATION_TYPES)
  type?: (typeof LOCATION_TYPES)[number];

  @IsOptional()
  @IsUUID('all')
  warehouseId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  includeInactive?: boolean;

  /** true: only system (virtual) locations; false: only the company's own */
  @IsOptional()
  @Transform(({ value }) => (value === undefined || value === '' ? undefined : value === 'true' || value === true))
  @IsBoolean()
  system?: boolean;

  /** Only locations whose count date is today or passed */
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  countDue?: boolean;

  /** Opt-in paging: without `page` or `limit` the whole list is returned, as before */
  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

/** Operation cards the overview shows at most; the counts above them always cover everything */
export class QueryOverviewDto {
  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;

  /** Only the cards of this warehouse (and those that serve every warehouse) */
  @IsOptional()
  @IsUUID('all')
  warehouseId?: string;
}

export class QueryProductQuantitiesDto {
  /** Comma-separated product ids: the rows of one list page */
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value))
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  ids: string[];

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  grouped?: boolean;
}

export class QueryWarehousesDto {
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  includeInactive?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** Opt-in paging: without `page` or `limit` the whole list is returned, as before */
  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class StockOperationLineDto {
  @IsUUID('all', { message: 'Invalid product ID' })
  productId: string;

  @IsUUID('all', { message: 'Invalid unit of measure ID' })
  uomId: string;

  @Type(() => Number)
  @IsNumber(QTY, { message: 'Planned quantity must be a number (max. 4 decimals)' })
  @Min(0, { message: 'Planned quantity cannot be negative' })
  @Max(99999999999)
  plannedQuantity: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(QTY, { message: 'Done quantity must be a number (max. 4 decimals)' })
  @Min(0, { message: 'Done quantity cannot be negative' })
  @Max(99999999999)
  doneQuantity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(QTY, { message: 'Counted quantity must be a number (max. 4 decimals)' })
  @Min(0, { message: 'Counted quantity cannot be negative' })
  @Max(99999999999)
  countedQuantity?: number | null;

  @IsOptional()
  @IsUUID('all')
  lotId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lotNumber?: string | null;

  @IsOptional()
  @IsDateString()
  expirationDate?: string | null;

  /** Taken out of this package */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid package ID' })
  packageId?: string | null;

  /** Put into this package */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid package ID' })
  resultPackageId?: string | null;
}

/** Header details that stay editable while the operation is being worked on */
export class StockOperationInfoDto {
  @IsOptional()
  @IsBoolean()
  isUrgent?: boolean;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid deadline format' })
  deadline?: string | null;

  @IsOptional()
  @IsUUID('all')
  responsibleId?: string | null;

  @IsOptional()
  @IsIn(SHIPPING_POLICIES)
  shippingPolicy?: (typeof SHIPPING_POLICIES)[number] | null;

  @IsOptional()
  @IsUUID('all')
  carrierId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  trackingReference?: string | null;

  @IsOptional()
  @IsNumber(QTY, { message: 'Shipping weight must be a number (max. 4 decimals)' })
  @Min(0)
  @Max(99999999999)
  shippingWeight?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  origin?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class UpdateOperationInfoDto extends StockOperationInfoDto {
  @Type(() => Number)
  @IsInt({ message: 'The document version is required' })
  version: number;
}

export class CreateStockOperationDto extends StockOperationInfoDto {
  @IsIn(OPERATION_TYPES, { message: 'Invalid operation type' })
  type: (typeof OPERATION_TYPES)[number];

  @IsOptional()
  @IsUUID('all', { message: 'Invalid warehouse ID' })
  warehouseId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid operation type ID' })
  operationTypeId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid source location ID' })
  sourceLocationId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid destination location ID' })
  destinationLocationId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid partner ID' })
  partnerId?: string | null;

  /** Whose goods these are (consignment); null = the company's own */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid owner ID' })
  ownerId?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid scheduled date format' })
  scheduledDate?: string;

  @IsOptional()
  @IsIn(ADJUSTMENT_REASONS, { message: 'Invalid adjustment reason' })
  adjustmentReason?: (typeof ADJUSTMENT_REASONS)[number];

  @IsArray()
  @ArrayMinSize(1, { message: 'A stock operation needs at least 1 product line' })
  @ValidateNested({ each: true })
  @Type(() => StockOperationLineDto)
  @ArrayMaxSize(500)
  lines: StockOperationLineDto[];
}

export class UpdateStockOperationDto extends StockOperationInfoDto {
  @Type(() => Number)
  @IsInt({ message: 'The document version is required' })
  version: number;

  @IsOptional()
  @IsUUID('all')
  sourceLocationId?: string;

  @IsOptional()
  @IsUUID('all')
  destinationLocationId?: string;

  @IsOptional()
  @IsUUID('all')
  partnerId?: string | null;

  /** Whose goods these are (consignment); null = the company's own */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid owner ID' })
  ownerId?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid scheduled date format' })
  scheduledDate?: string;

  @IsOptional()
  @IsIn(ADJUSTMENT_REASONS, { message: 'Invalid adjustment reason' })
  adjustmentReason?: (typeof ADJUSTMENT_REASONS)[number];

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'A stock operation needs at least 1 product line' })
  @ValidateNested({ each: true })
  @Type(() => StockOperationLineDto)
  @ArrayMaxSize(500)
  lines?: StockOperationLineDto[];
}

export class OperationVersionDto {
  @Type(() => Number)
  @IsInt({ message: 'The document version is required' })
  version: number;
}

export class DoneQuantityDto {
  @IsUUID('all')
  lineId: string;

  @Type(() => Number)
  @IsNumber(QTY, { message: 'Done quantity must be a number (max. 4 decimals)' })
  @Min(0, { message: 'Done quantity cannot be negative' })
  @Max(99999999999)
  doneQuantity: number;

  @IsOptional()
  @IsUUID('all')
  lotId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lotNumber?: string | null;

  @IsOptional()
  @IsDateString()
  expirationDate?: string | null;
}

export class ValidateStockOperationDto extends OperationVersionDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DoneQuantityDto)
  @ArrayMaxSize(500)
  lines?: DoneQuantityDto[];

  @IsOptional()
  @IsBoolean()
  createBackorder?: boolean;

  /** Confirms delivering lots that are expired or past their removal date (Odoo expiry confirmation) */
  @IsOptional()
  @IsBoolean()
  confirmExpired?: boolean;
}

export class SignOperationDto {
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsNotEmpty({ message: 'Enter the name of who received the goods' })
  @MaxLength(150)
  signerName: string;

  /** The drawing as a PNG data URI */
  @IsString()
  @Matches(/^data:image\/png;base64,/, { message: 'The signature must be a PNG image' })
  image: string;
}

export class BookCourierDto {
  @IsUUID('all', { message: 'Choose a courier' })
  carrierId!: string;

  @Matches(/^[\w-]{1,29}\/[\w-]{1,30}$/, { message: 'Choose a courier service' })
  service!: string;
}

export class CancelShipmentDto {
  @IsIn(['change_courier', 'pickup_delay', 'change_address', 'others'], { message: 'Choose why the shipment is cancelled' })
  code!: ShipmentCancelReason;

  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsNotEmpty({ message: 'Enter why the shipment is cancelled' })
  @MaxLength(200)
  reason!: string;
}

export class CancelStockOperationDto extends OperationVersionDto {
  @IsString()
  @MinLength(3, { message: 'The cancellation reason needs at least 3 characters' })
  @MaxLength(500)
  reason: string;
}

export class QueryOperationsDto {
  @IsOptional()
  @IsUUID('all')
  ownerId?: string;

  @IsOptional()
  @IsUUID('all')
  packageId?: string;

  @IsOptional()
  @IsIn(QUERY_OPERATION_TYPES)
  type?: (typeof QUERY_OPERATION_TYPES)[number];

  @IsOptional()
  @IsUUID('all')
  operationTypeId?: string;

  @IsOptional()
  @IsIn(OPERATION_STATUSES)
  status?: (typeof OPERATION_STATUSES)[number];

  @IsOptional()
  @IsUUID('all')
  warehouseId?: string;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  late?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  backorders?: boolean;

  @IsOptional()
  @IsIn(SCHEDULE_BUCKETS)
  scheduleBucket?: (typeof SCHEDULE_BUCKETS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsUUID('all')
  salesOrderId?: string;

  @IsOptional()
  @IsUUID('all')
  purchaseOrderId?: string;

  /** Ready or draft transfers that are in no batch yet */
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  unbatched?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  urgent?: boolean;

  /** Assigned to the signed-in user */
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  mine?: boolean;

  /** The returns of one operation */
  @IsOptional()
  @IsUUID('all')
  returnOfId?: string;

  @IsOptional()
  @IsUUID('all')
  productId?: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class SaveStockBatchDto {
  @IsOptional()
  @IsUUID('all')
  responsibleId?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid scheduled date format' })
  scheduledDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class CreateStockBatchDto extends SaveStockBatchDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  operationIds?: string[];

  /** Single lines: makes a wave */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  lineIds?: string[];
}

export class BatchTransfersDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  operationIds: string[];
}

export class BatchLinesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  lineIds: string[];
}

export class ValidateStockBatchDto {
  @IsOptional()
  @IsBoolean()
  createBackorder?: boolean;

  @IsOptional()
  @IsBoolean()
  confirmExpired?: boolean;
}

export class QueryWaveLinesDto {
  @IsIn(['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER'])
  type: 'RECEIPT' | 'DELIVERY' | 'INTERNAL_TRANSFER';

  @IsOptional()
  @IsUUID('all')
  warehouseId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class QueryBatchesDto {
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  isWave?: boolean;

  @IsOptional()
  @IsIn(BATCH_STATUSES)
  status?: (typeof BATCH_STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class QueryMovementsDto {
  @IsOptional()
  @IsUUID('all')
  productId?: string;

  @IsOptional()
  @IsUUID('all')
  locationId?: string;

  @IsOptional()
  @IsUUID('all')
  warehouseId?: string;

  @IsOptional()
  @IsUUID('all')
  operationId?: string;

  /** IN: into owned stock, OUT: out of it, INTERNAL: between two owned locations */
  @IsOptional()
  @IsIn(['IN', 'OUT', 'INTERNAL'])
  direction?: 'IN' | 'OUT' | 'INTERNAL';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid start date format' })
  dateFrom?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid end date format' })
  dateTo?: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class QueryStockDto {
  @IsOptional()
  @IsIn(['product', 'warehouse', 'location', 'package', 'owner', 'detail'])
  groupBy?: 'product' | 'warehouse' | 'location' | 'package' | 'owner' | 'detail';

  /** The stock at the end of this day (Odoo "Inventory at Date") */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'The date must look like 2026-12-31' })
  date?: string;

  @IsOptional()
  @IsUUID('all')
  lotId?: string;

  @IsOptional()
  @IsUUID('all')
  warehouseId?: string;

  @IsOptional()
  @IsUUID('all')
  locationId?: string;

  @IsOptional()
  @IsUUID('all')
  productId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class QueryValuationDto {
  @IsOptional()
  @IsUUID('all')
  categoryId?: string;

  @IsOptional()
  @IsIn(['AVCO', 'FIFO', 'STANDARD'])
  costingMethod?: 'AVCO' | 'FIFO' | 'STANDARD';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class QueryValuationLayersDto {
  @IsOptional()
  @IsUUID('all')
  productId?: string;

  @IsOptional()
  @IsUUID('all')
  operationId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export const LOT_EXPIRATION_STATUSES = ['GOOD', 'EXPIRING_SOON', 'EXPIRED', 'NO_EXPIRY'] as const;

export class QueryLotsDto {
  @IsOptional()
  @IsUUID('all')
  productId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsIn(LOT_EXPIRATION_STATUSES)
  expirationStatus?: (typeof LOT_EXPIRATION_STATUSES)[number];

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class CreateLotSerialDto {
  @IsUUID('all', { message: 'Product ID is required' })
  productId: string;

  @IsNotEmpty({ message: 'Lot / Serial number is required' })
  @IsString()
  @MaxLength(100)
  lotNumber: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid expiration date' })
  expirationDate?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid use date' })
  useDate?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid removal date' })
  removalDate?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid alert date' })
  alertDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

export class UpdateLotSerialDto {
  @IsOptional()
  @IsNotEmpty({ message: 'Lot / Serial number is required' })
  @IsString()
  @MaxLength(100)
  lotNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid expiration date' })
  expirationDate?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid use date' })
  useDate?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid removal date' })
  removalDate?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid alert date' })
  alertDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

export class QueryReorderingRulesDto {
  @IsOptional()
  @IsIn(['AUTOMATIC', 'MANUAL'])
  trigger?: 'AUTOMATIC' | 'MANUAL';

  @IsOptional()
  @IsUUID('all')
  productId?: string;

  @IsOptional()
  @IsUUID('all')
  locationId?: string;

  @IsOptional()
  @IsUUID('all')
  warehouseId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class CreateReorderingRuleDto {
  @IsUUID('all', { message: 'Product ID is required' })
  productId: string;

  @IsUUID('all', { message: 'Location ID is required' })
  locationId: string;

  @IsOptional()
  @IsUUID('all')
  warehouseId?: string | null;

  @IsOptional()
  @IsUUID('all')
  vendorId?: string | null;

  /** Restock with a transfer from this warehouse instead of a purchase */
  @IsOptional()
  @IsUUID('all')
  resupplyWarehouseId?: string | null;

  @Type(() => Number)
  @IsNumber(QTY, { message: 'Min quantity must be a valid number' })
  @Min(0, { message: 'Min quantity cannot be negative' })
  @Max(RULE_QTY_MAX, { message: 'Min quantity is too large' })
  minQuantity: number;

  @Type(() => Number)
  @IsNumber(QTY, { message: 'Max quantity must be a valid number' })
  @Min(0, { message: 'Max quantity cannot be negative' })
  @Max(RULE_QTY_MAX, { message: 'Max quantity is too large' })
  maxQuantity: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(QTY, { message: 'Multiple quantity must be a valid number' })
  @Min(0.0001, { message: 'Multiple quantity must be greater than 0' })
  @Max(RULE_QTY_MAX, { message: 'Multiple quantity is too large' })
  multipleQuantity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Lead time must be an integer' })
  @Min(0)
  @Max(RULE_LEAD_TIME_MAX, { message: 'Lead time is too long' })
  leadTimeDays?: number;

  /** AUTOMATIC: the scheduler orders it; MANUAL: it waits on the Replenishment page */
  @IsOptional()
  @IsIn(['AUTOMATIC', 'MANUAL'])
  trigger?: 'AUTOMATIC' | 'MANUAL';
}

export class UpdateReorderingRuleDto {
  /** AUTOMATIC: the scheduler orders it; MANUAL: it waits on the Replenishment page */
  @IsOptional()
  @IsIn(['AUTOMATIC', 'MANUAL'])
  trigger?: 'AUTOMATIC' | 'MANUAL';

  /** Left out of the replenishment until this day; null shows it again */
  @IsOptional()
  @IsDateString({ strict: true }, { message: 'Invalid snooze date' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Invalid snooze date' })
  snoozedUntil?: string | null;

  @IsOptional()
  @IsUUID('all')
  resupplyWarehouseId?: string | null;

  @IsOptional()
  @IsUUID('all')
  vendorId?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(QTY, { message: 'Min quantity must be a valid number' })
  @Min(0)
  @Max(RULE_QTY_MAX, { message: 'Min quantity is too large' })
  minQuantity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(QTY, { message: 'Max quantity must be a valid number' })
  @Min(0)
  @Max(RULE_QTY_MAX, { message: 'Max quantity is too large' })
  maxQuantity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(QTY, { message: 'Multiple quantity must be a valid number' })
  @Min(0.0001)
  @Max(RULE_QTY_MAX, { message: 'Multiple quantity is too large' })
  multipleQuantity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(RULE_LEAD_TIME_MAX, { message: 'Lead time is too long' })
  leadTimeDays?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ReplenishmentItemDto {
  @IsUUID('all', { message: 'Rule ID is required' })
  ruleId: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(QTY)
  @Min(0.0001)
  @Max(99999999999)
  quantity?: number;

  @IsOptional()
  @IsUUID('all')
  vendorId?: string | null;
}

export class RunReplenishmentDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Select at least one replenishment item to order' })
  @ValidateNested({ each: true })
  @Type(() => ReplenishmentItemDto)
  @ArrayMaxSize(500)
  items: ReplenishmentItemDto[];
}

// SCRAP ORDERS

const SCRAP_STATUSES = ['DRAFT', 'VALIDATED', 'CANCELLED'] as const;

export class QueryScrapOrdersDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsIn(SCRAP_STATUSES)
  status?: 'DRAFT' | 'VALIDATED' | 'CANCELLED';

  @IsOptional()
  @IsUUID('all')
  productId?: string;

  @IsOptional()
  @IsUUID('all')
  locationId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class CreateScrapOrderDto {
  @IsUUID('all', { message: 'Product ID is required' })
  productId: string;

  @IsOptional()
  @IsUUID('all')
  lotId?: string | null;

  @IsOptional()
  @IsUUID('all')
  sourceLocationId?: string | null;

  @IsOptional()
  @IsUUID('all')
  scrapLocationId?: string | null;

  @Type(() => Number)
  @IsNumber(QTY, { message: 'Quantity must be a valid number (max. 4 decimals)' })
  @Min(0.0001, { message: 'Quantity must be greater than zero' })
  @Max(99999999999, { message: 'Quantity is too large' })
  quantity: number;

  @IsOptional()
  @IsUUID('all')
  uomId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  reason?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  origin?: string | null;

  @IsOptional()
  @IsBoolean()
  shouldReplenish?: boolean;

  @IsOptional()
  @IsBoolean()
  autoValidate?: boolean;
}

export class ValidateScrapOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  reason?: string | null;
}

export class CreateReturnLineDto {
  @IsUUID('all', { message: 'Line ID is required' })
  lineId: string;

  @Type(() => Number)
  @IsNumber(QTY, { message: 'Quantity must be a valid number (max. 4 decimals)' })
  @Min(0.0001, { message: 'Quantity must be greater than zero' })
  @Max(99999999999, { message: 'Quantity is too large' })
  quantity: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lotNumber?: string | null;
}

export class CreateReturnOperationDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'At least one line to return is required' })
  @ValidateNested({ each: true })
  @Type(() => CreateReturnLineDto)
  @ArrayMaxSize(500)
  lines: CreateReturnLineDto[];

  @IsOptional()
  @IsUUID('all', { message: 'Invalid warehouse' })
  toWarehouseId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}

// OPERATION TYPES CONFIGURATION (Odoo 19 stock.picking.type parity)

const BACKORDER_POLICIES = ['ASK', 'ALWAYS', 'NEVER'] as const;
const RESERVATION_METHODS = ['AT_CONFIRM', 'MANUAL', 'BY_DATE'] as const;

export class QueryOperationTypesDto {
  @IsOptional()
  @IsUUID('all')
  warehouseId?: string;

  @IsOptional()
  @IsIn(QUERY_OPERATION_TYPES)
  type?: (typeof QUERY_OPERATION_TYPES)[number];

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  includeInactive?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** Opt-in paging: without `page` or `limit` the whole list is returned, as before */
  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class CreateOperationTypeConfigDto {
  @IsOptional()
  @IsUUID('all')
  warehouseId?: string | null;

  @IsIn(OPERATION_TYPES, { message: 'Invalid operation type' })
  type: (typeof OPERATION_TYPES)[number];

  @IsNotEmpty({ message: 'Operation type name is required' })
  @IsString()
  @MaxLength(120)
  name: string;

  @IsNotEmpty({ message: 'Sequence prefix is required' })
  @Matches(/^[A-Za-z0-9/-]{1,20}$/, { message: 'Sequence prefix must be 1–20 characters: letters, digits, slashes or hyphens' })
  sequencePrefix: string;

  @IsOptional()
  @IsUUID('all')
  defaultSourceLocationId?: string | null;

  @IsOptional()
  @IsUUID('all')
  defaultDestinationLocationId?: string | null;

  @IsOptional()
  @IsUUID('all')
  returnOperationTypeId?: string | null;

  @IsOptional()
  @IsIn(BACKORDER_POLICIES)
  createBackorder?: (typeof BACKORDER_POLICIES)[number];

  @IsOptional()
  @IsIn(RESERVATION_METHODS)
  reservationMethod?: (typeof RESERVATION_METHODS)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  reservationDaysBefore?: number;

  @IsOptional()
  @IsBoolean()
  useCreateLots?: boolean;

  @IsOptional()
  @IsBoolean()
  useExistingLots?: boolean;

  @IsOptional()
  @IsBoolean()
  showOnDashboard?: boolean;

  @IsOptional()
  @IsIn(SHIPPING_POLICIES)
  shippingPolicy?: (typeof SHIPPING_POLICIES)[number];

  @IsOptional()
  @IsBoolean()
  autoPrintSlip?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(AUTO_PRINTS.map((p) => p.value), { each: true, message: 'Unknown document to print' })
  autoPrints?: AutoPrint[];

  @IsOptional()
  @IsIn(LABEL_FORMATS)
  productLabelFormat?: ProductLabelFormat;

  @IsOptional()
  @IsIn(LABEL_FORMATS)
  lotLabelFormat?: ProductLabelFormat;

  @IsOptional()
  @IsBoolean()
  autoAllocation?: boolean;

  @IsOptional()
  @IsBoolean()
  autoBatch?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @IsIn(BATCH_GROUPS, { each: true })
  batchGroupBy?: Array<(typeof BATCH_GROUPS)[number]>;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  batchMaxTransfers?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  batchMaxLines?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(9999)
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateOperationTypeConfigDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9/-]{1,20}$/, { message: 'Sequence prefix must be 1–20 characters: letters, digits, slashes or hyphens' })
  sequencePrefix?: string;

  @IsOptional()
  @IsUUID('all')
  defaultSourceLocationId?: string | null;

  @IsOptional()
  @IsUUID('all')
  defaultDestinationLocationId?: string | null;

  @IsOptional()
  @IsUUID('all')
  returnOperationTypeId?: string | null;

  @IsOptional()
  @IsIn(BACKORDER_POLICIES)
  createBackorder?: (typeof BACKORDER_POLICIES)[number];

  @IsOptional()
  @IsIn(RESERVATION_METHODS)
  reservationMethod?: (typeof RESERVATION_METHODS)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  reservationDaysBefore?: number;

  @IsOptional()
  @IsBoolean()
  useCreateLots?: boolean;

  @IsOptional()
  @IsBoolean()
  useExistingLots?: boolean;

  @IsOptional()
  @IsBoolean()
  showOnDashboard?: boolean;

  @IsOptional()
  @IsIn(SHIPPING_POLICIES)
  shippingPolicy?: (typeof SHIPPING_POLICIES)[number];

  @IsOptional()
  @IsBoolean()
  autoPrintSlip?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(AUTO_PRINTS.map((p) => p.value), { each: true, message: 'Unknown document to print' })
  autoPrints?: AutoPrint[];

  @IsOptional()
  @IsIn(LABEL_FORMATS)
  productLabelFormat?: ProductLabelFormat;

  @IsOptional()
  @IsIn(LABEL_FORMATS)
  lotLabelFormat?: ProductLabelFormat;

  @IsOptional()
  @IsBoolean()
  autoAllocation?: boolean;

  @IsOptional()
  @IsBoolean()
  autoBatch?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @IsIn(BATCH_GROUPS, { each: true })
  batchGroupBy?: Array<(typeof BATCH_GROUPS)[number]>;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  batchMaxTransfers?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  batchMaxLines?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(9999)
  sequence?: number;
}

export class QueryMovesAnalysisDto {
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsUUID('all')
  warehouseId?: string;

  @IsOptional()
  @IsUUID('all')
  categoryId?: string;

  @IsOptional()
  @IsString()
  @IsIn(['month', 'category', 'warehouse', 'product'])
  groupBy?: 'month' | 'category' | 'warehouse' | 'product';
}

export class QueryFefoDto {
  @IsUUID('all')
  productId: string;

  @IsUUID('all')
  locationId: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  @Max(99999999999)
  quantity: number;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  includeExpired?: boolean;
}

export class SavePackageTypeDto {
  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsNotEmpty({ message: 'Enter a name' })
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  sequence?: number;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  barcode?: string | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'A size cannot be negative' })
  @Max(1_000_000)
  length?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'A size cannot be negative' })
  @Max(1_000_000)
  width?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'A size cannot be negative' })
  @Max(1_000_000)
  height?: number;

  @IsOptional()
  @IsNumber(QTY)
  @Min(0, { message: 'A weight cannot be negative' })
  @Max(1_000_000)
  baseWeight?: number;

  @IsOptional()
  @IsNumber(QTY)
  @Min(0, { message: 'A weight cannot be negative' })
  @Max(1_000_000)
  maxWeight?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  version?: number;
}

export class QueryPackagesDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsUUID('all')
  packageTypeId?: string;

  /** Packages that are at this location or under it */
  @IsOptional()
  @IsUUID('all')
  locationId?: string;

  @IsOptional()
  @IsUUID('all')
  productId?: string;

  /** The packages a transfer fills or takes from */
  @IsOptional()
  @IsUUID('all')
  operationId?: string;

  @IsOptional()
  @IsIn(['in-stock', 'shipped', 'empty'])
  state?: 'in-stock' | 'shipped' | 'empty';

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class UpdateStockPackageDto {
  @IsInt({ message: 'The document version is required' })
  version: number;

  @IsOptional()
  @IsUUID('all')
  packageTypeId?: string | null;

  @IsOptional()
  @IsNumber(QTY)
  @Min(0, { message: 'A weight cannot be negative' })
  @Max(1_000_000)
  shippingWeight?: number | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid pack date' })
  packDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

export class ContainPackagesDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose the packages' })
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  packageIds: string[];

  @IsIn(['new', 'existing', 'none'])
  to: 'new' | 'existing' | 'none';

  @ValidateIf((o: ContainPackagesDto) => o.to === 'existing')
  @IsUUID('all', { message: 'Choose the package they go into' })
  containerId?: string | null;

  @IsOptional()
  @IsUUID('all')
  packageTypeId?: string | null;

  @IsOptional()
  @IsNumber(QTY)
  @Min(0, { message: 'A weight cannot be negative' })
  @Max(1_000_000)
  shippingWeight?: number | null;
}

/** Labels of the chosen packages, or of everything that is packed on a transfer */
export class PackageLabelsDto {
  @ValidateIf((o: PackageLabelsDto) => !o.operationId)
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value))
  @IsArray({ message: 'Choose the packages' })
  @ArrayMinSize(1, { message: 'Choose the packages' })
  @ArrayMaxSize(200, { message: 'Print at most 200 labels at once' })
  @IsUUID('all', { each: true })
  ids?: string[];

  @IsOptional()
  @IsUUID('all')
  operationId?: string;
}

export class PackLineDto {
  @IsUUID('all')
  lineId: string;

  @IsNumber(QTY, { message: 'The quantity must be a number (max. 4 decimals)' })
  @Min(0.0001, { message: 'The quantity must be greater than 0' })
  @Max(99999999999)
  quantity: number;
}

export class PackOperationDto {
  @IsInt({ message: 'The document version is required' })
  version: number;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choose what goes into the package' })
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => PackLineDto)
  lines: PackLineDto[];

  @IsOptional()
  @IsUUID('all')
  packageId?: string | null;

  @IsOptional()
  @IsUUID('all')
  packageTypeId?: string | null;

  @IsOptional()
  @IsNumber(QTY)
  @Min(0, { message: 'A weight cannot be negative' })
  @Max(1_000_000)
  shippingWeight?: number | null;
}

export class UnpackOperationLinesDto {
  @IsInt({ message: 'The document version is required' })
  version: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  lineIds: string[];
}

export class AddPackageDto {
  @IsInt({ message: 'The document version is required' })
  version: number;

  @IsUUID('all', { message: 'Choose a package' })
  packageId: string;
}
