import {
  IsString,
  IsOptional,
  IsNotEmpty,
  IsNumber,
  IsInt,
  IsDateString,
  IsArray,
  ValidateNested,
  Min,
  Max,
  IsUUID,
  IsBoolean,
  IsIn,
  IsObject,
  IsEmail,
  ArrayMinSize,
  ArrayMaxSize,
  MaxLength,
  Matches,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';

/** Column and amount limits (Decimal(15,4) quantities, Decimal(15,2) prices, VarChar(10) currency, VarChar(100) reference) */
const CURRENCY_PATTERN = /^[A-Za-z]{3,10}$/;
const CURRENCY_MESSAGE = 'The currency code must be 3 to 10 letters';
const MAX_QUANTITY = 999_999_999;
const MAX_PRICE = 9_999_999_999_999;
const MAX_LEAD_TIME_DAYS = 9999;

export class CreatePurchaseOrderLineDto {
  /** The line of the order this one edits (a confirmed order is edited line by line, so its documents keep pointing at the lines) */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid order line ID' })
  id?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  sequence?: number;

  @IsOptional()
  @IsUUID()
  productId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10_000, { message: 'The line description is too long (10,000 characters at most)' })
  description?: string | null;

  @IsNotEmpty({ message: 'Quantity is required' })
  @IsNumber({}, { message: 'Quantity must be a number' })
  @Min(0.0001, { message: 'Quantity must be at least 0.0001' })
  @Max(MAX_QUANTITY, { message: 'Quantity is too large' })
  @Type(() => Number)
  quantity: number;

  @IsNotEmpty({ message: 'Select a unit of measure' })
  @IsUUID('all', { message: 'Invalid unit of measure ID' })
  uomId: string;

  @IsNotEmpty({ message: 'Unit price is required' })
  @IsNumber({}, { message: 'Unit price must be a number' })
  @Min(0, { message: 'Unit price cannot be negative' })
  @Max(MAX_PRICE, { message: 'Unit price is too large' })
  @Type(() => Number)
  unitPrice: number;

  @IsOptional()
  @IsNumber({}, { message: 'Discount must be a percentage' })
  @Min(0, { message: 'Discount must be at least 0%' })
  @Max(100, { message: 'Discount cannot exceed 100%' })
  @Type(() => Number)
  discountPercent?: number = 0;

  @IsOptional()
  @IsInt({ message: 'Lead time must be a whole number of days' })
  @Min(0, { message: 'Lead time must be at least 0 days' })
  @Max(MAX_LEAD_TIME_DAYS, { message: 'Lead time is too long' })
  @Type(() => Number)
  leadTimeDays?: number = 1;

  /** PPN code of the line; null or absent = no tax */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid tax code' })
  taxCodeId?: string | null;

  /** PPh Withholding code of the line; null or absent = no withholding */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid withholding tax code' })
  withholdingTaxCodeId?: string | null;

  /** Analytic distribution { analyticAccountId: percent } */
  @IsOptional()
  @IsObject({ message: 'Invalid analytic distribution' })
  analyticDistribution?: Record<string, number> | null;
}

export class CreatePurchaseOrderDto {
  @IsNotEmpty({ message: 'Select a vendor' })
  @IsUUID('all', { message: 'Invalid vendor ID' })
  vendorId: string;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'The vendor reference is too long (100 characters at most)' })
  vendorReference?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Priority must be 0 or 1' })
  @Min(0)
  @Max(1)
  priority?: number;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid order date' })
  orderDate?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid expected arrival date' })
  expectedArrivalDate?: string | null;

  @IsOptional()
  @IsBoolean()
  receiptReminderEmail?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(90)
  reminderDateBeforeReceipt?: number;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid warehouse ID' })
  warehouseId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid dropship customer' })
  dropshipContactId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid payment term ID' })
  paymentTermId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid fiscal position ID' })
  fiscalPositionId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid buyer ID' })
  buyerId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120, { message: 'Source document is too long (120 characters at most)' })
  origin?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20, { message: 'Incoterm code is too long' })
  incotermCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120, { message: 'Incoterm location is too long' })
  incotermLocation?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid purchase agreement ID' })
  agreementId?: string | null;

  @IsOptional()
  @IsString()
  @Matches(CURRENCY_PATTERN, { message: CURRENCY_MESSAGE })
  currencyCode?: string = 'IDR';

  @IsOptional()
  @IsString()
  @MaxLength(20_000, { message: 'The notes are too long (20,000 characters at most)' })
  notes?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20_000, { message: 'The terms and conditions are too long (20,000 characters at most)' })
  termsAndConditions?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  alternativeGroupId?: string;

  @IsArray({ message: 'Order lines must be an array' })
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseOrderLineDto)
  @ArrayMaxSize(500)
  lines: CreatePurchaseOrderLineDto[];
}

