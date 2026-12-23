import { IsObject, IsString, IsOptional, IsNotEmpty, IsDateString, IsEnum, IsArray, ValidateNested, IsIn, IsUUID, IsBoolean, ArrayMaxSize, MaxLength, IsEmail, Matches, IsNumber, Min, Max } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { SalesOrderStatus } from '@prisma/client';
import { SALES_SORT } from '../sales-sort';
import { IsMoney, IsPercent, IsQuantity, IsWholeNumber } from '../../../common/numeric';

/** Largest value the Int sequence columns hold: a bigger one is a 400, not a database error */
export const SALES_SEQUENCE_MAX = 2_000_000_000;
/** free text (notes, terms, addresses, descriptions) and the search box */
export const SALES_TEXT_MAX = 10_000;
export const SALES_SEARCH_MAX = 100;
export const QUOTATION_VALIDITY_DAYS_MAX = 3650;
const trimText = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateSalesOrderLineDto {
  /** The line of the order this one edits (a confirmed order is edited line by line, so its documents keep pointing at the lines) */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid order line ID' })
  id?: string;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  /** REWARD is accepted so a document read from the API can be sent back as it is: the server ignores those lines and keeps its own */
  @IsOptional()
  @IsIn(['PRODUCT', 'SECTION', 'NOTE', 'REWARD'])
  lineType?: 'PRODUCT' | 'SECTION' | 'NOTE' | 'REWARD';

  @IsOptional()
  @IsBoolean()
  isOptional?: boolean;

  @IsOptional()
  @IsUUID()
  productId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'Text is too long' })
  productNameSnapshot?: string;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  description?: string | null;

  @IsOptional()
  @IsQuantity()
  quantity?: number;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid unit of measure ID' })
  uomId?: string | null;

  @IsOptional()
  @IsMoney('Unit price')
  unitPrice?: number;

  @IsOptional()
  @IsMoney('Cost price')
  costPrice?: number;

  @IsOptional()
  @IsPercent('Discount')
  discountPercent?: number = 0;

  /** PPN code of the line (Phase 17.2); null or absent = no tax */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid tax code' })
  taxCodeId?: string | null;

  /** Analytic distribution { analyticAccountId: percent } (Phase 18.8) */
  @IsOptional()
  @IsObject({ message: 'Invalid analytic distribution' })
  analyticDistribution?: Record<string, number> | null;
}

export class CreateSalesOrderDto {
  @IsNotEmpty({ message: 'Customer is required' })
  @IsUUID('all', { message: 'Invalid customer ID' })
  customerId: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid CRM opportunity ID' })
  opportunityId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid quotation template ID' })
  templateId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid salesperson ID' })
  salespersonId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid sales team ID' })
  teamId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Text is too long' })
  customerReference?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  invoiceAddressSnapshot?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  deliveryAddressSnapshot?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid payment term ID' })
  paymentTermId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid pricelist ID' })
  priceListId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid warehouse ID' })
  warehouseId?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid delivery date format' })
  deliveryDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Text is too long' })
  sourceDocument?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid campaign ID' })
  utmCampaignId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid medium ID' })
  utmMediumId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid source ID' })
  utmSourceId?: string | null;

  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  @ArrayMaxSize(50)
  tagIds?: string[];

  @IsOptional()
  @IsDateString({}, { message: 'Invalid quotation date format' })
  quotationDate?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid expiration date format' })
  expirationDate?: string | null;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/, { message: 'Currency must be a 3-letter code such as IDR' })
  currencyCode?: string = 'IDR';

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  notes?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  termsAndConditions?: string | null;

  @IsOptional()
  @IsBoolean()
  isSubscription?: boolean;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid subscription plan ID' })
  subscriptionPlanId?: string | null;

  @IsArray({ message: 'Order lines must be an array' })
  @ValidateNested({ each: true })
  @Type(() => CreateSalesOrderLineDto)
  @ArrayMaxSize(500)
  lines: CreateSalesOrderLineDto[];
}

