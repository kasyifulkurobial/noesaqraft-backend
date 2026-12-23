import { ModuleManifest } from '@nusa-erp/core-manifest';

export const productsManifest: ModuleManifest = {
  id: 'products',
  name: 'Products',
  version: '1.0.0',
  summary: 'Product master catalog, hierarchical categories and unit of measure (UoM) conversion',
  description: 'Manage product master data, nested product categories, and standard units of measure with their conversions.',
  author: 'Noesa Craft Core Team',
  edition: 'community',
  category: 'operations',
  sequence: 20,
  isCore: false,
  isApplication: false,
  dependencies: [],
  capabilities: [
    'products.master',
    'products.categories',
    'products.uom',
    'products.pricing',
  ],
  icon: 'mdi-package-variant-closed',
  color: '#79A88B',
  permissions: [
    {
      code: 'products.read',
      name: 'View Products',
      description: 'View the product catalog and product details',
      category: 'Products',
    },
    {
      code: 'products.create',
      name: 'Create Products',
      description: 'Create new products (goods or services)',
      category: 'Products',
    },
    {
      code: 'products.update',
      name: 'Edit Products',
      description: 'Update product information, reference prices and units of measure',
      category: 'Products',
    },
    {
      code: 'products.archive',
      name: 'Archive Products',
      description: 'Archive and restore products',
      category: 'Products',
    },
    {
      code: 'products.categories.manage',
      name: 'Manage Product Categories',
      description: 'Create and organize the product category hierarchy',
      category: 'Products',
    },
    {
      code: 'products.uom.manage',
      name: 'Manage Units of Measure (UoM)',
      description: 'Configure unit of measure categories, base units and conversion ratios',
      category: 'Products',
    },
    {
      code: 'products.pricelists.manage',
      name: 'Manage Product Pricelists',
      description: 'Create, edit and archive product pricelists and pricing rules',
      category: 'Products',
    },
  ],
  // Shared foundation catalog: opened inside Sales, Purchase, Inventory, POS and Manufacturing menus (like Odoo product)
  navigation: [],
};
