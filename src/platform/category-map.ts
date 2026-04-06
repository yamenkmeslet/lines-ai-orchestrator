/**
 * Maps backend category â†’ prompt-relevant context:
 * - available window.Platform methods
 * - data shape descriptions
 * - anti-mixing rules (verbatim from lib/server/site-ai-context.ts)
 * - suggested site sections per category
 */

import { AI_ALLOWED_METHODS_BY_CATEGORY } from './contract-snapshot';

export interface CategoryPlatformContext {
  categoryLabel: string;
  customerLabel: string;
  menuLabel: string;
  bookingLabel: string;
  orderLabel: string;
  availableMethods: string[];
  methodDescriptions: string;
  suggestedSections: string[];
  antiMixingRule: string;
  antiMixingEditSummary: string;
  hasMenu: boolean;
  hasBarbers: boolean;
  hasProducts: boolean;
  hasBookings: boolean;
  hasTableBooking: boolean;
  hasOrders: boolean;
  hasLoyalty: boolean;
  hasDelivery: boolean;
}

function formatMethodCalls(category: 'SALON' | 'RESTAURANT' | 'SUPERMARKET'): string[] {
  return AI_ALLOWED_METHODS_BY_CATEGORY[category].map((method) => {
    switch (method) {
      case 'getAvailability':
        return category === 'SALON'
          ? 'window.Platform.getAvailability({ date, barberId? })'
          : 'window.Platform.getAvailability({ date })';
      case 'createBooking':
        return category === 'SALON'
          ? 'window.Platform.createBooking({ date, time, barberId?, serviceId?, name, email, phone })'
          : 'window.Platform.createBooking({ date, time, guests, name, email, phone })';
      case 'createOrder':
        return 'window.Platform.createOrder({ customerName, customerPhone, customerEmail?, items: [{ menuItemId, quantity }] })';
      default:
        return `window.Platform.${method}()`;
    }
  });
}

const RESTAURANT_CONTEXT: CategoryPlatformContext = {
  categoryLabel: 'Restaurant',
  customerLabel: 'Guest',
  menuLabel: 'Menu',
  bookingLabel: 'Book a Table',
  orderLabel: 'Place Order',
  hasMenu: true,
  hasBarbers: false,
  hasProducts: false,
  hasBookings: true,
  hasTableBooking: true,
  hasOrders: true,
  hasLoyalty: true,
  hasDelivery: true,
  availableMethods: formatMethodCalls('RESTAURANT'),
  methodDescriptions: `
window.Platform.getMenu() â†’ { categories, list } (same as runtime getMenu)
window.Platform.getProducts() â†’ { categories, list } (same shape; use for product-style labeling)
window.Platform.getAvailability({ date }) â†’ { date, availableSlots: string[] }
window.Platform.createBooking({ date, time, guests?, name, email, phone }) â†’ { success: true, booking: { id, status, startsAt, endsAt } }
window.Platform.createOrder(...) â†’ RESTAURANT: creates Order + line items; server validates menuItemId belongs to tenant and computes prices.
window.Platform.getLoyaltyInfo() â†’ { enabled, pointsPerCurrencyUnit, currencyCode, minimumRedemptionPoints }
window.Platform.getLoyaltyRewards() â†’ { rewards: [{ id, name, description, pointsRequired }] }
window.Platform.getData() â†’ { collections: [{ key, label, items: [{ payload, imageUrl }] }] }
window.Platform.getSiteInfo() â†’ { name, description, logoUrl, address, phone, email, workingHours }
window.Platform.meta â†’ { channel, version, transport, timeoutMs, frameId? } and window.Platform.getCapabilities() returns the runtime-supported methods if you need to inspect them.
IMPORTANT: Fields named "name" or "description" may be locale objects { en, ar, nl, de }.
Always render them via: window.resolveLocalizedText(value, locale) where locale = document.documentElement.lang || 'en'.
Never render them directly as {item.name} â€” that outputs [object Object] for non-string locales.`,
  suggestedSections: [
    'Hero / Landing',
    'Menu (from window.Platform.getMenu())',
    'Table Booking (from window.Platform.getAvailability + createBooking)',
    'About / Story',
    'Gallery',
    'Loyalty Program',
    'Contact / Location',
  ],
  antiMixingRule:
    'RESTAURANT only. DO NOT use: salon/barber concepts, staff appointments, barber selection, supermarket product catalog or shopping cart. USE ONLY: menu, dishes, table booking, orders, delivery.',
  antiMixingEditSummary: 'Do NOT add salon/barber or supermarket cart concepts.',
};

