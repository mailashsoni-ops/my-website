/**
 * KOVA Application State Store (Phase A — Local Catalog & Mock Orders)
 *
 * Manages products, cart, wishlist, filters, currency, site config,
 * and Phase A mock order persistence (no currency arithmetic here).
 */

import {
  DEFAULT_COUNTRY_BY_CURRENCY,
  LOCAL_PROMO_CODES,
  SITE_CONFIG,
  SUPPORTED_CURRENCIES,
  USD_TO_INR,
} from './config.js';
import {
  calculateCartTotals,
  computeDynamicPriceCeilingUsd,
  computeExactDisplayTotal,
  escapeRegExp,
  formatMoney,
  getEffectivePriceUsd,
  getSavingsPercent,
  isValidEmail,
  normalizeEmail,
  normalizePaymentMethod,
  resolveFxRate,
  roundMoney,
  safeNumber,
} from './utils.js';
import { isSupabaseConfigured, supabase } from './supabase-client.js';

// Phase A seed — used as fallback when loadProducts() fails or Supabase is unconfigured.
export const INITIAL_PRODUCTS = [
  {
    id: 'kv-el-01',
    sku: 'KV-EL-01',
    slug: 'studio-anc-wireless-headphones',
    title: 'Studio ANC Wireless Headphones',
    category: 'Electronics',
    price_usd: 349.0,
    sale_price_usd: 289.0,
    on_sale: true,
    stock: 18,
    rating: 4.9,
    reviews: 312,
    badge: 'Bestseller',
    image_url: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Obsidian Black', hex: '#18181B' },
      { name: 'Warm Sand', hex: '#D6CFC2' },
      { name: 'Slate Silver', hex: '#94A3B8' },
    ],
    options: ['Standard', 'Studio Pro (+DAC)'],
    description:
      'Precision-tuned 40mm beryllium drivers with adaptive 45dB active noise cancellation and 42-hour battery life.',
    specs: [
      'Adaptive 45dB Hybrid ANC',
      '42-Hour Battery + USB-C Fast Charge',
      'Multipoint Bluetooth 5.3 & Lossless USB',
    ],
    is_bundle: false,
    active: true,
  },
  {
    id: 'kv-el-02',
    sku: 'KV-EL-02',
    slug: 'low-profile-mechanical-keyboard',
    title: 'Low-Profile Mechanical Keyboard',
    category: 'Electronics',
    price_usd: 179.0,
    sale_price_usd: null,
    on_sale: false,
    stock: 14,
    rating: 4.8,
    reviews: 184,
    badge: 'New',
    image_url: 'https://images.unsplash.com/photo-1595225476474-87563907a212?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Anodized Charcoal', hex: '#27272A' },
      { name: 'Chalk White', hex: '#F4F4F0' },
    ],
    options: ['Tactile Brown', 'Linear Red'],
    description:
      'Ultra-slim CNC-machined 75% aluminum chassis with gasket-mounted hot-swappable low-profile switches.',
    specs: [
      'CNC 6063 Aluminum Frame',
      'Tri-Mode: 2.4GHz, BT 5.1, USB-C',
      'Mac & Windows Keycaps Included',
    ],
    is_bundle: false,
    active: true,
  },
  {
    id: 'kv-el-03',
    sku: 'KV-EL-03',
    slug: 'architectural-smart-desk-lamp',
    title: 'Architectural Smart Desk Lamp',
    category: 'Electronics',
    price_usd: 159.0,
    sale_price_usd: 129.0,
    on_sale: true,
    stock: 5,
    rating: 4.7,
    reviews: 96,
    badge: 'Sale',
    image_url: 'https://images.unsplash.com/photo-1534073828943-f801091bb18c?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Matte Black', hex: '#111111' },
      { name: 'Brushed Brass', hex: '#B89B5E' },
    ],
    options: ['Standard Base', 'Desk Clamp'],
    description:
      'Cantilevered aluminum task lighting with CRI 97+ museum-grade LEDs and seamless rotary dimming.',
    specs: [
      'CRI 97+ Zero-Flicker LED',
      '2700K–6500K Tunable Color Temp',
      'Integrated 15W Qi2 Wireless Pad',
    ],
    is_bundle: false,
    active: true,
  },
  {
    id: 'kv-el-04',
    sku: 'KV-EL-04',
    slug: '100w-gan-usb-c-charger',
    title: '100W GaN USB-C Charger',
    category: 'Electronics',
    price_usd: 68.0,
    sale_price_usd: null,
    on_sale: false,
    stock: 32,
    rating: 4.9,
    reviews: 420,
    badge: 'Bestseller',
    image_url: 'https://images.unsplash.com/photo-1583863788434-e58a36330cf0?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Graphite', hex: '#3F3F46' },
      { name: 'Ceramic White', hex: '#EFEFED' },
    ],
    options: ['US/IN Plug', 'Global Travel Kit'],
    description:
      'Pocket-sized 4-port Gallium Nitride power brick capable of fast-charging two laptops simultaneously.',
    specs: [
      '3x USB-C PD 3.1 + 1x USB-A',
      'ThermalShield Real-Time Cooling',
      '45% Smaller Than Stock Bricks',
    ],
    is_bundle: false,
    active: true,
  },
  {
    id: 'kv-ap-01',
    sku: 'KV-AP-01',
    slug: 'heavyweight-merino-hoodie',
    title: 'Heavyweight Merino Hoodie',
    category: 'Apparel',
    price_usd: 175.0,
    sale_price_usd: 145.0,
    on_sale: true,
    stock: 16,
    rating: 4.8,
    reviews: 152,
    badge: 'Sale',
    image_url: 'https://images.unsplash.com/photo-1556821840-3a63f95609a7?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Heather Ash', hex: '#A1A1AA' },
      { name: 'Deep Ink', hex: '#18181B' },
      { name: 'Moss Olive', hex: '#4B5546' },
    ],
    options: ['S', 'M', 'L', 'XL'],
    description:
      '420gsm Australian merino-cotton double-knit fleece with a structured drop-shoulder silhouette.',
    specs: [
      '420gsm Merino-Cotton Loopback',
      'Naturally Odor & Wrinkle Resistant',
      'Double-Lined Structured Hood',
    ],
    is_bundle: false,
    active: true,
  },
  {
    id: 'kv-ap-02',
    sku: 'KV-AP-02',
    slug: 'weatherproof-technical-shell-jacket',
    title: 'Weatherproof Technical Shell Jacket',
    category: 'Apparel',
    price_usd: 265.0,
    sale_price_usd: null,
    on_sale: false,
    stock: 3,
    rating: 4.9,
    reviews: 88,
    badge: 'Limited',
    image_url: 'https://images.unsplash.com/photo-1591047139829-d91aecb6caea?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Carbon Black', hex: '#141416' },
      { name: 'Storm Slate', hex: '#475569' },
    ],
    options: ['S', 'M', 'L', 'XL'],
    description:
      '3-layer breathable waterproof membrane with taped seams and AquaGuard zippers for urban downpours.',
    specs: [
      '20,000mm Waterproof Rating',
      'YKK AquaGuard Sealed Zippers',
      'Packable Into Internal Chest Pocket',
    ],
    is_bundle: false,
    active: true,
  },
  {
    id: 'kv-ap-03',
    sku: 'KV-AP-03',
    slug: 'minimalist-court-leather-sneakers',
    title: 'Minimalist Court Leather Sneakers',
    category: 'Apparel',
    price_usd: 220.0,
    sale_price_usd: 185.0,
    on_sale: true,
    stock: 11,
    rating: 4.7,
    reviews: 210,
    badge: 'Sale',
    image_url: 'https://images.unsplash.com/photo-1549298916-b41d501d3772?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Triple White', hex: '#F5F5F4' },
      { name: 'Obsidian', hex: '#1C1917' },
      { name: 'Warm Clay', hex: '#C2A890' },
    ],
    options: ['UK 7', 'UK 8', 'UK 9', 'UK 10'],
    description:
      'Hand-stitched full-grain Italian nappa leather upper resting on a cushioned Margom natural rubber cupsole.',
    specs: [
      'Full-Grain LWG Certified Leather',
      'Ortholite Cushioning Footbed',
      'Waxed Cotton Laces',
    ],
    is_bundle: false,
    active: true,
  },
  {
    id: 'kv-hm-01',
    sku: 'KV-HM-01',
    slug: 'precision-pour-over-coffee-set',
    title: 'Precision Pour-Over Coffee Set',
    category: 'Home',
    price_usd: 94.0,
    sale_price_usd: null,
    on_sale: false,
    stock: 22,
    rating: 4.9,
    reviews: 167,
    badge: 'New',
    image_url: 'https://images.unsplash.com/photo-1517668808822-9ebb02f2a0e6?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Matte Obsidian', hex: '#18181B' },
      { name: 'Porcelain', hex: '#E7E5E4' },
    ],
    options: ['600ml Carafe', '900ml Carafe'],
    description:
      'Double-walled borosilicate glass server paired with a ribbed ceramic dripper for clean, balanced extraction.',
    specs: [
      'Thermal Borosilicate Glass',
      'Ribbed Ceramic Cone Dripper',
      'Includes 40 Unbleached Filters',
    ],
    is_bundle: false,
    active: true,
  },
  {
    id: 'kv-hm-02',
    sku: 'KV-HM-02',
    slug: 'matte-ceramic-aroma-diffuser',
    title: 'Matte Ceramic Aroma Diffuser',
    category: 'Home',
    price_usd: 95.0,
    sale_price_usd: 78.0,
    on_sale: true,
    stock: 0,
    rating: 4.6,
    reviews: 134,
    badge: 'Sale',
    image_url: 'https://images.unsplash.com/photo-1602928321679-560bb453f190?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Stone White', hex: '#EAE8E3' },
      { name: 'Terracotta', hex: '#C86D51' },
      { name: 'Charcoal', hex: '#292524' },
    ],
    options: ['Diffuser Only', '+ Cedarwood Oil'],
    description:
      'Hand-finished stoneware ultrasonic diffuser that scents up to 500 sq ft with whisper-quiet mist.',
    specs: [
      'Hand-Finished Matte Stoneware',
      '4-Hour Continuous / 8-Hour Intermittent',
      'Auto Shut-Off Safety Sensor',
    ],
    is_bundle: false,
    active: true,
  },
  {
    id: 'kv-hm-03',
    sku: 'KV-HM-03',
    slug: 'hepa-smart-air-purifier',
    title: 'HEPA Smart Air Purifier',
    category: 'Home',
    price_usd: 279.0,
    sale_price_usd: 239.0,
    on_sale: true,
    stock: 9,
    rating: 4.8,
    reviews: 109,
    badge: 'Sale',
    image_url: 'https://images.unsplash.com/photo-1585771724684-38269d6639fd?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Nordic White', hex: '#F4F4F5' },
      { name: 'Matte Graphite', hex: '#27272A' },
    ],
    options: ['Standard (500 sq ft)', 'Pro (900 sq ft)'],
    description:
      'Cylindrical 360° intake purifier with medical-grade H13 True HEPA and activated carbon filtration.',
    specs: [
      'Captures 99.97% of 0.3µm Particles',
      '21dB Whisper Sleep Mode',
      'Real-Time PM2.5 Laser Sensor',
    ],
    is_bundle: false,
    active: true,
  },
  {
    id: 'kv-cr-01',
    sku: 'KV-CR-01',
    slug: 'ballistic-tech-daypack',
    title: 'Ballistic Tech Daypack',
    category: 'Carry',
    price_usd: 189.0,
    sale_price_usd: null,
    on_sale: false,
    stock: 20,
    rating: 4.9,
    reviews: 276,
    badge: 'Bestseller',
    image_url: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Ballistic Black', hex: '#111111' },
      { name: 'Ranger Olive', hex: '#3F4A3C' },
    ],
    options: ['20L Compact', '26L Travel'],
    description:
      '1680D Cordura ballistic nylon pack with suspended 16" laptop vault, magnetic sternum strap, and luggage pass-through.',
    specs: [
      '1680D Waterproof Cordura Nylon',
      'Suspended 16" Laptop Compartment',
      'Hidden Passport & AirTag Pocket',
    ],
    is_bundle: false,
    active: true,
  },
  {
    id: 'kv-cr-02',
    sku: 'KV-CR-02',
    slug: 'titanium-vacuum-flask',
    title: 'Titanium Vacuum Flask',
    category: 'Carry',
    price_usd: 62.0,
    sale_price_usd: 50.0,
    on_sale: true,
    stock: 27,
    rating: 4.8,
    reviews: 198,
    badge: 'Sale',
    image_url: 'https://images.unsplash.com/photo-1602143407151-7111542de6e8?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Raw Titanium', hex: '#9CA3AF' },
      { name: 'Matte Black', hex: '#18181B' },
      { name: 'Vermilion', hex: '#FF4D1C' },
    ],
    options: ['500ml', '750ml'],
    description:
      'Featherweight Grade-1 titanium vacuum flask that leaves zero metallic aftertaste and keeps drinks cold for 24h.',
    specs: [
      'Pure Grade-1 Titanium Interior',
      '24h Cold / 12h Hot Insulation',
      'Leakproof Silicone-Sealed Cap',
    ],
    is_bundle: false,
    active: true,
  },
  // [A7] Verified bundle product row kept unified with catalog, cart, and server-side checkout
  {
    id: 'kv-bd-01',
    sku: 'KV-BD-01',
    slug: 'work-and-travel-kit',
    title: 'Work & Travel Kit',
    category: 'Carry',
    price_usd: 528.0,
    sale_price_usd: 422.4,
    on_sale: true,
    stock: 8,
    rating: 4.9,
    reviews: 64,
    badge: 'Bundle',
    image_url: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?auto=format&fit=crop&w=800&q=80',
    colors: [
      { name: 'Obsidian Set', hex: '#111111' },
      { name: 'Olive & Sand', hex: '#3F4A3C' },
    ],
    options: ['20L Daypack + 500ml Flask', '26L Travel + 750ml Flask'],
    description:
      'Curated deep-work and transit set combining the Studio ANC Wireless Headphones, Ballistic Tech Daypack, and Titanium Vacuum Flask at 20% bundle savings.',
    specs: [
      'Studio ANC Wireless Headphones ($289 value)',
      'Ballistic Tech Daypack ($189 value)',
      'Titanium Vacuum Flask ($50 value)',
    ],
    is_bundle: true,
    active: true,
  },
];

