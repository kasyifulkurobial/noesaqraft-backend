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
exports.QueryEligibleOperationsDto = exports.QueryLandedCostsDto = exports.LandedCostVersionDto = exports.UpdateLandedCostDto = exports.CreateLandedCostDto = exports.LandedCostLineDto = void 0;
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const SPLIT_METHODS = ['EQUAL', 'BY_QUANTITY', 'BY_CURRENT_COST', 'BY_WEIGHT', 'BY_VOLUME'];
class LandedCostLineDto {
    productId;
    name;
    accountId;
    amount;
    splitMethod;
}
exports.LandedCostLineDto = LandedCostLineDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid product' }),
    __metadata("design:type", Object)
], LandedCostLineDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'A description is required' }),
    (0, class_validator_1.MaxLength)(255),
    __metadata("design:type", String)
], LandedCostLineDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid account' }),
    __metadata("design:type", Object)
], LandedCostLineDto.prototype, "accountId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 2 }, { message: 'The cost must be a number with at most 2 decimals' }),
    (0, class_validator_1.Min)(-1_000_000_000_000),
    (0, class_validator_1.Max)(1_000_000_000_000),
    __metadata("design:type", Number)
], LandedCostLineDto.prototype, "amount", void 0);
__decorate([
    (0, class_validator_1.IsIn)(SPLIT_METHODS, { message: 'Invalid split method' }),
    __metadata("design:type", String)
], LandedCostLineDto.prototype, "splitMethod", void 0);
class CreateLandedCostDto {
    date;
    description;
    operationIds;
    lines;
}
exports.CreateLandedCostDto = CreateLandedCostDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], CreateLandedCostDto.prototype, "date", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(2000),
    __metadata("design:type", Object)
], CreateLandedCostDto.prototype, "description", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(100),
    (0, class_validator_1.IsUUID)('all', { each: true, message: 'Invalid transfer' }),
    __metadata("design:type", Array)
], CreateLandedCostDto.prototype, "operationIds", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'Add at least one cost line' }),
    (0, class_validator_1.ArrayMaxSize)(50),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => LandedCostLineDto),
    __metadata("design:type", Array)
], CreateLandedCostDto.prototype, "lines", void 0);
class UpdateLandedCostDto {
    version;
    date;
    description;
    operationIds;
    lines;
}
exports.UpdateLandedCostDto = UpdateLandedCostDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], UpdateLandedCostDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], UpdateLandedCostDto.prototype, "date", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(2000),
    __metadata("design:type", Object)
], UpdateLandedCostDto.prototype, "description", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(100),
    (0, class_validator_1.IsUUID)('all', { each: true, message: 'Invalid transfer' }),
    __metadata("design:type", Array)
], UpdateLandedCostDto.prototype, "operationIds", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'Add at least one cost line' }),
    (0, class_validator_1.ArrayMaxSize)(50),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => LandedCostLineDto),
    __metadata("design:type", Array)
], UpdateLandedCostDto.prototype, "lines", void 0);
class LandedCostVersionDto {
    version;
}
exports.LandedCostVersionDto = LandedCostVersionDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], LandedCostVersionDto.prototype, "version", void 0);
class QueryLandedCostsDto {
    status;
    search;
    vendorBillId;
    page;
    limit;
}
exports.QueryLandedCostsDto = QueryLandedCostsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['DRAFT', 'POSTED', 'CANCELLED']),
    __metadata("design:type", String)
], QueryLandedCostsDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QueryLandedCostsDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryLandedCostsDto.prototype, "vendorBillId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryLandedCostsDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], QueryLandedCostsDto.prototype, "limit", void 0);
class QueryEligibleOperationsDto {
    search;
}
exports.QueryEligibleOperationsDto = QueryEligibleOperationsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QueryEligibleOperationsDto.prototype, "search", void 0);
//# sourceMappingURL=landed-costs.dto.js.map