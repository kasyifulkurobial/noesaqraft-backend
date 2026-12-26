import {
  IsObject,
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { FinancialJournalType } from '@prisma/client';
import { INCOTERMS, type AutoPostMode, type DocumentGraphGroup, type PaymentGraphGroup, type PaymentState } from '@nusa-erp/core-manifest';
import { PAYMENT_JOURNAL_TYPES } from '../../../common/journal-settings';
import { ToNumber } from '../../../common/to-number';

const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const QTY = { maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false };
const MAX_AMOUNT = 9999999999999;
const DOCUMENT_TYPES = ['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE', 'VENDOR_BILL', 'VENDOR_CREDIT_NOTE'] as const;
const toInt = ({ value }: { value: unknown }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));

export class InvoiceLineDto {
  @IsOptional()
  @IsUUID('all', { message: 'Invalid product ID' })
  productId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ToNumber()
  @IsNumber(QTY, { message: 'Quantity must be a number (max. 4 decimals)' })
  @Min(0.0001, { message: 'Quantity must be at least 0.0001' })
  @Max(99999999999)
  quantity: number;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid unit of measure ID' })
  uomId?: string | null;

  @ToNumber()
  @IsNumber(MONEY, { message: 'Unit price must be a number (max. 2 decimals)' })
  @Min(0, { message: 'Unit price cannot be negative' })
  @Max(MAX_AMOUNT)
  unitPrice: number;

  @IsOptional()
  @ToNumber()
  @IsNumber(MONEY, { message: 'Discount must be a number' })
  @Min(0, { message: 'Discount must be at least 0%' })
  @Max(100, { message: 'Discount can be at most 100%' })
  discountPercent?: number;

  /** PPN code of the line; null or absent = no tax */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid tax code' })
  taxCodeId?: string | null;

  /** PPh Withholding code of the line; null or absent = no withholding */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid withholding tax code' })
  withholdingTaxCodeId?: string | null;

  /** Only on the down payment deduction line of a credit note: give the deduction back (default: only when the credit note is full) */
  @IsOptional()
  @IsBoolean({ message: 'reverseDownPayment must be true or false' })
  reverseDownPayment?: boolean;

  /** Analytic distribution { analyticAccountId: percent }; null clears it */
  @IsOptional()
  @IsObject({ message: 'Invalid analytic distribution' })
  analyticDistribution?: Record<string, number> | null;

  /** The period the expense or the revenue is spread over (both or neither) */
  @IsOptional()
  @IsDateString({}, { message: 'Invalid deferral start date' })
  deferredStartDate?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid deferral end date' })
  deferredEndDate?: string | null;

  /** Vendor expense lines: the share that is a business expense */
  @IsOptional()
  @ToNumber()
  @IsNumber(MONEY, { message: 'Professional % must be a number (max. 2 decimals)' })
  @Min(0, { message: 'Professional % must be between 0 and 100' })
  @Max(100, { message: 'Professional % must be between 0 and 100' })
  deductiblePercent?: number;
}

/** What a side does not have is ignored there: see InvoicesService.otherInfo */
export class DocumentOtherInfoDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  deliveryAddress?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid delivery date format' })
  deliveryDate?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid accounting date format' })
  accountingDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  paymentReference?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid bank account' })
  partnerBankAccountId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  preferredMethod?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid fiscal position' })
  fiscalPositionId?: string | null;

  @IsOptional()
  @IsIn(INCOTERMS.map((i) => i.code), { message: 'Invalid incoterm' })
  incoterm?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  incotermLocation?: string | null;

  @IsOptional()
  @IsIn(['no', 'at_date', 'monthly', 'quarterly', 'yearly'], { message: 'Invalid auto-post choice' })
  autoPost?: AutoPostMode;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid auto-post end date format' })
  autoPostUntil?: string | null;

  /** A bill that is a purchase receipt */
  @IsOptional()
  @IsBoolean({ message: 'isReceipt must be true or false' })
  isReceipt?: boolean;

  /** Ticked on a draft by someone who may review; ignored from anybody else */
  @IsOptional()
  @IsBoolean({ message: 'reviewed must be true or false' })
  reviewed?: boolean;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid journal' })
  journalId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid salesperson' })
  salespersonId?: string | null;
}