// Phase B: real orders live in Postgres; mock order demo aligns with Guest Order Lookup helper in Phase A offline mode.
const SEEDED_MOCK_ORDERS = [
  {
    order_number: 'KOVA-20261213-1042',
    customer_name: 'Aarav Mehta',
    customer_email: 'demo@kova.store',
    customer_phone: '+91 98765 43210',
    shipping_address: {
      address: '402 Pali Hill, Bandra West',
      city: 'Mumbai',
      postal: '400050',
      country: 'India',
    },
    payment_method: 'stripe',
    display_currency: 'USD',
    exchange_rate_snapshot: USD_TO_INR,
    subtotal_usd: 339.0,
    discount_usd: 50.85,
    shipping_usd: 0.0,
    total_usd: 288.15,
    display_total: 288.15,
    promo_code: 'KOVA15',
    status: 'shipped',
    items_json: [
      {
        product_id: 'kv-el-01',
        sku: 'KV-EL-01',
        title: 'Studio ANC Wireless Headphones',
        variant: 'Obsidian Black / Standard',
        qty: 1,
        unit_price_usd: 289.0,
        line_total_usd: 289.0,
      },
      {
        product_id: 'kv-cr-02',
        sku: 'KV-CR-02',
        title: 'Titanium Vacuum Flask',
        variant: 'Raw Titanium / 500ml',
        qty: 1,
        unit_price_usd: 50.0,
        line_total_usd: 50.0,
      },
    ],
    created_at: '2026-12-13T10:30:00.000Z',
  },
];

