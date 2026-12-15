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
exports.UpdateWithholdingTaxCodeDto = exports.CreateWithholdingTaxCodeDto = exports.QueryTaxCodesDto = exports.UpdateTaxCodeDto = exports.CreateTaxCodeDto = void 0;
const class_transformer_1 = require("class-transformer");
const to_number_1 = require("../../../common/to-number");
const class_validator_1 = require("class-validator");
const SCOPES = ['SALE', 'PURCHASE'];
const WHT_TYPES = ['PPH_23', 'PPH_4_2', 'PPH_21', 'PPH_22'];
class CreateTaxCodeDto {
    code;
    name;
    scope;
    rate;
    dppNumerator;
    dppDenominator;
    priceIncluded;
}
exports.CreateTaxCodeDto = CreateTaxCodeDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9-]{2,20}$/, { message: 'Tax code: 2–20 characters, letters, digits or hyphens' }),
    __metadata("design:type", String)
], CreateTaxCodeDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2, { message: 'Tax name must be at least 2 characters' }),
    (0, class_validator_1.MaxLength)(100, { message: 'Tax name can be at most 100 characters' }),
    __metadata("design:type", String)
], CreateTaxCodeDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsIn)(SCOPES, { message: 'Tax scope must be SALE or PURCHASE' }),
    __metadata("design:type", String)
], CreateTaxCodeDto.prototype, "scope", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 2 }, { message: 'Rate must be a number (at most 2 decimals)' }),
    (0, class_validator_1.Min)(0, { message: 'Rate must be at least 0%' }),
    (0, class_validator_1.Max)(100, { message: 'Rate can be at most 100%' }),
    __metadata("design:type", Number)
], CreateTaxCodeDto.prototype, "rate", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)({ message: 'DPP numerator must be an integer' }),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], CreateTaxCodeDto.prototype, "dppNumerator", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)({ message: 'DPP denominator must be an integer' }),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], CreateTaxCodeDto.prototype, "dppDenominator", void 0);
__decorate([
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateTaxCodeDto.prototype, "priceIncluded", void 0);
class UpdateTaxCodeDto {
    name;
    isActive;
    scope;
    rate;
    dppNumerator;
    dppDenominator;
    priceIncluded;
}
exports.UpdateTaxCodeDto = UpdateTaxCodeDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2, { message: 'Tax name must be at least 2 characters' }),
    (0, class_validator_1.MaxLength)(100, { message: 'Tax name can be at most 100 characters' }),
    __metadata("design:type", String)
], UpdateTaxCodeDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateTaxCodeDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(SCOPES, { message: 'Tax scope must be SALE or PURCHASE' }),
    __metadata("design:type", String)
], UpdateTaxCodeDto.prototype, "scope", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 2 }, { message: 'Rate must be a number (at most 2 decimals)' }),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], UpdateTaxCodeDto.prototype, "rate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], UpdateTaxCodeDto.prototype, "dppNumerator", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], UpdateTaxCodeDto.prototype, "dppDenominator", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateTaxCodeDto.prototype, "priceIncluded", void 0);
class QueryTaxCodesDto {
    scope;
    includeInactive;
}
exports.QueryTaxCodesDto = QueryTaxCodesDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(SCOPES),
    __metadata("design:type", String)
], QueryTaxCodesDto.prototype, "scope", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => value === true || value === 'true'),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryTaxCodesDto.prototype, "includeInactive", void 0);
class CreateWithholdingTaxCodeDto {
    code;
    name;
    taxType;
    taxObjectCode;
    scope;
    rate;
}
exports.CreateWithholdingTaxCodeDto = CreateWithholdingTaxCodeDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9-]{2,20}$/, { message: 'Withholding tax code: 2–20 characters, letters, digits or hyphens' }),
    __metadata("design:type", String)
], CreateWithholdingTaxCodeDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2, { message: 'Tax name must be at least 2 characters' }),
    (0, class_validator_1.MaxLength)(100, { message: 'Tax name can be at most 100 characters' }),
    __metadata("design:type", String)
], CreateWithholdingTaxCodeDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsIn)(WHT_TYPES, { message: 'Invalid PPh tax type (PPH_23, PPH_4_2, PPH_21, PPH_22)' }),
    __metadata("design:type", String)
], CreateWithholdingTaxCodeDto.prototype, "taxType", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^[0-9]{2}-[0-9]{3}-[0-9]{2}$/, { message: 'Tax object code (Kode Objek Pajak) must follow e-Bupot format XX-XXX-XX (e.g. 24-104-01)' }),
    __metadata("design:type", String)
], CreateWithholdingTaxCodeDto.prototype, "taxObjectCode", void 0);
__decorate([
    (0, class_validator_1.IsIn)(SCOPES, { message: 'Tax scope must be SALE or PURCHASE' }),
    __metadata("design:type", String)
], CreateWithholdingTaxCodeDto.prototype, "scope", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 2 }, { message: 'Rate must be a number (at most 2 decimals)' }),
    (0, class_validator_1.Min)(0.01, { message: 'Withholding rate must be greater than 0%' }),
    (0, class_validator_1.Max)(100, { message: 'Withholding rate can be at most 100%' }),
    __metadata("design:type", Number)
], CreateWithholdingTaxCodeDto.prototype, "rate", void 0);
class UpdateWithholdingTaxCodeDto {
    name;
    isActive;
    taxType;
    taxObjectCode;
    scope;
    rate;
}
exports.UpdateWithholdingTaxCodeDto = UpdateWithholdingTaxCodeDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2, { message: 'Tax name must be at least 2 characters' }),
    (0, class_validator_1.MaxLength)(100, { message: 'Tax name can be at most 100 characters' }),
    __metadata("design:type", String)
], UpdateWithholdingTaxCodeDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateWithholdingTaxCodeDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(WHT_TYPES, { message: 'Invalid PPh tax type' }),
    __metadata("design:type", String)
], UpdateWithholdingTaxCodeDto.prototype, "taxType", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^[0-9]{2}-[0-9]{3}-[0-9]{2}$/, { message: 'Tax object code (Kode Objek Pajak) must follow e-Bupot format XX-XXX-XX' }),
    __metadata("design:type", String)
], UpdateWithholdingTaxCodeDto.prototype, "taxObjectCode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(SCOPES, { message: 'Tax scope must be SALE or PURCHASE' }),
    __metadata("design:type", String)
], UpdateWithholdingTaxCodeDto.prototype, "scope", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 2 }, { message: 'Rate must be a number (at most 2 decimals)' }),
    (0, class_validator_1.Min)(0.01),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], UpdateWithholdingTaxCodeDto.prototype, "rate", void 0);
//# sourceMappingURL=tax-code.dto.js.map