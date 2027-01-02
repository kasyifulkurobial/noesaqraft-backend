import type { TaxedDocumentFields, TaxedLineFields } from './tax-calc.js';
import type { PurchaseBillingPolicy } from './products.js';
export type PurchaseOrderStatus = 'DRAFT' | 'RFQ_SENT' | 'TO_APPROVE' | 'CONFIRMED' | 'CANCELLED';

/** Tax fields via TaxedLineFields. */
export interface PurchaseOrderLineDto extends TaxedLineFields {
  analyticDistribution?: Record<string, number> | null;
  id: string;
  purchaseOrderId: string;
  sequence: number;
  productId: string | null;
  productNameSnapshot: string;
  productSkuSnapshot: string | null;
  description: string | null;
  quantity: number | string;
  uomId: string;
  uomNameSnapshot: string;
  unitPrice: number | string;
  discountPercent: number | string;
  subtotal: number | string;
  discountAmount: number | string;
  totalAmount: number | string;
  leadTimeDays: number | null;
  receivedQuantity?: string;
  billedQuantity?: string;
  purchasePolicy?: 'ORDERED' | 'RECEIVED';
  createdAt?: string;
  updatedAt?: string;
}

export type PurchaseOrderInvoiceStatus = 'NOTHING' | 'TO_INVOICE' | 'INVOICED';
export type PurchaseOrderReceiptStatus = 'NOTHING' | 'PENDING' | 'PARTIAL' | 'FULL';

export interface PurchaseOrderListItemDto {
  id: string;
  documentNumber: string;
  vendorId: string;
  vendorName: string;
  vendorReference: string | null;
  status: PurchaseOrderStatus;
  priority?: number;
  isLocked?: boolean;
  acknowledged?: boolean;
  buyerId?: string | null;
  buyerName?: string | null;
  origin?: string | null;
  /** Billing and receipt progress of a confirmed order (kept by Invoicing; NOTHING until it is known) */
  invoiceStatus: PurchaseOrderInvoiceStatus;
  receiptStatus: PurchaseOrderReceiptStatus;
  orderDate: string;
  confirmedAt?: string | null;
  expectedArrivalDate: string | null;
  untaxedTotal?: number | string;
  totalAmount: number | string;
  currencyCode: string;
  lineCount: number;
  alternativeGroupId: string | null;
  createdAt: string;
}

export interface PurchaseOrderDetailDto extends TaxedDocumentFields {
  id: string;
  companyId: string;
  documentNumber: string;
  vendorId: string;
  vendorReference: string | null;
  status: PurchaseOrderStatus;
  priority?: number;
  isLocked: boolean;
  acknowledged?: boolean;
  acknowledgedAt?: string | null;
  invoiceStatus: PurchaseOrderInvoiceStatus;
  receiptStatus: PurchaseOrderReceiptStatus;
  orderDate: string;
  expectedArrivalDate: string | null;
  receiptReminderEmail?: boolean;
  reminderDateBeforeReceipt?: number;
  /** Warehouse the goods are received into (null = the default receiving warehouse) */
  warehouseId?: string | null;
  warehouseName?: string | null;
  /** Payment term carried onto generated vendor bills (Odoo payment_term_id) */
  paymentTermId?: string | null;
  paymentTermName?: string | null;
  /** Fiscal position overriding line taxes (Odoo fiscal_position_id) */
  fiscalPositionId?: string | null;
  fiscalPositionName?: string | null;
  /** Buyer responsible for this order (Odoo user_id) */
  buyerId?: string | null;
  buyerName?: string | null;
  /** Source document (Odoo origin) */
  origin?: string | null;
  /** Incoterm code & location (Odoo incoterm_id / incoterm_location) */
  incotermCode?: string | null;
  incotermLocation?: string | null;
  /** Dropship: the sales order the goods are bought for and the customer the vendor ships them to */
  salesOrderId?: string | null;
  salesOrderNumber?: string | null;
  dropshipContactId?: string | null;
  dropshipContactName?: string | null;
  agreementId?: string | null;
  agreementNumber?: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  approvalRequestedAt?: string | null;
  approvedAt?: string | null;
  approvedById?: string | null;
  currencyCode: string;
  vendorNameSnapshot: string;
  vendorAddressSnapshot: string | null;
  vendorPhoneSnapshot: string | null;
  vendorEmailSnapshot: string | null;
  subtotal: number | string;
  discountTotal: number | string;
  totalAmount: number | string;
  notes: string | null;
  termsAndConditions: string | null;
  alternativeGroupId: string | null;
  version: number;
  createdById: string | null;
  creatorName?: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
  lines: PurchaseOrderLineDto[];
}