export class UpdateSalesOrderDto {
  /** Raise a confirmed order over the customer credit limit anyway: needs the permission sales.credit.override */
  @IsOptional()
  @IsBoolean({ message: 'overrideCreditLimit must be true or false' })
  overrideCreditLimit?: boolean;

  /** The version the editor loaded; when given, an edit made on an older copy is refused (409) */
  @IsOptional()
  @IsWholeNumber('Version', { min: 1 })
  version?: number;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid customer ID' })
  customerId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid product ID' })
  productId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid CRM opportunity ID' })
  opportunityId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid quotation template ID' })
  templateId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid salesperson ID' })
  salespersonId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid sales team ID' })
  teamId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Text is too long' })
  customerReference?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  invoiceAddressSnapshot?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  deliveryAddressSnapshot?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid payment term ID' })
  paymentTermId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid pricelist ID' })
  priceListId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid warehouse ID' })
  warehouseId?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid delivery date format' })
  deliveryDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Text is too long' })
  sourceDocument?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid campaign ID' })
  utmCampaignId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid medium ID' })
  utmMediumId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid source ID' })
  utmSourceId?: string | null;

  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  @ArrayMaxSize(50)
  tagIds?: string[];

  @IsOptional()
  @IsDateString({}, { message: 'Invalid quotation date format' })
  quotationDate?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid expiration date format' })
  expirationDate?: string | null;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/, { message: 'Currency must be a 3-letter code such as IDR' })
  currencyCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  notes?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  termsAndConditions?: string | null;

  @IsOptional()
  @IsBoolean()
  isSubscription?: boolean;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid subscription plan ID' })
  subscriptionPlanId?: string | null;

  @IsOptional()
  @IsArray({ message: 'Order lines must be an array' })
  @ValidateNested({ each: true })
  @Type(() => CreateSalesOrderLineDto)
  @ArrayMaxSize(500)
  lines?: CreateSalesOrderLineDto[];
}

export class CancelSalesOrderDto {
  @IsNotEmpty({ message: 'Cancellation reason is required' })
  @IsString({ message: 'Cancellation reason must be text' })
  @MaxLength(1000, { message: 'Cancellation reason is too long' })
  reason: string;
}

export class QuerySalesOrderDto {
  @IsOptional()
  @IsEnum(SalesOrderStatus, { message: 'Invalid sales document status' })
  status?: SalesOrderStatus;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid customer ID' })
  customerId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid product ID' })
  productId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid CRM opportunity ID' })
  opportunityId?: string;

  /** Only documents that came from a CRM opportunity ('true'/'false' in the query string; anything else is rejected) */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean({ message: 'fromOpportunity must be true or false' })
  fromOpportunity?: boolean;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid salesperson ID' })
  salespersonId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid sales team ID' })
  teamId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_SEARCH_MAX, { message: 'Search text is too long' })
  search?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsWholeNumber('Page', { min: 1 })
  page?: number = 1;

  @IsOptional()
  @IsWholeNumber('Limit', { min: 1, max: 100 })
  limit?: number = 20;

  @IsOptional()
  @IsIn(Object.keys(SALES_SORT), { message: 'Cannot sort by this column' })
  sortBy?: string = 'createdAt';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc' = 'desc';

  @IsOptional()
  @IsIn(['NOTHING', 'TO_INVOICE', 'INVOICED', 'UPSELLING'])
  invoiceStatus?: 'NOTHING' | 'TO_INVOICE' | 'INVOICED' | 'UPSELLING';
}

export class CreateQuotationTemplateLineDto {
  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsIn(['PRODUCT', 'SECTION', 'NOTE'])
  lineType?: 'PRODUCT' | 'SECTION' | 'NOTE';

  @IsOptional()
  @IsUUID('all', { message: 'Invalid product ID' })
  productId?: string | null;

  @Transform(trimText)
  @IsString({ message: 'Line description/name is required' })
  @MaxLength(255, { message: 'Template line description must be at most 255 characters' })
  name: string;

  @IsOptional()
  @IsQuantity()
  quantity?: number;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid unit of measure ID' })
  uomId?: string | null;

  @IsOptional()
  @IsMoney('Unit price')
  unitPrice?: number | null;

