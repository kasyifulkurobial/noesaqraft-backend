import type { AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { CostVisibility } from '../../common/cost-visibility.interceptor';

/** Response keys of the Products app that carry what a product costs */
export const PRODUCT_COST_KEYS = ['purchasePrice', 'averageCost'];

/** Permission families whose holders work with product costs: buying, selling (margin), invoicing, accounting, manufacturing */
const COST_WORKING_MODULES = ['purchase.', 'sales.', 'invoicing.', 'accounting.', 'manufacturing.'];
const COST_PERMISSIONS = ['products.create', 'products.update', 'products.archive', 'inventory.reports.read', 'inventory.manage'];

/**
 * Who sees the purchase price and the average cost of a product: the system admin, whoever maintains products, and whoever works with
 * costs in Purchase, Sales (margin), Invoicing, Accounting, Manufacturing or the stock valuation. A user who only holds
 * `products.read` (a POS cashier, a warehouse reader) gets null in their place.
 * Odoo 19 itself does not restrict `standard_price` per field; here the price list of a shop is not meant for every reader.
 */
export function canSeeProductCosts(user: AuthenticatedRequestUser | undefined): boolean {
  if (!user) return false;
  if (user.roles?.includes('system-admin')) return true;
  return Boolean(user.permissions?.some((p) => COST_PERMISSIONS.includes(p) || COST_WORKING_MODULES.some((m) => p.startsWith(m))));
}

export const ProductCostVisibility = () => CostVisibility({ keys: PRODUCT_COST_KEYS, seeIf: canSeeProductCosts });