function safeReadStorage(key, fallback, storageType = 'local') {
  try {
    const store = storageType === 'session' ? globalThis.sessionStorage : globalThis.localStorage;
    if (!store) return fallback;
    const raw = store.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function safeWriteStorage(key, value, storageType = 'local') {
  try {
    const store = storageType === 'session' ? globalThis.sessionStorage : globalThis.localStorage;
    if (!store) return;
    if (value === null || value === undefined) {
      store.removeItem(key);
      return;
    }
    store.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function safeReadString(key, fallback, storageType = 'local') {
  try {
    const store = storageType === 'session' ? globalThis.sessionStorage : globalThis.localStorage;
    if (!store) return fallback;
    const val = store.getItem(key);
    return val !== null ? val : fallback;
  } catch {
    return fallback;
  }
}

function safeWriteString(key, value, storageType = 'local') {
  try {
    const store = storageType === 'session' ? globalThis.sessionStorage : globalThis.localStorage;
    if (!store) return;
    store.setItem(key, value);
  } catch {
    // Ignore storage quota errors
  }
}

function resolveInitialTheme() {
  const stored = safeReadString('kova_theme', '');
  if (stored === 'dark' || stored === 'light') return stored;
  try {
    if (globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // Ignore matchMedia errors
  }
  return 'light';
}

const initialCurrencyRaw = safeReadString('kova_currency', 'USD');
const initialCurrency = SUPPORTED_CURRENCIES.includes(initialCurrencyRaw) ? initialCurrencyRaw : 'USD';
const initialTheme = resolveInitialTheme();
const storedDraft = safeReadStorage('kova_checkout_draft', null, 'session');

export const state = {
  currency: initialCurrency,
  theme: initialTheme,
  dismissedAnnouncementText: safeReadString('kova_dismissed_announcement', '', 'session'),
  siteConfig: { ...SITE_CONFIG },
  products: INITIAL_PRODUCTS.map((p) => ({ ...p })),
  catalogLoading: false,
  catalogSource: isSupabaseConfigured ? 'loading' : 'local',
  catalogError: null,
  category: 'All',
  search: '',
  priceCeiling: computeDynamicPriceCeilingUsd(INITIAL_PRODUCTS),
  maxPriceUSD: computeDynamicPriceCeilingUsd(INITIAL_PRODUCTS).max,
  saleOnly: false,
  inStockOnly: false,
  sort: 'featured',
  activeColors: {},
  cart: [],
  wishlist: [],
  recentlyViewed: [],
  promo: null, // [A6] Single promo object or null
  checkout: {
    step: 1,
    paymentMethod: normalizePaymentMethod('', initialCurrency),
    form: {
      name: storedDraft?.name || '',
      email: storedDraft?.email || '',
      phone: storedDraft?.phone || '',
      address: storedDraft?.address || '',
      city: storedDraft?.city || '',
      postal: storedDraft?.postal || '',
      country: storedDraft?.country || DEFAULT_COUNTRY_BY_CURRENCY[initialCurrency] || 'India',
    },
    lastOrder: null,
  },
  mockOrders: [...SEEDED_MOCK_ORDERS],
  recentOrders: safeReadStorage('kova_recent_orders', [], 'session'),
};

function sanitizeStoredPromo(rawPromo) {
  if (!rawPromo || typeof rawPromo !== 'object' || !rawPromo.code) return null;
  const code = String(rawPromo.code).trim().toUpperCase();
  const discountPercent = safeNumber(rawPromo.discount_percent, 0);
  const minOrderUsd = Math.max(0, safeNumber(rawPromo.min_order_usd, 0));
  if (!code || discountPercent <= 0 || discountPercent > 100) return null;
  return {
    code,
    discount_percent: discountPercent,
    min_order_usd: minOrderUsd,
    active: true,
    expires_at: rawPromo.expires_at || null,
  };
}

/**
 * Reconciles cart, wishlist, recently-viewed, and promo state against the currently
 * loaded catalog without prematurely wiping storage before remote products arrive.
 * @param {{ rawCart?: Array, rawWishlist?: Array, rawRecent?: Array, rawPromo?: object|null, persist?: boolean }} [opts]
 * @returns {{ adjustments: string[] }}
 */
export function reconcileCatalogCollections({
  rawCart = state.cart,
  rawWishlist = state.wishlist,
  rawRecent = state.recentlyViewed,
  rawPromo = state.promo,
  persist = true,
} = {}) {
  const adjustments = [];
  const activeIds = new Set(getActiveProducts().map((p) => p.id));

  state.products.forEach((p) => {
    if (!(p.id in state.activeColors)) {
      state.activeColors[p.id] = 0;
    }
  });

  if (Array.isArray(rawWishlist)) {
    const seenWish = new Set();
    state.wishlist = rawWishlist.filter((id) => {
      if (typeof id !== 'string' || !activeIds.has(id) || seenWish.has(id)) return false;
      seenWish.add(id);
      return true;
    });
  }

  if (Array.isArray(rawRecent)) {
    const seenRecent = new Set();
    state.recentlyViewed = rawRecent
      .filter((id) => {
        if (typeof id !== 'string' || !activeIds.has(id) || seenRecent.has(id)) return false;
        seenRecent.add(id);
        return true;
      })
      .slice(0, 6);
  }

  if (Array.isArray(rawCart)) {
    const sanitized = [];
    for (const item of rawCart) {
      if (!item || typeof item !== 'object') continue;
      const prod = getProductById(item.id);
      if (!prod || prod.active === false) {
        if (item.title) adjustments.push(`Removed unavailable item: ${item.title}`);
        continue;
      }
      if (prod.stock <= 0) {
        adjustments.push(`Removed out-of-stock item: ${prod.title}`);
        continue;
      }
      const usedElsewhere = sanitized
        .filter((x) => x.id === prod.id)
        .reduce((s, x) => s + x.qty, 0);
      const maxAllowed = Math.max(0, prod.stock - usedElsewhere);
      const requestedQty = Math.max(1, Math.floor(safeNumber(item.qty, 1)));
      const qty = Math.min(maxAllowed, requestedQty);
      if (qty <= 0) {
        adjustments.push(`Adjusted cart for ${prod.title} due to stock limits.`);
        continue;
      }
      if (qty < requestedQty) {
        adjustments.push(`${prod.title} quantity adjusted to available stock (${qty}).`);
      }
      sanitized.push({
        key: String(item.key || `${prod.id}__default`),
        id: prod.id,
        sku: prod.sku,
        title: prod.title,
        variant: String(item.variant || `${prod.colors?.[0]?.name || 'Default'} / ${prod.options?.[0] || 'Standard'}`),
        effective_price_usd: getEffectivePriceUsd(prod),
        image_url: prod.image_url,
        qty,
      });
    }
    state.cart = sanitized;
  }

  state.promo = sanitizeStoredPromo(rawPromo);
  if (state.promo && !isSupabaseConfigured) {
    const localDef = LOCAL_PROMO_CODES[state.promo.code];
    if (!localDef || !localDef.active || (localDef.expires_at && Date.parse(localDef.expires_at) <= Date.now())) {
      state.promo = null;
    } else {
      state.promo = { ...localDef };
    }
  }
  const promoNotice = revalidateActivePromo();
  if (promoNotice) adjustments.push(promoNotice);

  if (persist) {
    persistState();
  }
  return { adjustments };
}

function initStoreCollections() {
  const storedWishlist = safeReadStorage('kova_wishlist', []);
  const storedCart = safeReadStorage('kova_cart', []);
  const storedRecent = safeReadStorage('kova_recently_viewed', []);
  const storedPromo = safeReadStorage('kova_promo', null);

  // When Supabase is configured, keep raw storage untouched until loadProducts() resolves
  reconcileCatalogCollections({
    rawCart: storedCart,
    rawWishlist: storedWishlist,
    rawRecent: storedRecent,
    rawPromo: storedPromo,
    persist: !isSupabaseConfigured,
  });

  const storedOrders = safeReadStorage('kova_mock_orders', [], 'session');
  if (Array.isArray(storedOrders) && storedOrders.length > 0) {
    const seen = new Set(state.mockOrders.map((o) => o.order_number));
    for (const o of storedOrders) {
      if (o && o.order_number && !seen.has(o.order_number)) {
        state.mockOrders.push(o);
        seen.add(o.order_number);
      }
    }
  }

  if (!Array.isArray(state.recentOrders)) {
    state.recentOrders = [];
  }
}

initStoreCollections();

export function persistState() {
  safeWriteStorage('kova_cart', state.cart);
  safeWriteStorage('kova_wishlist', state.wishlist);
  safeWriteStorage('kova_recently_viewed', state.recentlyViewed);
  safeWriteStorage('kova_promo', state.promo);
  safeWriteString('kova_currency', state.currency);
  safeWriteString('kova_theme', state.theme);
}

export function saveCheckoutDraft() {
  safeWriteStorage('kova_checkout_draft', state.checkout.form, 'session');
}

export function clearCheckoutDraft() {
  state.checkout.form = {
    name: '',
    email: '',
    phone: '',
    address: '',
    city: '',
    postal: '',
    country: DEFAULT_COUNTRY_BY_CURRENCY[state.currency] || 'India',
  };
  safeWriteStorage('kova_checkout_draft', null, 'session');
}

export function dismissAnnouncement(rawText = state.siteConfig?.announcement) {
  const clean = String(rawText || '').trim();
  state.dismissedAnnouncementText = clean;
  safeWriteString('kova_dismissed_announcement', clean, 'session');
}

export function isAnnouncementDismissed() {
  const current = String(state.siteConfig?.announcement || '').trim();
  if (!current) return true;
  return Boolean(state.dismissedAnnouncementText) && state.dismissedAnnouncementText === current;
}

export function recordRecentlyViewed(productId) {
  const prod = getProductById(productId);
  if (!prod || prod.active === false) return;
  state.recentlyViewed = [productId, ...state.recentlyViewed.filter((id) => id !== productId)].slice(0, 6);
  persistState();
}

function recordRecentOrder(order) {
  if (!order || !order.order_number) return;
  const entry = {
    order_number: order.order_number,
    customer_email: normalizeEmail(order.customer_email || state.checkout.form.email),
    total_usd: safeNumber(order.total_usd, 0),
    display_currency: order.display_currency || state.currency,
    status: order.status || 'pending',
    created_at: order.created_at || new Date().toISOString(),
  };
  state.recentOrders = [entry, ...state.recentOrders.filter((o) => o.order_number !== entry.order_number)].slice(0, 5);
  safeWriteStorage('kova_recent_orders', state.recentOrders, 'session');
}

function persistMockOrders() {
  safeWriteStorage('kova_mock_orders', state.mockOrders, 'session');
}

export function getActiveProducts() {
  return state.products.filter((p) => p && p.active !== false);
}

export function getProductById(productId) {
  return state.products.find((p) => p.id === productId) || null;
}

export function getBundleProduct() {
  return getActiveProducts().find((p) => p.is_bundle) || null;
}

function normalizeRow(row) {
  const priceUsd = Number(row.price_usd);
  const salePriceUsd =
    row.sale_price_usd !== null && row.sale_price_usd !== undefined
      ? Number(row.sale_price_usd)
      : null;

  return {
    id: String(row.id),
    sku: row.sku ?? '',
    slug: row.slug ?? '',
    title: row.title ?? '',
    description: row.description ?? '',
    category: row.category ?? '',
    price_usd: Number.isFinite(priceUsd) ? priceUsd : 0,
    sale_price_usd: salePriceUsd !== null && Number.isFinite(salePriceUsd) ? salePriceUsd : null,
    on_sale: Boolean(row.on_sale),
    stock: Number.isFinite(Number(row.stock)) ? Number(row.stock) : 0,
    image_url: row.image_url ?? '',
    rating:
      row.rating !== null && row.rating !== undefined && Number.isFinite(Number(row.rating))
        ? Number(row.rating)
        : 5.0,
    reviews: Number.isFinite(Number(row.reviews)) ? Number(row.reviews) : 0,
    badge: row.badge ?? null,
    colors: Array.isArray(row.colors) ? row.colors : [],
    options: Array.isArray(row.options) ? row.options : [],
    specs: Array.isArray(row.specs) ? row.specs : [],
    is_bundle: Boolean(row.is_bundle),
    active: row.active !== false,
  };
}

let hasFinalizedInitialCatalogLoad = !isSupabaseConfigured;

/**
 * Loads active product catalog from Supabase and updates state.products.
 * Keeps existing mock fallback products if unconfigured or if the query fails.
 */
export async function loadProducts() {
  if (!isSupabaseConfigured || !supabase) {
    state.catalogSource = 'local';
    state.catalogError = null;
    hasFinalizedInitialCatalogLoad = true;
    return { ok: false, skipped: true, adjustments: [] };
  }

  try {
    const { data, error } = await supabase
      .from('products')
      .select('*')
      .eq('active', true)
      .order('sku');

    if (error) {
      console.error('[KOVA] loadProducts failed:', error);
      state.catalogSource = 'fallback';
      state.catalogError = 'Offline — showing cached catalog; live checkout and order tracking require reconnection.';
      const res = finalizeCatalogReconciliation();
      return { ok: false, error, adjustments: res.adjustments };
    }

    const rows = Array.isArray(data) ? data : [];
    state.products = rows.map(normalizeRow);
    state.catalogSource = 'supabase';
    state.catalogError = null;
    const res = finalizeCatalogReconciliation();
    refreshPriceCeiling(false);
    return { ok: true, count: rows.length, adjustments: res.adjustments };
  } catch (error) {
    console.error('[KOVA] loadProducts error:', error);
    state.catalogSource = 'fallback';
    state.catalogError = 'Offline — showing cached catalog; live checkout and order tracking require reconnection.';
    const res = finalizeCatalogReconciliation();
    return { ok: false, error, adjustments: res.adjustments };
  }
}

function finalizeCatalogReconciliation() {
  if (!hasFinalizedInitialCatalogLoad) {
    hasFinalizedInitialCatalogLoad = true;
    return reconcileCatalogCollections({
      rawCart: safeReadStorage('kova_cart', state.cart),
      rawWishlist: safeReadStorage('kova_wishlist', state.wishlist),
      rawRecent: safeReadStorage('kova_recently_viewed', state.recentlyViewed),
      rawPromo: safeReadStorage('kova_promo', state.promo),
      persist: true,
    });
  }
  return reconcileCatalogCollections({ persist: true });
}

/**
 * Loads singleton site_config row from Supabase and merges into state.siteConfig.
 * Preserves SITE_CONFIG defaults if unconfigured or if the query fails.
 */
export async function loadSiteConfig() {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, skipped: true };
  }

  try {
    const { data, error } = await supabase
      .from('site_config')
      .select('usd_to_inr, free_shipping_threshold_usd, flat_shipping_usd, sale_ends_at, announcement, image_upload_quality')
      .eq('id', 1)
      .limit(1);

    if (error) {
      console.error('[KOVA] loadSiteConfig failed:', error);
      return { ok: false, error };
    }

    const row = Array.isArray(data) ? data[0] : null;
    if (row) {
      state.siteConfig = {
        ...state.siteConfig,
        usd_to_inr: safeNumber(row.usd_to_inr, SITE_CONFIG.usd_to_inr),
        free_shipping_threshold_usd: safeNumber(
          row.free_shipping_threshold_usd,
          SITE_CONFIG.free_shipping_threshold_usd
        ),
        flat_shipping_usd: safeNumber(row.flat_shipping_usd, SITE_CONFIG.flat_shipping_usd),
        sale_ends_at: row.sale_ends_at !== undefined ? row.sale_ends_at : state.siteConfig.sale_ends_at,
        announcement: row.announcement !== undefined ? row.announcement : state.siteConfig.announcement,
        image_upload_quality: safeNumber(row.image_upload_quality, SITE_CONFIG.image_upload_quality),
      };
    }
    return { ok: true, config: state.siteConfig };
  } catch (error) {
    console.error('[KOVA] loadSiteConfig error:', error);
    return { ok: false, error };
  }
}

/**
 * [A2] Recomputes dynamic price ceiling when products load or change.
 * Preserves user selection unless it was at the old ceiling or exceeds the new one.
 */
export function refreshPriceCeiling(forceResetToMax = false) {
  const prevCeiling = state.priceCeiling.max;
  const next = computeDynamicPriceCeilingUsd(getActiveProducts());
  state.priceCeiling = next;
  if (next.isEmpty) {
    state.maxPriceUSD = next.max;
    return;
  }
  if (forceResetToMax || state.maxPriceUSD >= prevCeiling || state.maxPriceUSD > next.max) {
    state.maxPriceUSD = next.max;
  }
}

/**
 * [A3][A4] Switches display currency and automatically resets invalid payment methods.
 */
export function setCurrency(nextCurrency) {
  if (!SUPPORTED_CURRENCIES.includes(nextCurrency)) return state.currency;
  state.currency = nextCurrency;
  state.checkout.paymentMethod = normalizePaymentMethod(state.checkout.paymentMethod, nextCurrency);
  persistState();
  return state.currency;
}

export function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  persistState();
  return state.theme;
}

/**
 * [A6] Returns total quantity in cart across all variants of a product ID.
 */
export function getProductCartQty(productId) {
  return state.cart
    .filter((item) => item.id === productId)
    .reduce((sum, item) => sum + Math.max(0, Math.floor(safeNumber(item.qty, 0))), 0);
}

/**
 * [A6] Computes remaining available stock for a product given current cart contents.
 */
export function getRemainingStock(productId) {
  const prod = getProductById(productId);
  if (!prod || prod.active === false) return 0;
  const stock = Math.max(0, Math.floor(safeNumber(prod.stock, 0)));
  return Math.max(0, stock - getProductCartQty(productId));
}

function revalidateActivePromo() {
  if (!state.promo) return null;
  const totals = getCartTotals();
  if (totals.subtotalUsd === 0 || totals.subtotalUsd < safeNumber(state.promo.min_order_usd, 0)) {
    const removedCode = state.promo.code;
    const minUsd = safeNumber(state.promo.min_order_usd, 0);
    state.promo = null;
    if (totals.subtotalUsd > 0 && minUsd > 0) {
      return `${removedCode} removed (requires minimum ${formatMoney(minUsd, state.currency, state.siteConfig.usd_to_inr)})`;
    }
    return null;
  }
  return null;
}

/**
 * [A6] Adds item to cart with strict integer qty validation and stock clamping.
 */
export function addToCart(productId, colorName, optionName, requestedQty = 1) {
  const prod = getProductById(productId);
  if (!prod || prod.active === false) {
    return { ok: false, reason: 'Product is currently unavailable.' };
  }
  const stock = Math.max(0, Math.floor(safeNumber(prod.stock, 0)));
  if (stock === 0) {
    return { ok: false, outOfStock: true, reason: `${prod.title} is out of stock.` };
  }

  const cleanQty = Math.max(1, Math.floor(safeNumber(requestedQty, 1)));
  const remaining = getRemainingStock(productId);
  if (remaining <= 0) {
    return {
      ok: false,
      maxedOut: true,
      stock,
      reason: `Maximum available stock (${stock}) for ${prod.title} is already in your cart.`,
    };
  }

  const addQty = Math.min(cleanQty, remaining);
  const clamped = addQty < cleanQty;

  const safeColor = colorName || prod.colors?.[0]?.name || 'Default';
  const safeOption = optionName || prod.options?.[0] || 'Standard';
  const key = `${prod.id}__${safeColor}__${safeOption}`;
  const existing = state.cart.find((item) => item.key === key);

  if (existing) {
    existing.qty += addQty;
    existing.effective_price_usd = getEffectivePriceUsd(prod);
  } else {
    state.cart.push({
      key,
      id: prod.id,
      sku: prod.sku,
      title: prod.title,
      variant: `${safeColor} / ${safeOption}`,
      effective_price_usd: getEffectivePriceUsd(prod),
      image_url: prod.image_url,
      qty: addQty,
    });
  }

  persistState();
  return {
    ok: true,
    product: prod,
    addedQty: addQty,
    clamped,
    stock,
    remainingAfter: remaining - addQty,
  };
}

/**
 * [A6] Increments or decrements a cart line item cleanly while enforcing stock ceiling.
 */
export function updateCartQty(key, delta) {
  const idx = state.cart.findIndex((c) => c.key === key);
  if (idx === -1) return { ok: false };

  const item = state.cart[idx];
  const prod = getProductById(item.id);
  const nextQty = Math.floor(safeNumber(item.qty, 1)) + Math.trunc(safeNumber(delta, 0));

  if (nextQty <= 0) {
    state.cart.splice(idx, 1);
    const promoClearedReason = revalidateActivePromo();
    persistState();
    return { ok: true, removed: true, promoClearedReason };
  }

  if (!prod || prod.stock <= 0) {
    state.cart.splice(idx, 1);
    const promoClearedReason = revalidateActivePromo();
    persistState();
    return { ok: false, removed: true, reason: 'Item is out of stock and was removed.', promoClearedReason };
  }

  const otherVariantsQty = state.cart
    .filter((c) => c.id === item.id && c.key !== key)
    .reduce((sum, c) => sum + c.qty, 0);
  const maxForLine = Math.max(0, prod.stock - otherVariantsQty);

  if (nextQty > maxForLine) {
    item.qty = maxForLine;
    persistState();
    return {
      ok: false,
      maxedOut: true,
      stock: prod.stock,
      reason: `Only ${prod.stock} unit(s) of ${prod.title} available.`,
    };
  }

  item.qty = nextQty;
  item.effective_price_usd = getEffectivePriceUsd(prod);
  const promoClearedReason = revalidateActivePromo();
  persistState();
  return { ok: true, qty: nextQty, maxedOut: nextQty === maxForLine, stock: prod.stock, promoClearedReason };
}

export function removeCartItem(key) {
  state.cart = state.cart.filter((c) => c.key !== key);
  const promoClearedReason = revalidateActivePromo();
  persistState();
  return { ok: true, promoClearedReason };
}

export function clearCart() {
  state.cart = [];
  state.promo = null;
  persistState();
  return { ok: true };
}

export function moveCartItemToWishlist(key) {
  const item = state.cart.find((c) => c.key === key);
  if (!item) return { ok: false };
  const prod = getProductById(item.id);
  if (prod && !state.wishlist.includes(prod.id)) {
    state.wishlist.push(prod.id);
  }
  state.cart = state.cart.filter((c) => c.key !== key);
  const promoClearedReason = revalidateActivePromo();
  persistState();
  return { ok: true, product: prod, promoClearedReason };
}

export function addAllWishlistToCart() {
  let addedCount = 0;
  let skippedCount = 0;
  const toKeepInWishlist = [];

  for (const pid of state.wishlist) {
    const prod = getProductById(pid);
    if (!prod || prod.active === false || prod.stock <= 0) {
      skippedCount += 1;
      toKeepInWishlist.push(pid);
      continue;
    }
    const res = addToCart(
      pid,
      prod.colors?.[0]?.name || 'Default',
      prod.options?.[0] || 'Standard',
      1
    );
    if (res.ok) {
      addedCount += 1;
    } else {
      skippedCount += 1;
      toKeepInWishlist.push(pid);
    }
  }

  state.wishlist = toKeepInWishlist;
  persistState();
  return { addedCount, skippedCount };
}

export function getCartTotals() {
  return calculateCartTotals({
    items: state.cart,
    promo: state.promo,
    currency: state.currency,
    siteConfig: state.siteConfig,
  });
}

/**
 * [A6] Validates & applies a single promo code (replaces any existing code, never stacks).
 */
export function applyLocalPromoCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) {
    return { ok: false, reason: 'Enter a promo code.' };
  }

  const promo = LOCAL_PROMO_CODES[code];
  if (!promo || !promo.active) {
    return { ok: false, reason: `Code "${code}" is invalid or inactive.` };
  }
  if (promo.expires_at && Date.parse(promo.expires_at) <= Date.now()) {
    return { ok: false, reason: `Code "${code}" has expired.` };
  }

  const { subtotalUsd } = getCartTotals();
  if (subtotalUsd <= 0) {
    return { ok: false, reason: 'Add items to your cart before applying a promo code.' };
  }
  if (subtotalUsd < promo.min_order_usd) {
    return {
      ok: false,
      reason: `${code} requires a subtotal of at least ${formatMoney(
        promo.min_order_usd,
        state.currency,
        state.siteConfig.usd_to_inr
      )}.`,
    };
  }

  const previousCode = state.promo?.code || null;
  state.promo = { ...promo };
  persistState();
  return {
    ok: true,
    promo: state.promo,
    replacedCode: previousCode && previousCode !== code ? previousCode : null,
  };
}

