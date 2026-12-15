"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.QueryFefoDto = exports.QueryMovesAnalysisDto = exports.UpdateOperationTypeConfigDto = exports.CreateOperationTypeConfigDto = exports.QueryOperationTypesDto = exports.CreateReturnOperationDto = exports.CreateReturnLineDto = exports.ValidateScrapOrderDto = exports.CreateScrapOrderDto = exports.QueryScrapOrdersDto = exports.RunReplenishmentDto = exports.ReplenishmentItemDto = exports.UpdateReorderingRuleDto = exports.CreateReorderingRuleDto = exports.QueryReorderingRulesDto = exports.UpdateLotSerialDto = exports.CreateLotSerialDto = exports.QueryLotsDto = exports.LOT_EXPIRATION_STATUSES = exports.QueryValuationLayersDto = exports.QueryValuationDto = exports.QueryStockDto = exports.QueryMovementsDto = exports.QueryOperationsDto = exports.CancelStockOperationDto = exports.ValidateStockOperationDto = exports.DoneQuantityDto = exports.OperationVersionDto = exports.UpdateStockOperationDto = exports.CreateStockOperationDto = exports.StockOperationLineDto = exports.QueryLocationsDto = exports.UpdateStockLocationDto = exports.CreateStockLocationDto = exports.UpdateWarehouseDto = exports.CreateWarehouseDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const LOCATION_TYPES = ['INTERNAL', 'TRANSIT', 'SUPPLIER', 'CUSTOMER', 'INVENTORY_ADJUSTMENT'];
const OPERATION_TYPES = ['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER', 'ADJUSTMENT'];
const QUERY_OPERATION_TYPES = ['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER', 'ADJUSTMENT', 'PRODUCTION'];
const OPERATION_STATUSES = ['DRAFT', 'READY', 'DONE', 'CANCELLED'];
const ADJUSTMENT_REASONS = ['INITIAL_STOCK', 'COUNT_CORRECTION', 'DAMAGED', 'LOSS', 'OTHER'];
const SCHEDULE_BUCKETS = ['before', 'yesterday', 'today', 'day_1', 'day_2', 'after'];
const QTY = { maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false };
const toInt = ({ value }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));
class CreateWarehouseDto {
    name;
    code;
    address;
    receptionSteps;
    deliverySteps;
}
exports.CreateWarehouseDto = CreateWarehouseDto;
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Warehouse name is required' }),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], CreateWarehouseDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Warehouse code is required' }),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9-]{1,10}$/, { message: 'Warehouse code must be 1–10 characters: letters, digits or hyphens' }),
    __metadata("design:type", String)
], CreateWarehouseDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", Object)
], CreateWarehouseDto.prototype, "address", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsIn)(['one_step', 'two_steps', 'three_steps']),
    __metadata("design:type", String)
], CreateWarehouseDto.prototype, "receptionSteps", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsIn)(['ship_only', 'pick_ship', 'pick_pack_ship']),
    __metadata("design:type", String)
], CreateWarehouseDto.prototype, "deliverySteps", void 0);
class UpdateWarehouseDto {
    name;
    address;
    isActive;
    receptionSteps;
    deliverySteps;
}
exports.UpdateWarehouseDto = UpdateWarehouseDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], UpdateWarehouseDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", Object)
], UpdateWarehouseDto.prototype, "address", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateWarehouseDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsIn)(['one_step', 'two_steps', 'three_steps']),
    __metadata("design:type", String)
], UpdateWarehouseDto.prototype, "receptionSteps", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsIn)(['ship_only', 'pick_ship', 'pick_pack_ship']),
    __metadata("design:type", String)
], UpdateWarehouseDto.prototype, "deliverySteps", void 0);
class CreateStockLocationDto {
    name;
    code;
    type;
    warehouseId;
    parentId;
    storageCategoryId;
}
exports.CreateStockLocationDto = CreateStockLocationDto;
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Location name is required' }),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], CreateStockLocationDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Location code is required' }),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9-]{1,20}$/, { message: 'Location code must be 1–20 characters: letters, digits or hyphens' }),
    __metadata("design:type", String)
], CreateStockLocationDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsIn)(LOCATION_TYPES, { message: 'Invalid location type' }),
    __metadata("design:type", Object)
], CreateStockLocationDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid warehouse ID' }),
    __metadata("design:type", Object)
], CreateStockLocationDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid parent location ID' }),
    __metadata("design:type", Object)
], CreateStockLocationDto.prototype, "parentId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid storage category ID' }),
    __metadata("design:type", Object)
], CreateStockLocationDto.prototype, "storageCategoryId", void 0);
class UpdateStockLocationDto {
    name;
    parentId;
    storageCategoryId;
    isActive;
}
exports.UpdateStockLocationDto = UpdateStockLocationDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], UpdateStockLocationDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid parent location ID' }),
    __metadata("design:type", Object)
], UpdateStockLocationDto.prototype, "parentId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid storage category ID' }),
    __metadata("design:type", Object)
], UpdateStockLocationDto.prototype, "storageCategoryId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateStockLocationDto.prototype, "isActive", void 0);
class QueryLocationsDto {
    type;
    warehouseId;
    search;
    includeInactive;
}
exports.QueryLocationsDto = QueryLocationsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(LOCATION_TYPES),
    __metadata("design:type", Object)
], QueryLocationsDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryLocationsDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QueryLocationsDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => value === 'true' || value === true),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryLocationsDto.prototype, "includeInactive", void 0);
class StockOperationLineDto {
    productId;
    uomId;
    plannedQuantity;
    doneQuantity;
    countedQuantity;
    lotId;
    lotNumber;
    expirationDate;
}
exports.StockOperationLineDto = StockOperationLineDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid product ID' }),
    __metadata("design:type", String)
], StockOperationLineDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid unit of measure ID' }),
    __metadata("design:type", String)
], StockOperationLineDto.prototype, "uomId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Planned quantity must be a number (max. 4 decimals)' }),
    (0, class_validator_1.Min)(0, { message: 'Planned quantity cannot be negative' }),
    (0, class_validator_1.Max)(99999999999),
    __metadata("design:type", Number)
], StockOperationLineDto.prototype, "plannedQuantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Done quantity must be a number (max. 4 decimals)' }),
    (0, class_validator_1.Min)(0, { message: 'Done quantity cannot be negative' }),
    (0, class_validator_1.Max)(99999999999),
    __metadata("design:type", Number)
], StockOperationLineDto.prototype, "doneQuantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Counted quantity must be a number (max. 4 decimals)' }),
    (0, class_validator_1.Min)(0, { message: 'Counted quantity cannot be negative' }),
    (0, class_validator_1.Max)(99999999999),
    __metadata("design:type", Number)
], StockOperationLineDto.prototype, "countedQuantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], StockOperationLineDto.prototype, "lotId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", Object)
], StockOperationLineDto.prototype, "lotNumber", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", Object)
], StockOperationLineDto.prototype, "expirationDate", void 0);
class CreateStockOperationDto {
    type;
    warehouseId;
    operationTypeId;
    sourceLocationId;
    destinationLocationId;
    partnerId;
    scheduledDate;
    adjustmentReason;
    notes;
    lines;
}
exports.CreateStockOperationDto = CreateStockOperationDto;
__decorate([
    (0, class_validator_1.IsIn)(OPERATION_TYPES, { message: 'Invalid operation type' }),
    __metadata("design:type", Object)
], CreateStockOperationDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid warehouse ID' }),
    __metadata("design:type", Object)
], CreateStockOperationDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid operation type ID' }),
    __metadata("design:type", Object)
], CreateStockOperationDto.prototype, "operationTypeId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid source location ID' }),
    __metadata("design:type", String)
], CreateStockOperationDto.prototype, "sourceLocationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid destination location ID' }),
    __metadata("design:type", String)
], CreateStockOperationDto.prototype, "destinationLocationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid partner ID' }),
    __metadata("design:type", Object)
], CreateStockOperationDto.prototype, "partnerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid scheduled date format' }),
    __metadata("design:type", String)
], CreateStockOperationDto.prototype, "scheduledDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(ADJUSTMENT_REASONS, { message: 'Invalid adjustment reason' }),
    __metadata("design:type", Object)
], CreateStockOperationDto.prototype, "adjustmentReason", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(2000),
    __metadata("design:type", Object)
], CreateStockOperationDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'A stock operation needs at least 1 product line' }),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => StockOperationLineDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], CreateStockOperationDto.prototype, "lines", void 0);
class UpdateStockOperationDto {
    version;
    sourceLocationId;
    destinationLocationId;
    partnerId;
    scheduledDate;
    adjustmentReason;
    notes;
    lines;
}
exports.UpdateStockOperationDto = UpdateStockOperationDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'The document version is required' }),
    __metadata("design:type", Number)
], UpdateStockOperationDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], UpdateStockOperationDto.prototype, "sourceLocationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], UpdateStockOperationDto.prototype, "destinationLocationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], UpdateStockOperationDto.prototype, "partnerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid scheduled date format' }),
    __metadata("design:type", String)
], UpdateStockOperationDto.prototype, "scheduledDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(ADJUSTMENT_REASONS, { message: 'Invalid adjustment reason' }),
    __metadata("design:type", Object)
], UpdateStockOperationDto.prototype, "adjustmentReason", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(2000),
    __metadata("design:type", Object)
], UpdateStockOperationDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'A stock operation needs at least 1 product line' }),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => StockOperationLineDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], UpdateStockOperationDto.prototype, "lines", void 0);
class OperationVersionDto {
    version;
}
exports.OperationVersionDto = OperationVersionDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'The document version is required' }),
    __metadata("design:type", Number)
], OperationVersionDto.prototype, "version", void 0);
class DoneQuantityDto {
    lineId;
    doneQuantity;
    lotId;
    lotNumber;
    expirationDate;
}
exports.DoneQuantityDto = DoneQuantityDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], DoneQuantityDto.prototype, "lineId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Done quantity must be a number (max. 4 decimals)' }),
    (0, class_validator_1.Min)(0, { message: 'Done quantity cannot be negative' }),
    (0, class_validator_1.Max)(99999999999),
    __metadata("design:type", Number)
], DoneQuantityDto.prototype, "doneQuantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], DoneQuantityDto.prototype, "lotId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", Object)
], DoneQuantityDto.prototype, "lotNumber", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", Object)
], DoneQuantityDto.prototype, "expirationDate", void 0);
class ValidateStockOperationDto extends OperationVersionDto {
    lines;
    createBackorder;
    confirmExpired;
}
exports.ValidateStockOperationDto = ValidateStockOperationDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => DoneQuantityDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], ValidateStockOperationDto.prototype, "lines", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], ValidateStockOperationDto.prototype, "createBackorder", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], ValidateStockOperationDto.prototype, "confirmExpired", void 0);
class CancelStockOperationDto extends OperationVersionDto {
    reason;
}
exports.CancelStockOperationDto = CancelStockOperationDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(3, { message: 'The cancellation reason needs at least 3 characters' }),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", String)
], CancelStockOperationDto.prototype, "reason", void 0);
class QueryOperationsDto {
    type;
    operationTypeId;
    status;
    warehouseId;
    late;
    backorders;
    scheduleBucket;
    search;
    salesOrderId;
    purchaseOrderId;
    returnOfId;
    productId;
    page;
    limit;
}
exports.QueryOperationsDto = QueryOperationsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(QUERY_OPERATION_TYPES),
    __metadata("design:type", Object)
], QueryOperationsDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryOperationsDto.prototype, "operationTypeId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(OPERATION_STATUSES),
    __metadata("design:type", Object)
], QueryOperationsDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryOperationsDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => value === 'true' || value === true),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryOperationsDto.prototype, "late", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => value === 'true' || value === true),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryOperationsDto.prototype, "backorders", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(SCHEDULE_BUCKETS),
    __metadata("design:type", Object)
], QueryOperationsDto.prototype, "scheduleBucket", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryOperationsDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryOperationsDto.prototype, "salesOrderId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryOperationsDto.prototype, "purchaseOrderId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryOperationsDto.prototype, "returnOfId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryOperationsDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryOperationsDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryOperationsDto.prototype, "limit", void 0);
class QueryMovementsDto {
    productId;
    locationId;
    warehouseId;
    operationId;
    dateFrom;
    dateTo;
    page;
    limit;
}
exports.QueryMovementsDto = QueryMovementsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryMovementsDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryMovementsDto.prototype, "locationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryMovementsDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryMovementsDto.prototype, "operationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid start date format' }),
    __metadata("design:type", String)
], QueryMovementsDto.prototype, "dateFrom", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid end date format' }),
    __metadata("design:type", String)
], QueryMovementsDto.prototype, "dateTo", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryMovementsDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryMovementsDto.prototype, "limit", void 0);
class QueryStockDto {
    groupBy;
    warehouseId;
    locationId;
    productId;
    search;
    page;
    limit;
}
exports.QueryStockDto = QueryStockDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['product', 'warehouse', 'location']),
    __metadata("design:type", String)
], QueryStockDto.prototype, "groupBy", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryStockDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryStockDto.prototype, "locationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryStockDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryStockDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryStockDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryStockDto.prototype, "limit", void 0);
class QueryValuationDto {
    categoryId;
    costingMethod;
    search;
    page;
    limit;
}
exports.QueryValuationDto = QueryValuationDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryValuationDto.prototype, "categoryId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['AVCO', 'FIFO', 'STANDARD']),
    __metadata("design:type", String)
], QueryValuationDto.prototype, "costingMethod", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryValuationDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryValuationDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryValuationDto.prototype, "limit", void 0);
class QueryValuationLayersDto {
    productId;
    operationId;
    search;
    page;
    limit;
}
exports.QueryValuationLayersDto = QueryValuationLayersDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryValuationLayersDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryValuationLayersDto.prototype, "operationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryValuationLayersDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryValuationLayersDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryValuationLayersDto.prototype, "limit", void 0);
exports.LOT_EXPIRATION_STATUSES = ['GOOD', 'EXPIRING_SOON', 'EXPIRED', 'NO_EXPIRY'];
class QueryLotsDto {
    productId;
    search;
    expirationStatus;
    page;
    limit;
}
exports.QueryLotsDto = QueryLotsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryLotsDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QueryLotsDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(exports.LOT_EXPIRATION_STATUSES),
    __metadata("design:type", Object)
], QueryLotsDto.prototype, "expirationStatus", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryLotsDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], QueryLotsDto.prototype, "limit", void 0);
class CreateLotSerialDto {
    productId;
    lotNumber;
    expirationDate;
    useDate;
    removalDate;
    alertDate;
    notes;
}
exports.CreateLotSerialDto = CreateLotSerialDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Product ID is required' }),
    __metadata("design:type", String)
], CreateLotSerialDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Lot / Serial number is required' }),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], CreateLotSerialDto.prototype, "lotNumber", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid expiration date' }),
    __metadata("design:type", Object)
], CreateLotSerialDto.prototype, "expirationDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid use date' }),
    __metadata("design:type", Object)
], CreateLotSerialDto.prototype, "useDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid removal date' }),
    __metadata("design:type", Object)
], CreateLotSerialDto.prototype, "removalDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid alert date' }),
    __metadata("design:type", Object)
], CreateLotSerialDto.prototype, "alertDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1000),
    __metadata("design:type", Object)
], CreateLotSerialDto.prototype, "notes", void 0);
class UpdateLotSerialDto {
    expirationDate;
    useDate;
    removalDate;
    alertDate;
    notes;
}
exports.UpdateLotSerialDto = UpdateLotSerialDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid expiration date' }),
    __metadata("design:type", Object)
], UpdateLotSerialDto.prototype, "expirationDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid use date' }),
    __metadata("design:type", Object)
], UpdateLotSerialDto.prototype, "useDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid removal date' }),
    __metadata("design:type", Object)
], UpdateLotSerialDto.prototype, "removalDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid alert date' }),
    __metadata("design:type", Object)
], UpdateLotSerialDto.prototype, "alertDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1000),
    __metadata("design:type", Object)
], UpdateLotSerialDto.prototype, "notes", void 0);
class QueryReorderingRulesDto {
    productId;
    locationId;
    warehouseId;
    search;
    isActive;
    page;
    limit;
}
exports.QueryReorderingRulesDto = QueryReorderingRulesDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryReorderingRulesDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryReorderingRulesDto.prototype, "locationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryReorderingRulesDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QueryReorderingRulesDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => value === 'true' || value === true),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryReorderingRulesDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryReorderingRulesDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], QueryReorderingRulesDto.prototype, "limit", void 0);
class CreateReorderingRuleDto {
    productId;
    locationId;
    warehouseId;
    vendorId;
    minQuantity;
    maxQuantity;
    multipleQuantity;
    leadTimeDays;
}
exports.CreateReorderingRuleDto = CreateReorderingRuleDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Product ID is required' }),
    __metadata("design:type", String)
], CreateReorderingRuleDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Location ID is required' }),
    __metadata("design:type", String)
], CreateReorderingRuleDto.prototype, "locationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateReorderingRuleDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateReorderingRuleDto.prototype, "vendorId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Min quantity must be a valid number' }),
    (0, class_validator_1.Min)(0, { message: 'Min quantity cannot be negative' }),
    __metadata("design:type", Number)
], CreateReorderingRuleDto.prototype, "minQuantity", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Max quantity must be a valid number' }),
    (0, class_validator_1.Min)(0, { message: 'Max quantity cannot be negative' }),
    __metadata("design:type", Number)
], CreateReorderingRuleDto.prototype, "maxQuantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Multiple quantity must be a valid number' }),
    (0, class_validator_1.Min)(0.0001, { message: 'Multiple quantity must be greater than 0' }),
    __metadata("design:type", Number)
], CreateReorderingRuleDto.prototype, "multipleQuantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'Lead time must be an integer' }),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], CreateReorderingRuleDto.prototype, "leadTimeDays", void 0);
class UpdateReorderingRuleDto {
    vendorId;
    minQuantity;
    maxQuantity;
    multipleQuantity;
    leadTimeDays;
    isActive;
}
exports.UpdateReorderingRuleDto = UpdateReorderingRuleDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], UpdateReorderingRuleDto.prototype, "vendorId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Min quantity must be a valid number' }),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], UpdateReorderingRuleDto.prototype, "minQuantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Max quantity must be a valid number' }),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], UpdateReorderingRuleDto.prototype, "maxQuantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Multiple quantity must be a valid number' }),
    (0, class_validator_1.Min)(0.0001),
    __metadata("design:type", Number)
], UpdateReorderingRuleDto.prototype, "multipleQuantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], UpdateReorderingRuleDto.prototype, "leadTimeDays", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateReorderingRuleDto.prototype, "isActive", void 0);
class ReplenishmentItemDto {
    ruleId;
    quantity;
    vendorId;
}
exports.ReplenishmentItemDto = ReplenishmentItemDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Rule ID is required' }),
    __metadata("design:type", String)
], ReplenishmentItemDto.prototype, "ruleId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY),
    (0, class_validator_1.Min)(0.0001),
    __metadata("design:type", Number)
], ReplenishmentItemDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], ReplenishmentItemDto.prototype, "vendorId", void 0);
class RunReplenishmentDto {
    items;
}
exports.RunReplenishmentDto = RunReplenishmentDto;
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'Select at least one replenishment item to order' }),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => ReplenishmentItemDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], RunReplenishmentDto.prototype, "items", void 0);
const SCRAP_STATUSES = ['DRAFT', 'VALIDATED', 'CANCELLED'];
class QueryScrapOrdersDto {
    search;
    status;
    productId;
    locationId;
    page;
    limit;
}
exports.QueryScrapOrdersDto = QueryScrapOrdersDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QueryScrapOrdersDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(SCRAP_STATUSES),
    __metadata("design:type", String)
], QueryScrapOrdersDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryScrapOrdersDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryScrapOrdersDto.prototype, "locationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryScrapOrdersDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryScrapOrdersDto.prototype, "limit", void 0);
class CreateScrapOrderDto {
    productId;
    lotId;
    sourceLocationId;
    scrapLocationId;
    quantity;
    uomId;
    reason;
    origin;
    autoValidate;
}
exports.CreateScrapOrderDto = CreateScrapOrderDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Product ID is required' }),
    __metadata("design:type", String)
], CreateScrapOrderDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateScrapOrderDto.prototype, "lotId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateScrapOrderDto.prototype, "sourceLocationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateScrapOrderDto.prototype, "scrapLocationId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Quantity must be a valid number (max. 4 decimals)' }),
    (0, class_validator_1.Min)(0.0001, { message: 'Quantity must be greater than zero' }),
    __metadata("design:type", Number)
], CreateScrapOrderDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateScrapOrderDto.prototype, "uomId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreateScrapOrderDto.prototype, "reason", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreateScrapOrderDto.prototype, "origin", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateScrapOrderDto.prototype, "autoValidate", void 0);
class ValidateScrapOrderDto {
    reason;
}
exports.ValidateScrapOrderDto = ValidateScrapOrderDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], ValidateScrapOrderDto.prototype, "reason", void 0);
class CreateReturnLineDto {
    lineId;
    quantity;
    lotNumber;
}
exports.CreateReturnLineDto = CreateReturnLineDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Line ID is required' }),
    __metadata("design:type", String)
], CreateReturnLineDto.prototype, "lineId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Quantity must be a valid number (max. 4 decimals)' }),
    (0, class_validator_1.Min)(0.0001, { message: 'Quantity must be greater than zero' }),
    __metadata("design:type", Number)
], CreateReturnLineDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", Object)
], CreateReturnLineDto.prototype, "lotNumber", void 0);
class CreateReturnOperationDto {
    lines;
    notes;
}
exports.CreateReturnOperationDto = CreateReturnOperationDto;
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'At least one line to return is required' }),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => CreateReturnLineDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], CreateReturnOperationDto.prototype, "lines", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", Object)
], CreateReturnOperationDto.prototype, "notes", void 0);
const BACKORDER_POLICIES = ['ASK', 'ALWAYS', 'NEVER'];
const RESERVATION_METHODS = ['AT_CONFIRM', 'MANUAL', 'BY_DATE'];
class QueryOperationTypesDto {
    warehouseId;
    type;
    includeInactive;
    search;
}
exports.QueryOperationTypesDto = QueryOperationTypesDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryOperationTypesDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(OPERATION_TYPES),
    __metadata("design:type", Object)
], QueryOperationTypesDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => value === 'true' || value === true),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryOperationTypesDto.prototype, "includeInactive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QueryOperationTypesDto.prototype, "search", void 0);
class CreateOperationTypeConfigDto {
    warehouseId;
    type;
    name;
    sequencePrefix;
    defaultSourceLocationId;
    defaultDestinationLocationId;
    createBackorder;
    reservationMethod;
    reservationDaysBefore;
    useCreateLots;
    useExistingLots;
    showOnDashboard;
    sequence;
    isActive;
}
exports.CreateOperationTypeConfigDto = CreateOperationTypeConfigDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateOperationTypeConfigDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsIn)(OPERATION_TYPES, { message: 'Invalid operation type' }),
    __metadata("design:type", Object)
], CreateOperationTypeConfigDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Operation type name is required' }),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], CreateOperationTypeConfigDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Sequence prefix is required' }),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9/-]{1,20}$/, { message: 'Sequence prefix must be 1–20 characters: letters, digits, slashes or hyphens' }),
    __metadata("design:type", String)
], CreateOperationTypeConfigDto.prototype, "sequencePrefix", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateOperationTypeConfigDto.prototype, "defaultSourceLocationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateOperationTypeConfigDto.prototype, "defaultDestinationLocationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(BACKORDER_POLICIES),
    __metadata("design:type", Object)
], CreateOperationTypeConfigDto.prototype, "createBackorder", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(RESERVATION_METHODS),
    __metadata("design:type", Object)
], CreateOperationTypeConfigDto.prototype, "reservationMethod", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(365),
    __metadata("design:type", Number)
], CreateOperationTypeConfigDto.prototype, "reservationDaysBefore", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateOperationTypeConfigDto.prototype, "useCreateLots", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateOperationTypeConfigDto.prototype, "useExistingLots", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateOperationTypeConfigDto.prototype, "showOnDashboard", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(9999),
    __metadata("design:type", Number)
], CreateOperationTypeConfigDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateOperationTypeConfigDto.prototype, "isActive", void 0);
class UpdateOperationTypeConfigDto {
    name;
    sequencePrefix;
    defaultSourceLocationId;
    defaultDestinationLocationId;
    createBackorder;
    reservationMethod;
    reservationDaysBefore;
    useCreateLots;
    useExistingLots;
    showOnDashboard;
    isActive;
    sequence;
}
exports.UpdateOperationTypeConfigDto = UpdateOperationTypeConfigDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], UpdateOperationTypeConfigDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9/-]{1,20}$/, { message: 'Sequence prefix must be 1–20 characters: letters, digits, slashes or hyphens' }),
    __metadata("design:type", String)
], UpdateOperationTypeConfigDto.prototype, "sequencePrefix", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], UpdateOperationTypeConfigDto.prototype, "defaultSourceLocationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], UpdateOperationTypeConfigDto.prototype, "defaultDestinationLocationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(BACKORDER_POLICIES),
    __metadata("design:type", Object)
], UpdateOperationTypeConfigDto.prototype, "createBackorder", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(RESERVATION_METHODS),
    __metadata("design:type", Object)
], UpdateOperationTypeConfigDto.prototype, "reservationMethod", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(365),
    __metadata("design:type", Number)
], UpdateOperationTypeConfigDto.prototype, "reservationDaysBefore", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateOperationTypeConfigDto.prototype, "useCreateLots", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateOperationTypeConfigDto.prototype, "useExistingLots", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateOperationTypeConfigDto.prototype, "showOnDashboard", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateOperationTypeConfigDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(9999),
    __metadata("design:type", Number)
], UpdateOperationTypeConfigDto.prototype, "sequence", void 0);
class QueryMovesAnalysisDto {
    startDate;
    endDate;
    warehouseId;
    categoryId;
    groupBy;
}
exports.QueryMovesAnalysisDto = QueryMovesAnalysisDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], QueryMovesAnalysisDto.prototype, "startDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], QueryMovesAnalysisDto.prototype, "endDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryMovesAnalysisDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryMovesAnalysisDto.prototype, "categoryId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsIn)(['month', 'category', 'warehouse', 'product']),
    __metadata("design:type", String)
], QueryMovesAnalysisDto.prototype, "groupBy", void 0);
class QueryFefoDto {
    productId;
    locationId;
    quantity;
    includeExpired;
}
exports.QueryFefoDto = QueryFefoDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryFefoDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryFefoDto.prototype, "locationId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 4 }),
    (0, class_validator_1.Min)(0.0001),
    __metadata("design:type", Number)
], QueryFefoDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => value === 'true' || value === true),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryFefoDto.prototype, "includeExpired", void 0);
//# sourceMappingURL=inventory.dto.js.map