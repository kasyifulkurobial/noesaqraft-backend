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
exports.UpdatePaymentTermDto = exports.CreatePaymentTermDto = exports.PaymentTermLineInputDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const to_number_1 = require("../../../common/to-number");
const VALUE_TYPES = ['PERCENT', 'FIXED', 'BALANCE'];
const trim = ({ value }) => (typeof value === 'string' ? value.trim() : value);
class PaymentTermLineInputDto {
    valueType;
    value;
    days;
    endOfMonth;
    sequence;
}
exports.PaymentTermLineInputDto = PaymentTermLineInputDto;
__decorate([
    (0, class_validator_1.IsIn)(VALUE_TYPES, { message: 'Invalid value type' }),
    __metadata("design:type", String)
], PaymentTermLineInputDto.prototype, "valueType", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }, { message: 'Value must be a number' }),
    (0, class_validator_1.Min)(0, { message: 'Value cannot be negative' }),
    (0, class_validator_1.Max)(9999999999999),
    __metadata("design:type", Number)
], PaymentTermLineInputDto.prototype, "value", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)({ message: 'Days must be a whole number' }),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(3650),
    __metadata("design:type", Number)
], PaymentTermLineInputDto.prototype, "days", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], PaymentTermLineInputDto.prototype, "endOfMonth", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(100000),
    __metadata("design:type", Number)
], PaymentTermLineInputDto.prototype, "sequence", void 0);
class CreatePaymentTermDto {
    name;
    note;
    sequence;
    isActive;
    lines;
}
exports.CreatePaymentTermDto = CreatePaymentTermDto;
__decorate([
    (0, class_transformer_1.Transform)(trim),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1, { message: 'Payment term name is required' }),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], CreatePaymentTermDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1000),
    __metadata("design:type", Object)
], CreatePaymentTermDto.prototype, "note", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(100000),
    __metadata("design:type", Number)
], CreatePaymentTermDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreatePaymentTermDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'Payment term must have at least one line' }),
    (0, class_validator_1.ArrayMaxSize)(50),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => PaymentTermLineInputDto),
    __metadata("design:type", Array)
], CreatePaymentTermDto.prototype, "lines", void 0);
class UpdatePaymentTermDto {
    name;
    note;
    sequence;
    isActive;
    lines;
}
exports.UpdatePaymentTermDto = UpdatePaymentTermDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(trim),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1, { message: 'Payment term name is required' }),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], UpdatePaymentTermDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1000),
    __metadata("design:type", Object)
], UpdatePaymentTermDto.prototype, "note", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(100000),
    __metadata("design:type", Number)
], UpdatePaymentTermDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdatePaymentTermDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'Payment term must have at least one line' }),
    (0, class_validator_1.ArrayMaxSize)(50),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => PaymentTermLineInputDto),
    __metadata("design:type", Array)
], UpdatePaymentTermDto.prototype, "lines", void 0);
//# sourceMappingURL=payment-term.dto.js.map