function mapPromoReasonToMessage(data, code) {
  const reason = data?.reason || '';
  switch (reason) {
    case 'EMPTY_CODE':
      return 'Enter a promo code.';
    case 'PROMO_INVALID':
      return `Code "${code}" is invalid or inactive.`;
    case 'PROMO_EXPIRED':
      return `Code "${code}" has expired.`;
    case 'PROMO_MAX_USES':
      return `Code "${code}" has reached its usage limit.`;
    case 'PROMO_MIN_ORDER': {
      const minUsd = Number(data?.min_order_usd) || 0;
      return `${code} requires a subtotal of at least ${formatMoney(
        minUsd,
        state.currency,
        state.siteConfig.usd_to_inr
      )}.`;
    }
    default:
      return 'Promo code could not be applied.';
  }
}

/**
 * Validates and applies a promo code via Supabase RPC, falling back to local
 * mock validation when Supabase is unconfigured.
 */
export async function applyPromoCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) {
    return { ok: false, reason: 'Enter a promo code.' };
  }

  if (!isSupabaseConfigured || !supabase) {
    return applyLocalPromoCode(rawCode);
  }

  const { subtotalUsd } = getCartTotals();
  if (subtotalUsd <= 0) {
    return { ok: false, reason: 'Add items to your cart before applying a promo code.' };
  }

  try {
    const { data, error } = await supabase.rpc('validate_promo_code', {
      p_code: code,
      p_subtotal_usd: subtotalUsd,
    });

    if (error || !data || typeof data !== 'object') {
      console.error('[KOVA] validate_promo_code RPC error:', error);
      return { ok: false, reason: 'Could not validate promo code. Try again.' };
    }

    if (data.valid !== true) {
      return { ok: false, reason: mapPromoReasonToMessage(data, code) };
    }

    const discountPercent = Number(data.discount_percent);
    const minOrderUsd = Number(data.min_order_usd ?? 0);
    if (!Number.isFinite(discountPercent) || discountPercent <= 0) {
      return { ok: false, reason: 'Promo code could not be applied.' };
    }

    const resolvedCode = String(data.code || code).trim().toUpperCase();
    const previousCode = state.promo?.code || null;
    state.promo = {
      code: resolvedCode,
      discount_percent: discountPercent,
      min_order_usd: Number.isFinite(minOrderUsd) && minOrderUsd >= 0 ? minOrderUsd : 0,
      active: true,
    };
    persistState();

    return {
      ok: true,
      promo: state.promo,
      replacedCode: previousCode && previousCode !== resolvedCode ? previousCode : null,
    };
  } catch (err) {
    console.error('[KOVA] applyPromoCode network error:', err);
    return { ok: false, reason: 'Could not validate promo code. Try again.' };
  }
}