export interface CreatePurchaseOrderLinePayload {
  /** The line of a confirmed order this one edits (without it the line is new) */
  id?: string;
  productId?: string | null;
  description?: string | null;
  quantity: number;
  uomId: string;
  unitPrice: number;
  discountPercent?: number;
  leadTimeDays?: number;
  /** PPN code; null = no tax */
  taxCodeId?: string | null;
  /** PPh Withholding code; null = no withholding */
  withholdingTaxCodeId?: string | null;
  /** Analytic distribution */
  analyticDistribution?: Record<string, number> | null;
}

export interface CreatePurchaseOrderPayload {
  vendorId: string;
  vendorReference?: string | null;
  priority?: number;
  orderDate?: string;
  expectedArrivalDate?: string | null;
  receiptReminderEmail?: boolean;
  reminderDateBeforeReceipt?: number;
  warehouseId?: string | null;
  /** The vendor ships straight to this customer instead of to a warehouse */
  dropshipContactId?: string | null;
  paymentTermId?: string | null;
  fiscalPositionId?: string | null;
  buyerId?: string | null;
  origin?: string | null;
  incotermCode?: string | null;
  incotermLocation?: string | null;
  agreementId?: string | null;
  currencyCode?: string;
  notes?: string | null;
  termsAndConditions?: string | null;
  alternativeGroupId?: string;
  lines: CreatePurchaseOrderLinePayload[];
}

export interface UpdatePurchaseOrderPayload {
  /** The version the form was loaded with: a newer one in the database is a 409 instead of a silent overwrite */
  version?: number;
  vendorId?: string;
  vendorReference?: string | null;
  priority?: number;
  orderDate?: string;
  expectedArrivalDate?: string | null;
  receiptReminderEmail?: boolean;
  reminderDateBeforeReceipt?: number;
  warehouseId?: string | null;
  /** The vendor ships straight to this customer instead of to a warehouse */
  dropshipContactId?: string | null;
  paymentTermId?: string | null;
  fiscalPositionId?: string | null;
  buyerId?: string | null;
  origin?: string | null;
  incotermCode?: string | null;
  incotermLocation?: string | null;
  agreementId?: string | null;
  currencyCode?: string;
  notes?: string | null;
  termsAndConditions?: string | null;
  lines?: CreatePurchaseOrderLinePayload[];
}

export interface PurchaseSettingsDto {
  doubleValidation: boolean;
  /** Orders with a total at or above this amount need approval (company currency) */
  doubleValidationAmount: number | string;
  /** Automatically lock confirmed orders (Odoo lock_confirmed_po) */
  lockConfirmedOrders: boolean;
  orderWarnings?: boolean;
  purchaseAgreementsEnabled?: boolean;
  compareAlternativesEnabled?: boolean;
  receiptReminderEnabled?: boolean;
  receiptReminderDaysBefore?: number;
  threeWayMatching?: boolean;
  defaultBillingPolicy?: PurchaseBillingPolicy;
  variantGridEntry?: boolean;
}

export interface ConfirmPurchaseOrderPayload {
  /** Cancel other open RFQs in the same alternative group upon confirmation (Odoo purchase_requisition) */
  cancelAlternatives?: boolean;
}

export type PurchaseBulkAction = 'send' | 'confirm' | 'approve' | 'cancel';

export interface PurchaseBulkActionPayload {
  ids: string[];
  /** Required for `cancel` */
  reason?: string;
}

export interface PurchaseBulkActionResultDto {
  action: PurchaseBulkAction;
  succeeded: Array<{ id: string; documentNumber: string; status: PurchaseOrderStatus }>;
  failed: Array<{ id: string; documentNumber: string | null; message: string }>;
}

export type PurchaseAnalysisGroupBy = 'purchase' | 'vendor' | 'product' | 'buyer';

export interface PurchaseAnalysisRowDto {
  id: string;
  name: string;
  /** Extra label (SKU, email); '-' when none */
  subtitle: string;
  orderCount: number;
  quantity: number;
  untaxedTotal: number;
  total: number;
  avgOrderValue: number;
}

export interface PurchaseAnalysisDto {
  groupBy: PurchaseAnalysisGroupBy;
  totals: { orderCount: number; untaxedTotal: number; total: number; avgOrderValue: number };
  rows: PurchaseAnalysisRowDto[];
}