export class CreateInvoiceDto extends DocumentOtherInfoDto {
  @IsIn(DOCUMENT_TYPES, { message: 'Invalid document type' })
  documentType: (typeof DOCUMENT_TYPES)[number];

  @IsUUID('all', { message: 'A partner is required' })
  partnerId: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid payment term ID' })
  paymentTermId?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid invoice date format' })
  invoiceDate?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid due date format' })
  dueDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  vendorReference?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid cash rounding ID' })
  cashRoundingId?: string | null;

  @IsArray()
  @ArrayMinSize(1, { message: 'A document needs at least 1 line' })
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  @ArrayMaxSize(500)
  lines: InvoiceLineDto[];
}

export class UpdateInvoiceDto extends DocumentOtherInfoDto {
  @ToNumber()
  @IsInt({ message: 'The document version is required' })
  version: number;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid partner ID' })
  partnerId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid payment term ID' })
  paymentTermId?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid invoice date format' })
  invoiceDate?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid due date format' })
  dueDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  vendorReference?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid cash rounding ID' })
  cashRoundingId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'A document needs at least 1 line' })
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  @ArrayMaxSize(500)
  lines?: InvoiceLineDto[];
}

export class VersionDto {
  @ToNumber()
  @IsInt({ message: 'The document version is required' })
  version: number;
}

const toIntOrUndef = ({ value }: { value: unknown }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));

/** `asOf` of the aged balances / partner balances reports */
export class QueryAgedBalancesDto {
  @IsOptional()
  @IsIn(['CUSTOMER', 'VENDOR'], { message: 'side must be CUSTOMER or VENDOR' })
  side?: 'CUSTOMER' | 'VENDOR';

  @IsOptional()
  @IsDateString({ strict: true }, { message: 'asOf must be a valid ISO date (YYYY-MM-DD)' })
  asOf?: string;

  @IsOptional()
  @IsIn(['DUE_DATE', 'INVOICE_DATE'])
  basedOn?: 'DUE_DATE' | 'INVOICE_DATE';

  @IsOptional()
  @Transform(toIntOrUndef)
  @IsIn([15, 30, 60, 90])
  interval?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  partnerIds?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

const toBool = ({ value }: { value: unknown }) =>
  value === undefined || value === '' ? undefined : value === true || value === 'true' ? true : value === false || value === 'false' ? false : value;

export class QueryAgedBalancesExportDto extends QueryAgedBalancesDto {
  @IsOptional()
  @IsIn(['pdf', 'xlsx'])
  format?: 'pdf' | 'xlsx';

  @IsOptional()
  @IsIn(['decimals', 'units', 'thousands', 'millions'])
  rounding?: 'decimals' | 'units' | 'thousands' | 'millions';

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  unfoldAll?: boolean;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  showAccount?: boolean;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  hideZero?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  unfolded?: string;
}

export class QueryPartnerLedgerDto {
  @IsOptional()
  @IsIn(['CUSTOMER', 'VENDOR', 'ALL'], { message: 'side must be CUSTOMER, VENDOR or ALL' })
  side?: 'CUSTOMER' | 'VENDOR' | 'ALL';

  @IsOptional()
  @IsUUID('all', { message: 'partnerId must be a valid ID' })
  partnerId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  partnerIds?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  journalIds?: string;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  unreconciled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsDateString({ strict: true }, { message: 'dateFrom must be a valid ISO date (YYYY-MM-DD)' })
  dateFrom?: string;

  @IsOptional()
  @IsDateString({ strict: true }, { message: 'dateTo must be a valid ISO date (YYYY-MM-DD)' })
  dateTo?: string;
}

export class QueryPartnerLedgerExportDto extends QueryPartnerLedgerDto {
  @IsOptional()
  @IsIn(['pdf', 'xlsx'])
  format?: 'pdf' | 'xlsx';

