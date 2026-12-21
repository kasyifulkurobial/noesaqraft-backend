import {
  IsObject,
  IsString,
  IsOptional,
  IsNotEmpty,
  IsNumber,
  IsInt,
  IsDateString,
  IsEnum,
  IsArray,
  ValidateNested,
  Min,
  Max,
  IsIn,
  IsUUID,
  IsBoolean,
  ArrayMaxSize,
  MaxLength,
  IsEmail,
  Matches,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { SalesOrderStatus } from '@prisma/client';
import { SALES_SORT } from '../sales-sort';

/** Largest values the Decimal(15,2) / Decimal(15,4) / Int columns hold: a bigger one is a 400, not a database error */
export const SALES_AMOUNT_MAX = 9_999_999_999_999.99;
export const SALES_QUANTITY_MAX = 99_999_999_999;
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
  @IsInt()
  @Min(0)
  @Max(SALES_SEQUENCE_MAX)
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
  @IsNumber({}, { message: 'Quantity must be a number' })
  @Min(0, { message: 'Quantity cannot be negative' })
  @Max(SALES_QUANTITY_MAX, { message: 'Quantity is too large' })
  @Type(() => Number)
  quantity?: number;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid unit of measure ID' })
  uomId?: string | null;

  @IsOptional()
  @IsNumber({}, { message: 'Unit price must be a number' })
  @Min(0, { message: 'Unit price cannot be negative' })
  @Max(SALES_AMOUNT_MAX, { message: 'Unit price is too large' })
  @Type(() => Number)
  unitPrice?: number;

  @IsOptional()
  @IsNumber({}, { message: 'Cost price must be a number' })
  @Min(0, { message: 'Cost price cannot be negative' })
  @Max(SALES_AMOUNT_MAX, { message: 'Cost price is too large' })
  @Type(() => Number)
  costPrice?: number;

  @IsOptional()
  @IsNumber({}, { message: 'Discount must be a percentage' })
  @Min(0, { message: 'Discount must be at least 0%' })
  @Max(100, { message: 'Discount must be at most 100%' })
  @Type(() => Number)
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
  @Type(() => Number)
  @IsInt({ message: 'Version must be a whole number' })
  @Min(1)
  version?: number;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid customer ID' })
  customerId?: string;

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
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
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
  @IsInt()
  @Min(0)
  @Max(SALES_SEQUENCE_MAX)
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
  @IsNumber()
  @Min(0)
  @Max(SALES_QUANTITY_MAX)
  @Type(() => Number)
  quantity?: number;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid unit of measure ID' })
  uomId?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(SALES_AMOUNT_MAX)
  @Type(() => Number)
  unitPrice?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  @Type(() => Number)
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
  @IsInt({ message: 'Validity must be a whole number of days' })
  @Min(1, { message: 'Validity must be at least 1 day' })
  @Max(QUOTATION_VALIDITY_DAYS_MAX, { message: `Validity can be at most ${QUOTATION_VALIDITY_DAYS_MAX} days` })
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
  @IsInt()
  @Min(0)
  @Max(SALES_SEQUENCE_MAX)
  sequence?: number;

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
  @IsInt({ message: 'Validity must be a whole number of days' })
  @Min(1, { message: 'Validity must be at least 1 day' })
  @Max(QUOTATION_VALIDITY_DAYS_MAX, { message: `Validity can be at most ${QUOTATION_VALIDITY_DAYS_MAX} days` })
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
  @IsInt()
  @Min(0)
  @Max(SALES_SEQUENCE_MAX)
  sequence?: number;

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
