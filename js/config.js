/**
 * KOVA Public Storefront Configuration (Phase B)
 *
 * HARD RULE 1 & 2: Zero build step. Only public non-secret configuration belongs here.
 * Paste your Supabase Project URL and anon key below (or via window.__KOVA_ENV__).
 */

// [A3] Centralized FX rate & shipping thresholds
export const USD_TO_INR = 84; // TODO: replace with live FX edge function
export const FREE_SHIPPING_THRESHOLD_USD = 100;
export const FLAT_SHIPPING_USD = 12;

export const SUPPORTED_CURRENCIES = ['USD', 'INR'];

// [A5] Default site configuration (DB-driven via site_config in Phase B)
// ISO-8601 UTC timestamp survives page reloads; set to null to hide flash banner.
export const SITE_CONFIG = {
  sale_ends_at: '2026-12-31T23:59:59Z',
  announcement: 'Free Express Shipping over {THRESHOLD} | Use code KOVA15 for 15% off',
  usd_to_inr: USD_TO_INR,
  free_shipping_threshold_usd: FREE_SHIPPING_THRESHOLD_USD,
  flat_shipping_usd: FLAT_SHIPPING_USD,
  image_upload_quality: 85,
};

// [A4] Currency-aware payment methods (PCI-safe: hosted handoff or COD only)
export const PAYMENT_METHODS_BY_CURRENCY = {
  USD: [
    {
      id: 'stripe',
      label: 'Stripe (Card)',
      badge: 'Stripe Card Checkout',
      description: 'Redirected to Stripe hosted checkout after verified order creation.',
    },
    {
      id: 'paypal',
      label: 'PayPal',
      badge: 'PayPal Express',
      description: 'Redirected to PayPal checkout after verified order creation.',
    },
  ],
  INR: [
    {
      id: 'razorpay',
      label: 'Razorpay (UPI / Card)',
      badge: 'Razorpay UPI & Card',
      description: 'Pay via UPI, Card, or NetBanking in Razorpay Checkout after order verification.',
    },
    {
      id: 'cod',
      label: 'Cash on Delivery (COD)',
      badge: 'Cash / UPI on Delivery',
      description: 'Pay via cash or UPI when your order arrives at your shipping address.',
    },
  ],
};

// [A6] Phase A local mock promo definitions (replaced by validate_promo_code RPC in Phase B)
export const LOCAL_PROMO_CODES = {
  KOVA15: {
    code: 'KOVA15',
    discount_percent: 15,
    min_order_usd: 0,
    active: true,
    expires_at: '2027-12-31T23:59:59Z',
  },
  SAVE20: {
    code: 'SAVE20',
    discount_percent: 20,
    min_order_usd: 150,
    active: true,
    expires_at: '2027-12-31T23:59:59Z',
  },
};

export const CATEGORIES = [
  {
    id: 'Electronics',
    title: 'Electronics',
    subtitle: 'Audio, desk & power',
    img: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=600&q=80',
  },
  {
    id: 'Apparel',
    title: 'Apparel',
    subtitle: 'Merino, shells & footwear',
    img: 'https://images.unsplash.com/photo-1556821840-3a63f95609a7?auto=format&fit=crop&w=600&q=80',
  },
  {
    id: 'Home',
    title: 'Home & Living',
    subtitle: 'Coffee, air & ambiance',
    img: 'https://images.unsplash.com/photo-1517668808822-9ebb02f2a0e6?auto=format&fit=crop&w=600&q=80',
  },
  {
    id: 'Carry',
    title: 'Everyday Carry',
    subtitle: 'Packs & titanium gear',
    img: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?auto=format&fit=crop&w=600&q=80',
  },
];

export const ORDER_STATUS_META = {
  pending: { label: 'Pending', badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  paid: { label: 'Paid', badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  shipped: { label: 'Shipped', badgeClass: 'bg-blue-500/15 text-blue-700 dark:text-blue-300' },
  delivered: { label: 'Delivered', badgeClass: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300' },
  cancelled: { label: 'Cancelled', badgeClass: 'bg-red-500/15 text-red-700 dark:text-red-300' },
  refunded: { label: 'Refunded', badgeClass: 'bg-zinc-500/15 text-zinc-700 dark:text-zinc-300' },
};

export const ORDER_TIMELINE_STEPS = [
  { id: 'pending', label: 'Order Placed' },
  { id: 'paid', label: 'Confirmed' },
  { id: 'shipped', label: 'Dispatched' },
  { id: 'delivered', label: 'Delivered' },
];

export const COMMON_COUNTRIES = [
  'India',
  'United States',
  'United Kingdom',
  'Canada',
  'Singapore',
  'Japan',
  'Germany',
  'Australia',
  'United Arab Emirates',
  'France',
];

export const DEFAULT_COUNTRY_BY_CURRENCY = {
  USD: 'United States',
  INR: 'India',
};

const runtimeEnv = typeof globalThis !== 'undefined' ? globalThis.__KOVA_ENV__ : null;

// Phase B: Public Supabase configuration (HARD RULE 1 & 2 — zero build step; anon key is public by design, RLS enforces access).
// Paste your Supabase Project URL and anon (public) key below, or define window.__KOVA_ENV__ before loading scripts.
// NEVER commit service_role, database passwords, or payment gateway secret keys here.
export const SUPABASE_URL = 'https://hnzxexkokgzyljoxevor.supabase.co/';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhuenhleGtva2d6eWxqb3hldm9yIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcwNzY1MzMsImV4cCI6MjExMjY1MjUzM30.eWNzho7EoaA3_veC4D_wfdg2qMvXMIRtO9TEJvnm77Y';
