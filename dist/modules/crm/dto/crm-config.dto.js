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
exports.UpdateCrmSettingsBodyDto = exports.LaunchActivityPlanDto = exports.UpdateActivityPlanDto = exports.CreateActivityPlanDto = exports.ActivityPlanTemplateDto = exports.UpdateRecurringPlanDto = exports.CreateRecurringPlanDto = exports.QueryCrmPlansDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const client_1 = require("@prisma/client");
const toBool = ({ value }) => (value === 'true' ? true : value === 'false' ? false : value);
class QueryCrmPlansDto {
    search;
    isActive;
    page = 1;
    limit = 20;
}
exports.QueryCrmPlansDto = QueryCrmPlansDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], QueryCrmPlansDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toBool),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryCrmPlansDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryCrmPlansDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], QueryCrmPlansDto.prototype, "limit", void 0);
class CreateRecurringPlanDto {
    name;
    numberOfMonths;
    sequence;
    isActive;
}
exports.CreateRecurringPlanDto = CreateRecurringPlanDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'Name is required' }),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], CreateRecurringPlanDto.prototype, "name", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'Number of months must be a whole number' }),
    (0, class_validator_1.Min)(1, { message: 'Number of months must be at least 1' }),
    (0, class_validator_1.Max)(600),
    __metadata("design:type", Number)
], CreateRecurringPlanDto.prototype, "numberOfMonths", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(100000),
    __metadata("design:type", Number)
], CreateRecurringPlanDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateRecurringPlanDto.prototype, "isActive", void 0);
class UpdateRecurringPlanDto {
    name;
    numberOfMonths;
    sequence;
    isActive;
}
exports.UpdateRecurringPlanDto = UpdateRecurringPlanDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], UpdateRecurringPlanDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(600),
    __metadata("design:type", Number)
], UpdateRecurringPlanDto.prototype, "numberOfMonths", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(100000),
    __metadata("design:type", Number)
], UpdateRecurringPlanDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateRecurringPlanDto.prototype, "isActive", void 0);
class ActivityPlanTemplateDto {
    sequence;
    activityTypeId;
    summary;
    note;
    responsibleType;
    responsibleUserId;
    delayCount;
    delayUnit;
    delayFrom;
}
exports.ActivityPlanTemplateDto = ActivityPlanTemplateDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(100000),
    __metadata("design:type", Number)
], ActivityPlanTemplateDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsUUID)(undefined, { message: 'activityTypeId must be a UUID' }),
    __metadata("design:type", String)
], ActivityPlanTemplateDto.prototype, "activityTypeId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(255),
    __metadata("design:type", Object)
], ActivityPlanTemplateDto.prototype, "summary", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(5000),
    __metadata("design:type", Object)
], ActivityPlanTemplateDto.prototype, "note", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(client_1.CrmPlanResponsibleType, { message: 'responsibleType must be SALESPERSON or OTHER' }),
    __metadata("design:type", String)
], ActivityPlanTemplateDto.prototype, "responsibleType", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(undefined, { message: 'responsibleUserId must be a UUID' }),
    __metadata("design:type", Object)
], ActivityPlanTemplateDto.prototype, "responsibleUserId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(3650),
    __metadata("design:type", Number)
], ActivityPlanTemplateDto.prototype, "delayCount", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(client_1.CrmPlanDelayUnit, { message: 'delayUnit must be DAYS, WEEKS or MONTHS' }),
    __metadata("design:type", String)
], ActivityPlanTemplateDto.prototype, "delayUnit", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(client_1.CrmPlanDelayFrom, { message: 'delayFrom must be PLAN_DATE or PREVIOUS_ACTIVITY' }),
    __metadata("design:type", String)
], ActivityPlanTemplateDto.prototype, "delayFrom", void 0);
class CreateActivityPlanDto {
    name;
    isActive;
    templates;
}
exports.CreateActivityPlanDto = CreateActivityPlanDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)({ message: 'Name is required' }),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], CreateActivityPlanDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateActivityPlanDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(50),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => ActivityPlanTemplateDto),
    __metadata("design:type", Array)
], CreateActivityPlanDto.prototype, "templates", void 0);
class UpdateActivityPlanDto {
    name;
    isActive;
    templates;
}
exports.UpdateActivityPlanDto = UpdateActivityPlanDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], UpdateActivityPlanDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateActivityPlanDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(50),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => ActivityPlanTemplateDto),
    __metadata("design:type", Array)
], UpdateActivityPlanDto.prototype, "templates", void 0);
class LaunchActivityPlanDto {
    planId;
    date;
}
exports.LaunchActivityPlanDto = LaunchActivityPlanDto;
__decorate([
    (0, class_validator_1.IsUUID)(undefined, { message: 'planId must be a UUID' }),
    __metadata("design:type", String)
], LaunchActivityPlanDto.prototype, "planId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsISO8601)({ strict: true, strictSeparator: true }, { message: 'date must be an ISO 8601 date (YYYY-MM-DD)' }),
    __metadata("design:type", String)
], LaunchActivityPlanDto.prototype, "date", void 0);
class UpdateCrmSettingsBodyDto {
    scheduledAssignmentEnabled;
    assignmentWindowDays;
}
exports.UpdateCrmSettingsBodyDto = UpdateCrmSettingsBodyDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateCrmSettingsBodyDto.prototype, "scheduledAssignmentEnabled", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(365),
    __metadata("design:type", Number)
], UpdateCrmSettingsBodyDto.prototype, "assignmentWindowDays", void 0);
//# sourceMappingURL=crm-config.dto.js.map