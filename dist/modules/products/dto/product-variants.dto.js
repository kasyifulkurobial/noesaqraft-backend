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
exports.GenerateVariantsDto = exports.VariantSelectionDto = exports.UpdateTemplateDto = exports.CreateTemplateDto = exports.AttributeDto = exports.UpdateAttributeValueDto = exports.UpdateAttributeDto = exports.AttributeValueDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
class AttributeValueDto {
    name;
    code;
    sequence;
    priceExtra;
}
exports.AttributeValueDto = AttributeValueDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1, { message: 'Attribute value name is required' }),
    (0, class_validator_1.MaxLength)(60),
    __metadata("design:type", String)
], AttributeValueDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9]{1,10}$/, { message: 'Value code must be 1–10 letters or digits (used in the SKU)' }),
    __metadata("design:type", String)
], AttributeValueDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], AttributeValueDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    __metadata("design:type", Number)
], AttributeValueDto.prototype, "priceExtra", void 0);
class UpdateAttributeDto {
    name;
    sequence;
}
exports.UpdateAttributeDto = UpdateAttributeDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2, { message: 'Attribute name must be at least 2 characters' }),
    (0, class_validator_1.MaxLength)(60),
    __metadata("design:type", String)
], UpdateAttributeDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], UpdateAttributeDto.prototype, "sequence", void 0);
class UpdateAttributeValueDto {
    name;
    code;
    sequence;
    priceExtra;
}
exports.UpdateAttributeValueDto = UpdateAttributeValueDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1, { message: 'Attribute value name is required' }),
    (0, class_validator_1.MaxLength)(60),
    __metadata("design:type", String)
], UpdateAttributeValueDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9]{1,10}$/, { message: 'Value code must be 1–10 letters or digits (used in the SKU)' }),
    __metadata("design:type", String)
], UpdateAttributeValueDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], UpdateAttributeValueDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    __metadata("design:type", Number)
], UpdateAttributeValueDto.prototype, "priceExtra", void 0);
class AttributeDto {
    name;
    sequence;
    values;
}
exports.AttributeDto = AttributeDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2, { message: 'Attribute name must be at least 2 characters' }),
    (0, class_validator_1.MaxLength)(60),
    __metadata("design:type", String)
], AttributeDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], AttributeDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'Add at least one attribute value' }),
    (0, class_validator_1.ArrayMaxSize)(50),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => AttributeValueDto),
    __metadata("design:type", Array)
], AttributeDto.prototype, "values", void 0);
class CreateTemplateDto {
    name;
    skuPrefix;
    productType;
    categoryId;
    baseUomId;
    salePrice;
    purchasePrice;
    purchasePolicy;
    salesInvoicePolicy;
    trackingMethod;
    attributeIds;
}
exports.CreateTemplateDto = CreateTemplateDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2, { message: 'Template name must be at least 2 characters' }),
    (0, class_validator_1.MaxLength)(200),
    __metadata("design:type", String)
], CreateTemplateDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9]{2,20}$/, { message: 'SKU prefix must be 2–20 letters or digits' }),
    __metadata("design:type", String)
], CreateTemplateDto.prototype, "skuPrefix", void 0);
__decorate([
    (0, class_validator_1.IsIn)(['GOODS', 'SERVICE']),
    __metadata("design:type", String)
], CreateTemplateDto.prototype, "productType", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateTemplateDto.prototype, "categoryId", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Select a base unit of measure' }),
    __metadata("design:type", String)
], CreateTemplateDto.prototype, "baseUomId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], CreateTemplateDto.prototype, "salePrice", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], CreateTemplateDto.prototype, "purchasePrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['ORDERED', 'RECEIVED']),
    __metadata("design:type", String)
], CreateTemplateDto.prototype, "purchasePolicy", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['ORDERED', 'DELIVERED']),
    __metadata("design:type", String)
], CreateTemplateDto.prototype, "salesInvoicePolicy", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['NONE', 'LOT', 'SERIAL']),
    __metadata("design:type", String)
], CreateTemplateDto.prototype, "trackingMethod", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'Select at least one variant attribute' }),
    (0, class_validator_1.ArrayMaxSize)(3, { message: 'A template can have at most three variant attributes' }),
    (0, class_validator_1.IsUUID)('all', { each: true }),
    __metadata("design:type", Array)
], CreateTemplateDto.prototype, "attributeIds", void 0);
class UpdateTemplateDto {
    name;
    skuPrefix;
    categoryId;
    salePrice;
    purchasePrice;
    purchasePolicy;
    salesInvoicePolicy;
    trackingMethod;
    isActive;
}
exports.UpdateTemplateDto = UpdateTemplateDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2, { message: 'Template name must be at least 2 characters' }),
    (0, class_validator_1.MaxLength)(200),
    __metadata("design:type", String)
], UpdateTemplateDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9]{2,20}$/, { message: 'SKU prefix must be 2–20 letters or digits' }),
    __metadata("design:type", String)
], UpdateTemplateDto.prototype, "skuPrefix", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], UpdateTemplateDto.prototype, "categoryId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], UpdateTemplateDto.prototype, "salePrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], UpdateTemplateDto.prototype, "purchasePrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['ORDERED', 'RECEIVED']),
    __metadata("design:type", String)
], UpdateTemplateDto.prototype, "purchasePolicy", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['ORDERED', 'DELIVERED']),
    __metadata("design:type", String)
], UpdateTemplateDto.prototype, "salesInvoicePolicy", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['NONE', 'LOT', 'SERIAL']),
    __metadata("design:type", String)
], UpdateTemplateDto.prototype, "trackingMethod", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateTemplateDto.prototype, "isActive", void 0);
class VariantSelectionDto {
    attributeId;
    valueIds;
}
exports.VariantSelectionDto = VariantSelectionDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], VariantSelectionDto.prototype, "attributeId", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(50),
    (0, class_validator_1.IsUUID)('all', { each: true }),
    __metadata("design:type", Array)
], VariantSelectionDto.prototype, "valueIds", void 0);
class GenerateVariantsDto {
    selections;
}
exports.GenerateVariantsDto = GenerateVariantsDto;
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1),
    (0, class_validator_1.ArrayMaxSize)(3),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => VariantSelectionDto),
    __metadata("design:type", Array)
], GenerateVariantsDto.prototype, "selections", void 0);
//# sourceMappingURL=product-variants.dto.js.map