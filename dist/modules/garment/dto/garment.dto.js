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
exports.QueryWorkOrdersDto = exports.WorkOrderProgressDto = exports.ProgressLineDto = exports.WorkOrderStatusDto = exports.WorkOrderDto = exports.WorkOrderLineDto = exports.MatrixOrderDto = exports.SizePriceDto = exports.MatrixCellDto = exports.GarmentModelDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const toInt = ({ value }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));
class GarmentModelDto {
    code;
    name;
    templateId;
    sizeAttributeId;
    colorAttributeId;
    notes;
}
exports.GarmentModelDto = GarmentModelDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9-]{2,30}$/, { message: 'Model code must be 2–30 letters, digits or hyphens' }),
    __metadata("design:type", String)
], GarmentModelDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(200),
    __metadata("design:type", String)
], GarmentModelDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Select a product template' }),
    __metadata("design:type", String)
], GarmentModelDto.prototype, "templateId", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Select a size attribute' }),
    __metadata("design:type", String)
], GarmentModelDto.prototype, "sizeAttributeId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], GarmentModelDto.prototype, "colorAttributeId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(2000),
    __metadata("design:type", Object)
], GarmentModelDto.prototype, "notes", void 0);
class MatrixCellDto {
    productId;
    quantity;
}
exports.MatrixCellDto = MatrixCellDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], MatrixCellDto.prototype, "productId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'The quantity per size must be a whole number' }),
    (0, class_validator_1.Min)(0, { message: 'The quantity cannot be negative' }),
    (0, class_validator_1.Max)(100000),
    __metadata("design:type", Number)
], MatrixCellDto.prototype, "quantity", void 0);
class SizePriceDto {
    sizeValueId;
    unitPrice;
}
exports.SizePriceDto = SizePriceDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], SizePriceDto.prototype, "sizeValueId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0, { message: 'A size price cannot be negative' }),
    __metadata("design:type", Number)
], SizePriceDto.prototype, "unitPrice", void 0);
class MatrixOrderDto {
    requestKey;
    customerId;
    notes;
    cells;
    sizePrices;
}
exports.MatrixOrderDto = MatrixOrderDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], MatrixOrderDto.prototype, "requestKey", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Select a customer' }),
    __metadata("design:type", String)
], MatrixOrderDto.prototype, "customerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(2000),
    __metadata("design:type", Object)
], MatrixOrderDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1),
    (0, class_validator_1.ArrayMaxSize)(500),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => MatrixCellDto),
    __metadata("design:type", Array)
], MatrixOrderDto.prototype, "cells", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(100),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => SizePriceDto),
    __metadata("design:type", Array)
], MatrixOrderDto.prototype, "sizePrices", void 0);
class WorkOrderLineDto {
    productId;
    plannedQuantity;
}
exports.WorkOrderLineDto = WorkOrderLineDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], WorkOrderLineDto.prototype, "productId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'The planned quantity must be a whole number' }),
    (0, class_validator_1.Min)(1, { message: 'The planned quantity must be at least 1' }),
    (0, class_validator_1.Max)(1000000),
    __metadata("design:type", Number)
], WorkOrderLineDto.prototype, "plannedQuantity", void 0);
class WorkOrderDto {
    modelId;
    salesOrderId;
    responsibleId;
    dueDate;
    notes;
    lines;
}
exports.WorkOrderDto = WorkOrderDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Select a model' }),
    __metadata("design:type", String)
], WorkOrderDto.prototype, "modelId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], WorkOrderDto.prototype, "salesOrderId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], WorkOrderDto.prototype, "responsibleId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", Object)
], WorkOrderDto.prototype, "dueDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(2000),
    __metadata("design:type", Object)
], WorkOrderDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'Enter at least one variant' }),
    (0, class_validator_1.ArrayMaxSize)(500),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => WorkOrderLineDto),
    __metadata("design:type", Array)
], WorkOrderDto.prototype, "lines", void 0);
class WorkOrderStatusDto {
    version;
    status;
}
exports.WorkOrderStatusDto = WorkOrderStatusDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], WorkOrderStatusDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsIn)(['DRAFT', 'PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']),
    __metadata("design:type", String)
], WorkOrderStatusDto.prototype, "status", void 0);
class ProgressLineDto {
    lineId;
    quantity;
}
exports.ProgressLineDto = ProgressLineDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], ProgressLineDto.prototype, "lineId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'The completed quantity must be a whole number' }),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], ProgressLineDto.prototype, "quantity", void 0);
class WorkOrderProgressDto {
    version;
    note;
    lines;
}
exports.WorkOrderProgressDto = WorkOrderProgressDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], WorkOrderProgressDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(3, { message: 'The progress note must be at least 3 characters' }),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", String)
], WorkOrderProgressDto.prototype, "note", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(500),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => ProgressLineDto),
    __metadata("design:type", Array)
], WorkOrderProgressDto.prototype, "lines", void 0);
class QueryWorkOrdersDto {
    status;
    salesOrderId;
    modelId;
    page;
    limit;
}
exports.QueryWorkOrdersDto = QueryWorkOrdersDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['DRAFT', 'PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']),
    __metadata("design:type", String)
], QueryWorkOrdersDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryWorkOrdersDto.prototype, "salesOrderId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryWorkOrdersDto.prototype, "modelId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryWorkOrdersDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryWorkOrdersDto.prototype, "limit", void 0);
//# sourceMappingURL=garment.dto.js.map