  @IsOptional()
  @IsPercent('Discount percent')
  discountPercent?: number;

  @IsOptional()
  @IsBoolean()
  isOptional?: boolean;
}

export class CreateQuotationTemplateDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Template name is required' })
  @IsString()
  @MaxLength(150, { message: 'Template name must be at most 150 characters' })
  name: string;

  @IsOptional()
  @IsWholeNumber('Validity', { min: 1, max: QUOTATION_VALIDITY_DAYS_MAX })
  validityDays?: number;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  notes?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  termsAndConditions?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsUUID('4', { message: 'Subscription plan ID must be a valid UUID' })
  subscriptionPlanId?: string | null;

  @IsOptional()
  @IsUUID('4', { message: 'Journal ID must be a valid UUID' })
  journalId?: string | null;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(200, { message: 'Quote calculator must be at most 200 characters' })
  quoteCalculator?: string | null;

  @IsOptional()
  @IsUUID('4', { message: 'Mail template ID must be a valid UUID' })
  mailTemplateId?: string | null;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(255, { message: 'Confirmation email subject must be at most 255 characters' })
  confirmationEmailSubject?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Confirmation email body is too long' })
  confirmationEmailBody?: string | null;

  @IsOptional()
  @IsBoolean()
  requireSignature?: boolean;

  @IsOptional()
  @IsBoolean()
  requirePayment?: boolean;

  @IsOptional()
  @IsPercent('Prepayment percent')
  prepaymentPercent?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateQuotationTemplateLineDto)
  @ArrayMaxSize(500)
  lines?: CreateQuotationTemplateLineDto[];
}

export class UpdateQuotationTemplateDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Template name is required' })
  @IsString()
  @MaxLength(150, { message: 'Template name must be at most 150 characters' })
  name?: string;

  @IsOptional()
  @IsWholeNumber('Validity', { min: 1, max: QUOTATION_VALIDITY_DAYS_MAX })
  validityDays?: number;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  notes?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Text is too long' })
  termsAndConditions?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsUUID('4', { message: 'Subscription plan ID must be a valid UUID' })
  subscriptionPlanId?: string | null;

  @IsOptional()
  @IsUUID('4', { message: 'Journal ID must be a valid UUID' })
  journalId?: string | null;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(200, { message: 'Quote calculator must be at most 200 characters' })
  quoteCalculator?: string | null;

  @IsOptional()
  @IsUUID('4', { message: 'Mail template ID must be a valid UUID' })
  mailTemplateId?: string | null;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(255, { message: 'Confirmation email subject must be at most 255 characters' })
  confirmationEmailSubject?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Confirmation email body is too long' })
  confirmationEmailBody?: string | null;

  @IsOptional()
  @IsBoolean()
  requireSignature?: boolean;

  @IsOptional()
  @IsBoolean()
  requirePayment?: boolean;

  @IsOptional()
  @IsPercent('Prepayment percent')
  prepaymentPercent?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateQuotationTemplateLineDto)
  @ArrayMaxSize(500)
  lines?: CreateQuotationTemplateLineDto[];
}

export class SendOrderEmailDto {
  @IsNotEmpty({ message: 'Recipient email is required' })
  @IsEmail({}, { message: 'Recipient email is not a valid email address' })
  @MaxLength(255, { message: 'Recipient email is too long' })
  recipientEmail: string;

  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'Recipient name is too long' })
  recipientName?: string;

  @IsNotEmpty({ message: 'Subject is required' })
  @IsString()
  @MaxLength(255, { message: 'Subject is too long' })
  @Matches(/^[^\r\n]*$/, { message: 'Subject must be a single line' })
  subject: string;

  @IsNotEmpty({ message: 'Email body is required' })
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Email body is too long' })
  bodyText: string;

  @IsOptional()
  @IsBoolean()
  attachPdf?: boolean = true;
}



/** Query of the Sales customers list: the search is bounded like every other search box */
export class QuerySalesCustomersDto {
  @IsOptional()
  @IsString()
  @MaxLength(SALES_SEARCH_MAX, { message: 'Search text is too long' })
  search?: string;

