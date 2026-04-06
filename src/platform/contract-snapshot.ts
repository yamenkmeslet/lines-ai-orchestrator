export type PlatformCategoryUpper = 'SALON' | 'RESTAURANT' | 'SUPERMARKET';

export const AI_ALLOWED_METHODS_BY_CATEGORY: Record<PlatformCategoryUpper, readonly string[]> = {
  SALON: [
    'getSiteInfo',
    'getServices',
    'getAvailability',
    'getBarbers',
    'createBooking',
    'getLoyaltyInfo',
    'getLoyaltyRewards',
    'getData',
  ],
  RESTAURANT: [
    'getSiteInfo',
    'getAvailability',
    'createBooking',
    'getLoyaltyInfo',
    'getLoyaltyRewards',
    'createOrder',
    'getMenu',
    'getProducts',
    'getData',
  ],
  SUPERMARKET: [
    'getSiteInfo',
    'getLoyaltyInfo',
    'getLoyaltyRewards',
    'createOrder',
    'getMenu',
    'getProducts',
    'getData',
  ],
};

export const RUNTIME_SUPPORTED_METHODS_BY_CATEGORY: Record<PlatformCategoryUpper, readonly string[]> = {
  SALON: [
    'getCapabilities',
    ...AI_ALLOWED_METHODS_BY_CATEGORY.SALON,
    'createCheckoutSession',
  ],
  RESTAURANT: [
    'getCapabilities',
    ...AI_ALLOWED_METHODS_BY_CATEGORY.RESTAURANT,
    'createCheckoutSession',
  ],
  SUPERMARKET: [
    'getCapabilities',
    ...AI_ALLOWED_METHODS_BY_CATEGORY.SUPERMARKET,
    'getServices',
  ],
};