export function removePromoCode() {
  const prev = state.promo?.code || null;
  state.promo = null;
  persistState();
  return prev;
}

/**
 * Re-verifies a persisted promo code against Supabase RPC when online.
 */
export async function syncStoredPromoWithServer() {
  if (!state.promo || !isSupabaseConfigured || !supabase) return null;
  const code = state.promo.code;
  const res = await applyPromoCode(code);
  if (!res.ok) {
    state.promo = null;
    persistState();
    return res.reason || `Promo ${code} is no longer valid and was removed.`;
  }
  return null;
}

export function toggleWishlist(productId) {
  const prod = getProductById(productId);
  if (!prod) return { added: false };
  const idx = state.wishlist.indexOf(productId);
  let added = false;
  if (idx > -1) {
    state.wishlist.splice(idx, 1);
  } else {
    state.wishlist.push(productId);
    added = true;
  }
  persistState();
  return { added, product: prod };
}

/**
 * [A6] Filters and stably sorts catalog products with regex-escaped search.
 */
export function getFilteredCatalogProducts() {
  const active = getActiveProducts();
  const q = state.search.trim();
  const searchRegex = q ? new RegExp(escapeRegExp(q), 'i') : null;

  const filtered = active.filter((p) => {
    if (state.category !== 'All' && p.category !== state.category) return false;
    if (getEffectivePriceUsd(p) > state.maxPriceUSD) return false;
    if (state.saleOnly && !p.on_sale) return false;
    if (state.inStockOnly && safeNumber(p.stock, 0) <= 0) return false;
    if (searchRegex) {
      const searchable = [
        p.title || '',
        p.category || '',
        p.sku || '',
        p.description || '',
        p.badge || '',
        ...(Array.isArray(p.options) ? p.options : []),
        ...(Array.isArray(p.specs) ? p.specs : []),
      ].join(' ');
      if (!searchRegex.test(searchable)) return false;
    }
    return true;
  });

  // Explicit stable sort via original index tie-breaker
  const decorated = filtered.map((product, originalIndex) => ({ product, originalIndex }));
  decorated.sort((a, b) => {
    const pa = a.product;
    const pb = b.product;
    if (state.sort === 'price-asc') {
      const diff = getEffectivePriceUsd(pa) - getEffectivePriceUsd(pb);
      return diff !== 0 ? diff : a.originalIndex - b.originalIndex;
    }
    if (state.sort === 'price-desc') {
      const diff = getEffectivePriceUsd(pb) - getEffectivePriceUsd(pa);
      return diff !== 0 ? diff : a.originalIndex - b.originalIndex;
    }
    if (state.sort === 'rating') {
      const ra = Number.isFinite(Number(pa.rating)) ? Number(pa.rating) : -1;
      const rb = Number.isFinite(Number(pb.rating)) ? Number(pb.rating) : -1;
      const diff = rb - ra;
      return diff !== 0 ? diff : a.originalIndex - b.originalIndex;
    }
    if (state.sort === 'popular') {
      const diff = safeNumber(pb.reviews, 0) - safeNumber(pa.reviews, 0);
      return diff !== 0 ? diff : a.originalIndex - b.originalIndex;
    }
    if (state.sort === 'discount') {
      const diff = getSavingsPercent(pb) - getSavingsPercent(pa);
      return diff !== 0 ? diff : a.originalIndex - b.originalIndex;
    }
    return a.originalIndex - b.originalIndex;
  });

  return decorated.map((d) => d.product);
}

