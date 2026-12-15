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
exports.RetailCatalogQueryDto = exports.PriceListDto = exports.PriceListItemInputDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
class PriceListItemInputDto {
    productId;
    templateId;
    minQuantity;
    fixedPrice;
    discountPercent;
}
exports.PriceListItemInputDto = PriceListItemInputDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], PriceListItemInputDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], PriceListItemInputDto.prototype, "templateId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)({}, { message: 'The minimum quantity must be a number' }),
    (0, class_validator_1.Min)(0.0001, { message: 'The minimum quantity must be greater than 0' }),
    __metadata("design:type", Object)
], PriceListItemInputDto.prototype, "minQuantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'The fixed price must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0, { message: 'The fixed price cannot be negative' }),
    __metadata("design:type", Object)
], PriceListItemInputDto.prototype, "fixedPrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'The discount must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0.01, { message: 'The discount must be greater than 0%' }),
    (0, class_validator_1.Max)(100, { message: 'The discount can be at most 100%' }),
    __metadata("design:type", Object)
], PriceListItemInputDto.prototype, "discountPercent", void 0);
class PriceListDto {
    name;
    registerId;
    priority;
    startDate;
    endDate;
    isActive;
    version;
    items;
}
exports.PriceListDto = PriceListDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2, { message: 'The price list name needs at least 2 characters' }),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], PriceListDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], PriceListDto.prototype, "registerId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'The priority must be a whole number' }),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(999),
    __metadata("design:type", Number)
], PriceListDto.prototype, "priority", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid start date' }),
    __metadata("design:type", Object)
], PriceListDto.prototype, "startDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid end date' }),
    __metadata("design:type", Object)
], PriceListDto.prototype, "endDate", void 0);
__decorate([
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], PriceListDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], PriceListDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(1000),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => PriceListItemInputDto),
    __metadata("design:type", Array)
], PriceListDto.prototype, "items", void 0);
class RetailCatalogQueryDto {
    search;
    templateId;
    registerId;
}
exports.RetailCatalogQueryDto = RetailCatalogQueryDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], RetailCatalogQueryDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], RetailCatalogQueryDto.prototype, "templateId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], RetailCatalogQueryDto.prototype, "registerId", void 0);
//# sourceMappingURL=retail.dto.js.map