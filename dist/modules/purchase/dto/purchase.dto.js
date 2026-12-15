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
exports.PurchaseBulkActionDto = exports.PurchaseSettingsDto = exports.UpdateVendorProductPriceDto = exports.CreateVendorProductPriceDto = exports.CreateAlternativeRfqDto = exports.CancelPurchaseOrderDto = exports.ConfirmPurchaseOrderDto = exports.UpdatePurchaseOrderDto = exports.CreatePurchaseOrderDto = exports.CreatePurchaseOrderLineDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
class CreatePurchaseOrderLineDto {
    id;
    sequence;
    productId;
    description;
    quantity;
    uomId;
    unitPrice;
    discountPercent = 0;
    leadTimeDays = 1;
    taxCodeId;
    withholdingTaxCodeId;
    analyticDistribution;
}
exports.CreatePurchaseOrderLineDto = CreatePurchaseOrderLineDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid order line ID' }),
    __metadata("design:type", String)
], CreatePurchaseOrderLineDto.prototype, "id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CreatePurchaseOrderLineDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", Object)
], CreatePurchaseOrderLineDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreatePurchaseOrderLineDto.prototype, "description", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Quantity is required' }),
    (0, class_validator_1.IsNumber)({}, { message: 'Quantity must be a number' }),
    (0, class_validator_1.Min)(0.0001, { message: 'Quantity must be at least 0.0001' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreatePurchaseOrderLineDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Select a unit of measure' }),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid unit of measure ID' }),
    __metadata("design:type", String)
], CreatePurchaseOrderLineDto.prototype, "uomId", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Unit price is required' }),
    (0, class_validator_1.IsNumber)({}, { message: 'Unit price must be a number' }),
    (0, class_validator_1.Min)(0, { message: 'Unit price cannot be negative' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreatePurchaseOrderLineDto.prototype, "unitPrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)({}, { message: 'Discount must be a percentage' }),
    (0, class_validator_1.Min)(0, { message: 'Discount must be at least 0%' }),
    (0, class_validator_1.Max)(100, { message: 'Discount cannot exceed 100%' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreatePurchaseOrderLineDto.prototype, "discountPercent", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)({ message: 'Lead time must be a whole number of days' }),
    (0, class_validator_1.Min)(0, { message: 'Lead time must be at least 0 days' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreatePurchaseOrderLineDto.prototype, "leadTimeDays", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid tax code' }),
    __metadata("design:type", Object)
], CreatePurchaseOrderLineDto.prototype, "taxCodeId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid withholding tax code' }),
    __metadata("design:type", Object)
], CreatePurchaseOrderLineDto.prototype, "withholdingTaxCodeId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsObject)({ message: 'Invalid analytic distribution' }),
    __metadata("design:type", Object)
], CreatePurchaseOrderLineDto.prototype, "analyticDistribution", void 0);
class CreatePurchaseOrderDto {
    vendorId;
    vendorReference;
    orderDate;
    expectedArrivalDate;
    warehouseId;
    paymentTermId;
    currencyCode = 'IDR';
    notes;
    termsAndConditions;
    alternativeGroupId;
    lines;
}
exports.CreatePurchaseOrderDto = CreatePurchaseOrderDto;
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Select a vendor' }),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid vendor ID' }),
    __metadata("design:type", String)
], CreatePurchaseOrderDto.prototype, "vendorId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreatePurchaseOrderDto.prototype, "vendorReference", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid order date' }),
    __metadata("design:type", String)
], CreatePurchaseOrderDto.prototype, "orderDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid expected arrival date' }),
    __metadata("design:type", Object)
], CreatePurchaseOrderDto.prototype, "expectedArrivalDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid warehouse ID' }),
    __metadata("design:type", Object)
], CreatePurchaseOrderDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid payment term ID' }),
    __metadata("design:type", Object)
], CreatePurchaseOrderDto.prototype, "paymentTermId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreatePurchaseOrderDto.prototype, "currencyCode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreatePurchaseOrderDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreatePurchaseOrderDto.prototype, "termsAndConditions", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreatePurchaseOrderDto.prototype, "alternativeGroupId", void 0);
__decorate([
    (0, class_validator_1.IsArray)({ message: 'Order lines must be an array' }),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => CreatePurchaseOrderLineDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], CreatePurchaseOrderDto.prototype, "lines", void 0);