const SALON_CONTEXT: CategoryPlatformContext = {
  categoryLabel: 'Salon / Barbershop',
  customerLabel: 'Client',
  menuLabel: 'Services',
  bookingLabel: 'Book Appointment',
  orderLabel: 'Order',
  hasMenu: false,
  hasBarbers: true,
  hasProducts: false,
  hasBookings: true,
  hasTableBooking: false,
  hasOrders: false,
  hasLoyalty: true,
  hasDelivery: false,
  availableMethods: formatMethodCalls('SALON'),
  methodDescriptions: `
window.Platform.getServices() â†’ { category, services, list } â€” use const { services } = await ...
window.Platform.getBarbers() â†’ { barbers, list } â€” use const { barbers } = await ...
window.Platform.getAvailability({ date, barberId? }) â†’ { date, availableSlots: string[] }
window.Platform.createBooking({ date, time, barberId?, serviceId?, name, email, phone }) â†’ { success: true, booking: { id, status, startsAt, endsAt } }
window.Platform.getLoyaltyInfo() â†’ { enabled, pointsPerCurrencyUnit, currencyCode, minimumRedemptionPoints }
window.Platform.getLoyaltyRewards() â†’ { rewards: [{ id, name, description, pointsRequired }] }
window.Platform.getData() â†’ { collections: [{ key, label, items: [{ payload, imageUrl }] }] }
window.Platform.getSiteInfo() â†’ { name, description, logoUrl, address, phone, email, workingHours }
window.Platform.meta â†’ { channel, version, transport, timeoutMs, frameId? } and window.Platform.getCapabilities() returns the runtime-supported methods if you need to inspect them.
IMPORTANT: Fields named "name" or "description" may be locale objects { en, ar, nl, de }.
Always render them via: window.resolveLocalizedText(value, locale) where locale = document.documentElement.lang || 'en'.
Never render them directly as {item.name} â€” that outputs [object Object] for non-string locales.`,
  suggestedSections: [
    'Hero / Landing',
    'Services (from window.Platform.getServices())',
    'Team / Barbers (from window.Platform.getBarbers())',
    'Appointment Booking (from window.Platform.getAvailability + createBooking)',
    'About',
    'Gallery',
    'Loyalty Program',
    'Contact / Location',
  ],
  antiMixingRule:
    'SALON only. DO NOT use: restaurant menu, table booking, supermarket cart or product catalog. USE ONLY: services, appointments, barbers/staff, booking with staff or time slots.',
  antiMixingEditSummary: 'Do NOT add restaurant menu or supermarket cart concepts.',
};

const SUPERMARKET_CONTEXT: CategoryPlatformContext = {
  categoryLabel: 'Supermarket',
  customerLabel: 'Customer',
  menuLabel: 'Products',
  bookingLabel: 'Order',
  orderLabel: 'Place Order',
  hasMenu: false,
  hasBarbers: false,
  hasProducts: true,
  hasBookings: false,
  hasTableBooking: false,
  hasOrders: true,
  hasLoyalty: true,
  hasDelivery: true,
  availableMethods: formatMethodCalls('SUPERMARKET'),
  methodDescriptions: `
window.Platform.getProducts() / getMenu() â†’ returned shapes match runtime API contracts in the system prompt (objects with categories/list arrays â€” never assume a bare array).
window.Platform.getLoyaltyInfo() â†’ { enabled, pointsPerCurrencyUnit, currencyCode, minimumRedemptionPoints }
window.Platform.getLoyaltyRewards() â†’ { rewards: [{ id, name, description, pointsRequired }] }
window.Platform.createOrder(...) â†’ SUPERMARKET: creates Order + line items; server validates menuItemId belongs to tenant and computes prices.
window.Platform.getData() â†’ { collections: [{ key, label, items: [{ payload, imageUrl }] }] }
window.Platform.getSiteInfo() â†’ { name, description, logoUrl, address, phone, email, workingHours }
window.Platform.meta â†’ { channel, version, transport, timeoutMs, frameId? } and window.Platform.getCapabilities() returns the runtime-supported methods if you need to inspect them.
IMPORTANT: Fields named "name" or "description" may be locale objects { en, ar, nl, de }.
Always render them via: window.resolveLocalizedText(value, locale) where locale = document.documentElement.lang || 'en'.
Never render them directly as {item.name} â€” that outputs [object Object] for non-string locales.`,
  suggestedSections: [
    'Hero / Landing',
    'Product Catalog (from window.Platform.getProducts())',
    'Shopping Cart / Checkout',
    'Promotions / Deals (from window.Platform.getData())',
    'Loyalty Program',
    'About',
    'Contact / Delivery Info',
  ],
  antiMixingRule:
    'SUPERMARKET only. DO NOT use: table booking, barbers, staff appointments, restaurant menu. USE ONLY: products, catalog, cart, order flow, delivery.',
  antiMixingEditSummary: 'Do NOT add table booking or barber concepts.',
};

const UNKNOWN_CONTEXT: CategoryPlatformContext = {
  ...SALON_CONTEXT,
  categoryLabel: 'Business',
  antiMixingRule: 'Do not mix in concepts from other business types.',
  antiMixingEditSummary: 'Do not introduce concepts from other business types.',
};

/**
 * Returns platform context for the given backend category string.
 * Accepts 'RESTAURANT', 'SALON', 'SUPERMARKET' (case-insensitive).
 */
export function getCategoryPlatformContext(category: string): CategoryPlatformContext {
  switch (category?.toUpperCase()) {
    case 'RESTAURANT':
      return RESTAURANT_CONTEXT;
    case 'SALON':
      return SALON_CONTEXT;
    case 'SUPERMARKET':
      return SUPERMARKET_CONTEXT;
    default:
      return UNKNOWN_CONTEXT;
  }
}

/**
 * Maps backend category to lowercase frontend key.
 */
export function normalizeCategoryLower(
  category: string
): 'restaurant' | 'salon' | 'supermarket' | 'unknown' {
  switch (category?.toUpperCase()) {
    case 'RESTAURANT':
      return 'restaurant';
    case 'SALON':
      return 'salon';
    case 'SUPERMARKET':
      return 'supermarket';
    default:
      return 'unknown';
  }
}