  @IsOptional()
  @IsIn(['decimals', 'units', 'thousands', 'millions'])
  rounding?: 'decimals' | 'units' | 'thousands' | 'millions';

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  unfoldAll?: boolean;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  hideZero?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  unfolded?: string;
}

export class ReviewDto {
  @IsBoolean({ message: 'reviewed must be true or false' })
  reviewed: boolean;
}

export class PaymentBlockDto {
  @IsBoolean({ message: 'blocked must be true or false' })
  blocked: boolean;
}

/** Version check that clients may omit (the action is guarded by the document status anyway) */
export class OptionalVersionDto {
  @IsOptional()
  @ToNumber()
  @IsInt({ message: 'The document version must be a whole number' })
  version?: number;
}

export class CancelDto extends VersionDto {
  @IsString()
  @MinLength(3, { message: 'The cancellation reason needs at least 3 characters' })
  @MaxLength(500)
  reason: string;
}

export class CreateCreditNoteDto {
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'The reason is too long' })
  reason?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid credit note date' })
  date?: string;

  @IsOptional()
  @IsBoolean({ message: 'reinvoice must be true or false' })
  reinvoice?: boolean;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid journal' })
  journalId?: string;
}

export class SendInvoiceDto {
  @IsEmail({}, { message: 'Recipient email is not a valid email address' })
  @MaxLength(255)
  recipientEmail: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  @Matches(/^[^\r\n]*$/, { message: 'Recipient name must be a single line' })
  recipientName?: string;

  @IsString()
  @MinLength(1, { message: 'Subject is required' })
  @MaxLength(255)
  @Matches(/^[^\r\n]*$/, { message: 'Subject must be a single line' })
  subject: string;

  @IsString()
  @MinLength(1, { message: 'Email body is required' })
  @MaxLength(5000)
  bodyText: string;

  @IsOptional()
  @IsBoolean()
  attachPdf?: boolean;
}

export class CreateFromSalesOrderDto {
  @IsIn(['REGULAR', 'DOWN_PAYMENT_PERCENT', 'DOWN_PAYMENT_FIXED'], { message: 'Invalid invoice kind' })
  kind: 'REGULAR' | 'DOWN_PAYMENT_PERCENT' | 'DOWN_PAYMENT_FIXED';

  @IsOptional()
  @IsIn(['ORDERED', 'DELIVERED'], { message: 'Invalid invoicing basis' })
  basis?: 'ORDERED' | 'DELIVERED';

  @IsOptional()
  @ToNumber()
  @IsNumber(MONEY, { message: 'Percentage must be a number (max. 2 decimals)' })
  @Min(0.01, { message: 'The down payment percentage must be greater than 0' })
  @Max(100, { message: 'The down payment percentage can be at most 100%' })
  percent?: number;

  @IsOptional()
  @ToNumber()
  @IsNumber(MONEY, { message: 'Amount must be a number (max. 2 decimals)' })
  @Min(0.01, { message: 'The down payment amount must be greater than 0' })
  @Max(MAX_AMOUNT)
  amount?: number;

  @IsString()
  // `sub-` is reserved: the server derives the key of a subscription period as sub-<order>-<period>
  @Matches(/^(?!sub-)[A-Za-z0-9-]{8,100}$/, { message: 'Invalid request key' })
  requestKey: string;
}

export class CreateFromPurchaseOrderDto {
  @IsOptional()
  @IsIn(['ORDERED', 'RECEIVED'], { message: 'Invalid invoicing basis' })
  basis?: 'ORDERED' | 'RECEIVED';

  @IsString()
  // `sub-` is reserved: the server derives the key of a subscription period as sub-<order>-<period>
  @Matches(/^(?!sub-)[A-Za-z0-9-]{8,100}$/, { message: 'Invalid request key' })
  requestKey: string;
}

export class PaymentAllocationDto {
  @IsUUID('all', { message: 'Invalid document ID' })
  invoiceId: string;

  @ToNumber()
  @IsNumber(MONEY, { message: 'The allocation amount must be a number (max. 2 decimals)' })
  @Min(0.01, { message: 'The allocation amount must be greater than 0' })
  @Max(MAX_AMOUNT)
  amount: number;
}