  @IsOptional()
  @IsIn(['true', 'false'], { message: 'hasOrdersOnly must be true or false' })
  hasOrdersOnly?: string;

  /** Paging is lenient on purpose (the controller clamps it): a bad page or an oversized limit is corrected, not refused */
  @IsOptional()
  @IsString()
  page?: string;

  @IsOptional()
  @IsString()
  limit?: string;
}

/** The period of a sales report (by quotation date); the dates are real dates (a bad one was a 500) */
export class QuerySalesDashboardDto {
  @IsOptional()
  @IsDateString({}, { message: 'Invalid start date' })
  startDate?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid end date' })
  endDate?: string;
}

/** Query of the sales breakdown report: the grouping is one of the four, plus the period */
export class QueryReportingBreakdownDto extends QuerySalesDashboardDto {
  @IsOptional()
  @IsIn(['sales', 'salesperson', 'product', 'customer'], { message: 'groupBy must be sales, salesperson, product or customer' })
  groupBy?: 'sales' | 'salesperson' | 'product' | 'customer';
}

/** The date the price lists of a quotation are valid on (the quotation date; today when absent) */
export class QueryAvailablePriceListsDto {
  @IsOptional()
  @IsDateString({}, { message: 'Invalid date' })
  date?: string;
}

export class ConfirmSalesOrderDto {
  /** Confirm although the order takes the customer over their credit limit: needs the permission sales.credit.override */
  @IsOptional()
  @IsBoolean({ message: 'overrideCreditLimit must be true or false' })
  overrideCreditLimit?: boolean;
}

export class ApplyPromoCodeDto {
  @Transform(trimText)
  @IsString()
  @IsNotEmpty({ message: 'Enter a promo code' })
  @MaxLength(50, { message: 'The code must be at most 50 characters' })
  code!: string;
}

export class ApplyRewardDto {
  @IsUUID('all', { message: 'Invalid program ID' })
  programId!: string;
}

export class CreateDeliveryPriceRuleDto {
  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsIn(['WEIGHT', 'VOLUME', 'WV', 'PRICE', 'QUANTITY'])
  variable!: 'WEIGHT' | 'VOLUME' | 'WV' | 'PRICE' | 'QUANTITY';

  @IsIn(['EQ', 'LTE', 'LT', 'GTE', 'GT'])
  operator!: 'EQ' | 'LTE' | 'LT' | 'GTE' | 'GT';

  @Type(() => Number)
  @IsNumber({}, { message: 'Max value must be a number' })
  @Min(0)
  maxValue!: number;

  @IsMoney('Base price')
  listBasePrice!: number;

  @IsMoney('Variable price')
  listPrice!: number;

  @IsIn(['WEIGHT', 'VOLUME', 'WV', 'PRICE', 'QUANTITY'])
  variableFactor!: 'WEIGHT' | 'VOLUME' | 'WV' | 'PRICE' | 'QUANTITY';
}

export class CreateDeliveryCarrierDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Delivery method name is required' })
  @IsString()
  @MaxLength(150, { message: 'Delivery method name must be at most 150 characters' })
  name!: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsIn(['FIXED', 'BASE_ON_RULE'])
  deliveryType!: 'FIXED' | 'BASE_ON_RULE';

  @IsOptional()
  @IsBoolean()
  allowCashOnDelivery?: boolean;

  @IsUUID('4', { message: 'Delivery product ID must be a valid UUID' })
  productId!: string;

  @IsOptional()
  @IsMoney('Fixed price')
  fixedPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Margin must be a number' })
  @Min(-100)
  @Max(1000)
  margin?: number;

  @IsOptional()
  @IsMoney('Additional margin')
  fixedMargin?: number;

  @IsOptional()
  @IsBoolean()
  freeOver?: boolean;

  @IsOptional()
  @IsMoney('Free over amount')
  amount?: number;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(500, { message: 'Tracking URL must be at most 500 characters' })
  trackingUrl?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(250)
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(500)
  stateCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(500)
  zipPrefixes?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  mustHaveTagIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  excludedTagIds?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Max weight must be a number' })
  @Min(0)
  maxWeight?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Max volume must be a number' })
  @Min(0)
  maxVolume?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Description is too long' })
  carrierDescription?: string | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateDeliveryPriceRuleDto)
  @ArrayMaxSize(200)
  priceRules?: CreateDeliveryPriceRuleDto[];
}

export class UpdateDeliveryCarrierDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Delivery method name is required' })
  @IsString()
  @MaxLength(150, { message: 'Delivery method name must be at most 150 characters' })
  name?: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsIn(['FIXED', 'BASE_ON_RULE'])
  deliveryType?: 'FIXED' | 'BASE_ON_RULE';

  @IsOptional()
  @IsBoolean()
  allowCashOnDelivery?: boolean;

  @IsOptional()
  @IsUUID('4', { message: 'Delivery product ID must be a valid UUID' })
  productId?: string;

  @IsOptional()
  @IsMoney('Fixed price')
  fixedPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Margin must be a number' })
  @Min(-100)
  @Max(1000)
  margin?: number;

  @IsOptional()
  @IsMoney('Additional margin')
  fixedMargin?: number;

  @IsOptional()
  @IsBoolean()
  freeOver?: boolean;

  @IsOptional()
  @IsMoney('Free over amount')
  amount?: number;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(500, { message: 'Tracking URL must be at most 500 characters' })
  trackingUrl?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(250)
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(500)
  stateCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(500)
  zipPrefixes?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  mustHaveTagIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  excludedTagIds?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Max weight must be a number' })
  @Min(0)
  maxWeight?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Max volume must be a number' })
  @Min(0)
  maxVolume?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX, { message: 'Description is too long' })
  carrierDescription?: string | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateDeliveryPriceRuleDto)
  @ArrayMaxSize(200)
  priceRules?: CreateDeliveryPriceRuleDto[];
}

export class CreateProductTagDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Tag name is required' })
  @IsString()
  @MaxLength(120, { message: 'Tag name must be at most 120 characters' })
  name!: string;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  color?: string;

  @IsOptional()
  @IsBoolean()
  visibleToCustomers?: boolean;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(500)
  productTemplateIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(500)
  productIds?: string[];
}

export class UpdateProductTagDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Tag name is required' })
  @IsString()
  @MaxLength(120, { message: 'Tag name must be at most 120 characters' })
  name?: string;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  color?: string;

  @IsOptional()
  @IsBoolean()
  visibleToCustomers?: boolean;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(500)
  productTemplateIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(500)
  productIds?: string[];
}

export class CreateProductComboItemDto {
  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsUUID('4', { message: 'Product ID must be a valid UUID' })
  productId!: string;

  @IsOptional()
  @IsMoney('Extra price')
  extraPrice?: number;
}

export class CreateProductComboDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Combo choice name is required' })
  @IsString()
  @MaxLength(150, { message: 'Combo choice name must be at most 150 characters' })
  name!: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateProductComboItemDto)
  @ArrayMaxSize(100)
  items!: CreateProductComboItemDto[];
}

export class UpdateProductComboDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Combo choice name is required' })
  @IsString()
  @MaxLength(150, { message: 'Combo choice name must be at most 150 characters' })
  name?: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateProductComboItemDto)
  @ArrayMaxSize(100)
  items?: CreateProductComboItemDto[];
}

export class CreateQuotationDocumentDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Document name is required' })
  @IsString()
  @MaxLength(200, { message: 'Document name must be at most 200 characters' })
  name!: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsIn(['HEADER', 'FOOTER'])
  documentType!: 'HEADER' | 'FOOTER';

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  addByDefault?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  fileName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  mimeType?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(8_000_000, { message: 'Uploaded PDF exceeds maximum allowed size' })
  fileDataBase64?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  htmlContent?: string | null;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  quotationTemplateIds?: string[];
}

export class UpdateQuotationDocumentDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Document name is required' })
  @IsString()
  @MaxLength(200, { message: 'Document name must be at most 200 characters' })
  name?: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsIn(['HEADER', 'FOOTER'])
  documentType?: 'HEADER' | 'FOOTER';

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  addByDefault?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  fileName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  mimeType?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(8_000_000, { message: 'Uploaded PDF exceeds maximum allowed size' })
  fileDataBase64?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  htmlContent?: string | null;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  quotationTemplateIds?: string[];
}

