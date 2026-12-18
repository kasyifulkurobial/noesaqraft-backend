import { ModuleActiveGuard } from '../../core/modules/module-active.guard';

/** Every Products controller answers 403 while the Products app is not installed or disabled for the tenant */
export const ProductsActiveGuard = ModuleActiveGuard('products', 'Products');
