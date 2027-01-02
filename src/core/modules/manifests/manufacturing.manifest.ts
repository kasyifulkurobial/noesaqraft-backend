import { ModuleManifest } from '@nusa-erp/core-manifest';

/** Odoo 19 `mrp` parity: Operations (Manufacturing Orders), Products (Bills of Materials), Configuration (Work Centers). */
export const manufacturingManifest: ModuleManifest = {
  id: 'manufacturing',
  name: 'Manufacturing',
  version: '1.0.0',
  summary: 'Bills of materials, work centers and manufacturing orders with production costing',
  description: 'Define recipes (components and work-center operations), issue manufacturing orders, consume raw materials and put finished goods into stock at their accumulated cost: components plus work-order cost, posted through Work in Process.',
  author: 'Noesa Craft Operations Team',
  edition: 'community',
  category: 'operations',
  sequence: 93,
  isCore: false,
  dependencies: ['products', 'inventory'],
  capabilities: ['manufacturing.boms', 'manufacturing.orders', 'manufacturing.costing'],
  icon: 'mdi-factory',
  color: '#79A88B',
  permissions: [
    { code: 'manufacturing.read', name: 'View Manufacturing', description: 'View bills of materials, work centers and manufacturing orders', category: 'Manufacturing' },
    { code: 'manufacturing.boms.manage', name: 'Manage Bills of Materials', description: 'Create and change recipes', category: 'Manufacturing' },
    { code: 'manufacturing.orders.manage', name: 'Manage Manufacturing Orders', description: 'Create, confirm, work on, finish and cancel manufacturing orders', category: 'Manufacturing' },
    { code: 'manufacturing.config.manage', name: 'Manage Work Centers', description: 'Configure work centers and their hourly cost', category: 'Manufacturing' },
  ],
  navigation: [
    { id: 'manufacturing-orders', label: 'Manufacturing Orders', icon: 'mdi-clipboard-list-outline', path: '/manufacturing/orders', order: 10, permissions: ['manufacturing.read'] },
    { id: 'manufacturing-mps', label: 'Master Production Schedule', icon: 'mdi-calendar-month-outline', path: '/manufacturing/mps', order: 15, permissions: ['manufacturing.read'] },
    {
      id: 'manufacturing-products-group',
      label: 'Products',
      icon: 'mdi-package-variant-closed',
      path: '/products',
      order: 20,
      permissions: ['products.read'],
      children: [
        { id: 'manufacturing-products', label: 'Products', icon: 'mdi-package-variant-closed', path: '/products', order: 10, permissions: ['products.read'] },
        { id: 'manufacturing-product-variants', label: 'Product Variants', icon: 'mdi-shape-plus-outline', path: '/products/templates', order: 20, permissions: ['products.read'] },
        { id: 'manufacturing-boms', label: 'Bills of Materials', icon: 'mdi-file-tree-outline', path: '/manufacturing/boms', order: 30, permissions: ['manufacturing.read'] },
      ],
    },
    { id: 'manufacturing-subcontracting', label: 'Subcontracting', icon: 'mdi-truck-delivery-outline', path: '/manufacturing/subcontracting', order: 25, permissions: ['manufacturing.read'] },
    { id: 'manufacturing-work-centers', label: 'Work Centers', icon: 'mdi-account-hard-hat-outline', path: '/manufacturing/work-centers', order: 30, permissions: ['manufacturing.read'] },
  ],
};