/**
 * Picks complementary in-stock products for PDP recommendations.
 */
export function getRelatedProducts(productId, limit = 3) {
  const current = getProductById(productId);
  const candidates = getActiveProducts().filter(
    (p) => p.id !== productId && p.stock > 0 && !p.is_bundle
  );
  candidates.sort((a, b) => {
    const sameCatA = current && a.category === current.category ? 1 : 0;
    const sameCatB = current && b.category === current.category ? 1 : 0;
    if (sameCatA !== sameCatB) return sameCatB - sameCatA;
    return safeNumber(b.reviews, 0) - safeNumber(a.reviews, 0);
  });
  return candidates.slice(0, limit);
}

/**
 * Picks up to `limit` in-stock complementary items not already in the cart.
 */
export function getCartCrossSellProducts(limit = 2) {
  const cartIds = new Set(state.cart.map((item) => item.id));
  const candidates = getActiveProducts().filter(
    (p) => !cartIds.has(p.id) && p.stock > 0 && !p.is_bundle
  );
  candidates.sort((a, b) => {
    const scoreA = (a.on_sale ? 10 : 0) + safeNumber(a.rating, 0);
    const scoreB = (b.on_sale ? 10 : 0) + safeNumber(b.rating, 0);
    return scoreB - scoreA;
  });
  return candidates.slice(0, limit);
}

