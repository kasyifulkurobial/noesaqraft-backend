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
exports.SendOrderEmailDto = exports.UpdateQuotationTemplateDto = exports.CreateQuotationTemplateDto = exports.CreateQuotationTemplateLineDto = exports.QuerySalesOrderDto = exports.CancelSalesOrderDto = exports.UpdateSalesOrderDto = exports.CreateSalesOrderDto = exports.CreateSalesOrderLineDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const client_1 = require("@prisma/client");
const sales_sort_1 = require("../sales-sort");
class CreateSalesOrderLineDto {
    id;
    sequence;
    lineType;
    isOptional;
    productId;
    productNameSnapshot;
    description;
    quantity;
    uomId;
    unitPrice;
    costPrice;
    discountPercent = 0;
    taxCodeId;
    analyticDistribution;
}
exports.CreateSalesOrderLineDto = CreateSalesOrderLineDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid order line ID' }),
    __metadata("design:type", String)
], CreateSalesOrderLineDto.prototype, "id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CreateSalesOrderLineDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['PRODUCT', 'SECTION', 'NOTE']),
    __metadata("design:type", String)
], CreateSalesOrderLineDto.prototype, "lineType", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateSalesOrderLineDto.prototype, "isOptional", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", Object)
], CreateSalesOrderLineDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateSalesOrderLineDto.prototype, "productNameSnapshot", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreateSalesOrderLineDto.prototype, "description", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)({}, { message: 'Quantity must be a number' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreateSalesOrderLineDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid unit of measure ID' }),
    __metadata("design:type", Object)
], CreateSalesOrderLineDto.prototype, "uomId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)({}, { message: 'Unit price must be a number' }),
    (0, class_validator_1.Min)(0, { message: 'Unit price cannot be negative' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreateSalesOrderLineDto.prototype, "unitPrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)({}, { message: 'Cost price must be a number' }),
    (0, class_validator_1.Min)(0, { message: 'Cost price cannot be negative' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreateSalesOrderLineDto.prototype, "costPrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)({}, { message: 'Discount must be a percentage' }),
    (0, class_validator_1.Min)(0, { message: 'Discount must be at least 0%' }),
    (0, class_validator_1.Max)(100, { message: 'Discount must be at most 100%' }),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreateSalesOrderLineDto.prototype, "discountPercent", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid tax code' }),
    __metadata("design:type", Object)
], CreateSalesOrderLineDto.prototype, "taxCodeId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsObject)({ message: 'Invalid analytic distribution' }),
    __metadata("design:type", Object)
], CreateSalesOrderLineDto.prototype, "analyticDistribution", void 0);
class CreateSalesOrderDto {
    customerId;
    opportunityId;
    templateId;
    salespersonId;
    teamId;
    customerReference;
    invoiceAddressSnapshot;
    deliveryAddressSnapshot;
    paymentTermId;
    priceListId;
    warehouseId;
    deliveryDate;
    sourceDocument;
    utmCampaignId;
    utmMediumId;
    utmSourceId;
    tagIds;
    quotationDate;
    expirationDate;
    currencyCode = 'IDR';
    notes;
    termsAndConditions;
    isSubscription;
    subscriptionPlanId;
    lines;
}
exports.CreateSalesOrderDto = CreateSalesOrderDto;
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Customer is required' }),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid customer ID' }),
    __metadata("design:type", String)
], CreateSalesOrderDto.prototype, "customerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid CRM opportunity ID' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "opportunityId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid quotation template ID' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "templateId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid salesperson ID' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "salespersonId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid sales team ID' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "teamId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "customerReference", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "invoiceAddressSnapshot", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "deliveryAddressSnapshot", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid payment term ID' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "paymentTermId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid pricelist ID' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "priceListId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid warehouse ID' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid delivery date format' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "deliveryDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "sourceDocument", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid campaign ID' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "utmCampaignId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid medium ID' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "utmMediumId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid source ID' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "utmSourceId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.IsUUID)('all', { each: true }),
    (0, class_validator_1.ArrayMaxSize)(50),
    __metadata("design:type", Array)
], CreateSalesOrderDto.prototype, "tagIds", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid quotation date format' }),
    __metadata("design:type", String)
], CreateSalesOrderDto.prototype, "quotationDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid expiration date format' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "expirationDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateSalesOrderDto.prototype, "currencyCode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "termsAndConditions", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateSalesOrderDto.prototype, "isSubscription", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid subscription plan ID' }),
    __metadata("design:type", Object)
], CreateSalesOrderDto.prototype, "subscriptionPlanId", void 0);
__decorate([
    (0, class_validator_1.IsArray)({ message: 'Order lines must be an array' }),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => CreateSalesOrderLineDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], CreateSalesOrderDto.prototype, "lines", void 0);