export class UpdatePurchaseOrderDto {
  /** The version the editor loaded; when given, an edit made on an older copy is refused (409) */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Version must be a whole number' })
  @Min(1)
  version?: number;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid vendor ID' })
  vendorId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'The vendor reference is too long (100 characters at most)' })
  vendorReference?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Priority must be 0 or 1' })
  @Min(0)
  @Max(1)
  priority?: number;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid order date' })
  orderDate?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid expected arrival date' })
  expectedArrivalDate?: string | null;

  @IsOptional()
  @IsBoolean()
  receiptReminderEmail?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(90)
  reminderDateBeforeReceipt?: number;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid warehouse ID' })
  warehouseId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid dropship customer' })
  dropshipContactId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid payment term ID' })
  paymentTermId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid fiscal position ID' })
  fiscalPositionId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid buyer ID' })
  buyerId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120, { message: 'Source document is too long (120 characters at most)' })
  origin?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20, { message: 'Incoterm code is too long' })
  incotermCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120, { message: 'Incoterm location is too long' })
  incotermLocation?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid purchase agreement ID' })
  agreementId?: string | null;

  @IsOptional()
  @IsString()
  @Matches(CURRENCY_PATTERN, { message: CURRENCY_MESSAGE })
  currencyCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20_000, { message: 'The notes are too long (20,000 characters at most)' })
  notes?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20_000, { message: 'The terms and conditions are too long (20,000 characters at most)' })
  termsAndConditions?: string | null;

  @IsOptional()
  @IsArray({ message: 'Order lines must be an array' })
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseOrderLineDto)
  @ArrayMaxSize(500)
  lines?: CreatePurchaseOrderLineDto[];
}

export class ConfirmPurchaseOrderDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Version must be a whole number' })
  @Min(1)
  version?: number;

  @IsOptional()
  @IsBoolean()
  cancelAlternatives?: boolean;
}

export class CancelPurchaseOrderDto {
  @IsNotEmpty({ message: 'A cancellation reason is required' })
  @IsString()
  @MaxLength(255, { message: 'The cancellation reason is too long (255 characters at most)' })
  reason: string;
}

/** Every field is optional: the recipient defaults to the vendor email, the subject and the body to the standard wording for an RFQ or an order */
export class SendPurchaseOrderEmailDto {
  @IsOptional()
  @IsEmail({}, { message: 'Recipient email is not a valid email address' })
  @MaxLength(255, { message: 'Recipient email is too long' })
  recipientEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'Recipient name is too long' })
  recipientName?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Subject cannot be empty' })
  @MaxLength(255, { message: 'Subject is too long' })
  @Matches(/^[^\r\n]*$/, { message: 'Subject must be a single line' })
  subject?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Email body cannot be empty' })
  @MaxLength(10_000, { message: 'Email body is too long' })
  bodyText?: string;

  @IsOptional()
  @IsBoolean()
  attachPdf?: boolean;
}

export class CreateAlternativeRfqDto {
  @IsNotEmpty({ message: 'The source RFQ ID is required' })
  @IsUUID('all', { message: 'Invalid source RFQ ID' })
  sourceRfqId: string;

  @IsNotEmpty({ message: 'Select the alternative vendor' })
  @IsUUID('all', { message: 'Invalid alternative vendor ID' })
  targetVendorId: string;

  @IsOptional()
  @IsString()
  @MaxLength(20_000, { message: 'The notes are too long (20,000 characters at most)' })
  notes?: string;
}

