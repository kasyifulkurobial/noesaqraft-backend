// Regression checks for Sales & core-module audit remediation (Phase 0–3).
//   node --test test/sales-audit-remediation.unit.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from '@nusa-erp/core-manifest';

const { computeNextInvoiceDate } = manifest;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

test('computeNextInvoiceDate clamps UTC month-end without overflow', () => {
  const jan31 = new Date('2026-01-31T00:00:00.000Z');
  assert.equal(computeNextInvoiceDate(jan31, 1, 'MONTH').toISOString().slice(0, 10), '2026-02-28');

  const leapJan31 = new Date('2024-01-31T00:00:00.000Z');
  assert.equal(computeNextInvoiceDate(leapJan31, 1, 'MONTH').toISOString().slice(0, 10), '2024-02-29');

  const leapFeb29 = new Date('2024-02-29T00:00:00.000Z');
  assert.equal(computeNextInvoiceDate(leapFeb29, 1, 'YEAR').toISOString().slice(0, 10), '2025-02-28');

  const mar01 = new Date('2026-03-01T00:00:00.000Z');
  assert.equal(computeNextInvoiceDate(mar01, 2, 'WEEK').toISOString().slice(0, 10), '2026-03-15');
});

test('extracted core controllers require AnyModuleActiveGuard and drop bare @Authenticated reads', () => {
  const guardedControllers = [
    'core/payment/payment-providers.controller.ts',
    'core/payment/payment-methods.controller.ts',
    'core/delivery/delivery-carriers.controller.ts',
    'core/loyalty/loyalty-programs.controller.ts',
    'core/loyalty/gift-cards-ewallet.controller.ts',
    'core/subscriptions/subscriptions.controller.ts',
    'core/collaboration/mail-templates.controller.ts',
  ];
  for (const rel of guardedControllers) {
    const src = readFileSync(join(ROOT, rel), 'utf8');
    assert.match(src, /AnyModuleActiveGuard\(/, `${rel} must use AnyModuleActiveGuard`);
  }

  const mailCtrl = readFileSync(join(ROOT, 'core/collaboration/mail-templates.controller.ts'), 'utf8');
  assert.doesNotMatch(mailCtrl, /@Authenticated\(/, 'mail-templates GET routes must declare module read permissions');

  const salesCtrl = readFileSync(join(ROOT, 'modules/sales/sales.controller.ts'), 'utf8');
  assert.match(salesCtrl, /ModuleActiveGuard\('sales', 'Sales'\)/, 'SalesController must apply ModuleActiveGuard');

  const actCtrl = readFileSync(join(ROOT, 'core/collaboration/activities.controller.ts'), 'utf8');
  assert.match(actCtrl, /@RequireAnyPermission\('crm\.manage',\s*'sales\.manage'\)/, 'Activity types must allow sales.manage');
});

test('BootstrapService seeds PRODUCTS_PRICELISTS_MANAGE and PaymentProvidersService masks secrets', () => {
  const bootstrap = readFileSync(join(ROOT, 'core/bootstrap/bootstrap.service.ts'), 'utf8');
  const matches = bootstrap.match(/PRODUCTS_PRICELISTS_MANAGE/g) ?? [];
  assert.ok(matches.length >= 2, 'BootstrapService must define and grant PRODUCTS_PRICELISTS_MANAGE');

  const paymentSvc = readFileSync(join(ROOT, 'core/payment/payment-providers.service.ts'), 'utf8');
  assert.match(paymentSvc, /presentCredentials\(/, 'PaymentProvidersService.toDto must mask secret credentials');
  assert.match(paymentSvc, /MASKED_SECRET/, 'PaymentProvidersService.update must preserve untouched masked secrets');
});
