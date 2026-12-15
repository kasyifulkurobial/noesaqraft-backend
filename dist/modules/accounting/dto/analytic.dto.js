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
exports.QueryCashFlowDto = exports.SendFollowUpDto = exports.UpdateDunningLevelDto = exports.QueryFollowUpsDto = exports.QueryFollowUpLogDto = exports.QueryFollowUpLetterDto = exports.QueryAnalyticReportDto = exports.QueryAnalyticAccountsDto = exports.UpdateAnalyticAccountDto = exports.CreateAnalyticAccountDto = exports.UpdateAnalyticPlanDto = exports.CreateAnalyticPlanDto = void 0;
const class_transformer_1 = require("class-transformer");
const to_number_1 = require("../../../common/to-number");
const class_validator_1 = require("class-validator");
const toBool = ({ value }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);
class CreateAnalyticPlanDto {
    name;
}
exports.CreateAnalyticPlanDto = CreateAnalyticPlanDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'A plan name is required' }),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], CreateAnalyticPlanDto.prototype, "name", void 0);
class UpdateAnalyticPlanDto {
    name;
    isActive;
}
exports.UpdateAnalyticPlanDto = UpdateAnalyticPlanDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'A plan name is required' }),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], UpdateAnalyticPlanDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateAnalyticPlanDto.prototype, "isActive", void 0);
class CreateAnalyticAccountDto {
    planId;
    code;
    name;
    partnerId;
}
exports.CreateAnalyticAccountDto = CreateAnalyticAccountDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Select a plan' }),
    __metadata("design:type", String)
], CreateAnalyticAccountDto.prototype, "planId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(30),
    __metadata("design:type", Object)
], CreateAnalyticAccountDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'An account name is required' }),
    (0, class_validator_1.MaxLength)(150),
    __metadata("design:type", String)
], CreateAnalyticAccountDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid partner' }),
    __metadata("design:type", Object)
], CreateAnalyticAccountDto.prototype, "partnerId", void 0);
class UpdateAnalyticAccountDto {
    code;
    name;
    partnerId;
    isActive;
}
exports.UpdateAnalyticAccountDto = UpdateAnalyticAccountDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(30),
    __metadata("design:type", Object)
], UpdateAnalyticAccountDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'An account name is required' }),
    (0, class_validator_1.MaxLength)(150),
    __metadata("design:type", String)
], UpdateAnalyticAccountDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid partner' }),
    __metadata("design:type", Object)
], UpdateAnalyticAccountDto.prototype, "partnerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateAnalyticAccountDto.prototype, "isActive", void 0);
class QueryAnalyticAccountsDto {
    planId;
    search;
    includeArchived;
}
exports.QueryAnalyticAccountsDto = QueryAnalyticAccountsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryAnalyticAccountsDto.prototype, "planId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QueryAnalyticAccountsDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toBool),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryAnalyticAccountsDto.prototype, "includeArchived", void 0);
class QueryAnalyticReportDto {
    dateFrom;
    dateTo;
    planId;
}
exports.QueryAnalyticReportDto = QueryAnalyticReportDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }),
    __metadata("design:type", String)
], QueryAnalyticReportDto.prototype, "dateFrom", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }),
    __metadata("design:type", String)
], QueryAnalyticReportDto.prototype, "dateTo", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryAnalyticReportDto.prototype, "planId", void 0);
class QueryFollowUpLetterDto {
    levelId;
}
exports.QueryFollowUpLetterDto = QueryFollowUpLetterDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'levelId must be a valid ID' }),
    __metadata("design:type", String)
], QueryFollowUpLetterDto.prototype, "levelId", void 0);
class QueryFollowUpLogDto {
    partnerId;
}
exports.QueryFollowUpLogDto = QueryFollowUpLogDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'partnerId must be a valid ID' }),
    __metadata("design:type", String)
], QueryFollowUpLogDto.prototype, "partnerId", void 0);
class QueryFollowUpsDto {
    search;
}
exports.QueryFollowUpsDto = QueryFollowUpsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryFollowUpsDto.prototype, "search", void 0);
class UpdateDunningLevelDto {
    name;
    delayDays;
    subject;
    body;
    isActive;
}
exports.UpdateDunningLevelDto = UpdateDunningLevelDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    (0, class_validator_1.MaxLength)(80),
    __metadata("design:type", String)
], UpdateDunningLevelDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(3650),
    __metadata("design:type", Number)
], UpdateDunningLevelDto.prototype, "delayDays", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    (0, class_validator_1.MaxLength)(200),
    __metadata("design:type", String)
], UpdateDunningLevelDto.prototype, "subject", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    (0, class_validator_1.MaxLength)(5000),
    __metadata("design:type", String)
], UpdateDunningLevelDto.prototype, "body", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateDunningLevelDto.prototype, "isActive", void 0);
class SendFollowUpDto {
    levelId;
    recordOnly;
    sendAgain;
}
exports.SendFollowUpDto = SendFollowUpDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid level' }),
    __metadata("design:type", String)
], SendFollowUpDto.prototype, "levelId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], SendFollowUpDto.prototype, "recordOnly", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], SendFollowUpDto.prototype, "sendAgain", void 0);
class QueryCashFlowDto {
    dateFrom;
    dateTo;
    journalIds;
}
exports.QueryCashFlowDto = QueryCashFlowDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }),
    __metadata("design:type", String)
], QueryCashFlowDto.prototype, "dateFrom", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }),
    __metadata("design:type", String)
], QueryCashFlowDto.prototype, "dateTo", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QueryCashFlowDto.prototype, "journalIds", void 0);
//# sourceMappingURL=analytic.dto.js.map