class UpdateSalesOrderDto {
    version;
    customerId;
    opportunityId;
    templateId;
    salespersonId;
    teamId;
    customerReference;
    invoiceAddressSnapshot;
    deliveryAddressSnapshot;
    paymentTermId;
    priceListId;
    warehouseId;
    deliveryDate;
    sourceDocument;
    utmCampaignId;
    utmMediumId;
    utmSourceId;
    tagIds;
    quotationDate;
    expirationDate;
    currencyCode;
    notes;
    termsAndConditions;
    isSubscription;
    subscriptionPlanId;
    lines;
}
exports.UpdateSalesOrderDto = UpdateSalesOrderDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'Version must be a whole number' }),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], UpdateSalesOrderDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid customer ID' }),
    __metadata("design:type", String)
], UpdateSalesOrderDto.prototype, "customerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid CRM opportunity ID' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "opportunityId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid quotation template ID' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "templateId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid salesperson ID' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "salespersonId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid sales team ID' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "teamId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "customerReference", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "invoiceAddressSnapshot", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "deliveryAddressSnapshot", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid payment term ID' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "paymentTermId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid pricelist ID' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "priceListId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid warehouse ID' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "warehouseId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid delivery date format' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "deliveryDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "sourceDocument", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid campaign ID' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "utmCampaignId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid medium ID' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "utmMediumId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid source ID' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "utmSourceId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.IsUUID)('all', { each: true }),
    (0, class_validator_1.ArrayMaxSize)(50),
    __metadata("design:type", Array)
], UpdateSalesOrderDto.prototype, "tagIds", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid quotation date format' }),
    __metadata("design:type", String)
], UpdateSalesOrderDto.prototype, "quotationDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid expiration date format' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "expirationDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateSalesOrderDto.prototype, "currencyCode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "termsAndConditions", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateSalesOrderDto.prototype, "isSubscription", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid subscription plan ID' }),
    __metadata("design:type", Object)
], UpdateSalesOrderDto.prototype, "subscriptionPlanId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)({ message: 'Order lines must be an array' }),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => CreateSalesOrderLineDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], UpdateSalesOrderDto.prototype, "lines", void 0);
class CancelSalesOrderDto {
    reason;
}
exports.CancelSalesOrderDto = CancelSalesOrderDto;
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Cancellation reason is required' }),
    (0, class_validator_1.IsString)({ message: 'Cancellation reason must be text' }),
    __metadata("design:type", String)
], CancelSalesOrderDto.prototype, "reason", void 0);
class QuerySalesOrderDto {
    status;
    customerId;
    opportunityId;
    fromOpportunity;
    salespersonId;
    teamId;
    search;
    startDate;
    endDate;
    page = 1;
    limit = 20;
    sortBy = 'createdAt';
    sortOrder = 'desc';
    invoiceStatus;
}
exports.QuerySalesOrderDto = QuerySalesOrderDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(client_1.SalesOrderStatus, { message: 'Invalid sales document status' }),
    __metadata("design:type", String)
], QuerySalesOrderDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid customer ID' }),
    __metadata("design:type", String)
], QuerySalesOrderDto.prototype, "customerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid CRM opportunity ID' }),
    __metadata("design:type", String)
], QuerySalesOrderDto.prototype, "opportunityId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => (value === 'true' ? true : value === 'false' ? false : value)),
    (0, class_validator_1.IsBoolean)({ message: 'fromOpportunity must be true or false' }),
    __metadata("design:type", Boolean)
], QuerySalesOrderDto.prototype, "fromOpportunity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid salesperson ID' }),
    __metadata("design:type", String)
], QuerySalesOrderDto.prototype, "salespersonId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid sales team ID' }),
    __metadata("design:type", String)
], QuerySalesOrderDto.prototype, "teamId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], QuerySalesOrderDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], QuerySalesOrderDto.prototype, "startDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], QuerySalesOrderDto.prototype, "endDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QuerySalesOrderDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], QuerySalesOrderDto.prototype, "limit", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(Object.keys(sales_sort_1.SALES_SORT), { message: 'Cannot sort by this column' }),
    __metadata("design:type", String)
], QuerySalesOrderDto.prototype, "sortBy", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['asc', 'desc']),
    __metadata("design:type", String)
], QuerySalesOrderDto.prototype, "sortOrder", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['NOTHING', 'TO_INVOICE', 'INVOICED', 'UPSELLING']),
    __metadata("design:type", String)
], QuerySalesOrderDto.prototype, "invoiceStatus", void 0);
class CreateQuotationTemplateLineDto {
    sequence;
    lineType;
    productId;
    name;
    quantity;
    uomId;
    unitPrice;
    discountPercent;
    isOptional;
}
exports.CreateQuotationTemplateLineDto = CreateQuotationTemplateLineDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CreateQuotationTemplateLineDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['PRODUCT', 'SECTION', 'NOTE']),
    __metadata("design:type", String)
], CreateQuotationTemplateLineDto.prototype, "lineType", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid product ID' }),
    __metadata("design:type", Object)
], CreateQuotationTemplateLineDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Line description/name is required' }),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateQuotationTemplateLineDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)(),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreateQuotationTemplateLineDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid unit of measure ID' }),
    __metadata("design:type", Object)
], CreateQuotationTemplateLineDto.prototype, "uomId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)(),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Object)
], CreateQuotationTemplateLineDto.prototype, "unitPrice", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)(),
    (0, class_transformer_1.Type)(() => Number),
    __metadata("design:type", Number)
], CreateQuotationTemplateLineDto.prototype, "discountPercent", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateQuotationTemplateLineDto.prototype, "isOptional", void 0);
class CreateQuotationTemplateDto {
    name;
    validityDays;
    notes;
    termsAndConditions;
    isActive;
    sequence;
    lines;
}
exports.CreateQuotationTemplateDto = CreateQuotationTemplateDto;
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Template name is required' }),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateQuotationTemplateDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], CreateQuotationTemplateDto.prototype, "validityDays", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreateQuotationTemplateDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], CreateQuotationTemplateDto.prototype, "termsAndConditions", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateQuotationTemplateDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CreateQuotationTemplateDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => CreateQuotationTemplateLineDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], CreateQuotationTemplateDto.prototype, "lines", void 0);
class UpdateQuotationTemplateDto {
    name;
    validityDays;
    notes;
    termsAndConditions;
    isActive;
    sequence;
    lines;
}
exports.UpdateQuotationTemplateDto = UpdateQuotationTemplateDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateQuotationTemplateDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], UpdateQuotationTemplateDto.prototype, "validityDays", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], UpdateQuotationTemplateDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", Object)
], UpdateQuotationTemplateDto.prototype, "termsAndConditions", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateQuotationTemplateDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], UpdateQuotationTemplateDto.prototype, "sequence", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => CreateQuotationTemplateLineDto),
    (0, class_validator_1.ArrayMaxSize)(500),
    __metadata("design:type", Array)
], UpdateQuotationTemplateDto.prototype, "lines", void 0);
class SendOrderEmailDto {
    recipientEmail;
    recipientName;
    subject;
    bodyText;
    attachPdf = true;
}
exports.SendOrderEmailDto = SendOrderEmailDto;
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Recipient email is required' }),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], SendOrderEmailDto.prototype, "recipientEmail", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], SendOrderEmailDto.prototype, "recipientName", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Subject is required' }),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], SendOrderEmailDto.prototype, "subject", void 0);
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'Email body is required' }),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], SendOrderEmailDto.prototype, "bodyText", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], SendOrderEmailDto.prototype, "attachPdf", void 0);
//# sourceMappingURL=sales.dto.js.map