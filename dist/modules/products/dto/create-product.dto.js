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
exports.CreateProductDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const client_1 = require("@prisma/client");
const optionalNullableInt = ({ value }) => {
    if (value === null || value === undefined || value === '')
        return null;
    return Number(value);
};
class CreateProductDto {
    name;
    internalReference;
    barcode;
    description;
    productType = client_1.ProductType.GOODS;
    purchasePolicy;
    salesInvoicePolicy;
    landedCostOk;
    landedCostSplitMethod;
    weight;
    volume;
    trackingMethod;
    useExpirationDate;
    expirationTimeDays;
    useTimeDays;
    removalTimeDays;
    alertTimeDays;
    categoryId;
    baseUomId;
    purchaseUomId;
    salePrice = 0;
    purchasePrice = 0;
    currencyCode = 'IDR';
    canBeSold = true;
    canBePurchased = true;
    saleTaxCodeId;
    purchaseTaxCodeId;
}
exports.CreateProductDto = CreateProductDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'Product name is required' }),
    (0, class_transformer_1.Transform)(({ value }) => (typeof value === 'string' ? value.trim() : value)),
    __metadata("design:type", String)
], CreateProductDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_transformer_1.Transform)(({ value }) => (typeof value === 'string' ? value.trim() || undefined : undefined)),
    __metadata("design:type", String)
], CreateProductDto.prototype, "internalReference", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_transformer_1.Transform)(({ value }) => (typeof value === 'string' ? value.trim() || undefined : undefined)),
    __metadata("design:type", String)
], CreateProductDto.prototype, "barcode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateProductDto.prototype, "description", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(client_1.ProductType, { message: 'Product type must be GOODS or SERVICE' }),
    __metadata("design:type", String)
], CreateProductDto.prototype, "productType", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(client_1.PurchaseBillingPolicy, { message: 'Purchase billing policy must be ORDERED or RECEIVED' }),
    __metadata("design:type", String)
], CreateProductDto.prototype, "purchasePolicy", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(client_1.SalesInvoicePolicy, { message: 'Sales invoicing policy must be ORDERED or DELIVERED' }),
    __metadata("design:type", String)
], CreateProductDto.prototype, "salesInvoicePolicy", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateProductDto.prototype, "landedCostOk", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['EQUAL', 'BY_QUANTITY', 'BY_CURRENT_COST', 'BY_WEIGHT', 'BY_VOLUME'], { message: 'Invalid landed cost split method' }),
    __metadata("design:type", String)
], CreateProductDto.prototype, "landedCostSplitMethod", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 4 }, { message: 'Weight must be a number' }),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], CreateProductDto.prototype, "weight", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 4 }, { message: 'Volume must be a number' }),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], CreateProductDto.prototype, "volume", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(client_1.TrackingMethod, { message: 'Tracking method must be NONE, LOT, or SERIAL' }),
    __metadata("design:type", String)
], CreateProductDto.prototype, "trackingMethod", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateProductDto.prototype, "useExpirationDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(optionalNullableInt),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null && v !== undefined),
    (0, class_validator_1.IsNumber)({}, { message: 'Expiration time must be a number of days' }),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Object)
], CreateProductDto.prototype, "expirationTimeDays", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(optionalNullableInt),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null && v !== undefined),
    (0, class_validator_1.IsNumber)({}, { message: 'Use time must be a number of days' }),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Object)
], CreateProductDto.prototype, "useTimeDays", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(optionalNullableInt),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null && v !== undefined),
    (0, class_validator_1.IsNumber)({}, { message: 'Removal time must be a number of days' }),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Object)
], CreateProductDto.prototype, "removalTimeDays", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(optionalNullableInt),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null && v !== undefined),
    (0, class_validator_1.IsNumber)({}, { message: 'Alert time must be a number of days' }),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Object)
], CreateProductDto.prototype, "alertTimeDays", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null),
    (0, class_validator_1.IsUUID)('all', { message: 'Category ID must be a valid UUID' }),
    __metadata("design:type", Object)
], CreateProductDto.prototype, "categoryId", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'Select a base unit of measure' }),
    (0, class_validator_1.IsUUID)('all', { message: 'Base unit ID must be a valid UUID' }),
    __metadata("design:type", String)
], CreateProductDto.prototype, "baseUomId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null),
    (0, class_validator_1.IsUUID)('all', { message: 'Purchase unit ID must be a valid UUID' }),
    __metadata("design:type", Object)
], CreateProductDto.prototype, "purchaseUomId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)({}, { message: 'Sales price must be a number' }),
    (0, class_validator_1.Min)(0, { message: 'Sales price cannot be negative' }),
    __metadata("design:type", Number)
], CreateProductDto.prototype, "salePrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)({}, { message: 'Cost must be a number' }),
    (0, class_validator_1.Min)(0, { message: 'Cost cannot be negative' }),
    __metadata("design:type", Number)
], CreateProductDto.prototype, "purchasePrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateProductDto.prototype, "currencyCode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateProductDto.prototype, "canBeSold", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateProductDto.prototype, "canBePurchased", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid sales tax code' }),
    __metadata("design:type", Object)
], CreateProductDto.prototype, "saleTaxCodeId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid purchase tax code' }),
    __metadata("design:type", Object)
], CreateProductDto.prototype, "purchaseTaxCodeId", void 0);
//# sourceMappingURL=create-product.dto.js.map