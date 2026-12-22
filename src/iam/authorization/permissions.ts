export const PERMISSION_CATALOGUE = {
  'catalog.product.read': 'See products in every status (drafts, archived) in the admin catalogue',
  'catalog.product.write':
    'Create, edit, archive and delete products and variants, and tag products (prices need catalog.price.write)',
  'catalog.price.write':
    'Set and change prices: create priced products and variants, change base prices and whether a product is taxed',
  'catalog.taxonomy.write': 'Create, edit and delete brands, categories, sub-categories, tags and product types',
  'catalog.media.upload': 'Upload catalogue images',
  'catalog.import': 'Import products, variants and prices from CSV or Excel files (price imports also need step-up)',
  'catalog.export': 'Export products, variants, prices and stock levels as CSV or Excel files',
  'inventory.view': 'Read stock levels and the stock ledger',
  'inventory.adjust': 'Restock and adjust product and variant stock',
  'inventory.import': 'Import stock adjustments and counts from CSV or Excel files',
  'inventory.location.manage': 'Manage stock locations and which of them fulfil each shipping zone and pickup point',
  'inventory.transfer': 'Create, dispatch, receive and cancel stock transfers between locations',
  'inventory.stocktake.approve': 'Review stock-take variances, approve them into stock or cancel a stock-take',
  'inventory.alerts': 'Receive the low-stock digest email',
  'inventory.cost.view': 'See unit costs: variant cost prices, purchase order costs, cost history and cost values',
  'purchasing.view': 'Read suppliers and purchase orders (costs need inventory.cost.view)',
  'purchasing.manage': 'Manage suppliers; create, edit, send, cancel and close purchase orders; set variant costs',
  'purchasing.receive': 'Receive deliveries against sent purchase orders into stock',
  'order.view': 'Read every order',
  'order.manage': 'Cancel and delete orders',
  'order.fulfil': 'Move shipments through picking, packing, dispatch and delivery, and set carrier and tracking',
  'order.counter_sale':
    'Sell to a customer at the shop counter: price a walk-in sale and record it paid in cash or mobile money',
  'delivery.ride':
    'Work as a rider: see the shipments assigned to you, take them out for delivery, record failed deliveries',
  'delivery.override': "Confirm a rider's delivery without the customer's delivery code, giving a reason",
  'order.refund': 'Send refunds, including the refunds of returns',
  'return.receive':
    'Read returns, record the goods of approved returns arriving back and inspect them (inspecting also needs inventory.adjust)',
  'return.manage': 'Approve, reject and exchange returns (reading them needs return.receive)',
  'return.override': 'Accept a return outside its return window or of a non-returnable product type, with a reason',
  'payment.view': 'Read payments and refunds of every customer',
  'payment.record': 'Record cash collected for cash-on-delivery orders',
  'payment.manage': 'Soft-delete and restore payment records',
  'payment.dispute.manage': 'Record chargebacks and disputes, add evidence notes and change their status',
  'cod.cash.manage': 'Record cash riders hand to the store (remittances) and read the cash-on-delivery cash report',
  'payment.alerts': 'Receive payment alerts by email and in the feed: disputes opened, cash remittances short',
  'payment.settings.manage': 'Set the payment provider keys and switch payment methods on or off (Owner only)',
  'promotion.manage': 'Manage promotions, coupon codes and their redemptions',
  'customer.group.manage': 'Manage customer groups and their members',
  'loyalty.manage': "Adjust customers' loyalty points",
  'loyalty.settings.manage':
    'Change the loyalty programme settings: earn rate, redeem value, limits and expiry (Owner only)',
  'pricelist.manage': 'Manage B2B price lists and their entries (what members of customer groups pay)',
  'tax.manage': 'Manage tax rates',
  'shipping.manage': 'Manage shipping zones and pickup locations',
  'content.view': 'Read every banner, homepage section, collection and path redirect, live or not',
  'content.manage': 'Manage banners, homepage sections, collections and path redirects',
  'review.moderate':
    'Moderate customer reviews and product questions: hide and unhide them, dismiss reports, reply and answer',
  'support.message': "Read customers' support conversations, reply to them, close and reopen them",
  'user.view': 'Read customer accounts and their addresses',
  'user.manage': 'Edit, archive, restore, close and delete customer accounts',
  'customer.data.export': 'Export every customer address at once (Owner only)',
  'staff.view': 'Read staff roles, permissions and memberships',
  'staff.manage':
    "Create accounts, assign and remove staff roles, manage custom roles and staff accounts, reset a staff member's two-factor (Owner only)",
  'report.view': 'Read sales reports and the dashboard',
  'store.settings.manage': 'Change the store settings (Owner only)',
  'store.features.manage':
    'Switch store-level features such as guest checkout, loyalty or reviews on and off (Owner only)',
  'jobs.manage': 'Read and retry failed background jobs (Owner only)',
  'audit.view': 'Read the audit log: who changed what and when, with the details recorded (Owner only)',
} as const;

export type Permission = keyof typeof PERMISSION_CATALOGUE;

export const ALL_PERMISSIONS = Object.keys(PERMISSION_CATALOGUE) as Permission[];

export function isPermission(value: string): value is Permission {
  return Object.prototype.hasOwnProperty.call(PERMISSION_CATALOGUE, value);
}

/**
 * Marked "(Owner only)" in the catalogue: no other system role holds them, and a custom role holding one must require
 * two-factor authentication (UAT-123).
 */
export const OWNER_ONLY_PERMISSIONS: readonly Permission[] = [
  'payment.settings.manage',
  'loyalty.settings.manage',
  'customer.data.export',
  'staff.manage',
  'store.settings.manage',
  'store.features.manage',
  'jobs.manage',
  'audit.view',
];

export const OWNER_ROLE_KEY = 'OWNER';
export const MANAGER_ROLE_KEY = 'MANAGER';