/**
 * [A7] Creates a verified Phase A mock order (mirrors Phase B create_order snapshot).
 */
export function submitMockOrder() {
  if (state.cart.length === 0) {
    return { ok: false, reason: 'Your cart is empty.' };
  }

  // Validate stock across all requested items before deducting
  const qtyByProduct = new Map();
  for (const item of state.cart) {
    qtyByProduct.set(item.id, (qtyByProduct.get(item.id) || 0) + item.qty);
  }
  for (const [productId, totalQty] of qtyByProduct.entries()) {
    const prod = getProductById(productId);
    if (!prod || prod.active === false) {
      return { ok: false, reason: 'One or more items in your cart are no longer available.' };
    }
    if (totalQty > prod.stock) {
      return {
        ok: false,
        reason: `Insufficient stock for ${prod.title} (${prod.stock} available).`,
      };
    }
  }

  const totals = getCartTotals();
  const now = new Date();
  const yyyymmdd = now.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  const orderNumber = `KOVA-${yyyymmdd}-${rand}`;

  // Deduct stock locally for Phase A demonstration
  for (const [productId, totalQty] of qtyByProduct.entries()) {
    const prod = getProductById(productId);
    if (prod) prod.stock = Math.max(0, prod.stock - totalQty);
  }

  const rate = resolveFxRate(state.siteConfig.usd_to_inr);
  const displayTotal = computeExactDisplayTotal(totals.totalUsd, state.currency, rate);

  const orderSnapshot = {
    order_number: orderNumber,
    customer_name: state.checkout.form.name,
    customer_email: normalizeEmail(state.checkout.form.email),
    customer_phone: state.checkout.form.phone || '',
    shipping_address: {
      address: state.checkout.form.address,
      city: state.checkout.form.city,
      postal: state.checkout.form.postal,
      country: state.checkout.form.country,
    },
    payment_method: normalizePaymentMethod(state.checkout.paymentMethod, state.currency),
    display_currency: state.currency,
    exchange_rate_snapshot: rate,
    subtotal_usd: totals.subtotalUsd,
    discount_usd: totals.discountUsd,
    shipping_usd: totals.shippingUsd,
    total_usd: totals.totalUsd,
    display_total: displayTotal,
    promo_code: totals.promoEligible && state.promo ? state.promo.code : null,
    status: 'pending',
    items_json: state.cart.map((item) => ({
      product_id: item.id,
      sku: item.sku,
      title: item.title,
      variant: item.variant,
      qty: item.qty,
      unit_price_usd: roundMoney(item.effective_price_usd),
      line_total_usd: roundMoney(item.effective_price_usd * item.qty),
    })),
    created_at: now.toISOString(),
  };

  state.mockOrders.unshift(orderSnapshot);
  persistMockOrders();
  recordRecentOrder(orderSnapshot);

  state.checkout.lastOrder = orderSnapshot;
  state.cart = [];
  state.promo = null;
  persistState();

  return { ok: true, order: orderSnapshot };
}

function mapOrderErrorToMessage(hint) {
  const code = String(hint || '').trim();
  if (code.startsWith('OUT_OF_STOCK:')) {
    return 'An item in your cart is out of stock. Please adjust quantity and try again.';
  }
  if (code.startsWith('PROMO_MIN_ORDER:')) {
    const minUsd = Number(code.slice('PROMO_MIN_ORDER:'.length));
    return `Promo requires a subtotal of at least ${formatMoney(
      Number.isFinite(minUsd) ? minUsd : 0,
      state.currency,
      state.siteConfig.usd_to_inr
    )}.`;
  }

  switch (code) {
    case 'INVALID_CUSTOMER_NAME':
      return 'Please provide your full name.';
    case 'INVALID_EMAIL':
      return 'Please provide a valid email address.';
    case 'INVALID_SHIPPING_ADDRESS':
      return 'Please complete all shipping address fields.';
    case 'INVALID_CURRENCY':
      return 'Selected currency is not supported.';
    case 'PAYMENT_METHOD_MISMATCH':
      return 'This payment method is not available for the selected currency.';
    case 'EMPTY_CART':
      return 'Your cart is empty.';
    case 'TOO_MANY_ITEMS':
      return 'Too many distinct items in cart.';
    case 'INVALID_ITEM':
      return 'One or more items are no longer available. Please review your cart.';
    case 'INVALID_QTY':
      return 'Invalid item quantity.';
    case 'MAX_QTY_EXCEEDED':
      return 'Maximum 100 units per product allowed.';
    case 'PROMO_INVALID':
      return 'Promo code is no longer valid. Remove it and try again.';
    case 'PROMO_EXPIRED':
      return 'Promo code has expired. Remove it and try again.';
    case 'PROMO_MAX_USES':
      return 'Promo code has reached its usage limit. Remove it and try again.';
    case 'SITE_CONFIG_MISSING':
      return 'Checkout is temporarily unavailable. Please try again shortly.';
    case 'ORDER_NUMBER_COLLISION':
      return 'Order creation failed. Please try again.';
    default:
      return 'Order could not be placed. Please try again.';
  }
}