export class CreateVendorProductPriceDto {
  @IsNotEmpty({ message: 'Select a vendor' })
  @IsUUID('all', { message: 'Invalid vendor ID' })
  vendorId: string;

  @IsNotEmpty({ message: 'Select a product' })
  @IsUUID('all', { message: 'Invalid product ID' })
  productId: string;

  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'Vendor product name is too long (255 characters at most)' })
  vendorProductName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Vendor product code is too long (100 characters at most)' })
  vendorProductCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120, { message: 'Agreement reference is too long (120 characters at most)' })
  agreementReference?: string | null;

  @IsOptional()
  @IsInt({ message: 'Priority sequence must be a whole number' })
  @Min(0, { message: 'Sequence cannot be negative' })
  @Max(9999)
  @Type(() => Number)
  sequence?: number = 10;

  @IsOptional()
  @IsNumber({}, { message: 'Minimum quantity must be a number' })
  @Min(0.0001, { message: 'Quantity must be at least 0.0001' })
  @Max(MAX_QUANTITY, { message: 'Quantity is too large' })
  @Type(() => Number)
  minQuantity?: number = 1.0;

  @IsNotEmpty({ message: 'Select a unit of measure' })
  @IsUUID('all', { message: 'Invalid unit of measure ID' })
  uomId: string;

  @IsOptional()
  @IsString()
  @Matches(CURRENCY_PATTERN, { message: CURRENCY_MESSAGE })
  currencyCode?: string = 'IDR';

  @IsNotEmpty({ message: 'The vendor price is required' })
  @IsNumber({}, { message: 'The vendor price must be a number' })
  @Min(0, { message: 'The vendor price cannot be negative' })
  @Max(MAX_PRICE, { message: 'The vendor price is too large' })
  @Type(() => Number)
  unitPrice: number;

  @IsOptional()
  @IsNumber({}, { message: 'Discount percentage must be a number' })
  @Min(0, { message: 'Discount cannot be negative' })
  @Max(100, { message: 'Discount cannot exceed 100%' })
  @Type(() => Number)
  discountPercent?: number = 0;

  @IsOptional()
  @IsInt({ message: 'Lead time must be a whole number of days' })
  @Min(0, { message: 'Lead time must be at least 0 days' })
  @Max(MAX_LEAD_TIME_DAYS, { message: 'Lead time is too long' })
  @Type(() => Number)
  leadTimeDays?: number = 1;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid valid-from date' })
  validFrom?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid valid-to date' })
  validTo?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean = true;
}

export class UpdateVendorProductPriceDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID('all', { message: 'Invalid vendor ID' })
  vendorId?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsUUID('all', { message: 'Invalid product ID' })
  productId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'Vendor product name is too long (255 characters at most)' })
  vendorProductName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Vendor product code is too long (100 characters at most)' })
  vendorProductCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120, { message: 'Agreement reference is too long (120 characters at most)' })
  agreementReference?: string | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt({ message: 'Priority sequence must be a whole number' })
  @Min(0, { message: 'Sequence cannot be negative' })
  @Max(9999)
  @Type(() => Number)
  sequence?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsNumber({}, { message: 'Minimum quantity must be a number' })
  @Min(0.0001, { message: 'Quantity must be at least 0.0001' })
  @Max(MAX_QUANTITY, { message: 'Quantity is too large' })
  @Type(() => Number)
  minQuantity?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsUUID('all', { message: 'Invalid unit of measure ID' })
  uomId?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Matches(CURRENCY_PATTERN, { message: CURRENCY_MESSAGE })
  currencyCode?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsNumber({}, { message: 'The vendor price must be a number' })
  @Min(0, { message: 'The vendor price cannot be negative' })
  @Max(MAX_PRICE, { message: 'The vendor price is too large' })
  @Type(() => Number)
  unitPrice?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsNumber({}, { message: 'Discount percentage must be a number' })
  @Min(0, { message: 'Discount cannot be negative' })
  @Max(100, { message: 'Discount cannot exceed 100%' })
  @Type(() => Number)
  discountPercent?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt({ message: 'Lead time must be a whole number of days' })
  @Min(0, { message: 'Lead time must be at least 0 days' })
  @Max(MAX_LEAD_TIME_DAYS, { message: 'Lead time is too long' })
  @Type(() => Number)
  leadTimeDays?: number;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid valid-from date' })
  validFrom?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid valid-to date' })
  validTo?: string | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;
}