export class RegisterPaymentDto {
  @IsString()
  @Matches(/^[A-Za-z0-9-]{8,100}$/, { message: 'Invalid idempotency key' })
  idempotencyKey: string;

  @IsUUID('all', { message: 'A payment journal is required' })
  journalId: string;

  @IsIn(['CASH', 'BANK_TRANSFER', 'OTHER'], { message: 'Invalid payment method' })
  method: 'CASH' | 'BANK_TRANSFER' | 'OTHER';

  @IsOptional()
  @IsString()
  @MaxLength(60)
  methodLine?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid payment date format' })
  paymentDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  reference?: string | null;

  /**
   * The total received or paid (Odoo Register Payment: Amount). Without it the payment is the sum of its allocations. More than
   * the allocations leaves the rest open as a credit of the partner ("Keep open"), to apply to a document later.
   */
  @IsOptional()
  @ToNumber()
  @IsNumber(MONEY, { message: 'The amount must be a number (max. 2 decimals)' })
  @Min(0.01, { message: 'The amount must be greater than 0' })
  @Max(MAX_AMOUNT)
  amount?: number;

  /** Needed only when there is no document to allocate to (an advance payment): who pays or is paid, and on which side */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid partner' })
  partnerId?: string;

  @IsOptional()
  @IsIn(['CUSTOMER', 'VENDOR'], { message: 'Invalid partner type' })
  partnerType?: 'CUSTOMER' | 'VENDOR';

  /**
   * What to do with the difference between the amount and the allocations (Odoo "Payment Difference Handling"): OPEN keeps an
   * overpayment as a credit of the partner (the default); WRITE_OFF posts the difference, in either direction, to the account
   * given, so that the documents are paid in full ("Mark as fully paid").
   */
  @IsOptional()
  @IsIn(['OPEN', 'WRITE_OFF', 'EARLY_DISCOUNT'], { message: 'Invalid payment difference handling' })
  differenceHandling?: 'OPEN' | 'WRITE_OFF' | 'EARLY_DISCOUNT';

  @IsOptional()
  @IsUUID('all', { message: 'Invalid difference account' })
  writeoffAccountId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  writeoffLabel?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PaymentAllocationDto)
  @ArrayMaxSize(200)
  allocations?: PaymentAllocationDto[];

  /** Outgoing bank payments: the partner's account the money goes to */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid bank account' })
  partnerBankAccountId?: string;

  /** Keep it as a draft; nothing is booked until it is confirmed */
  @IsOptional()
  @IsBoolean({ message: 'draft must be true or false' })
  draft?: boolean;
}

export class UpdateDraftPaymentDto extends RegisterPaymentDto {
  @ToNumber()
  @IsInt({ message: 'The payment version is required' })
  version: number;
}

export class MarkSentDto {
  @IsBoolean({ message: 'sent must be true or false' })
  sent: boolean;
}

export class CancelPaymentDto extends CancelDto {
  /** The bank refused the payment */
  @IsOptional()
  @IsBoolean({ message: 'rejected must be true or false' })
  rejected?: boolean;
}

export class BulkPaymentDto {
  // Shorter than a payment key: the server adds the vendor or document to it
  @IsString()
  @Matches(/^[A-Za-z0-9-]{8,50}$/, { message: 'Invalid idempotency key' })
  idempotencyKey: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Select at least one document to pay' })
  @ArrayMaxSize(200, { message: 'At most 200 documents can be paid at once' })
  @ArrayUnique()
  @IsUUID('all', { each: true, message: 'Invalid document ID' })
  invoiceIds: string[];

  @IsUUID('all', { message: 'A payment journal is required' })
  journalId: string;

  @IsIn(['CASH', 'BANK_TRANSFER', 'OTHER'], { message: 'Invalid payment method' })
  method: 'CASH' | 'BANK_TRANSFER' | 'OTHER';

  @IsOptional()
  @IsString()
  @MaxLength(60)
  methodLine?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid payment date format' })
  paymentDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  reference?: string | null;

  @IsOptional()
  @IsBoolean()
  groupByPartner?: boolean;

  @IsOptional()
  @IsBoolean()
  createBatch?: boolean;
}