function normalizeOrderSummary(data) {
  if (!data || typeof data !== 'object') return null;
  const coerceNum = (val, fallback = 0) => {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    ...data,
    subtotal_usd: coerceNum(data.subtotal_usd, 0),
    discount_usd: coerceNum(data.discount_usd, 0),
    shipping_usd: coerceNum(data.shipping_usd, 0),
    total_usd: coerceNum(data.total_usd, 0),
    display_total: coerceNum(data.display_total, 0),
    exchange_rate_snapshot: coerceNum(data.exchange_rate_snapshot, state.siteConfig.usd_to_inr),
    items_json: Array.isArray(data.items_json)
      ? data.items_json.map((item) => ({
          ...item,
          qty: Math.max(1, Math.floor(coerceNum(item?.qty, 1))),
          unit_price_usd: coerceNum(item?.unit_price_usd, 0),
          line_total_usd: coerceNum(item?.line_total_usd, 0),
        }))
      : [],
  };
}

/**
 * Submits checkout atomically via Supabase submit_order RPC, falling back to
 * submitMockOrder() when Supabase is unconfigured.
 */
export async function submitOrder() {
  if (!isSupabaseConfigured || !supabase) {
    return submitMockOrder();
  }

  if (state.cart.length === 0) {
    return { ok: false, reason: 'Your cart is empty.' };
  }

  const form = state.checkout.form;
  const payload = {
    p_items: state.cart.map((item) => ({
      product_id: item.id,
      qty: item.qty,
      variant: item.variant,
    })),
    p_customer_name: form.name,
    p_customer_email: normalizeEmail(form.email),
    p_customer_phone: form.phone || null,
    p_shipping_address: {
      address: form.address,
      city: form.city,
      postal: form.postal,
      country: form.country,
    },
    p_payment_method: state.checkout.paymentMethod,
    p_promo_code: state.promo?.code || null,
    p_display_currency: state.currency,
  };

  try {
    const { data, error } = await supabase.rpc('submit_order', payload);

    if (error) {
      if (error.hint) {
        return { ok: false, reason: mapOrderErrorToMessage(error.hint) };
      }
      console.error('[KOVA] submit_order RPC error:', error);
      return { ok: false, reason: 'Order could not be placed. Please try again.' };
    }

    const normalized = normalizeOrderSummary(data);
    if (!normalized) {
      return { ok: false, reason: 'Order could not be placed. Please try again.' };
    }

    const enrichedOrder = {
      ...normalized,
      customer_name: form.name,
      customer_email: normalizeEmail(form.email),
      shipping_address: {
        address: form.address,
        city: form.city,
        postal: form.postal,
        country: form.country,
      },
    };

    state.checkout.lastOrder = enrichedOrder;
    recordRecentOrder(enrichedOrder);

    state.cart = [];
    state.promo = null;
    persistState();

    return { ok: true, order: enrichedOrder };
  } catch (err) {
    console.error('[KOVA] submitOrder network error:', err);
    return { ok: false, reason: 'Order could not be placed. Please try again.' };
  }
}

/**
 * [A7] Guest order lookup requiring both exact order number and matching email.
 */
export function lookupMockOrder(orderNumber, email) {
  const cleanNum = String(orderNumber || '').trim().toUpperCase();
  const cleanEmail = normalizeEmail(email);
  if (!cleanNum || !cleanEmail) return null;

  return (
    state.mockOrders.find(
      (o) =>
        String(o.order_number).toUpperCase() === cleanNum &&
        normalizeEmail(o.customer_email) === cleanEmail
    ) || null
  );
}

/**
 * Looks up a guest order via Supabase lookup_order RPC, falling back to
 * lookupMockOrder when Supabase is unconfigured.
 */
export async function lookupOrder(orderNumber, email) {
  const cleanNum = String(orderNumber || '').trim().toUpperCase();
  const cleanEmail = normalizeEmail(email);
  if (!cleanNum || !cleanEmail) return null;

  if (!isSupabaseConfigured || !supabase) {
    return lookupMockOrder(orderNumber, email);
  }

  try {
    // Note: supabase/schema.sql defines lookup_order(p_order_number text, p_email text)
    const { data, error } = await supabase.rpc('lookup_order', {
      p_order_number: cleanNum,
      p_email: cleanEmail,
    });

    if (error) {
      return null;
    }

    return normalizeOrderSummary(data);
  } catch (err) {
    console.error('[KOVA] lookupOrder network error:', err);
    return null;
  }
}

/**
 * Subscribes a normalized email address to the Supabase subscribers table.
 * Maps duplicate unique violations (23505) to success without leaking list membership.
 */
export async function subscribeNewsletter(rawEmail) {
  const email = normalizeEmail(rawEmail);
  if (!isValidEmail(email)) {
    return { ok: false, reason: 'Please enter a valid email address.' };
  }

  if (!isSupabaseConfigured || !supabase) {
    console.info('[KOVA] Newsletter subscribe skipped — Supabase unconfigured');
    return { ok: true, offline: true };
  }

  try {
    const { error } = await supabase.from('subscribers').insert({ email });

    if (error) {
      if (error.code === '23505') {
        return { ok: true, alreadySubscribed: true };
      }
      console.error('[KOVA] subscribeNewsletter failed:', error);
      return { ok: false, reason: 'Could not subscribe right now. Please try again.' };
    }

    return { ok: true };
  } catch (err) {
    console.error('[KOVA] subscribeNewsletter network error:', err);
    return { ok: false, reason: 'Could not subscribe right now. Please try again.' };
  }
}

/**
 * Subscribes to Supabase Realtime updates on products and site_config (when configured).
 * Returns an unsubscribe cleanup callback.
 * @param {{ onProductsChange?: () => void, onSiteConfigChange?: () => void }} handlers
 * @returns {() => void}
 */
export function subscribeRealtimeUpdates({ onProductsChange, onSiteConfigChange } = {}) {
  if (!isSupabaseConfigured || !supabase || typeof supabase.channel !== 'function') {
    return () => {};
  }

  try {
    const channel = supabase
      .channel('kova-storefront-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'products' },
        () => {
          if (typeof onProductsChange === 'function') onProductsChange();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'site_config' },
        () => {
          if (typeof onSiteConfigChange === 'function') onSiteConfigChange();
        }
      )
      .subscribe();

    return () => {
      try {
        supabase.removeChannel(channel);
      } catch {
        // Ignore cleanup errors
      }
    };
  } catch (err) {
    console.warn('[KOVA] Realtime subscription unavailable:', err);
    return () => {};
  }
}
