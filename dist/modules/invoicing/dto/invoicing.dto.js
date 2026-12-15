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
exports.UpdateWithholdingCertificateDto = exports.QueryWithholdingCertificatesDto = exports.UpdateEfakturDto = exports.ExportEfakturDto = exports.QueryEfakturDto = exports.QueryPaymentsDto = exports.QueryInvoicesDto = exports.UpdateAccountDto = exports.CreatePaymentJournalDto = exports.ApplyCreditDto = exports.RefundPaymentDto = exports.RegisterPaymentDto = exports.PaymentAllocationDto = exports.CreateFromPurchaseOrderDto = exports.CreateFromSalesOrderDto = exports.CancelDto = exports.OptionalVersionDto = exports.QueryPartnerLedgerDto = exports.QueryAgedBalancesDto = exports.VersionDto = exports.UpdateInvoiceDto = exports.CreateInvoiceDto = exports.InvoiceLineDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const to_number_1 = require("../../../common/to-number");
const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const QTY = { maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false };
const MAX_AMOUNT = 9999999999999;
const DOCUMENT_TYPES = ['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE', 'VENDOR_BILL', 'VENDOR_CREDIT_NOTE'];
const toInt = ({ value }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));
class InvoiceLineDto {
    productId;
    description;
    quantity;
    uomId;
    unitPrice;
    discountPercent;
    taxCodeId;
    withholdingTaxCodeId;
    analyticDistribution;
}
exports.InvoiceLineDto = InvoiceLineDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid product ID' }),
    __metadata("design:type", Object)
], InvoiceLineDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1000),
    __metadata("design:type", Object)
], InvoiceLineDto.prototype, "description", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(QTY, { message: 'Quantity must be a number (max. 4 decimals)' }),
    (0, class_validator_1.Min)(0.0001, { message: 'Quantity must be at least 0.0001' }),
    (0, class_validator_1.Max)(99999999999),
    __metadata("design:type", Number)
], InvoiceLineDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid unit of measure ID' }),
    __metadata("design:type", Object)
], InvoiceLineDto.prototype, "uomId", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'Unit price must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0, { message: 'Unit price cannot be negative' }),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], InvoiceLineDto.prototype, "unitPrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'Discount must be a number' }),
    (0, class_validator_1.Min)(0, { message: 'Discount must be at least 0%' }),
    (0, class_validator_1.Max)(100, { message: 'Discount can be at most 100%' }),
    __metadata("design:type", Number)
], InvoiceLineDto.prototype, "discountPercent", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid tax code' }),
    __metadata("design:type", Object)
], InvoiceLineDto.prototype, "taxCodeId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid withholding tax code' }),
    __metadata("design:type", Object)
], InvoiceLineDto.prototype, "withholdingTaxCodeId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsObject)({ message: 'Invalid analytic distribution' }),
    __metadata("design:type", Object)
], InvoiceLineDto.prototype, "analyticDistribution", void 0);
class CreateInvoiceDto {
    documentType;
    partnerId;
    paymentTermId;
    invoiceDate;
    dueDate;
    vendorReference;
    notes;
    lines;
}
exports.CreateInvoiceDto = CreateInvoiceDto;
__decorate([
    (0, class_validator_1.IsIn)(['CUSTOMER_INVOICE', 'VENDOR_BILL'], { message: 'Invalid document type' }),
    __metadata("design:type", String)
], CreateInvoiceDto.prototype, "documentType", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'A partner is required' }),
    __metadata("design:type", String)
], CreateInvoiceDto.prototype, "partnerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid payment term ID' }),
    __metadata("design:type", Object)
], CreateInvoiceDto.prototype, "paymentTermId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid invoice date format' }),
    __metadata("design:type", String)
], CreateInvoiceDto.prototype, "invoiceDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid due date format' }),
    __metadata("design:type", Object)
], CreateInvoiceDto.prototype, "dueDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", Object)
], CreateInvoiceDto.prototype, "vendorReference", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(2000),
    __metadata("design:type", Object)
], CreateInvoiceDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'A document needs at least 1 line' }),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => InvoiceLineDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], CreateInvoiceDto.prototype, "lines", void 0);
class UpdateInvoiceDto {
    version;
    partnerId;
    paymentTermId;
    invoiceDate;
    dueDate;
    vendorReference;
    notes;
    lines;
}
exports.UpdateInvoiceDto = UpdateInvoiceDto;
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)({ message: 'The document version is required' }),
    __metadata("design:type", Number)
], UpdateInvoiceDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid partner ID' }),
    __metadata("design:type", String)
], UpdateInvoiceDto.prototype, "partnerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid payment term ID' }),
    __metadata("design:type", Object)
], UpdateInvoiceDto.prototype, "paymentTermId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid invoice date format' }),
    __metadata("design:type", String)
], UpdateInvoiceDto.prototype, "invoiceDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid due date format' }),
    __metadata("design:type", Object)
], UpdateInvoiceDto.prototype, "dueDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", Object)
], UpdateInvoiceDto.prototype, "vendorReference", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(2000),
    __metadata("design:type", Object)
], UpdateInvoiceDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'A document needs at least 1 line' }),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => InvoiceLineDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], UpdateInvoiceDto.prototype, "lines", void 0);
class VersionDto {
    version;
}
exports.VersionDto = VersionDto;
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)({ message: 'The document version is required' }),
    __metadata("design:type", Number)
], VersionDto.prototype, "version", void 0);
class QueryAgedBalancesDto {
    side;
    asOf;
}
exports.QueryAgedBalancesDto = QueryAgedBalancesDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['CUSTOMER', 'VENDOR'], { message: 'side must be CUSTOMER or VENDOR' }),
    __metadata("design:type", String)
], QueryAgedBalancesDto.prototype, "side", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }, { message: 'asOf must be a valid ISO date (YYYY-MM-DD)' }),
    __metadata("design:type", String)
], QueryAgedBalancesDto.prototype, "asOf", void 0);
class QueryPartnerLedgerDto {
    side;
    partnerId;
    dateFrom;
    dateTo;
}
exports.QueryPartnerLedgerDto = QueryPartnerLedgerDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['CUSTOMER', 'VENDOR', 'ALL'], { message: 'side must be CUSTOMER, VENDOR or ALL' }),
    __metadata("design:type", String)
], QueryPartnerLedgerDto.prototype, "side", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'partnerId must be a valid ID' }),
    __metadata("design:type", String)
], QueryPartnerLedgerDto.prototype, "partnerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }, { message: 'dateFrom must be a valid ISO date (YYYY-MM-DD)' }),
    __metadata("design:type", String)
], QueryPartnerLedgerDto.prototype, "dateFrom", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }, { message: 'dateTo must be a valid ISO date (YYYY-MM-DD)' }),
    __metadata("design:type", String)
], QueryPartnerLedgerDto.prototype, "dateTo", void 0);
class OptionalVersionDto {
    version;
}
exports.OptionalVersionDto = OptionalVersionDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)({ message: 'The document version must be a whole number' }),
    __metadata("design:type", Number)
], OptionalVersionDto.prototype, "version", void 0);
class CancelDto extends VersionDto {
    reason;
}
exports.CancelDto = CancelDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(3, { message: 'The cancellation reason needs at least 3 characters' }),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", String)
], CancelDto.prototype, "reason", void 0);
class CreateFromSalesOrderDto {
    kind;
    basis;
    percent;
    amount;
    requestKey;
}
exports.CreateFromSalesOrderDto = CreateFromSalesOrderDto;
__decorate([
    (0, class_validator_1.IsIn)(['REGULAR', 'DOWN_PAYMENT_PERCENT', 'DOWN_PAYMENT_FIXED'], { message: 'Invalid invoice kind' }),
    __metadata("design:type", String)
], CreateFromSalesOrderDto.prototype, "kind", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['ORDERED', 'DELIVERED'], { message: 'Invalid invoicing basis' }),
    __metadata("design:type", String)
], CreateFromSalesOrderDto.prototype, "basis", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'Percentage must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0.01, { message: 'The down payment percentage must be greater than 0' }),
    (0, class_validator_1.Max)(100, { message: 'The down payment percentage can be at most 100%' }),
    __metadata("design:type", Number)
], CreateFromSalesOrderDto.prototype, "percent", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'Amount must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0.01, { message: 'The down payment amount must be greater than 0' }),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], CreateFromSalesOrderDto.prototype, "amount", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^(?!sub-)[A-Za-z0-9-]{8,100}$/, { message: 'Invalid request key' }),
    __metadata("design:type", String)
], CreateFromSalesOrderDto.prototype, "requestKey", void 0);
class CreateFromPurchaseOrderDto {
    basis;
    requestKey;
}
exports.CreateFromPurchaseOrderDto = CreateFromPurchaseOrderDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['ORDERED', 'RECEIVED'], { message: 'Invalid invoicing basis' }),
    __metadata("design:type", String)
], CreateFromPurchaseOrderDto.prototype, "basis", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^(?!sub-)[A-Za-z0-9-]{8,100}$/, { message: 'Invalid request key' }),
    __metadata("design:type", String)
], CreateFromPurchaseOrderDto.prototype, "requestKey", void 0);
class PaymentAllocationDto {
    invoiceId;
    amount;
}
exports.PaymentAllocationDto = PaymentAllocationDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid document ID' }),
    __metadata("design:type", String)
], PaymentAllocationDto.prototype, "invoiceId", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'The allocation amount must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0.01, { message: 'The allocation amount must be greater than 0' }),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], PaymentAllocationDto.prototype, "amount", void 0);
class RegisterPaymentDto {
    idempotencyKey;
    journalId;
    method;
    paymentDate;
    reference;
    amount;
    partnerId;
    partnerType;
    differenceHandling;
    writeoffAccountId;
    writeoffLabel;
    allocations;
}
exports.RegisterPaymentDto = RegisterPaymentDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9-]{8,100}$/, { message: 'Invalid idempotency key' }),
    __metadata("design:type", String)
], RegisterPaymentDto.prototype, "idempotencyKey", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'A payment journal is required' }),
    __metadata("design:type", String)
], RegisterPaymentDto.prototype, "journalId", void 0);
__decorate([
    (0, class_validator_1.IsIn)(['CASH', 'BANK_TRANSFER', 'OTHER'], { message: 'Invalid payment method' }),
    __metadata("design:type", String)
], RegisterPaymentDto.prototype, "method", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid payment date format' }),
    __metadata("design:type", String)
], RegisterPaymentDto.prototype, "paymentDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(255),
    __metadata("design:type", Object)
], RegisterPaymentDto.prototype, "reference", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'The amount must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0.01, { message: 'The amount must be greater than 0' }),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], RegisterPaymentDto.prototype, "amount", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid partner' }),
    __metadata("design:type", String)
], RegisterPaymentDto.prototype, "partnerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['CUSTOMER', 'VENDOR'], { message: 'Invalid partner type' }),
    __metadata("design:type", String)
], RegisterPaymentDto.prototype, "partnerType", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['OPEN', 'WRITE_OFF'], { message: 'Invalid payment difference handling' }),
    __metadata("design:type", String)
], RegisterPaymentDto.prototype, "differenceHandling", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid difference account' }),
    __metadata("design:type", String)
], RegisterPaymentDto.prototype, "writeoffAccountId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], RegisterPaymentDto.prototype, "writeoffLabel", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => PaymentAllocationDto),
    (0, class_validator_1.ArrayMaxSize)(200),
    __metadata("design:type", Array)
], RegisterPaymentDto.prototype, "allocations", void 0);
class RefundPaymentDto {
    idempotencyKey;
    journalId;
    method;
    paymentDate;
    reference;
    amount;
}
exports.RefundPaymentDto = RefundPaymentDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9-]{8,100}$/, { message: 'Invalid idempotency key' }),
    __metadata("design:type", String)
], RefundPaymentDto.prototype, "idempotencyKey", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'A payment journal is required' }),
    __metadata("design:type", String)
], RefundPaymentDto.prototype, "journalId", void 0);
__decorate([
    (0, class_validator_1.IsIn)(['CASH', 'BANK_TRANSFER', 'OTHER'], { message: 'Invalid payment method' }),
    __metadata("design:type", String)
], RefundPaymentDto.prototype, "method", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid payment date format' }),
    __metadata("design:type", String)
], RefundPaymentDto.prototype, "paymentDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(255),
    __metadata("design:type", Object)
], RefundPaymentDto.prototype, "reference", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'The amount must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0.01, { message: 'The amount must be greater than 0' }),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], RefundPaymentDto.prototype, "amount", void 0);
class ApplyCreditDto {
    paymentId;
    creditNoteId;
    amount;
}
exports.ApplyCreditDto = ApplyCreditDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid payment' }),
    __metadata("design:type", String)
], ApplyCreditDto.prototype, "paymentId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid credit note' }),
    __metadata("design:type", String)
], ApplyCreditDto.prototype, "creditNoteId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'The amount must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0.01, { message: 'The amount must be greater than 0' }),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], ApplyCreditDto.prototype, "amount", void 0);
class CreatePaymentJournalDto {
    code;
    name;
    type;
    accountCode;
}
exports.CreatePaymentJournalDto = CreatePaymentJournalDto;
__decorate([
    (0, class_validator_1.Matches)(/^[A-Za-z0-9]{2,10}$/, { message: 'Journal code: 2–10 letters or digits' }),
    __metadata("design:type", String)
], CreatePaymentJournalDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], CreatePaymentJournalDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsIn)(['CASH', 'BANK'], { message: 'The payment journal type must be CASH or BANK' }),
    __metadata("design:type", String)
], CreatePaymentJournalDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.Matches)(/^[0-9]{3,10}$/, { message: 'Account code: 3–10 digits' }),
    __metadata("design:type", String)
], CreatePaymentJournalDto.prototype, "accountCode", void 0);
class UpdateAccountDto {
    name;
}
exports.UpdateAccountDto = UpdateAccountDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], UpdateAccountDto.prototype, "name", void 0);
class QueryInvoicesDto {
    documentType;
    group;
    status;
    paymentState;
    downPayment;
    partnerId;
    salesOrderId;
    purchaseOrderId;
    originInvoiceId;
    search;
    page;
    limit;
}
exports.QueryInvoicesDto = QueryInvoicesDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(DOCUMENT_TYPES),
    __metadata("design:type", Object)
], QueryInvoicesDto.prototype, "documentType", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['customer', 'vendor', 'credit']),
    __metadata("design:type", String)
], QueryInvoicesDto.prototype, "group", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['DRAFT', 'POSTED', 'CANCELLED']),
    __metadata("design:type", String)
], QueryInvoicesDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['NOT_PAID', 'PARTIAL', 'PAID']),
    __metadata("design:type", String)
], QueryInvoicesDto.prototype, "paymentState", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => value === 'true' || value === true),
    __metadata("design:type", Boolean)
], QueryInvoicesDto.prototype, "downPayment", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryInvoicesDto.prototype, "partnerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryInvoicesDto.prototype, "salesOrderId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryInvoicesDto.prototype, "purchaseOrderId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryInvoicesDto.prototype, "originInvoiceId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryInvoicesDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryInvoicesDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryInvoicesDto.prototype, "limit", void 0);
class QueryPaymentsDto {
    direction;
    status;
    partnerId;
    invoiceId;
    unallocated;
    search;
    page;
    limit;
}
exports.QueryPaymentsDto = QueryPaymentsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['INBOUND', 'OUTBOUND']),
    __metadata("design:type", String)
], QueryPaymentsDto.prototype, "direction", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['POSTED', 'CANCELLED']),
    __metadata("design:type", String)
], QueryPaymentsDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryPaymentsDto.prototype, "partnerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryPaymentsDto.prototype, "invoiceId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['true', 'false']),
    __metadata("design:type", String)
], QueryPaymentsDto.prototype, "unallocated", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryPaymentsDto.prototype, "search", void 0);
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
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryPaymentsDto.prototype, "limit", void 0);
class QueryEfakturDto {
    from;
    to;
}
exports.QueryEfakturDto = QueryEfakturDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }, { message: 'Invalid start date' }),
    __metadata("design:type", String)
], QueryEfakturDto.prototype, "from", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }, { message: 'Invalid end date' }),
    __metadata("design:type", String)
], QueryEfakturDto.prototype, "to", void 0);
class ExportEfakturDto {
    invoiceIds;
}
exports.ExportEfakturDto = ExportEfakturDto;
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'Select at least one invoice to export' }),
    (0, class_validator_1.ArrayMaxSize)(1000, { message: 'One import file holds at most 1000 invoices' }),
    (0, class_validator_1.IsUUID)('4', { each: true }),
    __metadata("design:type", Array)
], ExportEfakturDto.prototype, "invoiceIds", void 0);
class UpdateEfakturDto {
    transactionCode;
    taxInvoiceNumber;
}
exports.UpdateEfakturDto = UpdateEfakturDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['01', '02', '03', '04'], { message: 'Supported transaction codes: 01, 02, 03, 04' }),
    __metadata("design:type", String)
], UpdateEfakturDto.prototype, "transactionCode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(30),
    __metadata("design:type", Object)
], UpdateEfakturDto.prototype, "taxInvoiceNumber", void 0);
class QueryWithholdingCertificatesDto {
    direction;
    taxType;
    status;
    from;
    to;
    reportedPeriod;
    search;
}
exports.QueryWithholdingCertificatesDto = QueryWithholdingCertificatesDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['OUTBOUND_VENDOR', 'INBOUND_CUSTOMER']),
    __metadata("design:type", String)
], QueryWithholdingCertificatesDto.prototype, "direction", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['PPH_23', 'PPH_4_2', 'PPH_21', 'PPH_22']),
    __metadata("design:type", String)
], QueryWithholdingCertificatesDto.prototype, "taxType", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['POSTED', 'SETTLED', 'REPORTED', 'CANCELLED']),
    __metadata("design:type", String)
], QueryWithholdingCertificatesDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }, { message: 'Invalid start date' }),
    __metadata("design:type", String)
], QueryWithholdingCertificatesDto.prototype, "from", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }, { message: 'Invalid end date' }),
    __metadata("design:type", String)
], QueryWithholdingCertificatesDto.prototype, "to", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.Matches)(/^[0-9]{4}-(0[1-9]|1[0-2])$/, { message: 'Reported period must be YYYY-MM' }),
    __metadata("design:type", String)
], QueryWithholdingCertificatesDto.prototype, "reportedPeriod", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryWithholdingCertificatesDto.prototype, "search", void 0);
class UpdateWithholdingCertificateDto {
    certificateNumber;
    certificateDate;
    ntpn;
    settledAt;
    reportedPeriod;
    status;
    notes;
}
exports.UpdateWithholdingCertificateDto = UpdateWithholdingCertificateDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], UpdateWithholdingCertificateDto.prototype, "certificateNumber", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid certificate date format' }),
    __metadata("design:type", String)
], UpdateWithholdingCertificateDto.prototype, "certificateDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null && v !== ''),
    (0, class_validator_1.Matches)(/^[A-Za-z0-9]{16}$/, { message: 'NTPN must be exactly 16 alphanumeric characters' }),
    __metadata("design:type", Object)
], UpdateWithholdingCertificateDto.prototype, "ntpn", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null && v !== ''),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid settlement date format' }),
    __metadata("design:type", Object)
], UpdateWithholdingCertificateDto.prototype, "settledAt", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null && v !== ''),
    (0, class_validator_1.Matches)(/^[0-9]{4}-(0[1-9]|1[0-2])$/, { message: 'Reported period (Masa Pajak) must follow YYYY-MM format' }),
    __metadata("design:type", Object)
], UpdateWithholdingCertificateDto.prototype, "reportedPeriod", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['POSTED', 'SETTLED', 'REPORTED'], { message: 'Status must be POSTED, SETTLED, or REPORTED' }),
    __metadata("design:type", String)
], UpdateWithholdingCertificateDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.ValidateIf)((_, v) => v !== null),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1000),
    __metadata("design:type", Object)
], UpdateWithholdingCertificateDto.prototype, "notes", void 0);
//# sourceMappingURL=invoicing.dto.js.map