export class UpdateBatchPaymentDto {
  @ToNumber()
  @IsInt({ message: 'The batch version is required' })
  version: number;

  @IsOptional()
  @IsUUID('all', { message: 'A bank journal is required' })
  journalId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  methodLine?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid batch date format' })
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500, { message: 'A batch holds at most 500 payments' })
  @ArrayUnique()
  @IsUUID('all', { each: true, message: 'Invalid payment ID' })
  paymentIds?: string[];
}

export class CreateBatchPaymentDto {
  @IsIn(['INBOUND', 'OUTBOUND'], { message: 'Invalid batch type' })
  direction: 'INBOUND' | 'OUTBOUND';

  @IsUUID('all', { message: 'A bank journal is required' })
  journalId: string;

  @IsString()
  @MinLength(1, { message: 'A payment method is required' })
  @MaxLength(60)
  methodLine: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid batch date format' })
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @IsArray()
  @ArrayMaxSize(500, { message: 'A batch holds at most 500 payments' })
  @ArrayUnique()
  @IsUUID('all', { each: true, message: 'Invalid payment ID' })
  paymentIds: string[];
}

/** Give back the open credit of a payment: an outgoing payment to the customer, or an incoming one from the vendor */
export class RefundPaymentDto {
  @IsString()
  @Matches(/^[A-Za-z0-9-]{8,100}$/, { message: 'Invalid idempotency key' })
  idempotencyKey: string;

  @IsUUID('all', { message: 'A payment journal is required' })
  journalId: string;

  @IsIn(['CASH', 'BANK_TRANSFER', 'OTHER'], { message: 'Invalid payment method' })
  method: 'CASH' | 'BANK_TRANSFER' | 'OTHER';

  @IsOptional()
  @IsString()
  @MaxLength(60)
  methodLine?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid payment date format' })
  paymentDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  reference?: string | null;

  /** Defaults to the whole open credit */
  @IsOptional()
  @ToNumber()
  @IsNumber(MONEY, { message: 'The amount must be a number (max. 2 decimals)' })
  @Min(0.01, { message: 'The amount must be greater than 0' })
  @Max(MAX_AMOUNT)
  amount?: number;
}

export class ApplyCreditDto {
  /** The payment or the credit note whose open balance is applied to the document */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid payment' })
  paymentId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid credit note' })
  creditNoteId?: string;

  /** Defaults to the smaller of what is due on the document and what the credit still holds */
  @IsOptional()
  @ToNumber()
  @IsNumber(MONEY, { message: 'The amount must be a number (max. 2 decimals)' })
  @Min(0.01, { message: 'The amount must be greater than 0' })
  @Max(MAX_AMOUNT)
  amount?: number;
}

export class CreatePaymentJournalDto {
  @Matches(/^[A-Za-z0-9]{2,10}$/, { message: 'Journal code: 2–10 letters or digits' })
  code: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsEnum(FinancialJournalType, { message: 'Invalid journal type' })
  type: FinancialJournalType;

  /** Bank, cash and credit card journals get their own account; the others have none */
  @ValidateIf((o) => PAYMENT_JOURNAL_TYPES.includes(o.type))
  @Matches(/^[0-9]{3,10}$/, { message: 'Account code: 3–10 digits' })
  accountCode?: string;
}

export class UpdateAccountDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;
}

export class QueryInvoicesDto {
  @IsOptional()
  @IsIn(DOCUMENT_TYPES)
  documentType?: (typeof DOCUMENT_TYPES)[number];

  @IsOptional()
  @IsIn(['customer', 'vendor', 'credit', 'customer-credit', 'vendor-credit'])
  group?: 'customer' | 'vendor' | 'credit' | 'customer-credit' | 'vendor-credit';

  /** Posted and not fully paid; OVERDUE / WEEK / LATER by due date (today to six days ahead is WEEK, no due date is LATER) */
  @IsOptional()
  @IsIn(['OPEN', 'OVERDUE', 'WEEK', 'LATER'])
  due?: 'OPEN' | 'OVERDUE' | 'WEEK' | 'LATER';

