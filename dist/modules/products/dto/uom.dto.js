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
exports.ConvertUomDto = exports.UpdateUomDto = exports.CreateUomDto = exports.CreateUomCategoryDto = void 0;
const class_validator_1 = require("class-validator");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const class_transformer_1 = require("class-transformer");
class CreateUomCategoryDto {
    name;
}
exports.CreateUomCategoryDto = CreateUomCategoryDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'UoM category name is required' }),
    (0, class_transformer_1.Transform)(({ value }) => (typeof value === 'string' ? value.trim() : value)),
    __metadata("design:type", String)
], CreateUomCategoryDto.prototype, "name", void 0);
class CreateUomDto {
    categoryId;
    name;
    symbol;
    conversionFactor;
    roundingPrecision;
    isBaseUnit = false;
    coretaxUnitCode;
}
exports.CreateUomDto = CreateUomDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'Select a UoM category' }),
    (0, class_validator_1.IsUUID)('all', { message: 'UoM category ID must be a valid UUID' }),
    __metadata("design:type", String)
], CreateUomDto.prototype, "categoryId", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'Unit name is required' }),
    (0, class_transformer_1.Transform)(({ value }) => (typeof value === 'string' ? value.trim() : value)),
    __metadata("design:type", String)
], CreateUomDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'Unit symbol is required (e.g. pcs, kg, m)' }),
    (0, class_transformer_1.Transform)(({ value }) => (typeof value === 'string' ? value.trim() : value)),
    __metadata("design:type", String)
], CreateUomDto.prototype, "symbol", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Conversion factor to the base unit is required' }),
    __metadata("design:type", Object)
], CreateUomDto.prototype, "conversionFactor", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Object)
], CreateUomDto.prototype, "roundingPrecision", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateUomDto.prototype, "isBaseUnit", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null),
    (0, class_validator_1.IsIn)(core_manifest_1.CORETAX_UNIT_CODES.map((u) => u.code), { message: 'Unknown Coretax unit code' }),
    __metadata("design:type", Object)
], CreateUomDto.prototype, "coretaxUnitCode", void 0);
class UpdateUomDto {
    name;
    symbol;
    conversionFactor;
    roundingPrecision;
    isActive;
    coretaxUnitCode;
}
exports.UpdateUomDto = UpdateUomDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'Unit name cannot be empty' }),
    (0, class_transformer_1.Transform)(({ value }) => (typeof value === 'string' ? value.trim() : value)),
    __metadata("design:type", String)
], UpdateUomDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'Unit symbol cannot be empty' }),
    (0, class_transformer_1.Transform)(({ value }) => (typeof value === 'string' ? value.trim() : value)),
    __metadata("design:type", String)
], UpdateUomDto.prototype, "symbol", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Object)
], UpdateUomDto.prototype, "conversionFactor", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Object)
], UpdateUomDto.prototype, "roundingPrecision", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateUomDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null),
    (0, class_validator_1.IsIn)(core_manifest_1.CORETAX_UNIT_CODES.map((u) => u.code), { message: 'Unknown Coretax unit code' }),
    __metadata("design:type", Object)
], UpdateUomDto.prototype, "coretaxUnitCode", void 0);
class ConvertUomDto {
    fromUomId;
    toUomId;
    quantity;
}
exports.ConvertUomDto = ConvertUomDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'Source unit ID is required' }),
    (0, class_validator_1.IsUUID)('all', { message: 'Source unit ID must be a valid UUID' }),
    __metadata("design:type", String)
], ConvertUomDto.prototype, "fromUomId", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'Target unit ID is required' }),
    (0, class_validator_1.IsUUID)('all', { message: 'Target unit ID must be a valid UUID' }),
    __metadata("design:type", String)
], ConvertUomDto.prototype, "toUomId", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Quantity to convert is required' }),
    __metadata("design:type", Object)
], ConvertUomDto.prototype, "quantity", void 0);
//# sourceMappingURL=uom.dto.js.map