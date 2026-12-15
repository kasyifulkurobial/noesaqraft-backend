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
exports.LoyaltyProgramDto = exports.QueryReportDto = exports.RefundDto = exports.RefundLineDto = exports.QueryPaymentsDto = exports.QueryOrdersDto = exports.CancelOrderDto = exports.VerifyPaymentDto = exports.CalculateRewardsDto = exports.ValidateCouponDto = exports.CheckoutDto = exports.CheckoutPaymentDto = exports.CheckoutLineDto = exports.LookupDto = exports.QueryCatalogDto = exports.QuerySessionsDto = exports.CloseSessionDto = exports.SessionVersionDto = exports.OpenSessionDto = exports.PaymentMethodDto = exports.RegisterDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const QTY = { maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false };
const MAX_AMOUNT = 9999999999999;
const PAYMENT_TYPES = ['CASH', 'BANK_TRANSFER', 'QRIS'];
const ORDER_STATUSES = ['DRAFT', 'COMPLETED', 'CANCELLED', 'PARTIALLY_REFUNDED', 'REFUNDED'];
const toInt = ({ value }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));
class RegisterDto {
    code;
    name;
    warehouseId;
    stockLocationId;
    cashJournalId;
    defaultCustomerId;
    differenceAccountId;
    maxDiscountPercent;
    cashRoundingStep;
    isActive;
}
exports.RegisterDto = RegisterDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9]{2,10}$/, { message: 'The register code must have 2–10 letters/digits' }),
    __metadata("design:type", String)
], RegisterDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2, { message: 'The register name needs at least 2 characters' }),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], RegisterDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Choose a warehouse' }),
    __metadata("design:type", String)
], RegisterDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Choose a stock location' }),
    __metadata("design:type", String)
], RegisterDto.prototype, "stockLocationId", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Choose a cash journal' }),
    __metadata("design:type", String)
], RegisterDto.prototype, "cashJournalId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], RegisterDto.prototype, "defaultCustomerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], RegisterDto.prototype, "differenceAccountId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], RegisterDto.prototype, "maxDiscountPercent", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsIn)([0, 50, 100, 200, 500, 1000], { message: 'Cash rounding must be 0, 50, 100, 200, 500 or 1,000 rupiah' }),
    __metadata("design:type", Number)
], RegisterDto.prototype, "cashRoundingStep", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], RegisterDto.prototype, "isActive", void 0);
class PaymentMethodDto {
    name;
    type;
    journalId;
    sequence;
    isActive;
}
exports.PaymentMethodDto = PaymentMethodDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(60),
    __metadata("design:type", String)
], PaymentMethodDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsIn)(PAYMENT_TYPES, { message: 'Invalid payment method type' }),
    __metadata("design:type", Object)
], PaymentMethodDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], PaymentMethodDto.prototype, "journalId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(999),
    __metadata("design:type", Number)
], PaymentMethodDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], PaymentMethodDto.prototype, "isActive", void 0);
class OpenSessionDto {
    registerId;
    openingCash;
}
exports.OpenSessionDto = OpenSessionDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Choose a register' }),
    __metadata("design:type", String)
], OpenSessionDto.prototype, "registerId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'The opening cash must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0, { message: 'The opening cash cannot be negative' }),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], OpenSessionDto.prototype, "openingCash", void 0);
class SessionVersionDto {
    version;
}
exports.SessionVersionDto = SessionVersionDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'The session version is required' }),
    __metadata("design:type", Number)
], SessionVersionDto.prototype, "version", void 0);
class CloseSessionDto extends SessionVersionDto {
    countedCash;
    differenceReason;
}
exports.CloseSessionDto = CloseSessionDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'The counted cash must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0, { message: 'The counted cash cannot be negative' }),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], CloseSessionDto.prototype, "countedCash", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", Object)
], CloseSessionDto.prototype, "differenceReason", void 0);
class QuerySessionsDto {
    registerId;
    status;
    page;
    limit;
}
exports.QuerySessionsDto = QuerySessionsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QuerySessionsDto.prototype, "registerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['OPEN', 'CLOSING', 'CLOSED']),
    __metadata("design:type", String)
], QuerySessionsDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QuerySessionsDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], QuerySessionsDto.prototype, "limit", void 0);
class QueryCatalogDto {
    search;
    categoryId;
}
exports.QueryCatalogDto = QueryCatalogDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryCatalogDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryCatalogDto.prototype, "categoryId", void 0);
class LookupDto {
    code;
}
exports.LookupDto = LookupDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], LookupDto.prototype, "code", void 0);
class CheckoutLineDto {
    productId;
    quantity;
    uomId;
    lotId;
    discountPercent;
}
exports.CheckoutLineDto = CheckoutLineDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid product' }),
    __metadata("design:type", String)
], CheckoutLineDto.prototype, "productId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'The quantity must be a number (max. 4 decimals)' }),
    (0, class_validator_1.Min)(0.0001, { message: 'The quantity must be greater than 0' }),
    (0, class_validator_1.Max)(1000000),
    __metadata("design:type", Number)
], CheckoutLineDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], CheckoutLineDto.prototype, "uomId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid lot' }),
    __metadata("design:type", String)
], CheckoutLineDto.prototype, "lotId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0, { message: 'The discount cannot be negative' }),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], CheckoutLineDto.prototype, "discountPercent", void 0);
class CheckoutPaymentDto {
    paymentMethodId;
    amount;
    reference;
    verified;
}
exports.CheckoutPaymentDto = CheckoutPaymentDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid payment method' }),
    __metadata("design:type", String)
], CheckoutPaymentDto.prototype, "paymentMethodId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'The payment amount must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0.01, { message: 'The payment amount must be greater than 0' }),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], CheckoutPaymentDto.prototype, "amount", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", Object)
], CheckoutPaymentDto.prototype, "reference", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CheckoutPaymentDto.prototype, "verified", void 0);
class CheckoutDto {
    idempotencyKey;
    sessionId;
    customerId;
    lines;
    payments;
    loyaltyProgramId;
    couponCode;
    loyaltyPointsSpent;
    loyaltyDiscountAmount;
}
exports.CheckoutDto = CheckoutDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid idempotency key' }),
    __metadata("design:type", String)
], CheckoutDto.prototype, "idempotencyKey", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid session' }),
    __metadata("design:type", String)
], CheckoutDto.prototype, "sessionId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CheckoutDto.prototype, "customerId", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'The cart is empty' }),
    (0, class_validator_1.ArrayMaxSize)(200),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => CheckoutLineDto),
    __metadata("design:type", Array)
], CheckoutDto.prototype, "lines", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'Choose a payment method' }),
    (0, class_validator_1.ArrayMaxSize)(5),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => CheckoutPaymentDto),
    __metadata("design:type", Array)
], CheckoutDto.prototype, "payments", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CheckoutDto.prototype, "loyaltyProgramId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(50),
    __metadata("design:type", Object)
], CheckoutDto.prototype, "couponCode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], CheckoutDto.prototype, "loyaltyPointsSpent", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], CheckoutDto.prototype, "loyaltyDiscountAmount", void 0);
class ValidateCouponDto {
    promoCode;
    subtotal;
    customerId;
}
exports.ValidateCouponDto = ValidateCouponDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1),
    (0, class_validator_1.MaxLength)(50),
    __metadata("design:type", String)
], ValidateCouponDto.prototype, "promoCode", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], ValidateCouponDto.prototype, "subtotal", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], ValidateCouponDto.prototype, "customerId", void 0);
class CalculateRewardsDto {
    subtotal;
    customerId;
    promoCode;
    pointsToRedeem;
}
exports.CalculateRewardsDto = CalculateRewardsDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], CalculateRewardsDto.prototype, "subtotal", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CalculateRewardsDto.prototype, "customerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(50),
    __metadata("design:type", Object)
], CalculateRewardsDto.prototype, "promoCode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], CalculateRewardsDto.prototype, "pointsToRedeem", void 0);
class VerifyPaymentDto {
    version;
    reference;
}
exports.VerifyPaymentDto = VerifyPaymentDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'The order version is required' }),
    __metadata("design:type", Number)
], VerifyPaymentDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(3, { message: 'Enter the bank transfer/QRIS reference number (min. 3 characters)' }),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], VerifyPaymentDto.prototype, "reference", void 0);
class CancelOrderDto {
    version;
    reason;
}
exports.CancelOrderDto = CancelOrderDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'The order version is required' }),
    __metadata("design:type", Number)
], CancelOrderDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(3, { message: 'The cancellation reason needs at least 3 characters' }),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", String)
], CancelOrderDto.prototype, "reason", void 0);
class QueryOrdersDto {
    status;
    sessionId;
    registerId;
    customerId;
    productId;
    search;
    dateFrom;
    dateTo;
    page;
    limit;
}
exports.QueryOrdersDto = QueryOrdersDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(ORDER_STATUSES),
    __metadata("design:type", Object)
], QueryOrdersDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryOrdersDto.prototype, "sessionId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryOrdersDto.prototype, "registerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryOrdersDto.prototype, "customerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryOrdersDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryOrdersDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], QueryOrdersDto.prototype, "dateFrom", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], QueryOrdersDto.prototype, "dateTo", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryOrdersDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], QueryOrdersDto.prototype, "limit", void 0);
class QueryPaymentsDto {
    methodType;
    verificationStatus;
    sessionId;
    page;
    limit;
}
exports.QueryPaymentsDto = QueryPaymentsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(PAYMENT_TYPES),
    __metadata("design:type", Object)
], QueryPaymentsDto.prototype, "methodType", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['PENDING', 'VERIFIED']),
    __metadata("design:type", String)
], QueryPaymentsDto.prototype, "verificationStatus", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryPaymentsDto.prototype, "sessionId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryPaymentsDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], QueryPaymentsDto.prototype, "limit", void 0);
class RefundLineDto {
    orderLineId;
    quantity;
    restock;
}
exports.RefundLineDto = RefundLineDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], RefundLineDto.prototype, "orderLineId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY, { message: 'The refund quantity must be a number (max. 4 decimals)' }),
    (0, class_validator_1.Min)(0.0001, { message: 'The refund quantity must be greater than 0' }),
    __metadata("design:type", Number)
], RefundLineDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], RefundLineDto.prototype, "restock", void 0);
class RefundDto {
    idempotencyKey;
    paymentMethodId;
    sessionId;
    reason;
    reference;
    confirmed;
    lines;
}
exports.RefundDto = RefundDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid idempotency key' }),
    __metadata("design:type", String)
], RefundDto.prototype, "idempotencyKey", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Choose a refund method' }),
    __metadata("design:type", String)
], RefundDto.prototype, "paymentMethodId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], RefundDto.prototype, "sessionId", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(5, { message: 'The refund reason needs at least 5 characters' }),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", String)
], RefundDto.prototype, "reason", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", Object)
], RefundDto.prototype, "reference", void 0);
__decorate([
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], RefundDto.prototype, "confirmed", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'Choose at least one line to refund' }),
    (0, class_validator_1.ArrayMaxSize)(200),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => RefundLineDto),
    __metadata("design:type", Array)
], RefundDto.prototype, "lines", void 0);
class QueryReportDto {
    dateFrom;
    dateTo;
    registerId;
}
exports.QueryReportDto = QueryReportDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], QueryReportDto.prototype, "dateFrom", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], QueryReportDto.prototype, "dateTo", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryReportDto.prototype, "registerId", void 0);
class LoyaltyProgramDto {
    name;
    programType;
    rewardType;
    rewardValue;
    minPurchase;
    promoCode;
    usageLimit;
    perCustomerLimit;
    spendPerPoint;
    pointValue;
    startDate;
    endDate;
    isActive;
}
exports.LoyaltyProgramDto = LoyaltyProgramDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(200),
    __metadata("design:type", String)
], LoyaltyProgramDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsIn)(['LOYALTY_CARD', 'PROMOTION', 'COUPON']),
    __metadata("design:type", String)
], LoyaltyProgramDto.prototype, "programType", void 0);
__decorate([
    (0, class_validator_1.IsIn)(['PERCENT', 'FIXED', 'POINTS']),
    __metadata("design:type", String)
], LoyaltyProgramDto.prototype, "rewardType", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], LoyaltyProgramDto.prototype, "rewardValue", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], LoyaltyProgramDto.prototype, "minPurchase", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(50),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9_-]*$/, { message: 'The code may only contain letters, digits, - and _' }),
    __metadata("design:type", Object)
], LoyaltyProgramDto.prototype, "promoCode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Object)
], LoyaltyProgramDto.prototype, "usageLimit", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Object)
], LoyaltyProgramDto.prototype, "perCustomerLimit", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], LoyaltyProgramDto.prototype, "spendPerPoint", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], LoyaltyProgramDto.prototype, "pointValue", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", Object)
], LoyaltyProgramDto.prototype, "startDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", Object)
], LoyaltyProgramDto.prototype, "endDate", void 0);
__decorate([
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], LoyaltyProgramDto.prototype, "isActive", void 0);
//# sourceMappingURL=pos.dto.js.map