  @IsOptional()
  @IsIn(['true', 'false'])
  reviewed?: 'true' | 'false';

  /** Vendor bills: receipts only, or bills only */
  @IsOptional()
  @IsIn(['true', 'false'])
  receipt?: 'true' | 'false';

  @IsOptional()
  @IsIn(['true', 'false'])
  blocked?: 'true' | 'false';

  /** Invoice date, both days included */
  @IsOptional()
  @IsDateString({ strict: true }, { message: 'Invalid start date' })
  dateFrom?: string;

  @IsOptional()
  @IsDateString({ strict: true }, { message: 'Invalid end date' })
  dateTo?: string;

  @IsOptional()
  @IsIn(['DRAFT', 'POSTED', 'CANCELLED'])
  status?: 'DRAFT' | 'POSTED' | 'CANCELLED';

  @IsOptional()
  @IsIn(['NOT_PAID', 'PARTIAL', 'PAID'])
  paymentState?: 'NOT_PAID' | 'PARTIAL' | 'PAID';

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  downPayment?: boolean;

  @IsOptional()
  @IsUUID('all')
  partnerId?: string;

  @IsOptional()
  @IsUUID('all')
  salesOrderId?: string;

  @IsOptional()
  @IsUUID('all')
  purchaseOrderId?: string;

  /** Credit notes issued against this document. */
  @IsOptional()
  @IsUUID('all')
  originInvoiceId?: string;

  @IsOptional()
  @IsUUID('all')
  journalId?: string;

  @IsOptional()
  @IsUUID('all')
  salespersonId?: string;