export type PurchasePivotDimension =
  | 'confirmationDay'
  | 'confirmationMonth'
  | 'confirmationQuarter'
  | 'confirmationYear'
  | 'orderDay'
  | 'orderMonth'
  | 'orderQuarter'
  | 'orderYear'
  | 'vendor'
  | 'vendorCountry'
  | 'buyer'
  | 'product'
  | 'productCategory'
  | 'status'
  | 'company'
  | 'order';

export type PurchasePivotMeasure =
  | 'untaxedTotal'
  | 'priceTotal'
  | 'orderCount'
  | 'lineCount'
  | 'qtyOrdered'
  | 'qtyReceived'
  | 'qtyBilled'
  | 'qtyToBeBilled'
  | 'averageCost'
  | 'avgOrderValue'
  | 'daysToConfirm'
  | 'daysToReceive'
  | 'grossWeight'
  | 'volume';

export type PurchaseReportScope = 'ORDERS' | 'RFQ' | 'TO_APPROVE' | 'CANCELLED' | 'ALL';
export type PurchaseReportDateField = 'confirmationDate' | 'orderDate';

export interface PurchasePivotGroupDto {
  rowKey: string;
  rowLabel: string;
  colKey: string | null;
  colLabel: string | null;
  orderCount: number;
  lineCount: number;
  untaxedTotal: number;
  priceTotal: number;
  qtyOrdered: number;
  qtyReceived: number;
  qtyBilled: number;
  qtyToBeBilled: number;
  averageCost: number;
  avgOrderValue: number;
  daysToConfirm: number;
  daysToReceive: number;
  grossWeight: number;
  volume: number;
}

export interface PurchasePivotReportDto {
  rowBy: PurchasePivotDimension;
  colBy: PurchasePivotDimension | null;
  scope: PurchaseReportScope;
  dateField: PurchaseReportDateField;
  totals: {
    orderCount: number;
    lineCount: number;
    untaxedTotal: number;
    priceTotal: number;
    avgOrderValue: number;
    qtyOrdered: number;
    qtyReceived: number;
    qtyBilled: number;
    qtyToBeBilled: number;
    avgDaysToConfirm: number;
    avgDaysToReceive: number;
  };
  groups: PurchasePivotGroupDto[];
}

export interface PurchaseReportLineDto {
  id: string;
  orderId: string;
  documentNumber: string;
  orderDate: string;
  confirmedAt: string | null;
  vendorId: string;
  vendorName: string;
  productId: string | null;
  productName: string;
  productSku: string | null;
  categoryName: string | null;
  buyerName: string | null;
  uomName: string;
  qtyOrdered: number;
  qtyReceived: number;
  qtyBilled: number;
  qtyToBeBilled: number;
  untaxedTotal: number;
  priceTotal: number;
  status: PurchaseOrderStatus;
}