export class CreatePaymentProviderDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Provider name is required' })
  @IsString()
  @MaxLength(150, { message: 'Provider name must be at most 150 characters' })
  name!: string;

  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Provider code cannot be blank' })
  @IsString()
  @MaxLength(50, { message: 'Provider code must be at most 50 characters' })
  code?: string;

  @IsOptional()
  @IsIn(['DISABLED', 'ENABLED', 'TEST'])
  state?: 'DISABLED' | 'ENABLED' | 'TEST';

  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  allowTokenization?: boolean;

  @IsOptional()
  @IsBoolean()
  captureManually?: boolean;

  @IsOptional()
  @IsBoolean()
  allowExpressCheckout?: boolean;

  @IsOptional()
  @IsMoney('Maximum amount', { min: 0 })
  maximumAmount?: number | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(250)
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(100)
  currencyCodes?: string[];

  @IsOptional()
  @IsObject()
  credentials?: Record<string, string> | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  preMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  pendingMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  authMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  doneMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  cancelMsg?: string | null;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  paymentMethodIds?: string[];
}

export class UpdatePaymentProviderDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Provider name is required' })
  @IsString()
  @MaxLength(150, { message: 'Provider name must be at most 150 characters' })
  name?: string;

  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Provider code cannot be blank' })
  @IsString()
  @MaxLength(50, { message: 'Provider code must be at most 50 characters' })
  code?: string;

  @IsOptional()
  @IsIn(['DISABLED', 'ENABLED', 'TEST'])
  state?: 'DISABLED' | 'ENABLED' | 'TEST';

  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  allowTokenization?: boolean;

  @IsOptional()
  @IsBoolean()
  captureManually?: boolean;

  @IsOptional()
  @IsBoolean()
  allowExpressCheckout?: boolean;

  @IsOptional()
  @IsMoney('Maximum amount', { min: 0 })
  maximumAmount?: number | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(250)
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(100)
  currencyCodes?: string[];

  @IsOptional()
  @IsObject()
  credentials?: Record<string, string> | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  preMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  pendingMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  authMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  doneMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  cancelMsg?: string | null;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  paymentMethodIds?: string[];
}

export class CreatePaymentMethodDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Payment method name is required' })
  @IsString()
  @MaxLength(150, { message: 'Payment method name must be at most 150 characters' })
  name!: string;

  @Transform(trimText)
  @IsNotEmpty({ message: 'Payment method code is required' })
  @IsString()
  @MaxLength(60, { message: 'Payment method code must be at most 60 characters' })
  code!: string;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsUUID('4', { message: 'Primary payment method ID must be a valid UUID' })
  primaryMethodId?: string | null;

  @IsOptional()
  @IsBoolean()
  supportTokenization?: boolean;

  @IsOptional()
  @IsBoolean()
  supportExpressCheckout?: boolean;

  @IsOptional()
  @IsIn(['NONE', 'FULL_ONLY', 'PARTIAL'])
  supportManualCapture?: 'NONE' | 'FULL_ONLY' | 'PARTIAL';

  @IsOptional()
  @IsIn(['NONE', 'FULL_ONLY', 'PARTIAL'])
  supportRefund?: 'NONE' | 'FULL_ONLY' | 'PARTIAL';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(250)
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(100)
  currencyCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  providerIds?: string[];
}

export class UpdatePaymentMethodDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Payment method name is required' })
  @IsString()
  @MaxLength(150, { message: 'Payment method name must be at most 150 characters' })
  name?: string;

  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Payment method code is required' })
  @IsString()
  @MaxLength(60, { message: 'Payment method code must be at most 60 characters' })
  code?: string;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsUUID('4', { message: 'Primary payment method ID must be a valid UUID' })
  primaryMethodId?: string | null;

  @IsOptional()
  @IsBoolean()
  supportTokenization?: boolean;

  @IsOptional()
  @IsBoolean()
  supportExpressCheckout?: boolean;

  @IsOptional()
  @IsIn(['NONE', 'FULL_ONLY', 'PARTIAL'])
  supportManualCapture?: 'NONE' | 'FULL_ONLY' | 'PARTIAL';

  @IsOptional()
  @IsIn(['NONE', 'FULL_ONLY', 'PARTIAL'])
  supportRefund?: 'NONE' | 'FULL_ONLY' | 'PARTIAL';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(250)
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(100)
  currencyCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  providerIds?: string[];
}

