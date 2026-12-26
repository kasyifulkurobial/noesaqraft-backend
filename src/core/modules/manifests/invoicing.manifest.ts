import { ModuleManifest } from '@nusa-erp/core-manifest';

const READ = ['invoicing.read'];
// Each accepts the Invoicing permission or the Accounting one that opened these reports before
const REPORTS = ['invoicing.reports.read', 'accounting.reports.read'];

export const invoicingManifest: ModuleManifest = {
  id: 'invoicing',
  name: 'Invoicing',
  version: '1.0.0',
  summary: 'Customer invoices, down payments, vendor bills, credit notes and payments with double-entry journal entries',
  description:
    'Invoicing and payments where every status change is backed by a balanced debit-credit journal entry. A minimal ledger foundation, not a full accounting module.',
  author: 'Noesa Craft Finance Team',
  edition: 'community',
  category: 'finance',
  sequence: 60,
  isCore: false,
  dependencies: ['contacts'],
  capabilities: ['invoicing.customer_invoices', 'invoicing.down_payments', 'invoicing.vendor_bills', 'invoicing.credit_notes', 'invoicing.payments', 'invoicing.ledger'],
  icon: 'mdi-receipt-text-outline',
  color: '#79A88B',
  permissions: [
    { code: 'invoicing.read', name: 'View Invoices & Bills', description: 'View customer invoices, vendor bills and credit notes', category: 'Invoicing' },
    { code: 'invoicing.create', name: 'Create Invoices & Bills', description: 'Create draft invoices, bills, down payments and credit notes', category: 'Invoicing' },
    { code: 'invoicing.update', name: 'Edit Drafts', description: 'Edit draft invoices and bills', category: 'Invoicing' },
    { code: 'invoicing.post', name: 'Post Documents', description: 'Post invoices, bills and credit notes to the journal', category: 'Invoicing' },
    { code: 'invoicing.cancel', name: 'Cancel Documents', description: 'Cancel documents and payments through reversal entries', category: 'Invoicing' },
    { code: 'invoicing.manage', name: 'Manage Finance Configuration', description: 'Manage accounts and cash/bank journals', category: 'Invoicing' },
    { code: 'invoicing.payments.register', name: 'Register Payments', description: 'Register incoming and outgoing payments', category: 'Invoicing' },
    { code: 'invoicing.payments.read', name: 'View Payments', description: 'View the payment list and payment details', category: 'Invoicing' },
    { code: 'invoicing.reports.read', name: 'View Receivables & Payables Reports', description: 'View receivable and payable balances per partner', category: 'Invoicing' },
  ],
  // Odoo 19 Invoicing menu: Overview | Customers | Vendors | Tax & Reporting | Configuration (dropdown groups; children keep their own permissions)
  navigation: [
    { id: 'invoicing-overview', label: 'Overview', icon: 'mdi-view-dashboard-outline', path: '/invoicing/overview', order: 10, permissions: READ },
    {
      id: 'invoicing-customers-group',
      label: 'Customers',
      icon: 'mdi-account-cash-outline',
      path: '/invoicing/customer-invoices',
      order: 20,
      permissions: READ,
      children: [
        { id: 'invoicing-customer-invoices', label: 'Invoices', icon: 'mdi-receipt-text-outline', path: '/invoicing/customer-invoices', order: 10, permissions: READ },
        { id: 'invoicing-credit-notes', label: 'Credit Notes', icon: 'mdi-file-undo-outline', path: '/invoicing/credit-notes', order: 20, permissions: READ },
        { id: 'invoicing-customer-payments', label: 'Payments', icon: 'mdi-cash-multiple', path: '/invoicing/customer-payments', order: 30, permissions: ['invoicing.payments.read'] },
        { id: 'invoicing-customer-batch-payments', label: 'Batch Payments', icon: 'mdi-bank-transfer-in', path: '/invoicing/customer-batch-payments', order: 40, permissions: ['invoicing.payments.read'] },
        { id: 'invoicing-customer-products', label: 'Products', icon: 'mdi-package-variant-closed', path: '/invoicing/customer-products', order: 50, permissions: ['products.read'], requiresModule: 'products' },
        { id: 'invoicing-customers', label: 'Customers', icon: 'mdi-account-group-outline', path: '/invoicing/customers', order: 60, permissions: ['contacts.read'] },
        { id: 'invoicing-follow-ups', label: 'Follow-ups', icon: 'mdi-bell-ring-outline', path: '/invoicing/follow-ups', order: 70, permissions: ['invoicing.reports.read', 'accounting.read'] },
      ],
    },
    {
      id: 'invoicing-vendors-group',
      label: 'Vendors',
      icon: 'mdi-truck-outline',
      path: '/invoicing/vendor-bills',
      order: 30,
      permissions: READ,
      children: [
        { id: 'invoicing-vendor-bills', label: 'Bills', icon: 'mdi-file-document-arrow-right-outline', path: '/invoicing/vendor-bills', order: 10, permissions: READ },
        { id: 'invoicing-vendor-refunds', label: 'Refunds', icon: 'mdi-file-undo-outline', path: '/invoicing/vendor-refunds', order: 20, permissions: READ },
        { id: 'invoicing-vendor-payments', label: 'Payments', icon: 'mdi-cash-multiple', path: '/invoicing/vendor-payments', order: 30, permissions: ['invoicing.payments.read'] },
        { id: 'invoicing-batch-payments', label: 'Batch Payments', icon: 'mdi-bank-transfer-out', path: '/invoicing/batch-payments', order: 40, permissions: ['invoicing.payments.read'] },
        { id: 'invoicing-vendor-products', label: 'Products', icon: 'mdi-package-variant-closed', path: '/invoicing/vendor-products', order: 50, permissions: ['products.read'], requiresModule: 'products' },
        { id: 'invoicing-vendors', label: 'Vendors', icon: 'mdi-store-outline', path: '/invoicing/vendors', order: 60, permissions: ['contacts.read'] },
      ],
    },
    {
      id: 'invoicing-tax-reporting-group',
      label: 'Reporting',
      icon: 'mdi-chart-box-outline',
      path: '/invoicing/efaktur',
      order: 40,
      permissions: READ,
      children: [
        // Sections as in Odoo's Reporting menu
        {
          id: 'invoicing-reports-statements', label: 'Statement Reports', icon: 'mdi-folder-outline', path: '', order: 10,
          children: [
            { id: 'invoicing-report-balance-sheet', label: 'Balance Sheet', icon: 'mdi-bank-outline', path: '/invoicing/reports/balance-sheet', order: 10, permissions: REPORTS },
            { id: 'invoicing-report-profit-loss', label: 'Profit and Loss', icon: 'mdi-chart-line', path: '/invoicing/reports/profit-loss', order: 20, permissions: REPORTS },
            { id: 'invoicing-report-cash-flow', label: 'Cash Flow Statement', icon: 'mdi-cash-multiple', path: '/invoicing/reports/cash-flow', order: 30, permissions: REPORTS },
          ],
        },
        {
          id: 'invoicing-reports-ledgers', label: 'Ledgers', icon: 'mdi-folder-outline', path: '', order: 20,
          children: [
            { id: 'invoicing-report-trial-balance', label: 'Trial Balance', icon: 'mdi-scale-balance', path: '/invoicing/reports/trial-balance', order: 10, permissions: REPORTS },
            { id: 'invoicing-report-general-ledger', label: 'General Ledger', icon: 'mdi-book-open-page-variant-outline', path: '/invoicing/reports/general-ledger', order: 20, permissions: REPORTS },
          ],
        },
        {
          id: 'invoicing-reports-partners', label: 'Partner Reports', icon: 'mdi-folder-outline', path: '', order: 30,
          children: [
            { id: 'invoicing-report-partner-ledger', label: 'Partner Ledger', icon: 'mdi-account-details-outline', path: '/invoicing/reports/partner-ledger', order: 10, permissions: REPORTS },
            { id: 'invoicing-report-aged-receivable', label: 'Aged Receivable', icon: 'mdi-clock-alert-outline', path: '/invoicing/reports/aged-receivable', order: 20, permissions: REPORTS },
            { id: 'invoicing-report-aged-payable', label: 'Aged Payable', icon: 'mdi-clock-alert-outline', path: '/invoicing/reports/aged-payable', order: 30, permissions: REPORTS },
          ],
        },
        {
          id: 'invoicing-reports-taxes', label: 'Taxes & Fiscal', icon: 'mdi-folder-outline', path: '', order: 40,
          children: [
            { id: 'invoicing-report-tax', label: 'Tax Report', icon: 'mdi-percent-outline', path: '/invoicing/reports/tax', order: 10, permissions: REPORTS },
            { id: 'invoicing-efaktur', label: 'e-Faktur', icon: 'mdi-file-certificate-outline', path: '/invoicing/efaktur', order: 20, permissions: READ },
            { id: 'invoicing-withholding', label: 'Bukti Potong (PPh)', icon: 'mdi-file-percent-outline', path: '/invoicing/bukti-potong', order: 30, permissions: READ },
          ],
        },
        {
          id: 'invoicing-reports-management', label: 'Management', icon: 'mdi-folder-outline', path: '', order: 50,
          children: [
            { id: 'invoicing-report-invoice-analysis', label: 'Invoice Analysis', icon: 'mdi-chart-bar', path: '/invoicing/reports/invoice-analysis', order: 10, permissions: REPORTS },
            { id: 'invoicing-report-executive-summary', label: 'Executive Summary', icon: 'mdi-view-dashboard-outline', path: '/invoicing/reports/executive-summary', order: 20, permissions: REPORTS },
          ],
        },
      ],
    },
    {
      id: 'invoicing-configuration-group',
      label: 'Configuration',
      icon: 'mdi-cog-outline',
      path: '/invoicing/taxes',
      order: 50,
      permissions: READ,
      children: [
        // Sections as in Odoo 19 (Accounting | Invoicing | Online Payments); only pages that exist
        {
          id: 'invoicing-config-accounting-section', label: 'Accounting', icon: 'mdi-book-open-page-variant-outline', path: '', order: 10,
          children: [
            { id: 'invoicing-config-taxes', label: 'Taxes', icon: 'mdi-percent-outline', path: '/invoicing/taxes', order: 10, permissions: READ },
            { id: 'invoicing-config-journals', label: 'Journals', icon: 'mdi-book-outline', path: '/invoicing/journals', order: 20, permissions: READ },
            { id: 'invoicing-config-currencies', label: 'Currencies', icon: 'mdi-cash-multiple', path: '/invoicing/currencies', order: 22, permissions: READ },
            { id: 'invoicing-config-cash-roundings', label: 'Cash Roundings', icon: 'mdi-cash-sync', path: '/invoicing/cash-roundings', order: 23, permissions: READ },
            { id: 'invoicing-config-fiscal-positions', label: 'Fiscal Positions', icon: 'mdi-swap-horizontal', path: '/invoicing/fiscal-positions', order: 25, permissions: READ },
            { id: 'invoicing-config-settings', label: 'Accounts & Withholding', icon: 'mdi-tune-variant', path: '/invoicing/configuration', order: 30, permissions: READ },
          ],
        },
        {
          id: 'invoicing-config-invoicing-section', label: 'Invoicing', icon: 'mdi-receipt-text-outline', path: '', order: 20,
          children: [
            { id: 'invoicing-config-payment-terms', label: 'Payment Terms', icon: 'mdi-calendar-clock-outline', path: '/invoicing/payment-terms', order: 10, permissions: READ },
            { id: 'invoicing-config-follow-up-levels', label: 'Follow-up Levels', icon: 'mdi-bell-ring-outline', path: '/invoicing/follow-up-levels', order: 15, permissions: ['invoicing.read', 'accounting.read'] },
            { id: 'invoicing-config-product-categories', label: 'Product Categories', icon: 'mdi-shape-outline', path: '/products/categories', order: 20, permissions: ['products.categories.manage'] },
          ],
        },
        {
          id: 'invoicing-config-online-payments-section', label: 'Online Payments', icon: 'mdi-credit-card-settings-outline', path: '', order: 30,
          children: [
            { id: 'invoicing-config-payment-providers', label: 'Payment Providers', icon: 'mdi-credit-card-settings-outline', path: '/invoicing/payment-providers', order: 10, permissions: READ },
            { id: 'invoicing-config-payment-methods', label: 'Payment Methods', icon: 'mdi-credit-card-multiple-outline', path: '/sales/payment-methods', order: 20, permissions: ['sales.read'] },
          ],
        },
      ],
    },
  ],
};
