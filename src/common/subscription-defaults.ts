import type { BillingPeriodUnit, PrismaClient } from '@prisma/client';

/**
 * The plans and close reasons a company starts with (English, like the rest of the UI). `legacyName` is what earlier versions seeded
 * in Indonesian: a row that still has that name and the seeded values is renamed, a row an administrator changed is left alone.
 */
export const DEFAULT_SUBSCRIPTION_PLANS: Array<{
  name: string;
  legacyName: string;
  billingPeriodValue: number;
  billingPeriodUnit: BillingPeriodUnit;
  autoCloseLimit: number;
  sequence: number;
}> = [
  { name: 'Monthly (1 Month)', legacyName: 'Bulanan (1 Bulan)', billingPeriodValue: 1, billingPeriodUnit: 'MONTH', autoCloseLimit: 15, sequence: 10 },
  { name: 'Quarterly (3 Months)', legacyName: 'Triwulanan (3 Bulan)', billingPeriodValue: 3, billingPeriodUnit: 'MONTH', autoCloseLimit: 15, sequence: 20 },
  { name: 'Yearly (12 Months)', legacyName: 'Tahunan (12 Bulan)', billingPeriodValue: 1, billingPeriodUnit: 'YEAR', autoCloseLimit: 30, sequence: 30 },
];

export const DEFAULT_CLOSE_REASONS: Array<{ name: string; legacyName: string; sequence: number }> = [
  { name: 'Too expensive / Budget savings', legacyName: 'Terlalu mahal / Penghematan anggaran', sequence: 10 },
  { name: 'Missing features', legacyName: 'Fitur kurang lengkap', sequence: 20 },
  { name: 'Moved to a competitor', legacyName: 'Pindah ke kompetitor', sequence: 30 },
  { name: 'Business closed / Stopped operating', legacyName: 'Bisnis tutup / Berhenti beroperasi', sequence: 40 },
  { name: 'No longer needed', legacyName: 'Tidak lagi dibutuhkan', sequence: 50 },
];

/** Renames the Indonesian default plans and close reasons of every company; safe to run on every start. Returns how many rows changed. */
export async function renameLegacySubscriptionDefaults(prisma: Pick<PrismaClient, 'subscriptionPlan' | 'subscriptionCloseReason'>): Promise<number> {
  let renamed = 0;
  for (const d of DEFAULT_SUBSCRIPTION_PLANS) {
    const rows = await prisma.subscriptionPlan.findMany({
      where: { name: d.legacyName, billingPeriodValue: d.billingPeriodValue, billingPeriodUnit: d.billingPeriodUnit, autoCloseLimit: d.autoCloseLimit, sequence: d.sequence },
      select: { id: true, companyId: true },
    });
    for (const row of rows) {
      const taken = await prisma.subscriptionPlan.count({ where: { companyId: row.companyId, name: { equals: d.name, mode: 'insensitive' } } });
      if (taken === 0) {
        await prisma.subscriptionPlan.update({ where: { id: row.id }, data: { name: d.name } });
        renamed += 1;
      }
    }
  }
  for (const d of DEFAULT_CLOSE_REASONS) {
    const rows = await prisma.subscriptionCloseReason.findMany({ where: { name: d.legacyName, sequence: d.sequence }, select: { id: true, companyId: true } });
    for (const row of rows) {
      const taken = await prisma.subscriptionCloseReason.count({ where: { companyId: row.companyId, name: { equals: d.name, mode: 'insensitive' } } });
      if (taken === 0) {
        await prisma.subscriptionCloseReason.update({ where: { id: row.id }, data: { name: d.name } });
        renamed += 1;
      }
    }
  }
  return renamed;
}