  /** 'true': only documents with a planned activity */
  @IsOptional()
  @IsIn(['true', 'false'])
  activity?: 'true' | 'false';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class QueryPaymentsDto {
  @IsOptional()
  @IsIn(['INBOUND', 'OUTBOUND'])
  direction?: 'INBOUND' | 'OUTBOUND';

  @IsOptional()
  @IsIn(['DRAFT', 'POSTED', 'CANCELLED'])
  status?: 'DRAFT' | 'POSTED' | 'CANCELLED';

  @IsOptional()
  @IsIn(['DRAFT', 'IN_PROCESS', 'PAID', 'CANCELLED', 'REJECTED'])
  state?: PaymentState;

  @IsOptional()
  @IsIn(['CUSTOMER', 'VENDOR'])
  partnerType?: 'CUSTOMER' | 'VENDOR';

  @IsOptional()
  @IsUUID('all')
  journalId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  methodLine?: string;

  @IsOptional()
  @IsUUID('all')
  batchId?: string;

  /** 'true': confirmed bank payments that are not sent yet and in no batch */
  @IsOptional()
  @IsIn(['true', 'false'])
  batchable?: 'true' | 'false';

  @IsOptional()
  @IsUUID('all')
  partnerId?: string;

  @IsOptional()
  @IsUUID('all')
  invoiceId?: string;

  /** 'true': only posted payments that still hold an amount that is not applied to a document */
  @IsOptional()
  @IsIn(['true', 'false'])
  unallocated?: 'true' | 'false';

  /** 'true': only payments with a planned activity */
  @IsOptional()
  @IsIn(['true', 'false'])
  activity?: 'true' | 'false';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class QueryInvoiceGraphDto extends QueryInvoicesDto {
  @IsIn(['month', 'partner', 'salesperson', 'status'], { message: 'Invalid grouping' })
  groupBy: DocumentGraphGroup;
}

export class QueryPaymentGraphDto extends QueryPaymentsDto {
  @IsIn(['month', 'partner', 'journal', 'method', 'status'], { message: 'Invalid grouping' })
  groupBy: PaymentGraphGroup;
}

export class QueryBatchPaymentsDto {
  @IsOptional()
  @IsIn(['INBOUND', 'OUTBOUND'])
  direction?: 'INBOUND' | 'OUTBOUND';

  /** OPEN: not reconciled yet */
  @IsOptional()
  @IsIn(['OPEN', 'NEW', 'SENT', 'RECONCILED'])
  state?: 'OPEN' | 'NEW' | 'SENT' | 'RECONCILED';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class QueryPartnersDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** DUE: something is open; OVERDUE: part of it is late */
  @IsOptional()
  @IsIn(['DUE', 'OVERDUE'])
  balance?: 'DUE' | 'OVERDUE';

  @IsOptional()
  @IsIn(['true', 'false'])
  archived?: 'true' | 'false';

  @IsOptional()
  @IsIn(['name', 'amountDue', 'overdueAmount'])
  sortBy?: 'name' | 'amountDue' | 'overdueAmount';

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class QueryEfakturDto {
  @IsOptional()
  @IsDateString({ strict: true }, { message: 'Invalid start date' })
  from?: string;

  @IsOptional()
  @IsDateString({ strict: true }, { message: 'Invalid end date' })
  to?: string;
}

export class ExportEfakturDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Select at least one invoice to export' })
  @ArrayMaxSize(1000, { message: 'One import file holds at most 1000 invoices' })
  @IsUUID('4', { each: true })
  invoiceIds: string[];
}

export class UpdateEfakturDto {
  @IsOptional()
  @IsIn(['01', '02', '03', '04'], { message: 'Supported transaction codes: 01, 02, 03, 04' })
  transactionCode?: '01' | '02' | '03' | '04';

  /** NSFP from Coretax; null or empty clears it */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(30)
  taxInvoiceNumber?: string | null;
}

export class QueryWithholdingCertificatesDto {
  @IsOptional()
  @IsIn(['OUTBOUND_VENDOR', 'INBOUND_CUSTOMER'])
  direction?: 'OUTBOUND_VENDOR' | 'INBOUND_CUSTOMER';

  @IsOptional()
  @IsIn(['PPH_23', 'PPH_4_2', 'PPH_21', 'PPH_22'])
  taxType?: 'PPH_23' | 'PPH_4_2' | 'PPH_21' | 'PPH_22';

  @IsOptional()
  @IsIn(['POSTED', 'SETTLED', 'REPORTED', 'CANCELLED'])
  status?: 'POSTED' | 'SETTLED' | 'REPORTED' | 'CANCELLED';

  @IsOptional()
  @IsDateString({ strict: true }, { message: 'Invalid start date' })
  from?: string;

  @IsOptional()
  @IsDateString({ strict: true }, { message: 'Invalid end date' })
  to?: string;

  @IsOptional()
  @Matches(/^[0-9]{4}-(0[1-9]|1[0-2])$/, { message: 'Reported period must be YYYY-MM' })
  reportedPeriod?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class UpdateWithholdingCertificateDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  certificateNumber?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid certificate date format' })
  certificateDate?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @Matches(/^[A-Za-z0-9]{16}$/, { message: 'NTPN must be exactly 16 alphanumeric characters' })
  ntpn?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @IsDateString({}, { message: 'Invalid settlement date format' })
  settledAt?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @Matches(/^[0-9]{4}-(0[1-9]|1[0-2])$/, { message: 'Reported period (Masa Pajak) must follow YYYY-MM format' })
  reportedPeriod?: string | null;

  @IsOptional()
  @IsIn(['POSTED', 'SETTLED', 'REPORTED'], { message: 'Status must be POSTED, SETTLED, or REPORTED' })
  status?: 'POSTED' | 'SETTLED' | 'REPORTED';

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

export class CashRoundingDto {
  @IsString()
  @MinLength(1, { message: 'Name is required' })
  @MaxLength(100)
  name: string;

  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Invalid rounding precision' })
  @Min(0.01, { message: 'The rounding precision must be greater than 0' })
  @Max(1_000_000_000)
  rounding: number;

  @IsIn(['add_invoice_line', 'biggest_tax'], { message: 'Invalid rounding strategy' })
  strategy: 'add_invoice_line' | 'biggest_tax';

  @IsIn(['UP', 'DOWN', 'HALF-UP'], { message: 'Invalid rounding method' })
  method: 'UP' | 'DOWN' | 'HALF-UP';

  @IsOptional()
  @IsUUID('all', { message: 'Invalid profit account' })
  profitAccountId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid loss account' })
  lossAccountId?: string | null;
}