export class CreateMailTemplateDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Template name is required' })
  @IsString()
  @MaxLength(150, { message: 'Template name must be at most 150 characters' })
  name!: string;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(60)
  model?: string;

  @Transform(trimText)
  @IsNotEmpty({ message: 'Subject is required' })
  @IsString()
  @MaxLength(255, { message: 'Subject must be at most 255 characters' })
  subject!: string;

  @Transform(trimText)
  @IsNotEmpty({ message: 'Email body is required' })
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  body!: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateMailTemplateDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Template name is required' })
  @IsString()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(60)
  model?: string;

  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Subject is required' })
  @IsString()
  @MaxLength(255)
  subject?: string;

  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Email body is required' })
  @IsString()
  @MaxLength(SALES_TEXT_MAX)
  body?: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

// =============================================================
// GIFT CARDS & EWALLET DTOs
// =============================================================

export class CreateGiftCardProgramDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Program name is required' })
  @IsString()
  @MaxLength(200)
  name!: string;

  @IsOptional()
  @IsIn(['GIFT_CARD', 'EWALLET'])
  programType?: 'GIFT_CARD' | 'EWALLET';

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(40)
  portalPointName?: string | null;

  @IsOptional()
  @IsUUID('4', { message: 'Mail template ID must be a valid UUID' })
  mailTemplateId?: string | null;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  triggerProductIds?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @IsOptional()
  @IsDateString()
  endDate?: string | null;
}

export class UpdateGiftCardProgramDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Program name is required' })
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsIn(['GIFT_CARD', 'EWALLET'])
  programType?: 'GIFT_CARD' | 'EWALLET';

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(40)
  portalPointName?: string | null;

  @IsOptional()
  @IsUUID('4', { message: 'Mail template ID must be a valid UUID' })
  mailTemplateId?: string | null;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  triggerProductIds?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @IsOptional()
  @IsDateString()
  endDate?: string | null;
}

export class GenerateLoyaltyCardsDto {
  @IsOptional()
  @IsIn(['ANONYMOUS', 'SELECTED'])
  mode?: 'ANONYMOUS' | 'SELECTED';

  @IsOptional()
  @IsWholeNumber('Quantity', { max: 500 })
  quantity?: number;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(500)
  partnerIds?: string[];

  @IsMoney('Points / Value')
  points!: number;

  @IsOptional()
  @IsDateString()
  expirationDate?: string | null;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(255)
  description?: string | null;
}

export class AdjustLoyaltyCardDto {
  @IsOptional()
  @IsUUID('4', { message: 'Customer ID must be a valid UUID' })
  partnerId?: string | null;

  @IsOptional()
  @IsMoney('Balance')
  points?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-1000000000)
  @Max(1000000000)
  delta?: number;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(255)
  description?: string;

  @IsOptional()
  @IsDateString()
  expirationDate?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

// =============================================================
// SALES COMMISSIONS DTOs
// =============================================================

export class CommissionPlanLevelDtoInput {
  @IsOptional()
  @IsWholeNumber('Sequence', { max: SALES_SEQUENCE_MAX })
  sequence?: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10000)
  targetRate!: number;

  @IsOptional()
  @IsMoney('Commission payout')
  amount?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10000)
  amountRate?: number;
}

export class CommissionPlanTargetDtoInput {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Period name is required' })
  @IsString()
  @MaxLength(80)
  name!: string;

  @IsDateString()
  dateFrom!: string;

  @IsDateString()
  dateTo!: string;

  @IsDateString()
  paymentDate!: string;

  @IsMoney('Target amount')
  amount!: number;