export interface PurchaseReportLinesResponseDto {
  items: PurchaseReportLineDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface CancelPurchaseOrderPayload {
  reason: string;
}

export interface VendorProductPriceDto {
  id: string;
  companyId: string;
  companyName?: string;
  vendorId: string;
  vendorName?: string;
  productId: string;
  productTemplateId?: string | null;
  productName?: string;
  productSku?: string | null;
  variantLabel?: string | null;
  vendorProductName?: string | null;
  vendorProductCode?: string | null;
  agreementReference?: string | null;
  sequence: number;
  minQuantity: number | string;
  uomId: string;
  uomName?: string;
  currencyCode: string;
  unitPrice: number | string;
  discountPercent: number | string;
  leadTimeDays: number;
  validFrom: string | null;
  validTo: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateVendorProductPricePayload {
  vendorId: string;
  productId: string;
  vendorProductName?: string | null;
  vendorProductCode?: string | null;
  agreementReference?: string | null;
  sequence?: number;
  minQuantity?: number;
  uomId: string;
  currencyCode?: string;
  unitPrice: number;
  discountPercent?: number;
  leadTimeDays?: number;
  validFrom?: string | null;
  validTo?: string | null;
  isActive?: boolean;
}

export interface UpdateVendorProductPricePayload {
  vendorId?: string;
  productId?: string;
  vendorProductName?: string | null;
  vendorProductCode?: string | null;
  agreementReference?: string | null;
  sequence?: number;
  minQuantity?: number;
  uomId?: string;
  currencyCode?: string;
  unitPrice?: number;
  discountPercent?: number;
  leadTimeDays?: number;
  validFrom?: string | null;
  validTo?: string | null;
  isActive?: boolean;
}

export interface CreateAlternativeRfqPayload {
  sourceRfqId: string;
  targetVendorId: string;
  notes?: string;
}

export interface PriceComparisonItemDto {
  rfqId: string;
  documentNumber: string;
  status?: PurchaseOrderStatus;
  vendorId: string;
  vendorName: string;
  orderDate: string;
  expectedArrivalDate: string | null;
  currencyCode: string;
  productId: string | null;
  productName: string;
  productSku: string | null;
  quantity: number | string;
  uomId: string;
  uomName: string;
  unitPrice: number | string;
  untaxedUnitPrice?: number | string;
  discountPercent: number | string;
  totalAmount: number | string;
  leadTimeDays: number | null;
  receivedQuantity?: string;
  billedQuantity?: string;
  purchasePolicy?: 'ORDERED' | 'RECEIVED';
  isLowestPrice: boolean;
}

export interface PriceComparisonGroupDto {
  alternativeGroupId: string;
  totalRfqs: number;
  items: PriceComparisonItemDto[];
}

export interface PurchaseOverviewKpiDto {
  draftCount: number;
  rfqSentCount: number;
  toApproveCount: number;
  confirmedCount: number;
  cancelledCount: number;
  lateRfqCount?: number;
  notAcknowledgedCount?: number;
  lateReceiptCount?: number;
  avgDaysToOrder?: number;
  totalConfirmedAmount: number | string;
  recentOrders: PurchaseOrderListItemDto[];
}

export type PurchaseAgreementType = 'BLANKET_ORDER' | 'PURCHASE_TEMPLATE';
export type PurchaseAgreementStatus = 'DRAFT' | 'CONFIRMED' | 'DONE' | 'CANCELLED';

export interface PurchaseAgreementLineDto {
  id: string;
  agreementId: string;
  sequence: number;
  productId: string;
  productNameSnapshot: string;
  productSkuSnapshot: string | null;
  description: string | null;
  quantity: number | string;
  qtyOrdered: number;
  uomId: string;
  uomNameSnapshot: string;
  unitPrice: number | string;
  analyticDistribution?: Record<string, number> | null;
}

export interface PurchaseAgreementListItemDto {
  id: string;
  documentNumber: string;
  agreementType: PurchaseAgreementType;
  status: PurchaseAgreementStatus;
  vendorId: string | null;
  vendorName: string | null;
  buyerId: string | null;
  buyerName: string | null;
  reference: string | null;
  currencyCode: string;
  dateStart: string | null;
  dateEnd: string | null;
  orderCount: number;
  lineCount: number;
  isActive: boolean;
  createdAt: string;
}

export interface PurchaseAgreementDetailDto extends PurchaseAgreementListItemDto {
  notes: string | null;
  createdById: string | null;
  updatedAt: string;
  lines: PurchaseAgreementLineDto[];
}

export interface PurchaseAgreementLinePayload {
  productId: string;
  description?: string | null;
  quantity: number;
  uomId: string;
  unitPrice: number;
  analyticDistribution?: Record<string, number> | null;
}

export interface CreatePurchaseAgreementPayload {
  agreementType?: PurchaseAgreementType;
  vendorId?: string | null;
  buyerId?: string | null;
  reference?: string | null;
  currencyCode?: string;
  dateStart?: string | null;
  dateEnd?: string | null;
  notes?: string | null;
  lines: PurchaseAgreementLinePayload[];
}

export interface UpdatePurchaseAgreementPayload {
  agreementType?: PurchaseAgreementType;
  vendorId?: string | null;
  buyerId?: string | null;
  reference?: string | null;
  currencyCode?: string;
  dateStart?: string | null;
  dateEnd?: string | null;
  notes?: string | null;
  isActive?: boolean;
  lines?: PurchaseAgreementLinePayload[];
}

export interface FutureGoodsReceiptContract {
  purchaseOrderId: string;
  companyId: string;
  vendorId: string;
  items: Array<{
    productId: string;
    orderedQuantity: number;
    receivedQuantity: number;
    uomId: string;
  }>;
}

export interface FutureVendorBillContract {
  purchaseOrderId: string;
  companyId: string;
  vendorId: string;
  billReference: string;
  billDate: string;
  dueDate: string;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
}
