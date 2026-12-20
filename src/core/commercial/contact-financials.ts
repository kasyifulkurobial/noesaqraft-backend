import { CORE_PERMISSIONS } from '@nusa-erp/core-manifest';

export function canSeeContactFinancials(user: { roles?: string[]; permissions?: string[] } | undefined): boolean {
  if (!user) return false;
  if (user.roles?.includes('system-admin')) return true;
  return Boolean(user.permissions?.includes(CORE_PERMISSIONS.CONTACTS_FINANCIAL));
}