  @IsOptional()
  @IsMoney('Settled amount')
  paymentAmount?: number;
}

export class CommissionPlanAchievementDtoInput {
  @IsIn(['AMOUNT_INVOICED', 'AMOUNT_SOLD', 'QTY_INVOICED', 'QTY_SOLD'])
  achievementType!: 'AMOUNT_INVOICED' | 'AMOUNT_SOLD' | 'QTY_INVOICED' | 'QTY_SOLD';

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10000)
  rate!: number;

  @IsOptional()
  @IsUUID('4')
  productId?: string | null;

  @IsOptional()
  @IsUUID('4')
  productCategoryId?: string | null;
}

export class CommissionPlanUserDtoInput {
  @IsUUID('4', { message: 'Salesperson user ID must be a valid UUID' })
  userId!: string;

  @IsOptional()
  @IsDateString()
  dateFrom?: string | null;

  @IsOptional()
  @IsDateString()
  dateTo?: string | null;
}

export class CreateCommissionPlanDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Plan name is required' })
  @IsString()
  @MaxLength(200)
  name!: string;

  @IsOptional()
  @IsUUID('4')
  companyId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsIn(['TARGET', 'ACHIEVE'])
  planType?: 'TARGET' | 'ACHIEVE';

  @IsOptional()
  @IsIn(['PERSON', 'TEAM'])
  userType?: 'PERSON' | 'TEAM';

  @IsOptional()
  @IsUUID('4')
  teamId?: string | null;

  @IsOptional()
  @IsMoney('On Target Commission')
  commissionAmount?: number;

  @IsDateString()
  dateFrom!: string;

  @IsDateString()
  dateTo!: string;

  @IsOptional()
  @IsIn(['MONTH', 'QUARTER', 'YEAR'])
  periodicity?: 'MONTH' | 'QUARTER' | 'YEAR';

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CommissionPlanLevelDtoInput)
  levels?: CommissionPlanLevelDtoInput[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CommissionPlanTargetDtoInput)
  targets?: CommissionPlanTargetDtoInput[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CommissionPlanAchievementDtoInput)
  achievements?: CommissionPlanAchievementDtoInput[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CommissionPlanUserDtoInput)
  users?: CommissionPlanUserDtoInput[];
}

export class UpdateCommissionPlanDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Plan name is required' })
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsUUID('4')
  companyId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsIn(['TARGET', 'ACHIEVE'])
  planType?: 'TARGET' | 'ACHIEVE';

  @IsOptional()
  @IsIn(['PERSON', 'TEAM'])
  userType?: 'PERSON' | 'TEAM';

  @IsOptional()
  @IsUUID('4')
  teamId?: string | null;

  @IsOptional()
  @IsMoney('On Target Commission')
  commissionAmount?: number;

  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @IsOptional()
  @IsDateString()
  dateTo?: string;

  @IsOptional()
  @IsIn(['MONTH', 'QUARTER', 'YEAR'])
  periodicity?: 'MONTH' | 'QUARTER' | 'YEAR';

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CommissionPlanLevelDtoInput)
  levels?: CommissionPlanLevelDtoInput[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CommissionPlanTargetDtoInput)
  targets?: CommissionPlanTargetDtoInput[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CommissionPlanAchievementDtoInput)
  achievements?: CommissionPlanAchievementDtoInput[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CommissionPlanUserDtoInput)
  users?: CommissionPlanUserDtoInput[];
}

export class CreateCommissionAdjustmentDto {
  @IsUUID('4', { message: 'Commission plan ID is required' })
  planId!: string;

  @IsUUID('4', { message: 'Salesperson ID is required' })
  userId!: string;

  @IsOptional()
  @IsDateString()
  date?: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-1000000000000)
  @Max(1000000000000)
  achieved!: number;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(255)
  note?: string | null;
}

export class UpdateCommissionAdjustmentDto {
  @IsOptional()
  @IsUUID('4')
  planId?: string;

  @IsOptional()
  @IsUUID('4')
  userId?: string;

  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-1000000000000)
  @Max(1000000000000)
  achieved?: number;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(255)
  note?: string | null;
}
