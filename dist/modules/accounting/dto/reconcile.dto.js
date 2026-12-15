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
exports.AutoMatchDto = exports.UpdateLockDatesDto = exports.ApplyReconcileModelDto = exports.UpdateReconcileModelDto = exports.CreateReconcileModelDto = exports.ReconcileModelLineDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const to_number_1 = require("../../../common/to-number");
class ReconcileModelLineDto {
    accountId;
    label;
    amountType;
    amount;
}
exports.ReconcileModelLineDto = ReconcileModelLineDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid account' }),
    __metadata("design:type", String)
], ReconcileModelLineDto.prototype, "accountId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", Object)
], ReconcileModelLineDto.prototype, "label", void 0);
__decorate([
    (0, class_validator_1.IsIn)(['PERCENTAGE', 'FIXED'], { message: 'Invalid amount type' }),
    __metadata("design:type", String)
], ReconcileModelLineDto.prototype, "amountType", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }, { message: 'The amount must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0.01, { message: 'The amount must be greater than 0' }),
    (0, class_validator_1.Max)(999999999999),
    __metadata("design:type", Number)
], ReconcileModelLineDto.prototype, "amount", void 0);
class CreateReconcileModelDto {
    name;
    journalId;
    lines;
}
exports.CreateReconcileModelDto = CreateReconcileModelDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], CreateReconcileModelDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid journal' }),
    __metadata("design:type", Object)
], CreateReconcileModelDto.prototype, "journalId", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'A model needs at least one line' }),
    (0, class_validator_1.ArrayMaxSize)(10),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => ReconcileModelLineDto),
    __metadata("design:type", Array)
], CreateReconcileModelDto.prototype, "lines", void 0);
class UpdateReconcileModelDto {
    name;
    isActive;
    journalId;
    lines;
}
exports.UpdateReconcileModelDto = UpdateReconcileModelDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], UpdateReconcileModelDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateReconcileModelDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid journal' }),
    __metadata("design:type", Object)
], UpdateReconcileModelDto.prototype, "journalId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'A model needs at least one line' }),
    (0, class_validator_1.ArrayMaxSize)(10),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => ReconcileModelLineDto),
    __metadata("design:type", Array)
], UpdateReconcileModelDto.prototype, "lines", void 0);
class ApplyReconcileModelDto {
    modelId;
}
exports.ApplyReconcileModelDto = ApplyReconcileModelDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid model' }),
    __metadata("design:type", String)
], ApplyReconcileModelDto.prototype, "modelId", void 0);
class UpdateLockDatesDto {
    fiscalLockDate;
    taxLockDate;
    saleLockDate;
    purchaseLockDate;
    hardLockDate;
}
exports.UpdateLockDatesDto = UpdateLockDatesDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_o, v) => v !== null),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid date format' }),
    __metadata("design:type", Object)
], UpdateLockDatesDto.prototype, "fiscalLockDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_o, v) => v !== null),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid date format' }),
    __metadata("design:type", Object)
], UpdateLockDatesDto.prototype, "taxLockDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_o, v) => v !== null),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid date format' }),
    __metadata("design:type", Object)
], UpdateLockDatesDto.prototype, "saleLockDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_o, v) => v !== null),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid date format' }),
    __metadata("design:type", Object)
], UpdateLockDatesDto.prototype, "purchaseLockDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_o, v) => v !== null),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid date format' }),
    __metadata("design:type", Object)
], UpdateLockDatesDto.prototype, "hardLockDate", void 0);
class AutoMatchDto {
    journalId;
}
exports.AutoMatchDto = AutoMatchDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid journal' }),
    __metadata("design:type", String)
], AutoMatchDto.prototype, "journalId", void 0);
//# sourceMappingURL=reconcile.dto.js.map