class UpdatePurchaseOrderDto {
    version;
    vendorId;
    vendorReference;
    orderDate;
    expectedArrivalDate;
    warehouseId;
    paymentTermId;
    currencyCode;
    notes;
    termsAndConditions;
    lines;
}
exports.UpdatePurchaseOrderDto = UpdatePurchaseOrderDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'Version must be a whole number' }),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], UpdatePurchaseOrderDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid vendor ID' }),
    __metadata("design:type", String)
], UpdatePurchaseOrderDto.prototype, "vendorId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], UpdatePurchaseOrderDto.prototype, "vendorReference", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid order date' }),
    __metadata("design:type", String)
], UpdatePurchaseOrderDto.prototype, "orderDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid expected arrival date' }),
    __metadata("design:type", Object)
], UpdatePurchaseOrderDto.prototype, "expectedArrivalDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid warehouse ID' }),
    __metadata("design:type", Object)
], UpdatePurchaseOrderDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid payment term ID' }),
    __metadata("design:type", Object)
], UpdatePurchaseOrderDto.prototype, "paymentTermId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdatePurchaseOrderDto.prototype, "currencyCode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], UpdatePurchaseOrderDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], UpdatePurchaseOrderDto.prototype, "termsAndConditions", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)({ message: 'Order lines must be an array' }),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => CreatePurchaseOrderLineDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], UpdatePurchaseOrderDto.prototype, "lines", void 0);
class ConfirmPurchaseOrderDto {
    version;
    cancelAlternatives;
}
exports.ConfirmPurchaseOrderDto = ConfirmPurchaseOrderDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'Version must be a whole number' }),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], ConfirmPurchaseOrderDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], ConfirmPurchaseOrderDto.prototype, "cancelAlternatives", void 0);
class CancelPurchaseOrderDto {
    reason;
}
exports.CancelPurchaseOrderDto = CancelPurchaseOrderDto;
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'A cancellation reason is required' }),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CancelPurchaseOrderDto.prototype, "reason", void 0);
class CreateAlternativeRfqDto {
    sourceRfqId;
    targetVendorId;
    notes;
}
exports.CreateAlternativeRfqDto = CreateAlternativeRfqDto;
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'The source RFQ ID is required' }),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid source RFQ ID' }),
    __metadata("design:type", String)
], CreateAlternativeRfqDto.prototype, "sourceRfqId", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Select the alternative vendor' }),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid alternative vendor ID' }),
    __metadata("design:type", String)
], CreateAlternativeRfqDto.prototype, "targetVendorId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateAlternativeRfqDto.prototype, "notes", void 0);
class CreateVendorProductPriceDto {
    vendorId;
    productId;
    minQuantity = 1.0;
    uomId;
    currencyCode = 'IDR';
    unitPrice;
    leadTimeDays = 1;
    validFrom;
    validTo;
    isActive = true;
}
exports.CreateVendorProductPriceDto = CreateVendorProductPriceDto;
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Select a vendor' }),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid vendor ID' }),
    __metadata("design:type", String)
], CreateVendorProductPriceDto.prototype, "vendorId", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Select a product' }),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid product ID' }),
    __metadata("design:type", String)
], CreateVendorProductPriceDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)({}, { message: 'Minimum quantity must be a number' }),
    (0, class_validator_1.Min)(0.0001, { message: 'Quantity must be at least 0.0001' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreateVendorProductPriceDto.prototype, "minQuantity", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Select a unit of measure' }),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid unit of measure ID' }),
    __metadata("design:type", String)
], CreateVendorProductPriceDto.prototype, "uomId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateVendorProductPriceDto.prototype, "currencyCode", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'The vendor price is required' }),
    (0, class_validator_1.IsNumber)({}, { message: 'The vendor price must be a number' }),
    (0, class_validator_1.Min)(0, { message: 'The vendor price cannot be negative' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreateVendorProductPriceDto.prototype, "unitPrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)({ message: 'Lead time must be a whole number of days' }),
    (0, class_validator_1.Min)(0, { message: 'Lead time must be at least 0 days' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreateVendorProductPriceDto.prototype, "leadTimeDays", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid valid-from date' }),
    __metadata("design:type", Object)
], CreateVendorProductPriceDto.prototype, "validFrom", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid valid-to date' }),
    __metadata("design:type", Object)
], CreateVendorProductPriceDto.prototype, "validTo", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateVendorProductPriceDto.prototype, "isActive", void 0);
class UpdateVendorProductPriceDto {
    minQuantity;
    uomId;
    currencyCode;
    unitPrice;
    leadTimeDays;
    validFrom;
    validTo;
    isActive;
}
exports.UpdateVendorProductPriceDto = UpdateVendorProductPriceDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)({}, { message: 'Minimum quantity must be a number' }),
    (0, class_validator_1.Min)(0.0001, { message: 'Quantity must be at least 0.0001' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], UpdateVendorProductPriceDto.prototype, "minQuantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid unit of measure ID' }),
    __metadata("design:type", String)
], UpdateVendorProductPriceDto.prototype, "uomId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateVendorProductPriceDto.prototype, "currencyCode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)({}, { message: 'The vendor price must be a number' }),
    (0, class_validator_1.Min)(0, { message: 'The vendor price cannot be negative' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], UpdateVendorProductPriceDto.prototype, "unitPrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)({ message: 'Lead time must be a whole number of days' }),
    (0, class_validator_1.Min)(0, { message: 'Lead time must be at least 0 days' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], UpdateVendorProductPriceDto.prototype, "leadTimeDays", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid valid-from date' }),
    __metadata("design:type", Object)
], UpdateVendorProductPriceDto.prototype, "validFrom", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid valid-to date' }),
    __metadata("design:type", Object)
], UpdateVendorProductPriceDto.prototype, "validTo", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateVendorProductPriceDto.prototype, "isActive", void 0);
class PurchaseSettingsDto {
    doubleValidation;
    doubleValidationAmount;
    lockConfirmedOrders;
}
exports.PurchaseSettingsDto = PurchaseSettingsDto;
__decorate([
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], PurchaseSettingsDto.prototype, "doubleValidation", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)({}, { message: 'The approval amount must be a number' }),
    (0, class_validator_1.Min)(0, { message: 'The approval amount cannot be negative' }),
    __metadata("design:type", Number)
], PurchaseSettingsDto.prototype, "doubleValidationAmount", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], PurchaseSettingsDto.prototype, "lockConfirmedOrders", void 0);
class PurchaseBulkActionDto {
    ids;
    reason;
}
exports.PurchaseBulkActionDto = PurchaseBulkActionDto;
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'Select at least one order' }),
    (0, class_validator_1.ArrayMaxSize)(100, { message: 'You can act on at most 100 orders at a time' }),
    (0, class_validator_1.IsUUID)('all', { each: true, message: 'Invalid order ID' }),
    __metadata("design:type", Array)
], PurchaseBulkActionDto.prototype, "ids", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], PurchaseBulkActionDto.prototype, "reason", void 0);
//# sourceMappingURL=purchase.dto.js.map