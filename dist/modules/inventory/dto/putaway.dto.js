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
exports.CreateRevaluationDto = exports.QueryPutawayRulesDto = exports.UpdatePutawayRuleDto = exports.CreatePutawayRuleDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const toInt = ({ value }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));
const toBool = ({ value }) => (value === 'true' ? true : value === 'false' ? false : value);
class CreatePutawayRuleDto {
    locationInId;
    productId;
    categoryId;
    locationOutId;
    sequence;
    isActive;
}
exports.CreatePutawayRuleDto = CreatePutawayRuleDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid location ID' }),
    __metadata("design:type", String)
], CreatePutawayRuleDto.prototype, "locationInId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid product ID' }),
    __metadata("design:type", Object)
], CreatePutawayRuleDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid product category ID' }),
    __metadata("design:type", Object)
], CreatePutawayRuleDto.prototype, "categoryId", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid location ID' }),
    __metadata("design:type", String)
], CreatePutawayRuleDto.prototype, "locationOutId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(9999),
    __metadata("design:type", Number)
], CreatePutawayRuleDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreatePutawayRuleDto.prototype, "isActive", void 0);
class UpdatePutawayRuleDto {
    locationInId;
    productId;
    categoryId;
    locationOutId;
    sequence;
    isActive;
}
exports.UpdatePutawayRuleDto = UpdatePutawayRuleDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid location ID' }),
    __metadata("design:type", String)
], UpdatePutawayRuleDto.prototype, "locationInId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid product ID' }),
    __metadata("design:type", Object)
], UpdatePutawayRuleDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid product category ID' }),
    __metadata("design:type", Object)
], UpdatePutawayRuleDto.prototype, "categoryId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid location ID' }),
    __metadata("design:type", String)
], UpdatePutawayRuleDto.prototype, "locationOutId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(9999),
    __metadata("design:type", Number)
], UpdatePutawayRuleDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdatePutawayRuleDto.prototype, "isActive", void 0);
class QueryPutawayRulesDto {
    search;
    locationInId;
    productId;
    includeInactive;
    page;
    limit;
}
exports.QueryPutawayRulesDto = QueryPutawayRulesDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QueryPutawayRulesDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryPutawayRulesDto.prototype, "locationInId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryPutawayRulesDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toBool),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryPutawayRulesDto.prototype, "includeInactive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryPutawayRulesDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryPutawayRulesDto.prototype, "limit", void 0);
class CreateRevaluationDto {
    productId;
    newValue;
    reason;
}
exports.CreateRevaluationDto = CreateRevaluationDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid product ID' }),
    __metadata("design:type", String)
], CreateRevaluationDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], CreateRevaluationDto.prototype, "newValue", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(5, { message: 'The reason needs at least 5 characters' }),
    (0, class_validator_1.MaxLength)(255),
    __metadata("design:type", String)
], CreateRevaluationDto.prototype, "reason", void 0);
//# sourceMappingURL=putaway.dto.js.map