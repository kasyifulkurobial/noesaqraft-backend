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
exports.UpdateSubscriptionSettingsDto = exports.CloseSubscriptionDto = exports.QuerySubscriptionsDto = exports.UpdateSubscriptionCloseReasonDto = exports.CreateSubscriptionCloseReasonDto = exports.UpdateSubscriptionPlanDto = exports.CreateSubscriptionPlanDto = exports.SubscriptionStateDto = exports.BillingPeriodUnitDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
var BillingPeriodUnitDto;
(function (BillingPeriodUnitDto) {
    BillingPeriodUnitDto["WEEK"] = "WEEK";
    BillingPeriodUnitDto["MONTH"] = "MONTH";
    BillingPeriodUnitDto["YEAR"] = "YEAR";
})(BillingPeriodUnitDto || (exports.BillingPeriodUnitDto = BillingPeriodUnitDto = {}));
var SubscriptionStateDto;
(function (SubscriptionStateDto) {
    SubscriptionStateDto["DRAFT"] = "DRAFT";
    SubscriptionStateDto["IN_PROGRESS"] = "IN_PROGRESS";
    SubscriptionStateDto["PAUSED"] = "PAUSED";
    SubscriptionStateDto["CLOSED"] = "CLOSED";
    SubscriptionStateDto["RENEWED"] = "RENEWED";
})(SubscriptionStateDto || (exports.SubscriptionStateDto = SubscriptionStateDto = {}));
class CreateSubscriptionPlanDto {
    name;
    billingPeriodValue;
    billingPeriodUnit;
    autoCloseLimit;
    sequence;
    isActive;
}
exports.CreateSubscriptionPlanDto = CreateSubscriptionPlanDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], CreateSubscriptionPlanDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsNumber)(),
    (0, class_validator_1.Min)(1),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Number)
], CreateSubscriptionPlanDto.prototype, "billingPeriodValue", void 0);
__decorate([
    (0, class_validator_1.IsEnum)(BillingPeriodUnitDto),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", String)
], CreateSubscriptionPlanDto.prototype, "billingPeriodUnit", void 0);
__decorate([
    (0, class_validator_1.IsNumber)(),
    (0, class_validator_1.Min)(0),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Number)
], CreateSubscriptionPlanDto.prototype, "autoCloseLimit", void 0);
__decorate([
    (0, class_validator_1.IsNumber)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Number)
], CreateSubscriptionPlanDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsBoolean)(),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Boolean)
], CreateSubscriptionPlanDto.prototype, "isActive", void 0);
class UpdateSubscriptionPlanDto {
    name;
    billingPeriodValue;
    billingPeriodUnit;
    autoCloseLimit;
    sequence;
    isActive;
}
exports.UpdateSubscriptionPlanDto = UpdateSubscriptionPlanDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", String)
], UpdateSubscriptionPlanDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsNumber)(),
    (0, class_validator_1.Min)(1),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Number)
], UpdateSubscriptionPlanDto.prototype, "billingPeriodValue", void 0);
__decorate([
    (0, class_validator_1.IsEnum)(BillingPeriodUnitDto),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", String)
], UpdateSubscriptionPlanDto.prototype, "billingPeriodUnit", void 0);
__decorate([
    (0, class_validator_1.IsNumber)(),
    (0, class_validator_1.Min)(0),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Number)
], UpdateSubscriptionPlanDto.prototype, "autoCloseLimit", void 0);
__decorate([
    (0, class_validator_1.IsNumber)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Number)
], UpdateSubscriptionPlanDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsBoolean)(),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Boolean)
], UpdateSubscriptionPlanDto.prototype, "isActive", void 0);
class CreateSubscriptionCloseReasonDto {
    name;
    sequence;
    isActive;
}
exports.CreateSubscriptionCloseReasonDto = CreateSubscriptionCloseReasonDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], CreateSubscriptionCloseReasonDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsNumber)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Number)
], CreateSubscriptionCloseReasonDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsBoolean)(),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Boolean)
], CreateSubscriptionCloseReasonDto.prototype, "isActive", void 0);
class UpdateSubscriptionCloseReasonDto {
    name;
    sequence;
    isActive;
}
exports.UpdateSubscriptionCloseReasonDto = UpdateSubscriptionCloseReasonDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", String)
], UpdateSubscriptionCloseReasonDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsNumber)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Number)
], UpdateSubscriptionCloseReasonDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsBoolean)(),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", Boolean)
], UpdateSubscriptionCloseReasonDto.prototype, "isActive", void 0);
class QuerySubscriptionsDto {
    page;
    limit;
    search;
    status;
    subscriptionState;
    planId;
    customerId;
}
exports.QuerySubscriptionsDto = QuerySubscriptionsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QuerySubscriptionsDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], QuerySubscriptionsDto.prototype, "limit", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QuerySubscriptionsDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(SubscriptionStateDto),
    __metadata("design:type", String)
], QuerySubscriptionsDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(SubscriptionStateDto),
    __metadata("design:type", String)
], QuerySubscriptionsDto.prototype, "subscriptionState", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QuerySubscriptionsDto.prototype, "planId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QuerySubscriptionsDto.prototype, "customerId", void 0);
class CloseSubscriptionDto {
    closeReasonId;
    closeReasonDetail;
}
exports.CloseSubscriptionDto = CloseSubscriptionDto;
__decorate([
    (0, class_validator_1.IsUUID)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], CloseSubscriptionDto.prototype, "closeReasonId", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", String)
], CloseSubscriptionDto.prototype, "closeReasonDetail", void 0);
class UpdateSubscriptionSettingsDto {
    planId;
    nextInvoiceDate;
    subscriptionEndDate;
}
exports.UpdateSubscriptionSettingsDto = UpdateSubscriptionSettingsDto;
__decorate([
    (0, class_validator_1.IsUUID)(),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", String)
], UpdateSubscriptionSettingsDto.prototype, "planId", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", String)
], UpdateSubscriptionSettingsDto.prototype, "nextInvoiceDate", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsOptional)(),
    __metadata("design:type", String)
], UpdateSubscriptionSettingsDto.prototype, "subscriptionEndDate", void 0);
//# sourceMappingURL=subscriptions.dto.js.map