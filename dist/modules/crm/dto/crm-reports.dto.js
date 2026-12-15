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
exports.CrmActivitiesAnalysisQueryDto = exports.CrmAnalysisQueryDto = exports.CRM_ACTIVITY_ANALYSIS_GROUP_BY = exports.CRM_ANALYSIS_GROUP_BY = exports.CRM_ANALYSIS_DATASETS = void 0;
const class_validator_1 = require("class-validator");
const client_1 = require("@prisma/client");
exports.CRM_ANALYSIS_DATASETS = ['pipeline', 'leads', 'forecast'];
exports.CRM_ANALYSIS_GROUP_BY = [
    'stage', 'salesperson', 'team', 'source', 'campaign', 'tag',
    'lostReason', 'month', 'quarter', 'year', 'status', 'priority',
];
exports.CRM_ACTIVITY_ANALYSIS_GROUP_BY = ['type', 'user', 'state', 'month'];
const ISO_DATE = { strict: true, strictSeparator: true };
class CrmAnalysisQueryDto {
    dataset;
    rowBy;
    colBy;
    dateFrom;
    dateTo;
    stageId;
    teamId;
    ownerId;
    status;
}
exports.CrmAnalysisQueryDto = CrmAnalysisQueryDto;
__decorate([
    (0, class_validator_1.IsIn)(exports.CRM_ANALYSIS_DATASETS, { message: `dataset must be one of: ${exports.CRM_ANALYSIS_DATASETS.join(', ')}` }),
    __metadata("design:type", Object)
], CrmAnalysisQueryDto.prototype, "dataset", void 0);
__decorate([
    (0, class_validator_1.IsIn)(exports.CRM_ANALYSIS_GROUP_BY, { message: `rowBy must be one of: ${exports.CRM_ANALYSIS_GROUP_BY.join(', ')}` }),
    __metadata("design:type", Object)
], CrmAnalysisQueryDto.prototype, "rowBy", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(exports.CRM_ANALYSIS_GROUP_BY, { message: `colBy must be one of: ${exports.CRM_ANALYSIS_GROUP_BY.join(', ')}` }),
    __metadata("design:type", Object)
], CrmAnalysisQueryDto.prototype, "colBy", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsISO8601)(ISO_DATE, { message: 'dateFrom must be an ISO 8601 date (YYYY-MM-DD)' }),
    __metadata("design:type", String)
], CrmAnalysisQueryDto.prototype, "dateFrom", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsISO8601)(ISO_DATE, { message: 'dateTo must be an ISO 8601 date (YYYY-MM-DD)' }),
    __metadata("design:type", String)
], CrmAnalysisQueryDto.prototype, "dateTo", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(undefined, { message: 'stageId must be a UUID' }),
    __metadata("design:type", String)
], CrmAnalysisQueryDto.prototype, "stageId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(undefined, { message: 'teamId must be a UUID' }),
    __metadata("design:type", String)
], CrmAnalysisQueryDto.prototype, "teamId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(undefined, { message: 'ownerId must be a UUID' }),
    __metadata("design:type", String)
], CrmAnalysisQueryDto.prototype, "ownerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(client_1.CrmRecordStatus, { message: 'status must be ACTIVE, WON, LOST or ARCHIVED' }),
    __metadata("design:type", String)
], CrmAnalysisQueryDto.prototype, "status", void 0);
class CrmActivitiesAnalysisQueryDto {
    rowBy;
    colBy;
    dateFrom;
    dateTo;
    userId;
    typeId;
}
exports.CrmActivitiesAnalysisQueryDto = CrmActivitiesAnalysisQueryDto;
__decorate([
    (0, class_validator_1.IsIn)(exports.CRM_ACTIVITY_ANALYSIS_GROUP_BY, { message: `rowBy must be one of: ${exports.CRM_ACTIVITY_ANALYSIS_GROUP_BY.join(', ')}` }),
    __metadata("design:type", Object)
], CrmActivitiesAnalysisQueryDto.prototype, "rowBy", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(exports.CRM_ACTIVITY_ANALYSIS_GROUP_BY, { message: `colBy must be one of: ${exports.CRM_ACTIVITY_ANALYSIS_GROUP_BY.join(', ')}` }),
    __metadata("design:type", Object)
], CrmActivitiesAnalysisQueryDto.prototype, "colBy", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsISO8601)(ISO_DATE, { message: 'dateFrom must be an ISO 8601 date (YYYY-MM-DD)' }),
    __metadata("design:type", String)
], CrmActivitiesAnalysisQueryDto.prototype, "dateFrom", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsISO8601)(ISO_DATE, { message: 'dateTo must be an ISO 8601 date (YYYY-MM-DD)' }),
    __metadata("design:type", String)
], CrmActivitiesAnalysisQueryDto.prototype, "dateTo", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(undefined, { message: 'userId must be a UUID' }),
    __metadata("design:type", String)
], CrmActivitiesAnalysisQueryDto.prototype, "userId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(undefined, { message: 'typeId must be a UUID' }),
    __metadata("design:type", String)
], CrmActivitiesAnalysisQueryDto.prototype, "typeId", void 0);
//# sourceMappingURL=crm-reports.dto.js.map