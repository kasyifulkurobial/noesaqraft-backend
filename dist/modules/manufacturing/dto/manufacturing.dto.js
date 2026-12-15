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
exports.ResupplyDto = exports.ScrapDto = exports.QueryProductionsDto = exports.WorkOrderActionDto = exports.DoneProductionDto = exports.ComponentLotsDto = exports.LotQuantityDto = exports.ConsumedComponentDto = exports.CancelProductionDto = exports.VersionDto = exports.UpdateProductionDto = exports.CreateProductionDto = exports.QueryBomsDto = exports.BomDto = exports.BomByProductDto = exports.BomOperationDto = exports.BomLineDto = exports.WorkCenterDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const QTY = { maxDecimalPlaces: 4 };
const MONEY = { maxDecimalPlaces: 2 };
const STATUSES = ['DRAFT', 'CONFIRMED', 'IN_PROGRESS', 'DONE', 'CANCELLED'];
class WorkCenterDto {
    code;
    name;
    costPerHour;
    isActive;
    version;
}
exports.WorkCenterDto = WorkCenterDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1),
    (0, class_validator_1.MaxLength)(20),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9_-]+$/, { message: 'The code may only contain letters, digits, - and _' }),
    __metadata("design:type", String)
], WorkCenterDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], WorkCenterDto.prototype, "name", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], WorkCenterDto.prototype, "costPerHour", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], WorkCenterDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], WorkCenterDto.prototype, "version", void 0);
class BomLineDto {
    componentId;
    quantity;
    uomId;
}
exports.BomLineDto = BomLineDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], BomLineDto.prototype, "componentId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY),
    (0, class_validator_1.Min)(0.0001),
    __metadata("design:type", Number)
], BomLineDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], BomLineDto.prototype, "uomId", void 0);
class BomOperationDto {
    name;
    workCenterId;
    minutes;
}
exports.BomOperationDto = BomOperationDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], BomOperationDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], BomOperationDto.prototype, "workCenterId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], BomOperationDto.prototype, "minutes", void 0);
class BomByProductDto {
    productId;
    quantity;
    uomId;
    costShare;
}
exports.BomByProductDto = BomByProductDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], BomByProductDto.prototype, "productId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY),
    (0, class_validator_1.Min)(0.0001),
    __metadata("design:type", Number)
], BomByProductDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], BomByProductDto.prototype, "uomId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(99.99),
    __metadata("design:type", Number)
], BomByProductDto.prototype, "costShare", void 0);
class BomDto {
    code;
    productId;
    quantity;
    uomId;
    notes;
    isActive;
    type;
    subcontractorIds;
    makeToOrder;
    autoResupply;
    version;
    lines;
    operations;
    byProducts;
}
exports.BomDto = BomDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(50),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9_/-]+$/, { message: 'The reference may only contain letters, digits, - _ and /' }),
    __metadata("design:type", String)
], BomDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], BomDto.prototype, "productId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY),
    (0, class_validator_1.Min)(0.0001),
    __metadata("design:type", Number)
], BomDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], BomDto.prototype, "uomId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1000),
    __metadata("design:type", Object)
], BomDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], BomDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['NORMAL', 'PHANTOM', 'SUBCONTRACT']),
    __metadata("design:type", String)
], BomDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(50),
    (0, class_validator_1.IsUUID)('all', { each: true }),
    __metadata("design:type", Array)
], BomDto.prototype, "subcontractorIds", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], BomDto.prototype, "makeToOrder", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], BomDto.prototype, "autoResupply", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], BomDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'A bill of materials needs at least one component' }),
    (0, class_validator_1.ArrayMaxSize)(200),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => BomLineDto),
    __metadata("design:type", Array)
], BomDto.prototype, "lines", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(50),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => BomOperationDto),
    __metadata("design:type", Array)
], BomDto.prototype, "operations", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(20),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => BomByProductDto),
    __metadata("design:type", Array)
], BomDto.prototype, "byProducts", void 0);
class QueryBomsDto {
    search;
    productId;
    includeArchived;
}
exports.QueryBomsDto = QueryBomsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryBomsDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryBomsDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => value === 'true' || value === true),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryBomsDto.prototype, "includeArchived", void 0);
class CreateProductionDto {
    productId;
    bomId;
    quantity;
    componentLocationId;
    finishedLocationId;
    scheduledDate;
    notes;
}
exports.CreateProductionDto = CreateProductionDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], CreateProductionDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateProductionDto.prototype, "bomId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY),
    (0, class_validator_1.Min)(0.0001),
    __metadata("design:type", Number)
], CreateProductionDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], CreateProductionDto.prototype, "componentLocationId", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], CreateProductionDto.prototype, "finishedLocationId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", Object)
], CreateProductionDto.prototype, "scheduledDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1000),
    __metadata("design:type", Object)
], CreateProductionDto.prototype, "notes", void 0);
class UpdateProductionDto extends CreateProductionDto {
    version;
}
exports.UpdateProductionDto = UpdateProductionDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], UpdateProductionDto.prototype, "version", void 0);
class VersionDto {
    version;
}
exports.VersionDto = VersionDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], VersionDto.prototype, "version", void 0);
class CancelProductionDto extends VersionDto {
    reason;
}
exports.CancelProductionDto = CancelProductionDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(3, { message: 'The reason needs at least 3 characters' }),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", String)
], CancelProductionDto.prototype, "reason", void 0);
class ConsumedComponentDto {
    id;
    consumedQuantity;
}
exports.ConsumedComponentDto = ConsumedComponentDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], ConsumedComponentDto.prototype, "id", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], ConsumedComponentDto.prototype, "consumedQuantity", void 0);
class LotQuantityDto {
    lotId;
    quantity;
}
exports.LotQuantityDto = LotQuantityDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], LotQuantityDto.prototype, "lotId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY),
    (0, class_validator_1.Min)(0.0001),
    __metadata("design:type", Number)
], LotQuantityDto.prototype, "quantity", void 0);
class ComponentLotsDto {
    componentId;
    lots;
}
exports.ComponentLotsDto = ComponentLotsDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], ComponentLotsDto.prototype, "componentId", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1),
    (0, class_validator_1.ArrayMaxSize)(200),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => LotQuantityDto),
    __metadata("design:type", Array)
], ComponentLotsDto.prototype, "lots", void 0);
class DoneProductionDto extends VersionDto {
    finishedLotNumber;
    lots;
    createBackorder;
    producedQuantity;
    components;
}
exports.DoneProductionDto = DoneProductionDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], DoneProductionDto.prototype, "finishedLotNumber", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(200),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => ComponentLotsDto),
    __metadata("design:type", Array)
], DoneProductionDto.prototype, "lots", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], DoneProductionDto.prototype, "createBackorder", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY),
    (0, class_validator_1.Min)(0.0001),
    __metadata("design:type", Number)
], DoneProductionDto.prototype, "producedQuantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(200),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => ConsumedComponentDto),
    __metadata("design:type", Array)
], DoneProductionDto.prototype, "components", void 0);
class WorkOrderActionDto extends VersionDto {
    actualMinutes;
}
exports.WorkOrderActionDto = WorkOrderActionDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(44_640),
    __metadata("design:type", Number)
], WorkOrderActionDto.prototype, "actualMinutes", void 0);
class QueryProductionsDto {
    status;
    search;
    productId;
    page;
    limit;
}
exports.QueryProductionsDto = QueryProductionsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(STATUSES),
    __metadata("design:type", Object)
], QueryProductionsDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryProductionsDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryProductionsDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryProductionsDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryProductionsDto.prototype, "limit", void 0);
class ScrapDto {
    productId;
    quantity;
    lotId;
    reason;
}
exports.ScrapDto = ScrapDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], ScrapDto.prototype, "productId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY),
    (0, class_validator_1.Min)(0.0001),
    __metadata("design:type", Number)
], ScrapDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], ScrapDto.prototype, "lotId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", Object)
], ScrapDto.prototype, "reason", void 0);
class ResupplyDto {
    bomId;
    subcontractorId;
    quantity;
    sourceLocationId;
}
exports.ResupplyDto = ResupplyDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], ResupplyDto.prototype, "bomId", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], ResupplyDto.prototype, "subcontractorId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY),
    (0, class_validator_1.Min)(0.0001),
    __metadata("design:type", Number)
], ResupplyDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], ResupplyDto.prototype, "sourceLocationId", void 0);
//# sourceMappingURL=manufacturing.dto.js.map