export class PurchaseSettingsDto {
  @IsBoolean()
  doubleValidation: boolean;

  @Type(() => Number)
  @IsNumber({}, { message: 'The approval amount must be a number' })
  @Min(0, { message: 'The approval amount cannot be negative' })
  @Max(MAX_PRICE, { message: 'The approval amount is too large' })
  doubleValidationAmount: number;

  @IsOptional()
  @IsBoolean()
  lockConfirmedOrders?: boolean;

  @IsOptional()
  @IsBoolean()
  orderWarnings?: boolean;

  @IsOptional()
  @IsBoolean()
  purchaseAgreementsEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  compareAlternativesEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  receiptReminderEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(90)
  @Type(() => Number)
  receiptReminderDaysBefore?: number;

  @IsOptional()
  @IsBoolean()
  threeWayMatching?: boolean;

  @IsOptional()
  @IsIn(['ORDERED', 'RECEIVED'], { message: 'Billing policy must be ORDERED or RECEIVED' })
  defaultBillingPolicy?: 'ORDERED' | 'RECEIVED';

  @IsOptional()
  @IsBoolean()
  variantGridEntry?: boolean;
}

export class PurchaseBulkActionDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Select at least one order' })
  @ArrayMaxSize(100, { message: 'You can act on at most 100 orders at a time' })
  @IsUUID('all', { each: true, message: 'Invalid order ID' })
  ids: string[];

  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'The reason is too long (255 characters at most)' })
  reason?: string;
}

export const PURCHASE_PIVOT_DIMENSIONS = [
  'confirmationDay',
  'confirmationMonth',
  'confirmationQuarter',
  'confirmationYear',
  'orderDay',
  'orderMonth',
  'orderQuarter',
  'orderYear',
  'vendor',
  'vendorCountry',
  'buyer',
  'product',
  'productCategory',
  'status',
  'company',
  'order',
] as const;

export const PURCHASE_REPORT_SCOPES = ['ORDERS', 'RFQ', 'TO_APPROVE', 'CANCELLED', 'ALL'] as const;
export const PURCHASE_REPORT_DATE_FIELDS = ['confirmationDate', 'orderDate'] as const;

export class PurchaseReportFilterQueryDto {
  @IsOptional()
  @IsIn(PURCHASE_REPORT_SCOPES, { message: `scope must be one of: ${PURCHASE_REPORT_SCOPES.join(', ')}` })
  scope?: (typeof PURCHASE_REPORT_SCOPES)[number];

  @IsOptional()
  @IsIn(PURCHASE_REPORT_DATE_FIELDS, { message: `dateField must be one of: ${PURCHASE_REPORT_DATE_FIELDS.join(', ')}` })
  dateField?: (typeof PURCHASE_REPORT_DATE_FIELDS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(32)
  dateFrom?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  dateTo?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid vendor ID' })
  vendorId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid buyer ID' })
  buyerId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid product ID' })
  productId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid category ID' })
  categoryId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class PurchasePivotQueryDto extends PurchaseReportFilterQueryDto {
  @IsOptional()
  @IsIn(PURCHASE_PIVOT_DIMENSIONS, { message: `rowBy must be one of: ${PURCHASE_PIVOT_DIMENSIONS.join(', ')}` })
  rowBy?: (typeof PURCHASE_PIVOT_DIMENSIONS)[number];

  @IsOptional()
  @IsIn(PURCHASE_PIVOT_DIMENSIONS, { message: `colBy must be one of: ${PURCHASE_PIVOT_DIMENSIONS.join(', ')}` })
  colBy?: (typeof PURCHASE_PIVOT_DIMENSIONS)[number];
}

export class PurchaseReportLinesQueryDto extends PurchaseReportFilterQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}
