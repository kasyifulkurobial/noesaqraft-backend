import { CORE_PERMISSIONS } from '@nusa-erp/core-manifest';

/**
 * Bank accounts and the credit limit of a contact are for those who hold contacts.financial (and the system administrator): the
 * other users of the contacts see the rest of the profile. A reply leaves the two out, and a request that sets them is refused.
 */
export function canSeeContactFinancials(user: { roles?: string[]; permissions?: string[] } | undefined): boolean {
  if (!user) return false;
  if (user.roles?.includes('system-admin')) return true;
  return Boolean(user.permissions?.includes(CORE_PERMISSIONS.CONTACTS_FINANCIAL));
}
