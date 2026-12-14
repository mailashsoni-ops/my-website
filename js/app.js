/**
 * KOVA Storefront Application Controller (Phase A)
 *
 * Pure modular frontend with local mock catalog, zero build step,
 * strict XSS-safe rendering, focus-trapped overlays, and centralized currency utilities.
 */

import {
  CATEGORIES,
  COMMON_COUNTRIES,
  DEFAULT_COUNTRY_BY_CURRENCY,
  ORDER_STATUS_META,
  ORDER_TIMELINE_STEPS,
} from './config.js';
import { isSupabaseConfigured } from './supabase-client.js';
import {
  addAllWishlistToCart,
  addToCart,
  applyPromoCode,
  clearCart,
  clearCheckoutDraft,
  dismissAnnouncement,
  getActiveProducts,
  getBundleProduct,
  getCartCrossSellProducts,
  getCartTotals,
  getFilteredCatalogProducts,
  getProductById,
  getProductCartQty,
  getRelatedProducts,
  getRemainingStock,
  isAnnouncementDismissed,
  loadProducts,
  loadSiteConfig,
  lookupOrder,
  moveCartItemToWishlist,
  persistState,
  recordRecentlyViewed,
  refreshPriceCeiling,
  removeCartItem,
  removePromoCode,
  saveCheckoutDraft,
  setCurrency,
  state,
  submitOrder,
  subscribeNewsletter,
  subscribeRealtimeUpdates,
  syncStoredPromoWithServer,
  toggleTheme,
  toggleWishlist,
  updateCartQty,
} from './store.js';
import {
  bindImageFallbacks,
  computeDeliveryEstimate,
  copyTextToClipboard,
  createFocusTrap,
  debounce,
  escapeHtml,
  formatDisplayAmount,
  formatLineTotal,
  formatMoney,
  formatOrderDate,
  getEffectivePriceUsd,
  getRemainingCountdown,
  getSavingsPercent,
  getSavingsUsd,
  getValidPaymentMethods,
  isValidEmail,
  lockBodyScroll,
  normalizeEmail,
  normalizePaymentMethod,
  resetBodyScrollLock,
  safeNumber,
  sanitizeHexColor,
  sanitizeImageUrl,
  unlockBodyScroll,
} from './utils.js';

// [A8] Legal & Contact modal content clearly marked for legal review
const LEGAL_DOCUMENTS = {
  contact: {
    title: 'Contact KOVA Studio',
    notice: 'TODO: legal review — replace placeholder studio details before launch.',
    sections: [
      {
        heading: 'Customer Support',
        body: 'Email support@kova.example for order updates, product sizing, or warranty assistance. Standard response time is 1 business day.',
      },
      {
        heading: 'Studio & Dispatch Address',
        body: 'KOVA Retail Studio — Demo Fulfillment Hub, Mumbai & San Francisco. Direct returns require an authorized order reference.',
      },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    notice: 'TODO: legal review — verify GDPR/CCPA/DPDP disclosures with counsel.',
    sections: [
      {
        heading: 'Information We Collect',
        body: 'We collect only the contact and shipping details needed to fulfill orders, verify guest order lookups, and deliver requested newsletter updates.',
      },
      {
        heading: 'Zero Third-Party Ad Trackers',
        body: 'KOVA does not sell customer data, log visitor IP addresses in client telemetry, or run third-party behavioral advertising trackers.',
      },
    ],
  },
  shipping: {
    title: 'Shipping & Returns',
    notice: 'TODO: legal review — confirm regional carrier terms and return windows.',
    sections: [
      {
        heading: 'Shipping Rates & Thresholds',
        body: 'Orders at or above the free-shipping threshold after promo discounts qualify for complimentary standard dispatch; orders below carry a flat shipping fee.',
      },
      {
        heading: '30-Day Returns',
        body: 'Unopened or gently tested items in original packaging may be returned within 30 days of delivery using your order reference and email.',
      },
    ],
  },
  terms: {
    title: 'Terms of Service',
    notice: 'TODO: legal review — review liability and governing law clauses.',
    sections: [
      {
        heading: 'Pricing & Availability',
        body: 'All prices, promotional codes, and inventory quantities are verified server-side at checkout. Orders remain pending until payment confirmation.',
      },
      {
        heading: 'Warranty Coverage',
        body: 'Electronics and everyday carry items include a limited 2-year manufacturing warranty covering material and hardware defects.',
      },
    ],
  },
};

const pdpState = {
  productId: null,
  colorIdx: 0,
  optionIdx: 0,
  qty: 1,
  stockWarning: '',
};

const overlayRegistry = new Map();
const openOverlayStack = [];
let flashTimerInterval = null;
let lastPromoInlineMsg = '';
let cartClearConfirmPending = false;
let cartClearConfirmTimer = null;
let lastRenderedOrderForPrint = null;
let realtimeUnsubscribe = null;
let lastRenderedCheckoutStep = null;

function formatOrderDisplayTotal(order) {
  const orderCurrency = order?.display_currency || state.currency;
  const orderRate = Number(order?.exchange_rate_snapshot) || state.siteConfig.usd_to_inr;
  if (
    order &&
    order.display_total !== null &&
    order.display_total !== undefined &&
    Number.isFinite(Number(order.display_total))
  ) {
    return formatDisplayAmount(Number(order.display_total), orderCurrency);
  }
  return formatMoney(order?.total_usd || 0, orderCurrency, orderRate);
}

// ===========================================================================
// Focus Preservation & Safe URL Helpers
// ===========================================================================
function preserveFocusWithin(containerEl, renderFn) {
  if (!containerEl) {
    renderFn();
    return;
  }
  const active = document.activeElement;
  let descriptor = null;
  if (active instanceof HTMLElement && containerEl.contains(active)) {
    descriptor = {
      id: active.id || '',
      action: active.dataset?.action || '',
      productId: active.dataset?.productId || '',
      colorIdx: active.dataset?.colorIdx || '',
      optionIdx: active.dataset?.optionIdx || '',
      cartKey: active.dataset?.cartKey || '',
      method: active.dataset?.method || '',
      selectionStart: 'selectionStart' in active ? active.selectionStart : null,
      selectionEnd: 'selectionEnd' in active ? active.selectionEnd : null,
    };
  }

  renderFn();

  if (!descriptor) return;
  let nextEl = null;
  if (descriptor.id) {
    nextEl = containerEl.querySelector(`#${CSS.escape(descriptor.id)}`);
  } else if (descriptor.action) {
    const candidates = Array.from(containerEl.querySelectorAll(`[data-action="${CSS.escape(descriptor.action)}"]`));
    nextEl = candidates.find(
      (el) =>
        (el.dataset.productId || '') === descriptor.productId &&
        (el.dataset.colorIdx || '') === descriptor.colorIdx &&
        (el.dataset.optionIdx || '') === descriptor.optionIdx &&
        (el.dataset.cartKey || '') === descriptor.cartKey &&
        (el.dataset.method || '') === descriptor.method
    );
  }

  if (nextEl && !nextEl.hasAttribute('disabled')) {
    try {
      nextEl.focus({ preventScroll: true });
    } catch {
      nextEl.focus();
    }
    if (
      descriptor.selectionStart !== null &&
      descriptor.selectionEnd !== null &&
      typeof nextEl.setSelectionRange === 'function'
    ) {
      try {
        nextEl.setSelectionRange(descriptor.selectionStart, descriptor.selectionEnd);
      } catch {
        // Ignore input types that reject setSelectionRange
      }
    }
  }
}

function canMutateUrl() {
  try {
    return (
      typeof window !== 'undefined' &&
      window.history &&
      typeof window.history.replaceState === 'function' &&
      (window.location.protocol === 'http:' || window.location.protocol === 'https:')
    );
  } catch {
    return false;
  }
}

function syncUrlState(activeProductSlug = null) {
  if (!canMutateUrl()) return;
  try {
    const url = new URL(window.location.href);
    const params = url.searchParams;
    if (state.category && state.category !== 'All') params.set('category', state.category);
    else params.delete('category');

    const q = state.search.trim();
    if (q) params.set('q', q);
    else params.delete('q');

    if (state.saleOnly) params.set('sale', '1');
    else params.delete('sale');

    if (state.inStockOnly) params.set('stock', '1');
    else params.delete('stock');

    if (state.sort && state.sort !== 'featured') params.set('sort', state.sort);
    else params.delete('sort');

    const pdpSlug =
      activeProductSlug !== null
        ? activeProductSlug
        : overlayRegistry.get('quickview')?.isOpen && pdpState.productId
          ? getProductById(pdpState.productId)?.slug || null
          : null;
    if (pdpSlug) params.set('product', pdpSlug);
    else params.delete('product');

    const queryStr = params.toString();
    const nextUrl = `${url.pathname}${queryStr ? `?${queryStr}` : ''}${url.hash}`;
    window.history.replaceState(null, '', nextUrl);
  } catch {
    // Ignore history errors in restricted sandboxes
  }
}

function getInitialUrlProductSlug() {
  try {
    const params = new URLSearchParams(window.location.search);
    const cat = params.get('category');
    if (cat && cat.trim()) {
      state.category = cat.trim();
    }
    const q = params.get('q');
    if (q) {
      state.search = q;
    }
    if (params.get('sale') === '1') {
      state.saleOnly = true;
    }
    if (params.get('stock') === '1') {
      state.inStockOnly = true;
    }
    const sort = params.get('sort');
    if (sort && ['featured', 'popular', 'discount', 'price-asc', 'price-desc', 'rating'].includes(sort)) {
      state.sort = sort;
    }
    return params.get('product') || null;
  } catch {
    return null;
  }
}

// ===========================================================================
// Toast System ([A7] aria-live="polite", safe textContent only)
// ===========================================================================
function showToast(message, type = 'default') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  const style =
    type === 'error'
      ? 'bg-red-600 text-white'
      : 'bg-obsidian dark:bg-white text-white dark:text-obsidian';

  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.className = `pointer-events-auto px-4 py-3 rounded-2xl shadow-xl text-xs font-semibold flex items-center gap-2 transform translate-y-4 opacity-0 transition-all duration-300 ${style}`;

  const dot = document.createElement('span');
  dot.className = `w-1.5 h-1.5 rounded-full shrink-0 ${type === 'error' ? 'bg-white' : 'bg-vermilion'}`;
  dot.setAttribute('aria-hidden', 'true');

  const textSpan = document.createElement('span');
  textSpan.textContent = String(message || '');

  toast.append(dot, textSpan);
  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.remove('translate-y-4', 'opacity-0');
  });

  setTimeout(() => {
    toast.classList.add('translate-y-4', 'opacity-0');
    setTimeout(() => toast.remove(), 300);
  }, 2800);
}

// ===========================================================================
// Overlay, Focus Trap & Scroll-Lock Management ([A6])
// ===========================================================================
function registerOverlay(id, { type, panelEl, backdropEl, closeFn }) {
  const trap = createFocusTrap(panelEl);
  overlayRegistry.set(id, { id, type, panelEl, backdropEl, trap, closeFn, isOpen: false });
}

function openOverlay(id) {
  const entry = overlayRegistry.get(id);
  if (!entry || entry.isOpen) return;

  entry.isOpen = true;
  openOverlayStack.push(id);
  lockBodyScroll();
  entry.panelEl?.removeAttribute('inert');

  if (entry.type === 'modal') {
    entry.panelEl.classList.remove('hidden');
    entry.panelEl.classList.add('flex');
    entry.panelEl.setAttribute('aria-hidden', 'false');
  } else {
    entry.backdropEl?.classList.remove('hidden');
    entry.panelEl.classList.remove('translate-x-full');
    entry.panelEl.setAttribute('aria-hidden', 'false');
  }

  updateMobileCartBar();
  entry.trap.activate();
}

function closeOverlay(id) {
  const entry = overlayRegistry.get(id);
  if (!entry || !entry.isOpen) return;

  entry.isOpen = false;
  const idx = openOverlayStack.lastIndexOf(id);
  if (idx !== -1) openOverlayStack.splice(idx, 1);

  if (entry.type === 'modal') {
    entry.panelEl.classList.add('hidden');
    entry.panelEl.classList.remove('flex');
    entry.panelEl.setAttribute('aria-hidden', 'true');
  } else {
    entry.backdropEl?.classList.add('hidden');
    entry.panelEl.classList.add('translate-x-full');
    entry.panelEl.setAttribute('aria-hidden', 'true');
    entry.panelEl?.setAttribute('inert', '');
  }

  if (id === 'quickview') {
    syncUrlState('');
  } else if (id === 'cart') {
    cartClearConfirmPending = false;
    if (cartClearConfirmTimer) {
      clearTimeout(cartClearConfirmTimer);
      cartClearConfirmTimer = null;
    }
    lastPromoInlineMsg = '';
  } else if (id === 'checkout') {
    lastRenderedCheckoutStep = null;
  }

  entry.trap.deactivate();
  unlockBodyScroll();
  updateMobileCartBar();
}

function closeTopOverlay() {
  if (openOverlayStack.length === 0) return;
  const topId = openOverlayStack[openOverlayStack.length - 1];
  const entry = overlayRegistry.get(topId);
  if (entry) entry.closeFn();
}

function closeAllOverlays() {
  while (openOverlayStack.length > 0) {
    closeTopOverlay();
  }
  resetBodyScrollLock();
}

// ===========================================================================
// Theme, Currency & Announcement Rendering ([A1][A3][A4][A5])
// ===========================================================================
function applyTheme() {
  const isDark = state.theme === 'dark';
  document.documentElement.classList.toggle('dark', isDark);
  const themeBtn = document.getElementById('theme-btn');
  if (themeBtn) {
    themeBtn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', isDark ? '#0A0A0C' : '#F7F7F5');
  }
}

function renderDemoModeBanner() {
  const banner = document.getElementById('demo-mode-banner');
  const textEl = document.getElementById('demo-mode-banner-text');
  if (!banner || !textEl) return;

  if (!isSupabaseConfigured) {
    textEl.textContent = 'Demo Mode — Connect Supabase in js/config.js';
    banner.classList.remove('hidden');
    return;
  }

  if (state.catalogSource === 'fallback') {
    textEl.textContent = 'Offline — showing cached catalog; live checkout and order tracking require reconnection.';
    banner.classList.remove('hidden');
    return;
  }

  banner.classList.add('hidden');
}

function renderAnnouncementBar() {
  const bar = document.getElementById('announcement-bar');
  const textEl = document.getElementById('announcement-text');
  if (!bar || !textEl) return;

  const rawTemplate = state.siteConfig.announcement;
  if (isAnnouncementDismissed() || !rawTemplate || !String(rawTemplate).trim()) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');

  const thresholdFormatted = formatMoney(
    state.siteConfig.free_shipping_threshold_usd,
    state.currency,
    state.siteConfig.usd_to_inr
  );

  const makeCopyBtn = (code) => {
    const safeCode = escapeHtml(String(code).toUpperCase());
    return `<button type="button" data-action="copy-announce-promo" data-code="${safeCode}" class="font-mono font-bold underline decoration-vermilion underline-offset-2 hover:text-vermilion transition-colors" title="Click to copy promo code">${safeCode}</button>`;
  };

  // Safely escape announcement template while rendering {THRESHOLD} and any {CODE:...} or "use code <CODE>" promo token
  const parts = String(rawTemplate).split(
    /(\{THRESHOLD\}|\{CODE:[A-Z0-9_-]{2,32}\}|\buse\s+code\s+[A-Z0-9_-]{2,32}\b)/gi
  );
  textEl.innerHTML = parts
    .map((part) => {
      if (/^\{THRESHOLD\}$/i.test(part)) {
        return `<span class="font-mono font-semibold text-vermilion">${escapeHtml(thresholdFormatted)}</span>`;
      }
      const codeTagMatch = part.match(/^\{CODE:([A-Z0-9_-]{2,32})\}$/i);
      if (codeTagMatch) {
        return makeCopyBtn(codeTagMatch[1]);
      }
      const useCodeMatch = part.match(/^(use\s+code\s+)([A-Z0-9_-]{2,32})$/i);
      if (useCodeMatch) {
        return `${escapeHtml(useCodeMatch[1])}${makeCopyBtn(useCodeMatch[2])}`;
      }
      return escapeHtml(part);
    })
    .join('');
}

function renderPriceSliderUI() {
  const slider = document.getElementById('price-slider');
  const valEl = document.getElementById('price-slider-val');
  const boundsEl = document.getElementById('price-range-bounds');
  if (!slider || !valEl) return;

  const { min, max, isEmpty } = state.priceCeiling;
  slider.min = String(min);
  slider.max = String(max);
  slider.step = max <= 100 ? '5' : '10';
  slider.disabled = isEmpty;

  const activeVal = isEmpty ? max : Math.min(max, Math.max(min, state.maxPriceUSD));
  slider.value = String(activeVal);

  const rate = state.siteConfig.usd_to_inr;
  valEl.textContent = formatMoney(activeVal, state.currency, rate);

  if (boundsEl) {
    boundsEl.textContent = `${formatMoney(min, state.currency, rate)} – ${formatMoney(max, state.currency, rate)}`;
  }
}

function renderNewArrivalCard() {
  const card = document.getElementById('new-arrival-card');
  if (!card) return;
  const activeProducts = getActiveProducts();
  const featured =
    getProductById('kv-el-02') ||
    activeProducts.find((p) => String(p.badge || '').toLowerCase() === 'new' && !p.is_bundle) ||
    activeProducts.find((p) => !p.is_bundle) ||
    activeProducts[0];

  if (!featured) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');
  card.dataset.productId = featured.id;
  card.setAttribute('aria-label', `View details for ${featured.title}`);

  const imgEl = document.getElementById('new-arrival-img');
  const badgeEl = document.getElementById('new-arrival-badge');
  const titleEl = document.getElementById('new-arrival-title');
  const priceEl = document.getElementById('new-arrival-price');
  const subEl = document.getElementById('new-arrival-subtitle');

  const imgUrl = sanitizeImageUrl(featured.image_url);
  if (imgEl && imgUrl) {
    imgEl.src = imgUrl;
    imgEl.alt = featured.title;
    imgEl.setAttribute('data-fallback-label', featured.title);
  }
  if (badgeEl) {
    badgeEl.textContent = featured.badge ? String(featured.badge) : 'Featured Drop';
  }
  if (titleEl) titleEl.textContent = featured.title;
  if (priceEl) {
    priceEl.textContent = formatMoney(
      getEffectivePriceUsd(featured),
      state.currency,
      state.siteConfig.usd_to_inr
    );
  }
  if (subEl) {
    const specsPreview = Array.isArray(featured.specs) && featured.specs.length > 0
      ? featured.specs[0]
      : featured.category;
    subEl.textContent = `${specsPreview} →`;
  }
}

function syncCurrencyUI() {
  const btn = document.getElementById('currency-btn');
  if (btn) {
    btn.textContent = state.currency === 'USD' ? 'USD $' : 'INR ₹';
    btn.setAttribute('aria-label', `Switch currency (current: ${state.currency})`);
  }

  renderAnnouncementBar();
  renderNewArrivalCard();
  renderPriceSliderUI();
  renderCatalog();
  renderBundleSection();
  renderRecentlyViewed();
  renderWishlist();
  renderCart();
  if (pdpState.productId && overlayRegistry.get('quickview')?.isOpen) {
    renderQuickView();
  }
  if (overlayRegistry.get('checkout')?.isOpen) {
    renderCheckout();
  }
}

function updateFlashTimerTick() {
  const card = document.getElementById('flash-sale-card');
  const bentoStack = document.getElementById('hero-right-bento');
  if (!card) return;

  const remaining = getRemainingCountdown(state.siteConfig.sale_ends_at);
  if (!remaining.active) {
    card.classList.add('hidden');
    if (bentoStack) bentoStack.classList.remove('sm:grid-cols-2');
    if (flashTimerInterval) {
      clearInterval(flashTimerInterval);
      flashTimerInterval = null;
    }
    return;
  }

  card.classList.remove('hidden');
  if (bentoStack) bentoStack.classList.add('sm:grid-cols-2');

  const hEl = document.getElementById('timer-hours');
  const mEl = document.getElementById('timer-mins');
  const sEl = document.getElementById('timer-secs');
  if (hEl) hEl.textContent = remaining.hours;
  if (mEl) mEl.textContent = remaining.mins;
  if (sEl) sEl.textContent = remaining.secs;
}

function startFlashTimer() {
  if (flashTimerInterval) {
    clearInterval(flashTimerInterval);
    flashTimerInterval = null;
  }
  updateFlashTimerTick();
  const initial = getRemainingCountdown(state.siteConfig.sale_ends_at);
  if (initial.active) {
    flashTimerInterval = setInterval(updateFlashTimerTick, 1000);
  }
}

// ===========================================================================
// Category Bento & Pills
// ===========================================================================
function renderCategoryBento() {
  const el = document.getElementById('category-bento');
  if (!el) return;
  const activeProducts = getActiveProducts();

  el.innerHTML = CATEGORIES.map((cat) => {
    const count = activeProducts.filter((p) => p.category === cat.id).length;
    const imgUrl = sanitizeImageUrl(cat.img);
    return `
      <button
        type="button"
        data-action="nav-filter"
        data-cat="${escapeHtml(cat.id)}"
        class="relative rounded-2xl overflow-hidden h-36 sm:h-44 text-left p-4 flex flex-col justify-end group img-fallback-bg border border-black/8 dark:border-white/10 shadow-sm hover:shadow-lg transition-all"
      >
        <img
          src="${escapeHtml(imgUrl)}"
          alt="${escapeHtml(cat.title)}"
          loading="lazy"
          decoding="async"
          data-fallback="true"
          data-fallback-label="${escapeHtml(cat.title)}"
          class="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
        />
        <div class="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" aria-hidden="true"></div>
        <div class="relative z-10 text-white">
          <span class="font-mono text-[10px] uppercase tracking-wider text-white/75">${count} Items</span>
          <h3 class="font-bold text-base sm:text-lg leading-tight">${escapeHtml(cat.title)}</h3>
          <p class="text-[11px] text-white/70 hidden sm:block">${escapeHtml(cat.subtitle)}</p>
        </div>
      </button>
    `;
  }).join('');

  bindImageFallbacks(el);
}

function renderCatalogCategoryPills() {
  const defaultCats = CATEGORIES.map((c) => c.id);
  const seen = new Set(defaultCats);
  const extraCats = [];

  for (const p of getActiveProducts()) {
    const cat = String(p?.category || '').trim();
    if (cat && !seen.has(cat)) {
      seen.add(cat);
      extraCats.push(cat);
    }
  }
  if (state.category && state.category !== 'All' && !seen.has(state.category)) {
    seen.add(state.category);
    extraCats.push(state.category);
  }
  extraCats.sort((a, b) => a.localeCompare(b));

  const cats = ['All', ...defaultCats, ...extraCats];

  const renderPillsInto = (container, actionName, compact = false) => {
    if (!container) return;
    container.innerHTML = cats
      .map((c) => {
        const active = state.category === c;
        return `
          <button
            type="button"
            data-action="${actionName}"
            data-cat="${escapeHtml(c)}"
            aria-pressed="${active ? 'true' : 'false'}"
            class="${compact ? 'px-3 py-1 text-[11px]' : 'px-4 py-1.5 text-xs'} rounded-full font-semibold whitespace-nowrap transition-all ${
              active
                ? 'bg-obsidian dark:bg-white text-white dark:text-obsidian'
                : 'bg-offwhite dark:bg-darkbg text-obsidian/70 dark:text-white/70 hover:text-obsidian dark:hover:text-white'
            }"
          >${escapeHtml(c)}</button>
        `;
      })
      .join('');
  };

  renderPillsInto(document.getElementById('catalog-cat-pills'), 'set-category', false);
  renderPillsInto(document.getElementById('mobile-cat-pills'), 'nav-filter', true);

  document.querySelectorAll('.nav-cat-link').forEach((btn) => {
    const isMatch = btn.dataset.cat === state.category;
    btn.classList.toggle('text-obsidian', isMatch);
    btn.classList.toggle('dark:text-white', isMatch);
    btn.classList.toggle('font-bold', isMatch);
  });
}

function renderCatalogStatusBanner() {
  const banner = document.getElementById('catalog-status-banner');
  const textEl = document.getElementById('catalog-status-text');
  if (!banner || !textEl) return;

  if (state.catalogError) {
    textEl.textContent = state.catalogError;
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

function renderActiveFiltersBar() {
  const bar = document.getElementById('active-filters-bar');
  if (!bar) return;

  const chips = [];
  if (state.category !== 'All') {
    chips.push({ key: 'category', label: `Category: ${state.category}` });
  }
  if (state.search.trim()) {
    chips.push({ key: 'search', label: `Search: "${state.search.trim()}"` });
  }
  if (!state.priceCeiling.isEmpty && state.maxPriceUSD < state.priceCeiling.max) {
    chips.push({
      key: 'price',
      label: `Max: ${formatMoney(state.maxPriceUSD, state.currency, state.siteConfig.usd_to_inr)}`,
    });
  }
  if (state.saleOnly) {
    chips.push({ key: 'sale', label: 'On Sale Only' });
  }
  if (state.inStockOnly) {
    chips.push({ key: 'stock', label: 'In Stock Only' });
  }
  if (state.sort !== 'featured') {
    const sortLabels = {
      popular: 'Most Popular',
      discount: 'Biggest Savings',
      'price-asc': 'Price: Low → High',
      'price-desc': 'Price: High → Low',
      rating: 'Top Rated',
    };
    chips.push({ key: 'sort', label: `Sort: ${sortLabels[state.sort] || state.sort}` });
  }

  if (chips.length === 0) {
    bar.innerHTML = '';
    bar.classList.add('hidden');
    bar.classList.remove('flex');
    return;
  }

  bar.classList.remove('hidden');
  bar.classList.add('flex');
  bar.innerHTML =
    chips
      .map(
        (c) => `
      <button
        type="button"
        data-action="clear-filter"
        data-filter="${escapeHtml(c.key)}"
        class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium bg-white dark:bg-darkcard border border-black/10 dark:border-white/15 hover:border-vermilion hover:text-vermilion transition-colors"
      >
        <span>${escapeHtml(c.label)}</span>
        <span aria-hidden="true" class="font-bold">&times;</span>
      </button>
    `
      )
      .join('') +
    `<button type="button" id="chips-clear-all" data-action="clear-all-filters" class="text-[11px] font-semibold text-vermilion hover:underline ml-1">Clear all</button>`;
}

// ===========================================================================
// Catalog Grid, Skeletons & Empty States ([A2][A3][A6][A7][A9])
// ===========================================================================
function renderSkeletonCards(count = 8) {
  return Array.from({ length: count })
    .map(
      () => `
      <div class="rounded-2xl bg-white dark:bg-darkcard border border-black/8 dark:border-white/10 overflow-hidden flex flex-col" aria-hidden="true">
        <div class="aspect-[4/3] skeleton-shimmer"></div>
        <div class="p-4 space-y-3">
          <div class="flex justify-between">
            <div class="h-3 w-16 rounded skeleton-shimmer"></div>
            <div class="h-3 w-12 rounded skeleton-shimmer"></div>
          </div>
          <div class="h-4 w-3/4 rounded skeleton-shimmer"></div>
          <div class="flex gap-1.5">
            <div class="w-4 h-4 rounded-full skeleton-shimmer"></div>
            <div class="w-4 h-4 rounded-full skeleton-shimmer"></div>
          </div>
          <div class="pt-3 border-t border-black/6 dark:border-white/8 space-y-2.5">
            <div class="h-5 w-20 rounded skeleton-shimmer"></div>
            <div class="grid grid-cols-2 gap-2">
              <div class="h-8 rounded-xl skeleton-shimmer"></div>
              <div class="h-8 rounded-xl skeleton-shimmer"></div>
            </div>
          </div>
        </div>
      </div>
    `
    )
    .join('');
}

function getStockStatusBadge(product) {
  const stock = Math.max(0, Math.floor(safeNumber(product?.stock, 0)));
  if (stock === 0) {
    return {
      text: 'Out of Stock',
      classes: 'bg-red-600/90 text-white',
      isOut: true,
      isLow: false,
    };
  }
  if (stock <= 5) {
    return {
      text: `Only ${stock} left`,
      classes: 'bg-amber-500/95 text-obsidian',
      isOut: false,
      isLow: true,
    };
  }
  return {
    text: 'In Stock',
    classes: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    isOut: false,
    isLow: false,
  };
}

function updateCardColorSelection(productId, colorIdx) {
  const card = document.querySelector(`[data-product-card="${CSS.escape(productId)}"]`);
  const prod = getProductById(productId);
  if (!card || !prod) {
    renderCatalog();
    return;
  }

  const colors = Array.isArray(prod.colors) && prod.colors.length > 0 ? prod.colors : [{ name: 'Standard', hex: '#18181B' }];
  const safeIdx = Math.min(colors.length - 1, Math.max(0, colorIdx));
  const activeColor = colors[safeIdx];

  card.querySelectorAll('[data-action="select-color"]').forEach((btn) => {
    const idx = Number(btn.dataset.colorIdx || 0);
    const isSelected = idx === safeIdx;
    btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    btn.classList.toggle('ring-2', isSelected);
    btn.classList.toggle('ring-vermilion', isSelected);
    btn.classList.toggle('ring-offset-2', isSelected);
    btn.classList.toggle('dark:ring-offset-darkcard', isSelected);
    btn.classList.toggle('scale-110', isSelected);
    btn.classList.toggle('opacity-75', !isSelected);
  });

  const labelEl = card.querySelector(`[data-card-color-label="${CSS.escape(productId)}"]`);
  if (labelEl) labelEl.textContent = activeColor.name;

  const addBtn = card.querySelector('[data-action="add-to-cart"]');
  if (addBtn) addBtn.dataset.color = activeColor.name;
}

function renderCatalog() {
  const grid = document.getElementById('product-grid');
  const empty = document.getElementById('empty-state');
  const emptyTitle = document.getElementById('empty-state-title');
  const emptySub = document.getElementById('empty-state-subtitle');
  const emptyBtn = document.getElementById('empty-reset-btn');
  const countEl = document.getElementById('catalog-count');
  if (!grid || !empty) return;

  renderCatalogStatusBanner();
  renderActiveFiltersBar();

  if (state.catalogLoading) {
    if (countEl) countEl.textContent = 'Loading catalog...';
    empty.classList.add('hidden');
    grid.innerHTML = renderSkeletonCards(8);
    return;
  }

  const activeProducts = getActiveProducts();
  const list = getFilteredCatalogProducts();

  if (countEl) {
    countEl.textContent = `Showing ${list.length} of ${activeProducts.length} items`;
  }

  if (activeProducts.length === 0) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    if (emptyTitle) emptyTitle.textContent = 'Catalog is currently empty';
    if (emptySub) emptySub.textContent = 'Check back soon for new KOVA releases.';
    if (emptyBtn) emptyBtn.classList.add('hidden');
    return;
  }

  if (list.length === 0) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    if (emptyTitle) emptyTitle.textContent = 'No products match your filters';
    if (emptySub) emptySub.textContent = 'Try adjusting your price range or clearing search terms.';
    if (emptyBtn) emptyBtn.classList.remove('hidden');
    return;
  }

  empty.classList.add('hidden');
  const rate = state.siteConfig.usd_to_inr;

  grid.innerHTML = list
    .map((p) => {
      const isWished = state.wishlist.includes(p.id);
      const colors = Array.isArray(p.colors) && p.colors.length > 0 ? p.colors : [{ name: 'Standard', hex: '#18181B' }];
      const colorIdx = Math.min(colors.length - 1, Math.max(0, state.activeColors[p.id] || 0));
      const activeColor = colors[colorIdx];
      const options = Array.isArray(p.options) && p.options.length > 0 ? p.options : ['Standard'];

      const effPriceUsd = getEffectivePriceUsd(p);
      const savingsUsd = getSavingsUsd(p);
      const savingsPct = getSavingsPercent(p);
      const stockMeta = getStockStatusBadge(p);
      const remainingStock = getRemainingStock(p.id);
      const inCartQty = getProductCartQty(p.id);
      const isDisabled = stockMeta.isOut || remainingStock === 0;

      const topBadgeText = stockMeta.isOut
        ? 'Out of Stock'
        : p.on_sale && savingsPct > 0
          ? `-${savingsPct}%`
          : p.badge || '';

      const topBadgeClass = stockMeta.isOut
        ? 'bg-red-600 text-white'
        : p.on_sale && savingsPct > 0
          ? 'bg-vermilion text-white'
          : 'bg-obsidian/85 dark:bg-white/90 text-white dark:text-obsidian';

      const imgUrl = sanitizeImageUrl(p.image_url);
      const ratingText = Number.isFinite(Number(p.rating))
        ? `★ ${Number(p.rating).toFixed(1)} (${safeNumber(p.reviews, 0)})`
        : 'New';

      return `
        <article data-product-card="${escapeHtml(p.id)}" class="group rounded-2xl bg-white dark:bg-darkcard border border-black/8 dark:border-white/10 overflow-hidden flex flex-col hover:shadow-xl transition-all duration-300">
          <div
            role="button"
            tabindex="0"
            data-action="open-pdp"
            data-product-id="${escapeHtml(p.id)}"
            aria-label="View details for ${escapeHtml(p.title)}"
            class="relative aspect-[4/3] img-fallback-bg overflow-hidden cursor-pointer"
          >
            <img
              src="${escapeHtml(imgUrl)}"
              alt="${escapeHtml(p.title)}"
              loading="lazy"
              decoding="async"
              data-fallback="true"
              data-fallback-label="${escapeHtml(p.title)}"
              class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            />

            ${topBadgeText ? `<span class="absolute top-3 left-3 px-2.5 py-0.5 rounded-full font-mono text-[10px] font-bold uppercase ${topBadgeClass}">${escapeHtml(topBadgeText)}</span>` : ''}

            ${
              stockMeta.isLow
                ? `<span class="absolute bottom-3 left-3 px-2.5 py-0.5 rounded-full font-mono text-[10px] font-bold ${stockMeta.classes}">${escapeHtml(stockMeta.text)}</span>`
                : ''
            }

            ${
              inCartQty > 0
                ? `<span class="absolute bottom-3 right-3 px-2 py-0.5 rounded-full bg-obsidian/85 dark:bg-white/90 text-white dark:text-obsidian font-mono text-[10px] font-bold">${inCartQty} in cart</span>`
                : ''
            }

            <button
              type="button"
              data-action="toggle-wishlist"
              data-product-id="${escapeHtml(p.id)}"
              aria-label="${isWished ? `Remove ${escapeHtml(p.title)} from wishlist` : `Save ${escapeHtml(p.title)} to wishlist`}"
              aria-pressed="${isWished ? 'true' : 'false'}"
              class="absolute top-3 right-3 w-8 h-8 rounded-full backdrop-blur-md bg-white/85 dark:bg-darkbg/85 flex items-center justify-center shadow-sm hover:scale-110 transition-transform"
            >
              <svg class="w-4 h-4 ${isWished ? 'fill-vermilion text-vermilion' : 'text-obsidian dark:text-white'}" fill="${isWished ? 'currentColor' : 'none'}" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"/>
              </svg>
            </button>
          </div>

          <div class="p-4 flex-1 flex flex-col justify-between gap-3">
            <div>
              <div class="flex items-center justify-between text-[11px] font-mono text-obsidian/55 dark:text-white/55">
                <span>${escapeHtml(p.category)}${p.is_bundle ? ' · Bundle' : ''}</span>
                <span>${escapeHtml(ratingText)}</span>
              </div>
              <h3 class="mt-1 leading-snug">
                <button
                  type="button"
                  data-action="open-pdp"
                  data-product-id="${escapeHtml(p.id)}"
                  class="text-left font-bold text-sm sm:text-base hover:text-vermilion transition-colors"
                >${escapeHtml(p.title)}</button>
              </h3>

              <div class="flex items-center gap-1.5 mt-2.5" role="group" aria-label="Color options for ${escapeHtml(p.title)}">
                ${colors
                  .map(
                    (c, idx) => `
                    <button
                      type="button"
                      data-action="select-color"
                      data-product-id="${escapeHtml(p.id)}"
                      data-color-idx="${idx}"
                      aria-label="Color: ${escapeHtml(c.name)}"
                      aria-pressed="${idx === colorIdx ? 'true' : 'false'}"
                      title="${escapeHtml(c.name)}"
                      class="w-4 h-4 rounded-full border border-black/20 dark:border-white/25 transition-transform ${
                        idx === colorIdx
                          ? 'ring-2 ring-vermilion ring-offset-2 dark:ring-offset-darkcard scale-110'
                          : 'opacity-75 hover:opacity-100'
                      }"
                      style="background-color: ${sanitizeHexColor(c.hex)}"
                    ></button>
                  `
                  )
                  .join('')}
                <span data-card-color-label="${escapeHtml(p.id)}" class="text-[10px] text-obsidian/55 dark:text-white/55 ml-1 truncate">${escapeHtml(activeColor.name)}</span>
              </div>
            </div>

            <div class="pt-3 border-t border-black/6 dark:border-white/8 space-y-2.5">
              <div class="flex items-baseline justify-between gap-2 font-mono">
                <div class="flex flex-wrap items-baseline gap-2">
                  <span class="text-base font-bold">${escapeHtml(formatMoney(effPriceUsd, state.currency, rate))}</span>
                  ${
                    savingsUsd > 0
                      ? `<span class="text-xs line-through text-obsidian/45 dark:text-white/45">${escapeHtml(formatMoney(p.price_usd, state.currency, rate))}</span>
                         <span class="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">Save ${escapeHtml(formatMoney(savingsUsd, state.currency, rate))}</span>`
                      : ''
                  }
                </div>
                ${
                  options.length > 1
                    ? `<span class="text-[10px] text-obsidian/45 dark:text-white/45 shrink-0">${options.length} opts</span>`
                    : ''
                }
              </div>

              <div class="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-action="open-pdp"
                  data-product-id="${escapeHtml(p.id)}"
                  class="py-2 rounded-xl text-xs font-semibold border border-black/12 dark:border-white/15 hover:border-obsidian dark:hover:border-white transition-colors"
                >Quick View</button>
                <button
                  type="button"
                  data-action="add-to-cart"
                  data-product-id="${escapeHtml(p.id)}"
                  data-color="${escapeHtml(activeColor.name)}"
                  data-option="${escapeHtml(options[0])}"
                  ${isDisabled ? 'disabled aria-disabled="true"' : ''}
                  class="py-2 rounded-xl text-xs font-semibold transition-colors ${
                    isDisabled
                      ? 'bg-black/10 dark:bg-white/10 text-obsidian/45 dark:text-white/45 cursor-not-allowed'
                      : 'bg-obsidian dark:bg-white text-white dark:text-obsidian hover:bg-vermilion dark:hover:bg-vermilion dark:hover:text-white active:scale-95'
                  }"
                >${stockMeta.isOut ? 'Out of Stock' : remainingStock === 0 ? 'Max in Cart' : 'Add to Cart'}</button>
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  bindImageFallbacks(grid);
}

// ===========================================================================
// Featured Bundle Banner ([A3][A7])
// ===========================================================================
function renderBundleSection() {
  const section = document.getElementById('bundle-deal');
  const bundle = getBundleProduct();
  if (!section) return;

  if (!bundle) {
    section.classList.add('hidden');
    return;
  }
  section.classList.remove('hidden');

  const rate = state.siteConfig.usd_to_inr;
  const effPriceUsd = getEffectivePriceUsd(bundle);
  const savingsPct = getSavingsPercent(bundle);
  const savingsUsd = getSavingsUsd(bundle);
  const remaining = getRemainingStock(bundle.id);
  const stockMeta = getStockStatusBadge(bundle);

  const titleEl = document.getElementById('bundle-heading');
  const descEl = document.getElementById('bundle-description');
  const saleEl = document.getElementById('bundle-sale-price');
  const origEl = document.getElementById('bundle-orig-price');
  const saveBadgeEl = document.getElementById('bundle-savings-badge');
  const stockBadgeEl = document.getElementById('bundle-stock-badge');
  const addBtn = document.getElementById('bundle-add-btn');

  if (titleEl && bundle.title) titleEl.textContent = `The ${bundle.title}`;
  if (descEl && bundle.description && bundle.id !== 'kv-bd-01') {
    descEl.textContent = bundle.description;
  }
  if (saleEl) saleEl.textContent = formatMoney(effPriceUsd, state.currency, rate);
  if (origEl) {
    origEl.textContent = formatMoney(bundle.price_usd, state.currency, rate);
    origEl.classList.toggle('hidden', savingsUsd <= 0);
  }
  if (saveBadgeEl) {
    saveBadgeEl.textContent =
      savingsUsd > 0
        ? `SAVE ${savingsPct}% (${formatMoney(savingsUsd, state.currency, rate)})`
        : 'CURATED KIT';
  }
  if (stockBadgeEl) {
    stockBadgeEl.textContent = stockMeta.isOut
      ? 'Out of Stock'
      : stockMeta.isLow
        ? `Only ${bundle.stock} left`
        : `${bundle.stock} Kits Available`;
  }
  if (addBtn) {
    const disabled = stockMeta.isOut || remaining === 0;
    addBtn.disabled = disabled;
    addBtn.setAttribute('aria-disabled', disabled ? 'true' : 'false');
    addBtn.textContent = stockMeta.isOut
      ? 'Bundle Out of Stock'
      : remaining === 0
        ? 'Max Stock in Cart'
        : 'Add Bundle to Cart →';
  }

  const thumbsEl = document.getElementById('bundle-preview-thumbs');
  if (thumbsEl) {
    const nonBundle = getActiveProducts().filter((p) => !p.is_bundle && p.id !== bundle.id);
    const specText = [
      bundle.description || '',
      ...(Array.isArray(bundle.specs) ? bundle.specs : []),
    ]
      .join(' ')
      .toLowerCase();

    const matched = nonBundle.filter((p) => p.title && specText.includes(p.title.toLowerCase()));
    const seenIds = new Set(matched.map((p) => p.id));
    const fallbackItems = nonBundle.filter((p) => !seenIds.has(p.id));
    const previewItems = [...matched, ...fallbackItems].slice(0, 3);
    if (previewItems.length === 0) previewItems.push(bundle);

    thumbsEl.innerHTML = previewItems
      .map((item) => {
        const imgUrl = sanitizeImageUrl(item.image_url);
        return `
          <button
            type="button"
            data-action="open-pdp"
            data-product-id="${escapeHtml(item.id)}"
            aria-label="Inspect ${escapeHtml(item.title)}"
            class="relative rounded-2xl overflow-hidden aspect-square img-fallback-bg bg-white/5 border border-white/10 p-2 group hover:border-vermilion/60 transition-colors"
          >
            <img
              src="${escapeHtml(imgUrl)}"
              alt="${escapeHtml(item.title)}"
              loading="lazy"
              decoding="async"
              data-fallback="true"
              data-fallback-label="${escapeHtml(item.title)}"
              class="w-full h-full object-cover rounded-xl group-hover:scale-105 transition-transform duration-500"
            />
          </button>
        `;
      })
      .join('');
    bindImageFallbacks(thumbsEl);
  }
}

// ===========================================================================
// Recently Viewed Strip
// ===========================================================================
function renderRecentlyViewed() {
  const section = document.getElementById('recently-viewed-section');
  const grid = document.getElementById('recently-viewed-grid');
  if (!section || !grid) return;

  const items = state.recentlyViewed
    .map((id) => getProductById(id))
    .filter((p) => p && p.active !== false);

  if (items.length === 0) {
    section.classList.add('hidden');
    grid.innerHTML = '';
    return;
  }

  section.classList.remove('hidden');
  const rate = state.siteConfig.usd_to_inr;

  grid.innerHTML = items
    .map((p) => {
      const imgUrl = sanitizeImageUrl(p.image_url);
      const effUsd = getEffectivePriceUsd(p);
      return `
        <button
          type="button"
          data-action="open-pdp"
          data-product-id="${escapeHtml(p.id)}"
          class="group text-left rounded-2xl bg-white dark:bg-darkcard border border-black/8 dark:border-white/10 overflow-hidden hover:border-vermilion/50 hover:shadow-md transition-all"
        >
          <div class="relative aspect-[4/3] img-fallback-bg overflow-hidden">
            <img
              src="${escapeHtml(imgUrl)}"
              alt="${escapeHtml(p.title)}"
              loading="lazy"
              decoding="async"
              data-fallback="true"
              data-fallback-label="${escapeHtml(p.title)}"
              class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            />
          </div>
          <div class="p-2.5">
            <p class="text-[11px] font-bold truncate group-hover:text-vermilion transition-colors">${escapeHtml(p.title)}</p>
            <p class="font-mono text-[11px] font-semibold text-obsidian/70 dark:text-white/70 mt-0.5">${escapeHtml(formatMoney(effUsd, state.currency, rate))}</p>
          </div>
        </button>
      `;
    })
    .join('');

  bindImageFallbacks(grid);
}

// ===========================================================================
// Product Detail Modal (PDP) ([A6][A7][A9])
// ===========================================================================
function openQuickView(productId) {
  const p = getProductById(productId);
  if (!p) return;

  pdpState.productId = productId;
  pdpState.colorIdx = state.activeColors[productId] || 0;
  pdpState.optionIdx = 0;
  pdpState.qty = 1;
  pdpState.stockWarning = '';

  recordRecentlyViewed(productId);
  renderRecentlyViewed();
  renderQuickView();
  openOverlay('quickview');
  syncUrlState(p.slug || null);
}

function renderQuickView() {
  const p = getProductById(pdpState.productId);
  const body = document.getElementById('quickview-body');
  if (!p || !body) return;

  const rate = state.siteConfig.usd_to_inr;
  const isWished = state.wishlist.includes(p.id);
  const colors = Array.isArray(p.colors) && p.colors.length > 0 ? p.colors : [{ name: 'Standard', hex: '#18181B' }];
  const options = Array.isArray(p.options) && p.options.length > 0 ? p.options : ['Standard'];
  pdpState.colorIdx = Math.min(colors.length - 1, Math.max(0, pdpState.colorIdx));
  pdpState.optionIdx = Math.min(options.length - 1, Math.max(0, pdpState.optionIdx));

  const activeColor = colors[pdpState.colorIdx];
  const activeOption = options[pdpState.optionIdx];
  const effPriceUsd = getEffectivePriceUsd(p);
  const savingsUsd = getSavingsUsd(p);
  const savingsPct = getSavingsPercent(p);
  const stockMeta = getStockStatusBadge(p);
  const remainingStock = getRemainingStock(p.id);
  const inCartQty = getProductCartQty(p.id);
  const variantKey = `${p.id}__${activeColor.name}__${activeOption}`;
  const variantInCart = state.cart.find((item) => item.key === variantKey)?.qty || 0;
  const related = getRelatedProducts(p.id, 3);

  if (remainingStock > 0) {
    pdpState.qty = Math.min(remainingStock, Math.max(1, Math.floor(safeNumber(pdpState.qty, 1))));
  } else {
    pdpState.qty = 1;
  }

  const canPurchase = !stockMeta.isOut && remainingStock > 0;
  const imgUrl = sanitizeImageUrl(p.image_url);
  const specs = Array.isArray(p.specs) ? p.specs : [];

  preserveFocusWithin(body, () => {
    body.innerHTML = `
      <button
        type="button"
        data-action="close-pdp"
        aria-label="Close product details"
        class="absolute top-4 right-4 z-10 w-9 h-9 rounded-full bg-white/90 dark:bg-darkbg/90 flex items-center justify-center shadow-md hover:scale-105 transition-transform"
      >
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
      </button>

      <div class="grid grid-cols-1 md:grid-cols-2">
        <div class="img-fallback-bg aspect-[4/3] md:aspect-auto md:min-h-[460px] relative overflow-hidden">
          <img
            src="${escapeHtml(imgUrl)}"
            alt="${escapeHtml(p.title)}"
            loading="lazy"
            decoding="async"
            data-fallback="true"
            data-fallback-label="${escapeHtml(p.title)}"
            class="w-full h-full object-cover"
          />
          ${
            p.on_sale && savingsPct > 0
              ? `<span class="absolute top-4 left-4 px-2.5 py-1 rounded-full bg-vermilion text-white font-mono text-[11px] font-bold">-${savingsPct}% OFF</span>`
              : ''
          }
          <div class="absolute bottom-4 left-4 right-4 flex items-center justify-between gap-2">
            <button
              type="button"
              data-action="copy-sku"
              data-sku="${escapeHtml(p.sku)}"
              title="Copy SKU"
              class="px-3 py-1 rounded-full bg-black/70 text-white font-mono text-[11px] hover:bg-black/85 transition-colors"
            >SKU: ${escapeHtml(p.sku)}</button>
            <button
              type="button"
              data-action="copy-pdp-link"
              data-slug="${escapeHtml(p.slug || p.id)}"
              class="px-3 py-1 rounded-full bg-white/90 dark:bg-darkbg/90 text-obsidian dark:text-white font-mono text-[11px] font-semibold shadow-sm hover:text-vermilion transition-colors"
            >Copy Link</button>
          </div>
        </div>

        <div class="p-6 sm:p-8 flex flex-col justify-between gap-5">
          <div class="space-y-4">
            <div>
              <div class="flex items-center justify-between text-xs font-mono text-obsidian/55 dark:text-white/55 pr-8">
                <span class="uppercase">${escapeHtml(p.category)}</span>
                <span>${Number.isFinite(Number(p.rating)) ? `★ ${Number(p.rating).toFixed(1)} (${safeNumber(p.reviews, 0)} reviews)` : 'New Release'}</span>
              </div>
              <h2 id="pdp-title" class="text-2xl font-extrabold tracking-tight mt-1">${escapeHtml(p.title)}</h2>
              <div class="flex flex-wrap items-baseline gap-2.5 font-mono mt-2">
                <span class="text-2xl font-bold">${escapeHtml(formatMoney(effPriceUsd, state.currency, rate))}</span>
                ${
                  savingsUsd > 0
                    ? `<span class="text-sm line-through text-obsidian/45 dark:text-white/45">${escapeHtml(formatMoney(p.price_usd, state.currency, rate))}</span>
                       <span class="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-bold">Save ${escapeHtml(formatMoney(savingsUsd, state.currency, rate))}</span>`
                    : ''
                }
              </div>
              <div class="mt-2.5 flex flex-wrap items-center gap-2">
                <span class="inline-flex items-center px-2.5 py-0.5 rounded-full font-mono text-[11px] font-bold ${stockMeta.classes}">
                  ${escapeHtml(stockMeta.text)}
                </span>
                ${
                  inCartQty > 0
                    ? `<span class="text-[11px] font-mono text-obsidian/60 dark:text-white/60">(${inCartQty} in cart${variantInCart > 0 ? ` · ${variantInCart} this option` : ''})</span>`
                    : ''
                }
              </div>
            </div>

            <p class="text-xs sm:text-sm text-obsidian/75 dark:text-white/75 leading-relaxed">${escapeHtml(p.description)}</p>

            <div>
              <p class="text-xs font-semibold mb-2">Color: <span class="font-normal text-obsidian/65 dark:text-white/65">${escapeHtml(activeColor.name)}</span></p>
              <div class="flex items-center gap-2.5" role="group" aria-label="Color selector">
                ${colors
                  .map(
                    (c, i) => `
                    <button
                      type="button"
                      data-action="pdp-color"
                      data-color-idx="${i}"
                      aria-label="Color: ${escapeHtml(c.name)}"
                      aria-pressed="${i === pdpState.colorIdx ? 'true' : 'false'}"
                      title="${escapeHtml(c.name)}"
                      class="w-6 h-6 rounded-full border border-black/20 dark:border-white/25 ${
                        i === pdpState.colorIdx ? 'ring-2 ring-vermilion ring-offset-2 dark:ring-offset-darkcard' : ''
                      }"
                      style="background-color:${sanitizeHexColor(c.hex)}"
                    ></button>
                  `
                  )
                  .join('')}
              </div>
            </div>

            <div>
              <p class="text-xs font-semibold mb-2">Option / Size:</p>
              <div class="flex flex-wrap gap-2" role="group" aria-label="Option selector">
                ${options
                  .map(
                    (opt, i) => `
                    <button
                      type="button"
                      data-action="pdp-option"
                      data-option-idx="${i}"
                      aria-pressed="${i === pdpState.optionIdx ? 'true' : 'false'}"
                      class="px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                        i === pdpState.optionIdx
                          ? 'bg-obsidian dark:bg-white text-white dark:text-obsidian border-transparent'
                          : 'border-black/15 dark:border-white/15 hover:border-obsidian'
                      }"
                    >${escapeHtml(opt)}</button>
                  `
                  )
                  .join('')}
              </div>
            </div>

            ${
              specs.length > 0
                ? `<ul class="space-y-1.5 pt-2 border-t border-black/8 dark:border-white/10">
                    ${specs
                      .map(
                        (s) =>
                          `<li class="text-xs text-obsidian/75 dark:text-white/75 flex items-center gap-2"><span class="text-vermilion font-bold" aria-hidden="true">✓</span><span>${escapeHtml(s)}</span></li>`
                      )
                      .join('')}
                  </ul>`
                : ''
            }
          </div>

          <div class="space-y-2.5 pt-2">
            ${
              pdpState.stockWarning
                ? `<p role="alert" class="text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-500/10 px-3 py-1.5 rounded-xl">${escapeHtml(pdpState.stockWarning)}</p>`
                : ''
            }
            <div class="flex items-center gap-3">
              <div class="flex items-center border border-black/15 dark:border-white/15 rounded-full px-2 py-1">
                <button
                  type="button"
                  data-action="pdp-qty-dec"
                  aria-label="Decrease quantity"
                  ${!canPurchase || pdpState.qty <= 1 ? 'disabled' : ''}
                  class="w-7 h-7 rounded-full hover:bg-black/5 dark:hover:bg-white/10 font-bold disabled:opacity-40"
                >−</button>
                <span class="font-mono text-xs font-bold w-8 text-center" aria-live="polite">${pdpState.qty}</span>
                <button
                  type="button"
                  data-action="pdp-qty-inc"
                  aria-label="Increase quantity"
                  ${!canPurchase ? 'disabled' : ''}
                  class="w-7 h-7 rounded-full hover:bg-black/5 dark:hover:bg-white/10 font-bold disabled:opacity-40"
                >+</button>
              </div>

              <button
                type="button"
                data-action="pdp-add"
                ${!canPurchase ? 'disabled aria-disabled="true"' : ''}
                class="flex-1 py-3 rounded-full text-xs font-semibold transition-all ${
                  canPurchase
                    ? 'bg-obsidian dark:bg-white text-white dark:text-obsidian hover:opacity-90 active:scale-95'
                    : 'bg-black/10 dark:bg-white/10 text-obsidian/45 dark:text-white/45 cursor-not-allowed'
                }"
              >
                ${
                  stockMeta.isOut
                    ? 'Out of Stock'
                    : remainingStock === 0
                      ? 'Maximum Stock in Cart'
                      : `Add to Cart • ${escapeHtml(formatLineTotal(effPriceUsd, pdpState.qty, state.currency, rate))}`
                }
              </button>

              <button
                type="button"
                data-action="pdp-wishlist"
                aria-label="${isWished ? 'Remove from Wishlist' : 'Save to Wishlist'}"
                aria-pressed="${isWished ? 'true' : 'false'}"
                class="p-3 rounded-full border border-black/15 dark:border-white/15 hover:border-vermilion transition-colors"
              >
                <svg class="w-4 h-4 ${isWished ? 'fill-vermilion text-vermilion' : ''}" fill="${isWished ? 'currentColor' : 'none'}" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"/></svg>
              </button>
            </div>

            <button
              type="button"
              data-action="pdp-buy-now"
              ${!canPurchase ? 'disabled aria-disabled="true"' : ''}
              class="w-full py-3 rounded-full text-xs font-semibold transition-all ${
                canPurchase
                  ? 'bg-vermilion text-white hover:opacity-95 active:scale-95'
                  : 'bg-black/10 dark:bg-white/10 text-obsidian/45 dark:text-white/45 cursor-not-allowed'
              }"
            >
              Buy Now — Express Checkout
            </button>
          </div>
        </div>
      </div>

      ${
        related.length > 0
          ? `<div class="px-6 pb-6 pt-4 border-t border-black/8 dark:border-white/10 bg-offwhite/60 dark:bg-darkbg/60">
              <p class="font-mono text-[10px] uppercase tracking-widest text-obsidian/55 dark:text-white/55 font-bold mb-3">Pairs Well With</p>
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                ${related
                  .map((rel) => {
                    const relImg = sanitizeImageUrl(rel.image_url);
                    const relPrice = formatMoney(getEffectivePriceUsd(rel), state.currency, rate);
                    return `
                      <button
                        type="button"
                        data-action="open-pdp"
                        data-product-id="${escapeHtml(rel.id)}"
                        class="flex items-center gap-2.5 p-2 rounded-xl bg-white dark:bg-darkcard border border-black/8 dark:border-white/10 hover:border-vermilion/50 text-left transition-colors"
                      >
                        <div class="w-11 h-11 rounded-lg overflow-hidden img-fallback-bg shrink-0">
                          <img src="${escapeHtml(relImg)}" alt="${escapeHtml(rel.title)}" loading="lazy" decoding="async" data-fallback="true" data-fallback-label="${escapeHtml(rel.title)}" class="w-full h-full object-cover" />
                        </div>
                        <div class="min-w-0">
                          <p class="text-[11px] font-bold truncate">${escapeHtml(rel.title)}</p>
                          <p class="font-mono text-[11px] text-vermilion font-semibold">${escapeHtml(relPrice)}</p>
                        </div>
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            </div>`
          : ''
      }
    `;
  });

  bindImageFallbacks(body);
}

// ===========================================================================
// Wishlist Drawer
// ===========================================================================
function renderWishlist() {
  const badge = document.getElementById('wishlist-badge');
  const drawerCount = document.getElementById('wishlist-drawer-count');
  if (badge) {
    badge.textContent = String(state.wishlist.length);
    badge.classList.toggle('hidden', state.wishlist.length === 0);
    badge.classList.toggle('inline-flex', state.wishlist.length > 0);
  }
  if (drawerCount) {
    drawerCount.textContent = String(state.wishlist.length);
  }

  const container = document.getElementById('wishlist-items');
  const footer = document.getElementById('wishlist-footer');
  if (!container) return;

  if (state.wishlist.length === 0) {
    container.innerHTML = `
      <div class="text-center py-16 space-y-2">
        <p class="text-3xl" aria-hidden="true">♡</p>
        <p class="font-bold text-sm">Your wishlist is empty</p>
        <p class="text-xs text-obsidian/55 dark:text-white/55">Tap the heart on any item to save it for later.</p>
      </div>
    `;
    if (footer) {
      footer.innerHTML = '';
      footer.classList.add('hidden');
    }
    return;
  }

  const rate = state.siteConfig.usd_to_inr;
  let availableCount = 0;

  preserveFocusWithin(document.getElementById('wishlist-drawer'), () => {
    container.innerHTML = state.wishlist
      .map((id) => {
        const p = getProductById(id);
        if (!p) return '';
        const effPriceUsd = getEffectivePriceUsd(p);
        const isOut = p.stock <= 0;
        if (!isOut && getRemainingStock(p.id) > 0) availableCount += 1;
        const imgUrl = sanitizeImageUrl(p.image_url);
        return `
          <div class="flex items-center gap-3 p-3 rounded-2xl bg-offwhite dark:bg-darkbg border border-black/6 dark:border-white/8">
            <button
              type="button"
              data-action="open-pdp-from-wishlist"
              data-product-id="${escapeHtml(p.id)}"
              aria-label="Inspect ${escapeHtml(p.title)}"
              class="relative w-16 h-16 rounded-xl overflow-hidden img-fallback-bg shrink-0"
            >
              <img
                src="${escapeHtml(imgUrl)}"
                alt="${escapeHtml(p.title)}"
                loading="lazy"
                decoding="async"
                data-fallback="true"
                data-fallback-label="${escapeHtml(p.title)}"
                class="w-full h-full object-cover"
              />
            </button>
            <div class="flex-1 min-w-0">
              <button
                type="button"
                data-action="open-pdp-from-wishlist"
                data-product-id="${escapeHtml(p.id)}"
                class="font-bold text-xs truncate block text-left w-full hover:text-vermilion transition-colors"
              >${escapeHtml(p.title)}</button>
              <p class="font-mono text-xs font-bold text-vermilion mt-0.5">${escapeHtml(formatMoney(effPriceUsd, state.currency, rate))}</p>
              <div class="flex items-center gap-2 mt-2">
                <button
                  type="button"
                  data-action="move-wishlist-to-cart"
                  data-product-id="${escapeHtml(p.id)}"
                  ${isOut ? 'disabled' : ''}
                  class="px-3 py-1 rounded-full text-[11px] font-semibold ${
                    isOut
                      ? 'bg-black/10 dark:bg-white/10 text-obsidian/45 dark:text-white/45 cursor-not-allowed'
                      : 'bg-obsidian dark:bg-white text-white dark:text-obsidian'
                  }"
                >${isOut ? 'Out of Stock' : 'Move to Cart'}</button>
                <button
                  type="button"
                  data-action="toggle-wishlist"
                  data-product-id="${escapeHtml(p.id)}"
                  class="text-[11px] text-obsidian/55 dark:text-white/55 hover:text-vermilion"
                >Remove</button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    if (footer) {
      if (availableCount > 0) {
        footer.classList.remove('hidden');
        footer.innerHTML = `
          <button
            type="button"
            data-action="wishlist-add-all"
            class="w-full py-3 rounded-full bg-obsidian dark:bg-white text-white dark:text-obsidian text-xs font-semibold hover:opacity-90 active:scale-95 transition-all"
          >
            Move All Available (${availableCount}) to Cart
          </button>
        `;
      } else {
        footer.innerHTML = '';
        footer.classList.add('hidden');
      }
    }
  });

  bindImageFallbacks(container);
}

// ===========================================================================
// Smart Cart Drawer & Mobile Quick-Cart Bar ([A3][A6])
// ===========================================================================
function animateCartBadge() {
  const b = document.getElementById('cart-badge');
  if (!b) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  b.classList.add('scale-125');
  setTimeout(() => b.classList.remove('scale-125'), 200);
}

function updateMobileCartBar(count = null, formattedTotal = null) {
  const bar = document.getElementById('mobile-cart-bar');
  const countEl = document.getElementById('mobile-cart-bar-count');
  const totalEl = document.getElementById('mobile-cart-bar-total');
  if (!bar) return;

  const itemCount = count !== null ? count : state.cart.reduce((sum, i) => sum + i.qty, 0);
  if (itemCount === 0 || openOverlayStack.length > 0) {
    bar.classList.add('hidden');
    return;
  }

  const totalText = formattedTotal !== null ? formattedTotal : getCartTotals().formatted.total;
  if (countEl) countEl.textContent = String(itemCount);
  if (totalEl) totalEl.textContent = `${totalText} →`;
  bar.classList.remove('hidden');
}

function renderCart() {
  const count = state.cart.reduce((sum, i) => sum + i.qty, 0);
  const badge = document.getElementById('cart-badge');
  const drawerCount = document.getElementById('cart-drawer-count');
  const clearBtn = document.getElementById('cart-clear-btn');
  if (badge) badge.textContent = String(count);
  if (drawerCount) drawerCount.textContent = String(count);

  if (clearBtn) {
    clearBtn.classList.toggle('hidden', state.cart.length === 0);
    clearBtn.textContent = cartClearConfirmPending ? 'Confirm Clear?' : 'Clear';
    clearBtn.classList.toggle('text-red-600', cartClearConfirmPending);
  }

  const totals = getCartTotals();
  updateMobileCartBar(count, totals.formatted.total);

  const bar = document.getElementById('shipping-progress-bar');
  const textEl = document.getElementById('shipping-progress-text');

  if (bar) bar.style.width = `${totals.shippingProgressPct}%`;
  if (textEl) {
    textEl.textContent =
      totals.shippingRemainingUsd === 0 && totals.subtotalUsd > 0
        ? '✓ You unlocked Free Express Shipping!'
        : `Add ${totals.formatted.shippingRemaining} more for Free Express Shipping`;
  }

  const drawer = document.getElementById('cart-drawer');
  const listEl = document.getElementById('cart-items-container');
  const footerEl = document.getElementById('cart-footer');
  if (!listEl || !footerEl) return;

  preserveFocusWithin(drawer, () => {
    if (state.cart.length === 0) {
      listEl.innerHTML = `
        <div class="text-center py-16 space-y-2">
          <p class="text-4xl" aria-hidden="true">🛍️</p>
          <p class="font-bold text-sm">Your cart is empty</p>
          <p class="text-xs text-obsidian/55 dark:text-white/55">Explore our catalog or grab the 20%-off Work &amp; Travel Kit.</p>
        </div>
      `;
      footerEl.innerHTML = `
        <button type="button" data-action="close-cart" class="w-full py-3 rounded-full bg-obsidian dark:bg-white text-white dark:text-obsidian text-xs font-semibold">
          Continue Shopping
        </button>
      `;
      return;
    }

    const rate = state.siteConfig.usd_to_inr;
    const crossSell = getCartCrossSellProducts(2);

    listEl.innerHTML =
      state.cart
        .map((item) => {
          const prod = getProductById(item.id);
          const totalInCartForProd = getProductCartQty(item.id);
          const stockLimit = prod ? prod.stock : item.qty;
          const atStockLimit = prod ? totalInCartForProd >= stockLimit : false;
          const imgUrl = sanitizeImageUrl(item.image_url);

          return `
            <div class="flex items-start gap-3 p-3 rounded-2xl bg-offwhite dark:bg-darkbg border border-black/6 dark:border-white/8">
              <div class="relative w-16 h-16 rounded-xl overflow-hidden img-fallback-bg shrink-0">
                <img
                  src="${escapeHtml(imgUrl)}"
                  alt="${escapeHtml(item.title)}"
                  loading="lazy"
                  decoding="async"
                  data-fallback="true"
                  data-fallback-label="${escapeHtml(item.title)}"
                  class="w-full h-full object-cover"
                />
              </div>
              <div class="flex-1 min-w-0">
                <div class="flex items-start justify-between gap-2">
                  <h4 class="font-bold text-xs leading-snug truncate">${escapeHtml(item.title)}</h4>
                  <button
                    type="button"
                    data-action="remove-cart-item"
                    data-cart-key="${escapeHtml(item.key)}"
                    aria-label="Remove ${escapeHtml(item.title)} from cart"
                    class="text-obsidian/45 dark:text-white/45 hover:text-vermilion text-xs px-1"
                  >✕</button>
                </div>
                <p class="text-[11px] text-obsidian/55 dark:text-white/55 truncate">${escapeHtml(item.variant)}</p>
                <div class="flex items-center justify-between mt-2">
                  <div class="flex items-center gap-1.5 bg-white dark:bg-darkcard rounded-full px-2 py-0.5 border border-black/10 dark:border-white/10">
                    <button
                      type="button"
                      data-action="cart-qty-dec"
                      data-cart-key="${escapeHtml(item.key)}"
                      aria-label="Decrease quantity for ${escapeHtml(item.title)}"
                      class="w-5 h-5 font-bold text-xs"
                    >−</button>
                    <span class="font-mono text-xs font-bold min-w-[16px] text-center">${item.qty}</span>
                    <button
                      type="button"
                      data-action="cart-qty-inc"
                      data-cart-key="${escapeHtml(item.key)}"
                      aria-label="Increase quantity for ${escapeHtml(item.title)}"
                      ${atStockLimit ? 'disabled' : ''}
                      class="w-5 h-5 font-bold text-xs disabled:opacity-35"
                    >+</button>
                  </div>
                  <span class="font-mono text-xs font-bold">${escapeHtml(formatLineTotal(item.effective_price_usd, item.qty, state.currency, rate))}</span>
                </div>
                <div class="flex items-center justify-between gap-2 mt-1.5">
                  <button
                    type="button"
                    data-action="save-for-later"
                    data-cart-key="${escapeHtml(item.key)}"
                    class="text-[10px] font-medium text-obsidian/55 dark:text-white/55 hover:text-vermilion transition-colors"
                  >Save for later</button>
                  ${
                    atStockLimit
                      ? `<span class="text-[10px] font-mono text-amber-700 dark:text-amber-300">Max stock (${stockLimit})</span>`
                      : ''
                  }
                </div>
              </div>
            </div>
          `;
        })
        .join('') +
      (crossSell.length > 0
        ? `<div class="pt-3 border-t border-black/8 dark:border-white/10 space-y-2">
            <p class="font-mono text-[10px] uppercase tracking-widest text-obsidian/55 dark:text-white/55 font-bold">Complete Your Setup</p>
            ${crossSell
              .map((cs) => {
                const csImg = sanitizeImageUrl(cs.image_url);
                const csPrice = formatMoney(getEffectivePriceUsd(cs), state.currency, rate);
                const csColor = cs.colors?.[0]?.name || 'Default';
                const csOption = cs.options?.[0] || 'Standard';
                return `
                  <div class="flex items-center gap-2.5 p-2.5 rounded-xl bg-offwhite/70 dark:bg-darkbg/70 border border-black/6 dark:border-white/8">
                    <div class="w-11 h-11 rounded-lg overflow-hidden img-fallback-bg shrink-0">
                      <img src="${escapeHtml(csImg)}" alt="${escapeHtml(cs.title)}" loading="lazy" decoding="async" data-fallback="true" data-fallback-label="${escapeHtml(cs.title)}" class="w-full h-full object-cover" />
                    </div>
                    <div class="flex-1 min-w-0">
                      <p class="text-[11px] font-bold truncate">${escapeHtml(cs.title)}</p>
                      <p class="font-mono text-[11px] text-obsidian/65 dark:text-white/65">${escapeHtml(csPrice)}</p>
                    </div>
                    <button
                      type="button"
                      data-action="add-to-cart"
                      data-product-id="${escapeHtml(cs.id)}"
                      data-color="${escapeHtml(csColor)}"
                      data-option="${escapeHtml(csOption)}"
                      class="px-2.5 py-1.5 rounded-full bg-obsidian dark:bg-white text-white dark:text-obsidian text-[10px] font-semibold hover:bg-vermilion dark:hover:bg-vermilion dark:hover:text-white transition-colors shrink-0"
                    >+ Add</button>
                  </div>
                `;
              })
              .join('')}
          </div>`
        : '');

    bindImageFallbacks(listEl);

    footerEl.innerHTML = `
      <div class="space-y-2">
        ${
          state.promo
            ? `<div class="flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs">
                <span class="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                  ${escapeHtml(state.promo.code)} (${escapeHtml(state.promo.discount_percent)}% off)
                </span>
                <button type="button" data-action="remove-promo" class="text-xs font-semibold text-vermilion hover:underline">Remove</button>
              </div>`
            : ''
        }
        <form id="cart-promo-form" class="flex gap-2">
          <label for="cart-promo-input" class="sr-only">Promo code</label>
          <input
            id="cart-promo-input"
            type="text"
            placeholder="${state.promo ? 'Replace with another code' : 'Promo: KOVA15 or SAVE20'}"
            class="flex-1 px-3 py-2 rounded-xl text-xs bg-white dark:bg-darkcard border border-black/10 dark:border-white/10 font-mono uppercase"
          />
          <button type="submit" class="px-4 py-2 rounded-xl bg-obsidian dark:bg-white text-white dark:text-obsidian text-xs font-semibold">
            ${state.promo ? 'Switch' : 'Apply'}
          </button>
        </form>
        ${
          !state.promo
            ? `<div class="flex items-center gap-1.5 text-[10px] text-obsidian/60 dark:text-white/60">
                <span>Quick apply:</span>
                <button type="button" data-action="quick-promo" data-code="KOVA15" class="px-2 py-0.5 rounded-full bg-white dark:bg-darkcard border border-black/10 dark:border-white/15 font-mono font-semibold hover:border-vermilion hover:text-vermilion transition-colors">KOVA15 (15% off)</button>
              </div>`
            : ''
        }
        ${
          lastPromoInlineMsg
            ? `<p role="status" class="text-[11px] font-medium text-vermilion">${escapeHtml(lastPromoInlineMsg)}</p>`
            : ''
        }
      </div>

      <div class="space-y-1.5 text-xs pt-1">
        <div class="flex justify-between text-obsidian/65 dark:text-white/65">
          <span>Subtotal</span>
          <span class="font-mono">${escapeHtml(totals.formatted.subtotal)}</span>
        </div>
        ${
          totals.discountUsd > 0
            ? `<div class="flex justify-between text-emerald-600 dark:text-emerald-400 font-semibold">
                <span>Promo (${escapeHtml(state.promo.code)})</span>
                <span class="font-mono">-${escapeHtml(totals.formatted.discount)}</span>
              </div>`
            : ''
        }
        <div class="flex justify-between text-obsidian/65 dark:text-white/65">
          <span>Standard Shipping</span>
          <span class="font-mono">${escapeHtml(totals.formatted.shipping)}</span>
        </div>
        <div class="flex justify-between text-sm font-bold pt-2 border-t border-black/10 dark:border-white/10">
          <span>Total</span>
          <span class="font-mono text-base">${escapeHtml(totals.formatted.total)}</span>
        </div>
      </div>

      <button
        type="button"
        data-action="proceed-to-checkout"
        class="w-full py-3.5 rounded-full bg-vermilion text-white text-xs font-semibold hover:opacity-95 active:scale-95 transition-all shadow-lg shadow-vermilion/20"
      >
        Proceed to Express Checkout &rarr;
      </button>
    `;
  });
}

// ===========================================================================
// Printable Receipt Helper (Zero New Tabs)
// ===========================================================================
function printOrderReceipt(order) {
  const root = document.getElementById('print-receipt-root');
  if (!root || !order) return;

  const orderCurrency = order.display_currency || state.currency;
  const orderRate = Number(order.exchange_rate_snapshot) || state.siteConfig.usd_to_inr;
  const items = Array.isArray(order.items_json) ? order.items_json : [];
  const addr = order.shipping_address;
  const dateLabel = formatOrderDate(order.created_at, orderCurrency);

  root.innerHTML = `
    <div style="max-width:680px;margin:0 auto;font-family:system-ui,sans-serif;line-height:1.5;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:16px;margin-bottom:20px;">
        <div>
          <h1 style="font-size:24px;font-weight:800;margin:0;letter-spacing:-0.03em;">KOVA<span style="color:#FF4D1C;">.</span></h1>
          <p style="font-size:12px;color:#555;margin:4px 0 0;">Order Receipt &amp; Summary</p>
        </div>
        <div style="text-align:right;font-size:12px;">
          <div style="font-family:monospace;font-weight:700;font-size:14px;">${escapeHtml(order.order_number)}</div>
          <div style="color:#555;">Date: ${escapeHtml(dateLabel)}</div>
          <div style="color:#555;text-transform:uppercase;">Status: ${escapeHtml(order.status || 'pending')}</div>
        </div>
      </div>

      ${
        order.customer_name || addr
          ? `<div style="margin-bottom:20px;font-size:12px;">
              ${order.customer_name ? `<div><strong>Customer:</strong> ${escapeHtml(order.customer_name)} (${escapeHtml(order.customer_email || '')})</div>` : ''}
              ${addr?.address ? `<div><strong>Ship to:</strong> ${escapeHtml(addr.address)}, ${escapeHtml(addr.city || '')} ${escapeHtml(addr.postal || '')}, ${escapeHtml(addr.country || '')}</div>` : ''}
              <div><strong>Payment Method:</strong> ${escapeHtml(String(order.payment_method || '').toUpperCase())} (${escapeHtml(orderCurrency)})</div>
            </div>`
          : ''
      }

      <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:20px;">
        <thead>
          <tr style="border-bottom:1px solid #ccc;text-align:left;">
            <th style="padding:8px 0;">Item</th>
            <th style="padding:8px 0;text-align:center;">Qty</th>
            <th style="padding:8px 0;text-align:right;">Total</th>
          </tr>
        </thead>
        <tbody>
          ${items
            .map(
              (i) => `
            <tr style="border-bottom:1px solid #eee;">
              <td style="padding:8px 0;">
                <strong>${escapeHtml(i.title)}</strong>
                ${i.variant ? `<div style="font-size:11px;color:#666;">${escapeHtml(i.variant)}</div>` : ''}
              </td>
              <td style="padding:8px 0;text-align:center;font-family:monospace;">${safeNumber(i.qty, 1)}</td>
              <td style="padding:8px 0;text-align:right;font-family:monospace;">${escapeHtml(formatMoney(i.line_total_usd, orderCurrency, orderRate))}</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>

      <div style="max-width:260px;margin-left:auto;font-size:12px;">
        <div style="display:flex;justify-content:space-between;padding:4px 0;">
          <span>Subtotal</span>
          <span style="font-family:monospace;">${escapeHtml(formatMoney(order.subtotal_usd, orderCurrency, orderRate))}</span>
        </div>
        ${
          safeNumber(order.discount_usd, 0) > 0
            ? `<div style="display:flex;justify-content:space-between;padding:4px 0;">
                <span>Promo (${escapeHtml(order.promo_code || '')})</span>
                <span style="font-family:monospace;">-${escapeHtml(formatMoney(order.discount_usd, orderCurrency, orderRate))}</span>
              </div>`
            : ''
        }
        <div style="display:flex;justify-content:space-between;padding:4px 0;">
          <span>Shipping</span>
          <span style="font-family:monospace;">${safeNumber(order.shipping_usd, 0) === 0 ? 'FREE' : escapeHtml(formatMoney(order.shipping_usd, orderCurrency, orderRate))}</span>
        </div>
        <div style="display:flex;justify-content:space-between;padding:8px 0;border-top:2px solid #111;font-weight:700;font-size:14px;margin-top:4px;">
          <span>Total</span>
          <span style="font-family:monospace;">${escapeHtml(formatOrderDisplayTotal(order))}</span>
        </div>
      </div>
    </div>
  `;

  document.body.classList.add('printing-receipt');
  const printMql = typeof window.matchMedia === 'function' ? window.matchMedia('print') : null;
  let cleanedUp = false;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    document.body.classList.remove('printing-receipt');
    window.removeEventListener('afterprint', cleanup);
    if (printMql) {
      if (typeof printMql.removeEventListener === 'function') {
        printMql.removeEventListener('change', onPrintMediaChange);
      } else if (typeof printMql.removeListener === 'function') {
        printMql.removeListener(onPrintMediaChange);
      }
    }
  };

  function onPrintMediaChange(e) {
    if (!e.matches) {
      cleanup();
    }
  }

  window.addEventListener('afterprint', cleanup, { once: true });
  if (printMql) {
    if (typeof printMql.addEventListener === 'function') {
      printMql.addEventListener('change', onPrintMediaChange);
    } else if (typeof printMql.addListener === 'function') {
      printMql.addListener(onPrintMediaChange);
    }
  }

  if (typeof window.print === 'function') {
    window.print();
  } else {
    showToast('Printing is not supported in this preview', 'error');
    cleanup();
  }
}

// ===========================================================================
// Multi-Step PCI-Safe Express Checkout ([A4][A7][B5] & HARD RULE 5)
// ===========================================================================
/**
 * [B5] PCI-safe payment handoff placeholder after verified pending order creation.
 * No card numbers or CVV inputs are ever collected by KOVA client code.
 */
async function handlePaymentGatewayHandoff(order) {
  if (!order) return { ok: true, mode: 'none', notice: '' };
  const method = String(order.payment_method || '').toLowerCase();

  if (method === 'cod') {
    return {
      ok: true,
      mode: 'cod',
      notice: 'Cash / UPI on Delivery confirmed. Order remains pending until dispatch.',
    };
  }

  // PAYMENT GATEWAY HOOK: redirect to Stripe / open Razorpay Checkout
  // Production wiring: invoke a Supabase Edge Function with order.order_number to
  // fetch server-verified total_usd/display_total and redirect to hosted checkout.
  return {
    ok: true,
    mode: 'gateway_placeholder',
    provider: method,
    notice: `Verified pending order created. Hosted ${method.toUpperCase()} checkout redirect hook ready in js/app.js.`,
  };
}

function openCheckout() {
  if (state.cart.length === 0) {
    showToast('Add an item to your cart first', 'error');
    return;
  }
  state.checkout.step = 1;
  state.checkout.paymentMethod = normalizePaymentMethod(state.checkout.paymentMethod, state.currency);
  lastRenderedCheckoutStep = null;
  renderCheckout({ focusHeading: false });
  openOverlay('checkout');
  requestAnimationFrame(() => {
    document.getElementById('checkout-heading')?.focus({ preventScroll: true });
  });
}

function renderCheckout({ focusHeading = true } = {}) {
  const step = state.checkout.step;
  const stepChanged = focusHeading && lastRenderedCheckoutStep !== step;
  lastRenderedCheckoutStep = step;
  const stepsEl = document.getElementById('checkout-steps-indicator');
  const body = document.getElementById('checkout-body');
  if (!stepsEl || !body) return;

  stepsEl.innerHTML = ['1. Shipping', '2. Payment', '3. Confirmed']
    .map(
      (label, i) => `
      <span class="${
        i + 1 === step
          ? 'text-vermilion font-bold'
          : i + 1 < step
            ? 'text-emerald-600 dark:text-emerald-400'
            : 'opacity-40'
      }">${escapeHtml(label)}</span>
      ${i < 2 ? '<span class="opacity-30" aria-hidden="true">/</span>' : ''}
    `
    )
    .join('');

  const totals = getCartTotals();

  if (step === 1) {
    const f = state.checkout.form;
    const hasDraftValues = Boolean(f.name || f.email || f.phone || f.address || f.city || f.postal);
    const etaText = computeDeliveryEstimate(f.country);

    body.innerHTML = `
      <form id="checkout-shipping-form" novalidate class="space-y-4">
        <div class="flex items-center justify-between gap-2">
          <h3 id="checkout-heading" tabindex="-1" class="text-lg font-bold focus:outline-none">Shipping Information</h3>
          ${
            hasDraftValues
              ? `<button type="button" data-action="clear-checkout-draft" class="text-[11px] font-semibold text-obsidian/55 dark:text-white/55 hover:text-vermilion transition-colors">Clear saved details</button>`
              : ''
          }
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="chk-name" class="block text-xs font-semibold mb-1">Full Name</label>
            <input id="chk-name" type="text" required autocomplete="name" value="${escapeHtml(f.name)}" placeholder="Aarav Mehta" class="w-full px-3.5 py-2.5 rounded-xl text-sm bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10" />
            <p id="chk-err-name" class="hidden text-[11px] text-red-600 font-medium mt-1"></p>
          </div>
          <div>
            <label for="chk-email" class="block text-xs font-semibold mb-1">Email Address</label>
            <input id="chk-email" type="email" required autocomplete="email" value="${escapeHtml(f.email)}" placeholder="aarav@domain.com" class="w-full px-3.5 py-2.5 rounded-xl text-sm bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10" />
            <p id="chk-err-email" class="hidden text-[11px] text-red-600 font-medium mt-1"></p>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="chk-phone" class="block text-xs font-semibold mb-1">Phone (Optional)</label>
            <input id="chk-phone" type="tel" autocomplete="tel" value="${escapeHtml(f.phone)}" placeholder="+91 98765 43210" class="w-full px-3.5 py-2.5 rounded-xl text-sm bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10" />
            <p id="chk-err-phone" class="hidden text-[11px] text-red-600 font-medium mt-1"></p>
          </div>
          <div>
            <label for="chk-country" class="block text-xs font-semibold mb-1">Country</label>
            <input id="chk-country" type="text" required list="chk-country-list" autocomplete="country-name" value="${escapeHtml(f.country)}" placeholder="India" class="w-full px-3.5 py-2.5 rounded-xl text-sm bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10" />
            <datalist id="chk-country-list">
              ${COMMON_COUNTRIES.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('')}
            </datalist>
            <p id="chk-err-country" class="hidden text-[11px] text-red-600 font-medium mt-1"></p>
          </div>
        </div>

        <div>
          <label for="chk-address" class="block text-xs font-semibold mb-1">Street Address</label>
          <input id="chk-address" type="text" required autocomplete="street-address" value="${escapeHtml(f.address)}" placeholder="402 Pali Hill, Bandra West" class="w-full px-3.5 py-2.5 rounded-xl text-sm bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10" />
          <p id="chk-err-address" class="hidden text-[11px] text-red-600 font-medium mt-1"></p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="chk-city" class="block text-xs font-semibold mb-1">City</label>
            <input id="chk-city" type="text" required autocomplete="address-level2" value="${escapeHtml(f.city)}" placeholder="Mumbai" class="w-full px-3.5 py-2.5 rounded-xl text-sm bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10" />
            <p id="chk-err-city" class="hidden text-[11px] text-red-600 font-medium mt-1"></p>
          </div>
          <div>
            <label for="chk-postal" class="block text-xs font-semibold mb-1">Postal Code</label>
            <input id="chk-postal" type="text" required autocomplete="postal-code" value="${escapeHtml(f.postal)}" placeholder="400050" class="w-full px-3.5 py-2.5 rounded-xl text-sm bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10" />
            <p id="chk-err-postal" class="hidden text-[11px] text-red-600 font-medium mt-1"></p>
          </div>
        </div>

        <div class="p-3.5 rounded-2xl bg-offwhite dark:bg-darkbg border border-black/8 dark:border-white/10 flex items-center justify-between text-xs">
          <div>
            <p class="font-bold">Tracked Standard Dispatch</p>
            <p class="text-[11px] text-obsidian/60 dark:text-white/60">${escapeHtml(etaText)} &bull; Free over ${escapeHtml(totals.formatted.threshold)} post-discount</p>
          </div>
          <span class="font-mono font-bold">${escapeHtml(totals.formatted.shipping)}</span>
        </div>

        <p id="chk-step1-err" role="alert" class="hidden text-xs font-semibold text-red-600"></p>

        <button type="submit" class="w-full py-3.5 rounded-full bg-obsidian dark:bg-white text-white dark:text-obsidian text-xs font-semibold hover:opacity-90 active:scale-95 transition-all">
          Continue to Payment &rarr;
        </button>
      </form>
    `;
    if (stepChanged) {
      requestAnimationFrame(() => {
        document.getElementById('checkout-heading')?.focus({ preventScroll: true });
      });
    }
    return;
  }

  if (step === 2) {
    const rate = state.siteConfig.usd_to_inr;
    const validMethods = getValidPaymentMethods(state.currency);
    state.checkout.paymentMethod = normalizePaymentMethod(state.checkout.paymentMethod, state.currency);
    const activePm = validMethods.find((m) => m.id === state.checkout.paymentMethod) || validMethods[0];
    const totalQty = state.cart.reduce((s, i) => s + i.qty, 0);
    const f = state.checkout.form;

    preserveFocusWithin(body, () => {
      body.innerHTML = `
        <form id="checkout-payment-form" class="space-y-4">
          <div class="flex items-center justify-between">
            <h3 id="checkout-heading" tabindex="-1" class="text-lg font-bold focus:outline-none">Select Payment (${escapeHtml(state.currency)})</h3>
            <button type="button" data-action="checkout-back-step1" class="text-xs font-semibold text-vermilion hover:underline">&larr; Edit Shipping</button>
          </div>

          <div class="px-3.5 py-2.5 rounded-2xl bg-offwhite/80 dark:bg-darkbg/80 border border-black/8 dark:border-white/10 text-[11px] text-obsidian/70 dark:text-white/70 flex flex-wrap items-center justify-between gap-2">
            <span>Ship to: <strong class="text-obsidian dark:text-white">${escapeHtml(f.name)}</strong> &bull; ${escapeHtml(f.address)}, ${escapeHtml(f.city)} ${escapeHtml(f.postal)}, ${escapeHtml(f.country)}</span>
          </div>

          <!-- [A4] Currency-aware PCI-safe payment selector (no card/CVV fields) -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup" aria-label="Payment methods for ${escapeHtml(state.currency)}">
            ${validMethods
              .map((method) => {
                const selected = method.id === activePm.id;
                return `
                  <button
                    type="button"
                    role="radio"
                    aria-checked="${selected ? 'true' : 'false'}"
                    data-action="select-payment-method"
                    data-method="${escapeHtml(method.id)}"
                    class="p-4 rounded-2xl border-2 text-left transition-all ${
                      selected
                        ? 'border-vermilion bg-vermilion/5'
                        : 'border-black/10 dark:border-white/10 hover:border-obsidian/40 dark:hover:border-white/30'
                    }"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="font-bold text-xs">${escapeHtml(method.label)}</span>
                      <span class="font-mono text-[10px] px-2 py-0.5 rounded bg-black/5 dark:bg-white/10">${escapeHtml(state.currency)}</span>
                    </div>
                    <p class="text-[11px] text-obsidian/65 dark:text-white/65 mt-1.5 leading-relaxed">${escapeHtml(method.description)}</p>
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="p-3.5 rounded-2xl bg-offwhite dark:bg-darkbg border border-black/8 dark:border-white/10 text-xs text-obsidian/70 dark:text-white/70">
            ${
              activePm.id === 'cod'
                ? `Pay with cash or UPI upon delivery to <strong>${escapeHtml(f.address)}, ${escapeHtml(f.city)}</strong>.`
                : `No card details are collected on this page. Placing your order creates a verified <code>pending</code> order before hosted gateway handoff.`
            }
          </div>

          <p id="chk-step2-err" role="alert" class="hidden text-xs font-semibold text-red-600"></p>

          <details class="rounded-2xl bg-offwhite dark:bg-darkbg border border-black/8 dark:border-white/10 p-4" open>
            <summary class="text-xs font-bold cursor-pointer flex justify-between items-center">
              <span>Order Summary (${totalQty} items)</span>
              <span class="font-mono text-vermilion">${escapeHtml(totals.formatted.total)}</span>
            </summary>
            <div class="mt-3 pt-3 border-t border-black/8 dark:border-white/10 space-y-1.5 text-xs">
              ${state.cart
                .map(
                  (item) => `
                <div class="flex justify-between gap-2 text-[11px] text-obsidian/75 dark:text-white/75">
                  <span class="truncate">${item.qty}× ${escapeHtml(item.title)} <span class="opacity-60">(${escapeHtml(item.variant)})</span></span>
                  <span class="font-mono shrink-0">${escapeHtml(formatLineTotal(item.effective_price_usd, item.qty, state.currency, rate))}</span>
                </div>
              `
                )
                .join('')}
              <div class="flex justify-between opacity-75 pt-1.5 border-t border-black/6 dark:border-white/8"><span>Subtotal</span><span class="font-mono">${escapeHtml(totals.formatted.subtotal)}</span></div>
              ${
                totals.discountUsd > 0
                  ? `<div class="flex justify-between text-emerald-600 dark:text-emerald-400"><span>Promo (${escapeHtml(state.promo.code)})</span><span class="font-mono">-${escapeHtml(totals.formatted.discount)}</span></div>`
                  : ''
              }
              <div class="flex justify-between opacity-75"><span>Shipping</span><span class="font-mono">${escapeHtml(totals.formatted.shipping)}</span></div>
              <div class="flex justify-between font-bold pt-1.5 border-t border-black/8 dark:border-white/10"><span>Total</span><span class="font-mono">${escapeHtml(totals.formatted.total)}</span></div>
            </div>
          </details>

          <button type="submit" class="w-full py-3.5 rounded-full bg-vermilion text-white text-xs font-semibold hover:opacity-95 active:scale-95 transition-all shadow-lg shadow-vermilion/25">
            Place Order (${escapeHtml(activePm.label)}) &bull; ${escapeHtml(totals.formatted.total)}
          </button>
        </form>
      `;
    });
    if (stepChanged) {
      requestAnimationFrame(() => {
        document.getElementById('checkout-heading')?.focus({ preventScroll: true });
      });
    }
    return;
  }

  // STEP 3: ORDER CONFIRMATION ([A7])
  const order = state.checkout.lastOrder;
  if (!order) return;
  lastRenderedOrderForPrint = order;

  const firstName = String(order.customer_name || state.checkout.form.name || 'Customer').split(' ')[0];
  const orderCurrency = order.display_currency || state.currency;
  const orderRate = Number(order.exchange_rate_snapshot) || state.siteConfig.usd_to_inr;
  const statusMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.pending;
  const items = Array.isArray(order.items_json) ? order.items_json : [];
  const addr = order.shipping_address;

  body.innerHTML = `
    <div class="text-center py-3 space-y-5">
      <div class="w-16 h-16 mx-auto rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center text-3xl animate-pop" aria-hidden="true">✓</div>
      <div>
        <div class="inline-flex items-center gap-2">
          <span class="font-mono text-xs text-vermilion font-bold uppercase tracking-wider">Order Reference Created</span>
          <span class="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold uppercase ${statusMeta.badgeClass}">${escapeHtml(statusMeta.label)}</span>
        </div>
        <h3 id="checkout-heading" tabindex="-1" class="text-2xl font-extrabold mt-1 focus:outline-none">Thank you, ${escapeHtml(firstName)}!</h3>
        <div class="flex flex-wrap items-center justify-center gap-2 text-xs text-obsidian/65 dark:text-white/65 mt-1.5">
          <span>Order <strong class="font-mono select-all text-obsidian dark:text-white">${escapeHtml(order.order_number)}</strong></span>
          <button type="button" data-action="copy-order-ref" data-order-number="${escapeHtml(order.order_number)}" class="px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10 font-mono text-[10px] font-semibold hover:text-vermilion transition-colors">Copy</button>
          <span>&bull; Payment: <strong class="uppercase font-mono">${escapeHtml(order.payment_method)}</strong></span>
        </div>
        ${
          addr?.address
            ? `<p class="text-[11px] text-obsidian/55 dark:text-white/55 mt-1">Shipping to ${escapeHtml(addr.address)}, ${escapeHtml(addr.city || '')}, ${escapeHtml(addr.country || '')}</p>`
            : ''
        }
        ${
          order.payment_handoff_notice
            ? `<p class="mt-2 px-3 py-1.5 rounded-xl bg-offwhite dark:bg-darkbg border border-black/8 dark:border-white/10 text-[11px] text-obsidian/70 dark:text-white/70">${escapeHtml(order.payment_handoff_notice)}</p>`
            : ''
        }
      </div>

      <div class="text-left p-4 rounded-2xl bg-offwhite dark:bg-darkbg border border-black/8 dark:border-white/10 space-y-2 text-xs">
        <div class="flex items-center justify-between">
          <p class="font-bold uppercase font-mono text-[10px] opacity-60">Itemized Summary</p>
          <button type="button" data-action="print-order" class="text-[11px] font-mono font-semibold text-vermilion hover:underline">Print Receipt</button>
        </div>
        ${items
          .map(
            (i) => `
          <div class="flex justify-between gap-3">
            <span class="truncate">${safeNumber(i.qty, 1)}× ${escapeHtml(i.title)} <span class="opacity-55">(${escapeHtml(i.variant || 'Standard')})</span></span>
            <span class="font-mono font-semibold shrink-0">${escapeHtml(formatMoney(i.line_total_usd, orderCurrency, orderRate))}</span>
          </div>
        `
          )
          .join('')}
        ${
          safeNumber(order.discount_usd, 0) > 0
            ? `<div class="flex justify-between text-emerald-600 dark:text-emerald-400 pt-1"><span>Promo (${escapeHtml(order.promo_code)})</span><span class="font-mono">-${escapeHtml(formatMoney(order.discount_usd, orderCurrency, orderRate))}</span></div>`
            : ''
        }
        <div class="flex justify-between opacity-70">
          <span>Shipping</span>
          <span class="font-mono">${safeNumber(order.shipping_usd, 0) === 0 ? 'FREE' : escapeHtml(formatMoney(order.shipping_usd, orderCurrency, orderRate))}</span>
        </div>
        <div class="flex justify-between font-bold text-sm pt-2 border-t border-black/10 dark:border-white/10">
          <span>Order Total</span>
          <span class="font-mono">${escapeHtml(formatOrderDisplayTotal(order))}</span>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          data-action="track-placed-order"
          data-order-number="${escapeHtml(order.order_number)}"
          data-email="${escapeHtml(order.customer_email || '')}"
          class="w-full py-3 rounded-full border border-black/15 dark:border-white/15 text-xs font-semibold hover:border-obsidian dark:hover:border-white transition-colors"
        >Track Order Status</button>
        <button
          type="button"
          data-action="close-checkout"
          class="w-full py-3 rounded-full bg-obsidian dark:bg-white text-white dark:text-obsidian text-xs font-semibold hover:opacity-90"
        >Continue Shopping</button>
      </div>
    </div>
  `;
  if (stepChanged) {
    requestAnimationFrame(() => {
      document.getElementById('checkout-heading')?.focus({ preventScroll: true });
    });
  }
}

// ===========================================================================
// Guest Order Lookup Modal ([A7])
// ===========================================================================
function renderLookupHelpers() {
  const demoHint = document.getElementById('lookup-demo-hint');
  if (demoHint) {
    demoHint.classList.toggle('hidden', isSupabaseConfigured);
  }

  const recentEl = document.getElementById('lookup-recent-orders');
  if (!recentEl) return;

  if (!Array.isArray(state.recentOrders) || state.recentOrders.length === 0) {
    recentEl.innerHTML = '';
    recentEl.classList.add('hidden');
    return;
  }

  recentEl.classList.remove('hidden');
  recentEl.innerHTML = `
    <p class="text-[10px] font-mono uppercase tracking-wider text-obsidian/55 dark:text-white/55 font-bold">Recent Orders This Session</p>
    <div class="flex flex-wrap gap-1.5">
      ${state.recentOrders
        .map(
          (o) => `
        <button
          type="button"
          data-action="fill-lookup-order"
          data-order-number="${escapeHtml(o.order_number)}"
          data-email="${escapeHtml(o.customer_email)}"
          class="px-2.5 py-1 rounded-full bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/15 text-[11px] font-mono hover:border-vermilion hover:text-vermilion transition-colors"
        >${escapeHtml(o.order_number)}</button>
      `
        )
        .join('')}
    </div>
  `;
}

async function openOrderLookup(prefillOrderNumber = '', prefillEmail = '') {
  const numInput = document.getElementById('lookup-order-number');
  const emailInput = document.getElementById('lookup-email');
  const resultEl = document.getElementById('order-lookup-result');

  if (numInput && prefillOrderNumber) numInput.value = prefillOrderNumber;
  if (emailInput && prefillEmail) emailInput.value = prefillEmail;

  renderLookupHelpers();

  const shouldAutoLookup = Boolean(resultEl && prefillOrderNumber && prefillEmail);
  if (resultEl) {
    resultEl.innerHTML = shouldAutoLookup
      ? '<div class="text-xs opacity-60">Looking up order…</div>'
      : '';
  }

  openOverlay('order-lookup');

  if (shouldAutoLookup) {
    await renderOrderLookupResult(prefillOrderNumber, prefillEmail);
  }
}

function renderOrderTimeline(status) {
  if (status === 'cancelled' || status === 'refunded') {
    const label = status === 'cancelled' ? 'Order Cancelled' : 'Order Refunded';
    return `
      <div class="px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/20 text-[11px] font-semibold text-red-700 dark:text-red-300">
        ${label} — Contact support if you need assistance.
      </div>
    `;
  }

  const activeIdx = Math.max(0, ORDER_TIMELINE_STEPS.findIndex((s) => s.id === status));
  return `
    <div class="grid grid-cols-4 gap-1.5 pt-1" aria-label="Order fulfillment progress">
      ${ORDER_TIMELINE_STEPS.map((step, i) => {
        const done = i <= activeIdx;
        return `
          <div class="space-y-1">
            <div class="h-1.5 rounded-full ${done ? 'bg-vermilion' : 'bg-black/10 dark:bg-white/10'}"></div>
            <p class="text-[10px] font-mono truncate ${done ? 'font-bold text-obsidian dark:text-white' : 'text-obsidian/45 dark:text-white/45'}">${escapeHtml(step.label)}</p>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

async function renderOrderLookupResult(orderNumber, email) {
  const resultEl = document.getElementById('order-lookup-result');
  if (!resultEl) return;

  const order = await lookupOrder(orderNumber, email);
  if (!order) {
    resultEl.innerHTML = `
      <div role="alert" class="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-xs text-red-700 dark:text-red-300 font-medium">
        No matching order found. Verify both your exact Order Reference and Email Address.
      </div>
    `;
    return;
  }

  lastRenderedOrderForPrint = order;
  const orderCurrency = order.display_currency || state.currency;
  const orderRate = Number(order.exchange_rate_snapshot) || state.siteConfig.usd_to_inr;
  const statusMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.pending;
  const dateLabel = formatOrderDate(order.created_at, orderCurrency);
  const items = Array.isArray(order.items_json) ? order.items_json : [];

  resultEl.innerHTML = `
    <div class="p-4 rounded-2xl bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10 space-y-3 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p class="font-mono font-bold text-sm">${escapeHtml(order.order_number)}</p>
          <p class="text-[11px] text-obsidian/60 dark:text-white/60">Placed ${escapeHtml(dateLabel)} &bull; Method: <span class="uppercase font-mono">${escapeHtml(order.payment_method)}</span></p>
        </div>
        <span class="px-2.5 py-1 rounded-full font-mono text-[11px] font-bold uppercase ${statusMeta.badgeClass}">${escapeHtml(statusMeta.label)}</span>
      </div>

      ${renderOrderTimeline(order.status)}

      <div class="pt-2 border-t border-black/8 dark:border-white/10 space-y-1.5">
        ${items
          .map(
            (i) => `
          <div class="flex justify-between gap-2">
            <span class="truncate">${safeNumber(i.qty, 1)}× ${escapeHtml(i.title)} ${i.variant ? `<span class="opacity-55">(${escapeHtml(i.variant)})</span>` : ''}</span>
            <span class="font-mono font-semibold shrink-0">${escapeHtml(formatMoney(i.line_total_usd, orderCurrency, orderRate))}</span>
          </div>
        `
          )
          .join('')}
      </div>

      <div class="pt-2 border-t border-black/8 dark:border-white/10 space-y-1 text-[11px]">
        <div class="flex justify-between opacity-70">
          <span>Subtotal</span>
          <span class="font-mono">${escapeHtml(formatMoney(order.subtotal_usd, orderCurrency, orderRate))}</span>
        </div>
        ${
          safeNumber(order.discount_usd, 0) > 0
            ? `<div class="flex justify-between text-emerald-600 dark:text-emerald-400">
                <span>Promo (${escapeHtml(order.promo_code || '')})</span>
                <span class="font-mono">-${escapeHtml(formatMoney(order.discount_usd, orderCurrency, orderRate))}</span>
              </div>`
            : ''
        }
        <div class="flex justify-between opacity-70">
          <span>Shipping</span>
          <span class="font-mono">${safeNumber(order.shipping_usd, 0) === 0 ? 'FREE' : escapeHtml(formatMoney(order.shipping_usd, orderCurrency, orderRate))}</span>
        </div>
      </div>

      <div class="pt-2 border-t border-black/10 dark:border-white/10 flex items-center justify-between font-bold text-sm">
        <span>Total</span>
        <div class="flex items-center gap-3">
          <button type="button" data-action="print-order" class="text-[11px] font-mono font-semibold text-vermilion hover:underline">Print Receipt</button>
          <span class="font-mono">${escapeHtml(formatOrderDisplayTotal(order))}</span>
        </div>
      </div>
    </div>
  `;
}

// ===========================================================================
// Legal Modals ([A8])
// ===========================================================================
function openLegalModal(docKey) {
  const doc = LEGAL_DOCUMENTS[docKey];
  if (!doc) return;

  const titleEl = document.getElementById('legal-title');
  const bodyEl = document.getElementById('legal-body');
  if (!titleEl || !bodyEl) return;

  titleEl.textContent = doc.title;
  bodyEl.innerHTML = `
    <div class="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs font-mono text-amber-800 dark:text-amber-300">
      ${escapeHtml(doc.notice)}
    </div>
    ${doc.sections
      .map(
        (s) => `
      <div class="space-y-1">
        <h3 class="text-sm font-bold">${escapeHtml(s.heading)}</h3>
        <p class="text-xs text-obsidian/75 dark:text-white/75 leading-relaxed">${escapeHtml(s.body)}</p>
      </div>
    `
      )
      .join('')}
  `;

  openOverlay('legal');
}

// ===========================================================================
// Filter Actions
// ===========================================================================
function setCategory(cat) {
  state.category = cat;
  renderCatalogCategoryPills();
  renderCatalog();
  syncUrlState();
}

function syncFilterControlsUI() {
  const desk = document.getElementById('desktop-search');
  const mob = document.getElementById('mobile-search');
  const saleToggle = document.getElementById('sale-toggle');
  const stockToggle = document.getElementById('in-stock-toggle');
  const sortSelect = document.getElementById('sort-select');
  if (desk) desk.value = state.search;
  if (mob) mob.value = state.search;
  if (saleToggle) saleToggle.checked = state.saleOnly;
  if (stockToggle) stockToggle.checked = state.inStockOnly;
  if (sortSelect) sortSelect.value = state.sort;
}

function resetAllFilters() {
  state.category = 'All';
  state.search = '';
  state.saleOnly = false;
  state.inStockOnly = false;
  state.sort = 'featured';
  refreshPriceCeiling(true);

  syncFilterControlsUI();
  renderPriceSliderUI();
  renderCatalogCategoryPills();
  renderCatalog();
  syncUrlState();
}

function handleAddToCartAction(productId, color, option, qty = 1, { openDrawer = false, silent = false } = {}) {
  const result = addToCart(productId, color, option, qty);
  if (!result.ok) {
    showToast(result.reason || 'Unable to add item', 'error');
    return result;
  }

  renderCart();
  renderCatalog();
  renderBundleSection();
  animateCartBadge();

  if (!silent) {
    if (result.clamped) {
      showToast(`Added ${result.addedQty} (clamped to remaining stock of ${result.stock})`);
    } else {
      showToast(`Added ${result.product.title} to cart`);
    }
  }
  if (openDrawer) {
    openOverlay('cart');
  }
  return result;
}

// ===========================================================================
// Event Wiring & Initialization
// ===========================================================================
function initOverlays() {
  registerOverlay('quickview', {
    type: 'modal',
    panelEl: document.getElementById('quickview-modal'),
    closeFn: () => closeOverlay('quickview'),
  });
  registerOverlay('wishlist', {
    type: 'drawer',
    panelEl: document.getElementById('wishlist-drawer'),
    backdropEl: document.getElementById('wishlist-backdrop'),
    closeFn: () => closeOverlay('wishlist'),
  });
  registerOverlay('cart', {
    type: 'drawer',
    panelEl: document.getElementById('cart-drawer'),
    backdropEl: document.getElementById('cart-backdrop'),
    closeFn: () => closeOverlay('cart'),
  });
  registerOverlay('checkout', {
    type: 'modal',
    panelEl: document.getElementById('checkout-modal'),
    closeFn: () => closeOverlay('checkout'),
  });
  registerOverlay('order-lookup', {
    type: 'modal',
    panelEl: document.getElementById('order-lookup-modal'),
    closeFn: () => closeOverlay('order-lookup'),
  });
  registerOverlay('legal', {
    type: 'modal',
    panelEl: document.getElementById('legal-modal'),
    closeFn: () => closeOverlay('legal'),
  });
}

function bindGlobalEvents() {
  // Search with 200ms debounce ([A6])
  const debouncedSearch = debounce((value) => {
    state.search = value;
    renderCatalog();
    syncUrlState();
  }, 200);

  ['desktop-search', 'mobile-search'].forEach((id) => {
    const input = document.getElementById(id);
    if (!input) return;
    input.addEventListener('input', (e) => {
      const value = e.target.value;
      const otherId = id === 'desktop-search' ? 'mobile-search' : 'desktop-search';
      const otherEl = document.getElementById(otherId);
      if (otherEl && otherEl.value !== value) otherEl.value = value;
      debouncedSearch(value);
    });
  });

  // Static header, filter, and modal controls
  document.getElementById('brand-home-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    resetAllFilters();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  document.getElementById('dismiss-announcement')?.addEventListener('click', () => {
    dismissAnnouncement(state.siteConfig.announcement);
    renderAnnouncementBar();
  });

  document.getElementById('currency-btn')?.addEventListener('click', () => {
    const next = state.currency === 'USD' ? 'INR' : 'USD';
    const prevDefaultCountry = DEFAULT_COUNTRY_BY_CURRENCY[state.currency];
    const nextDefaultCountry = DEFAULT_COUNTRY_BY_CURRENCY[next];
    if (!state.checkout.form.address && state.checkout.form.country === prevDefaultCountry && nextDefaultCountry) {
      state.checkout.form.country = nextDefaultCountry;
    }
    setCurrency(next);
    syncCurrencyUI();
    showToast(`Currency switched to ${next}`);
  });

  document.getElementById('theme-btn')?.addEventListener('click', () => {
    const next = toggleTheme();
    applyTheme();
    showToast(`${next === 'dark' ? 'Dark' : 'Light'} mode enabled`);
  });

  document.getElementById('wishlist-open-btn')?.addEventListener('click', () => {
    renderWishlist();
    openOverlay('wishlist');
  });

  document.getElementById('wishlist-close-btn')?.addEventListener('click', () => closeOverlay('wishlist'));
  document.getElementById('wishlist-backdrop')?.addEventListener('click', () => closeOverlay('wishlist'));

  document.getElementById('cart-open-btn')?.addEventListener('click', () => {
    renderCart();
    openOverlay('cart');
  });

  document.getElementById('mobile-cart-bar-btn')?.addEventListener('click', () => {
    renderCart();
    openOverlay('cart');
  });

  document.getElementById('cart-clear-btn')?.addEventListener('click', () => {
    if (!cartClearConfirmPending) {
      cartClearConfirmPending = true;
      renderCart();
      if (cartClearConfirmTimer) clearTimeout(cartClearConfirmTimer);
      cartClearConfirmTimer = setTimeout(() => {
        cartClearConfirmPending = false;
        renderCart();
      }, 3500);
      return;
    }
    cartClearConfirmPending = false;
    if (cartClearConfirmTimer) {
      clearTimeout(cartClearConfirmTimer);
      cartClearConfirmTimer = null;
    }
    clearCart();
    lastPromoInlineMsg = '';
    renderCart();
    renderCatalog();
    renderBundleSection();
    showToast('Cart cleared');
  });

  document.getElementById('cart-close-btn')?.addEventListener('click', () => closeOverlay('cart'));
  document.getElementById('cart-backdrop')?.addEventListener('click', () => closeOverlay('cart'));

  document.getElementById('checkout-close-btn')?.addEventListener('click', () => closeOverlay('checkout'));
  document.getElementById('lookup-close-btn')?.addEventListener('click', () => closeOverlay('order-lookup'));
  document.getElementById('legal-close-btn')?.addEventListener('click', () => closeOverlay('legal'));

  // Backdrop clicks for modals
  ['quickview-modal', 'checkout-modal', 'order-lookup-modal', 'legal-modal'].forEach((modalId) => {
    const modal = document.getElementById(modalId);
    modal?.addEventListener('click', (e) => {
      if (e.target === modal) {
        const key = modalId === 'quickview-modal'
          ? 'quickview'
          : modalId === 'checkout-modal'
            ? 'checkout'
            : modalId === 'order-lookup-modal'
              ? 'order-lookup'
              : 'legal';
        closeOverlay(key);
      }
    });
  });

  document.getElementById('hero-deals-btn')?.addEventListener('click', () => {
    state.saleOnly = true;
    const toggle = document.getElementById('sale-toggle');
    if (toggle) toggle.checked = true;
    renderCatalog();
    syncUrlState();
    document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
  });

  const openHeroArrival = () => {
    const card = document.getElementById('new-arrival-card');
    const pid = card?.dataset?.productId || 'kv-el-02';
    openQuickView(pid);
  };
  document.getElementById('new-arrival-card')?.addEventListener('click', openHeroArrival);
  document.getElementById('new-arrival-card')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openHeroArrival();
    }
  });

  document.getElementById('sort-select')?.addEventListener('change', (e) => {
    state.sort = e.target.value;
    renderCatalog();
    syncUrlState();
  });

  document.getElementById('price-slider')?.addEventListener('input', (e) => {
    state.maxPriceUSD = safeNumber(e.target.value, state.priceCeiling.max);
    const valEl = document.getElementById('price-slider-val');
    if (valEl) {
      valEl.textContent = formatMoney(state.maxPriceUSD, state.currency, state.siteConfig.usd_to_inr);
    }
    renderCatalog();
    syncUrlState();
  });

  document.getElementById('sale-toggle')?.addEventListener('change', (e) => {
    state.saleOnly = Boolean(e.target.checked);
    renderCatalog();
    syncUrlState();
  });

  document.getElementById('in-stock-toggle')?.addEventListener('change', (e) => {
    state.inStockOnly = Boolean(e.target.checked);
    renderCatalog();
    syncUrlState();
  });

  document.getElementById('reset-filters-btn')?.addEventListener('click', resetAllFilters);
  document.getElementById('empty-reset-btn')?.addEventListener('click', resetAllFilters);

  document.getElementById('clear-recent-btn')?.addEventListener('click', () => {
    state.recentlyViewed = [];
    persistState();
    renderRecentlyViewed();
    showToast('Cleared recently viewed items');
  });

  document.getElementById('retry-catalog-btn')?.addEventListener('click', async () => {
    state.catalogLoading = true;
    renderCatalog();
    const [, prodRes] = await Promise.all([loadSiteConfig(), loadProducts()]);
    state.catalogLoading = false;
    renderDemoModeBanner();
    refreshPriceCeiling(false);
    renderNewArrivalCard();
    renderCategoryBento();
    renderCatalogCategoryPills();
    renderPriceSliderUI();
    renderCatalog();
    renderBundleSection();
    renderRecentlyViewed();
    renderCart();
    renderWishlist();
    if (prodRes.ok) {
      showToast('Live catalog synced');
    } else {
      showToast('Offline — showing cached catalog', 'error');
    }
  });

  document.getElementById('bundle-add-btn')?.addEventListener('click', () => {
    const bundle = getBundleProduct();
    if (!bundle) return;
    const color = bundle.colors?.[0]?.name || 'Default';
    const option = bundle.options?.[0] || 'Standard';
    handleAddToCartAction(bundle.id, color, option, 1, { openDrawer: true });
  });

  document.getElementById('bundle-quickview-btn')?.addEventListener('click', () => {
    const bundle = getBundleProduct();
    if (bundle) openQuickView(bundle.id);
  });

  document.getElementById('fill-demo-lookup-btn')?.addEventListener('click', () => {
    const numInput = document.getElementById('lookup-order-number');
    const emailInput = document.getElementById('lookup-email');
    if (numInput) numInput.value = 'KOVA-20261213-1042';
    if (emailInput) emailInput.value = 'demo@kova.store';
    renderOrderLookupResult('KOVA-20261213-1042', 'demo@kova.store');
  });

  // Persist checkout shipping draft live while typing
  document.addEventListener('input', (e) => {
    if (!e.target?.closest?.('#checkout-shipping-form')) return;
    const idMap = {
      'chk-name': 'name',
      'chk-email': 'email',
      'chk-phone': 'phone',
      'chk-address': 'address',
      'chk-city': 'city',
      'chk-postal': 'postal',
      'chk-country': 'country',
    };
    const field = idMap[e.target.id];
    if (!field) return;
    state.checkout.form[field] = e.target.value;
    saveCheckoutDraft();
    const errEl = document.getElementById(`chk-err-${field}`);
    if (errEl) errEl.classList.add('hidden');
  });

  // Newsletter with email normalization, validation, honeypot check & Supabase persistence
  document.getElementById('newsletter-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const hpInput = document.getElementById('newsletter-hp');
    const emailInput = document.getElementById('newsletter-email');
    const errEl = document.getElementById('newsletter-error');

    if (hpInput && hpInput.value.trim() !== '') {
      // Bot caught by honeypot: silently ignore
      e.target.reset();
      return;
    }

    const email = normalizeEmail(emailInput?.value || '');
    if (!isValidEmail(email)) {
      if (errEl) {
        errEl.textContent = 'Please enter a valid email address.';
        errEl.classList.remove('hidden');
      }
      emailInput?.focus();
      return;
    }

    if (errEl) errEl.classList.add('hidden');

    const submitBtn = e.target.querySelector('button[type="submit"]');
    const originalLabel = submitBtn ? submitBtn.textContent : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Subscribing…';
    }

    let res;
    try {
      res = await subscribeNewsletter(email);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = originalLabel;
      }
    }

    if (!res.ok) {
      if (errEl) {
        errEl.textContent = res.reason || 'Could not subscribe right now. Please try again.';
        errEl.classList.remove('hidden');
      }
      return;
    }

    if (emailInput) emailInput.value = '';
    showToast(
      res.alreadySubscribed
        ? "You're already subscribed."
        : 'Subscribed to KOVA Dispatch!'
    );
  });

  // Order Lookup form submit
  document.getElementById('order-lookup-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const orderNum = document.getElementById('lookup-order-number')?.value || '';
    const email = document.getElementById('lookup-email')?.value || '';
    const resultEl = document.getElementById('order-lookup-result');
    if (resultEl) {
      resultEl.innerHTML = '<div class="text-xs opacity-60">Looking up order…</div>';
    }
    await renderOrderLookupResult(orderNum, email);
  });

  // Delegated click handler across document for dynamic UI elements (XSS-safe, zero inline onclick)
  document.addEventListener('click', async (e) => {
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;

    const action = actionEl.dataset.action;

    if (action === 'copy-announce-promo') {
      const code = String(actionEl.dataset.code || '').trim().toUpperCase();
      if (code) {
        await copyTextToClipboard(code);
        showToast(`Promo code ${code} copied!`);
      }
      return;
    }

    if (action === 'nav-filter') {
      const cat = actionEl.dataset.cat || 'All';
      setCategory(cat);
      document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (action === 'set-category') {
      setCategory(actionEl.dataset.cat || 'All');
      return;
    }
    if (action === 'clear-filter') {
      const filterKey = actionEl.dataset.filter;
      if (filterKey === 'category') state.category = 'All';
      else if (filterKey === 'search') state.search = '';
      else if (filterKey === 'price') state.maxPriceUSD = state.priceCeiling.max;
      else if (filterKey === 'sale') state.saleOnly = false;
      else if (filterKey === 'stock') state.inStockOnly = false;
      else if (filterKey === 'sort') state.sort = 'featured';
      syncFilterControlsUI();
      renderPriceSliderUI();
      renderCatalogCategoryPills();
      renderCatalog();
      syncUrlState();
      return;
    }
    if (action === 'clear-all-filters') {
      resetAllFilters();
      return;
    }
    if (action === 'open-pdp') {
      openQuickView(actionEl.dataset.productId);
      return;
    }
    if (action === 'open-pdp-from-wishlist') {
      closeOverlay('wishlist');
      openQuickView(actionEl.dataset.productId);
      return;
    }
    if (action === 'close-pdp') {
      closeOverlay('quickview');
      return;
    }
    if (action === 'copy-sku') {
      const sku = actionEl.dataset.sku || '';
      await copyTextToClipboard(sku);
      showToast(`Copied SKU: ${sku}`);
      return;
    }
    if (action === 'copy-pdp-link') {
      const slug = actionEl.dataset.slug || '';
      let shareUrl = slug;
      if (canMutateUrl()) {
        const url = new URL(window.location.href);
        url.searchParams.set('product', slug);
        shareUrl = url.toString();
      }
      await copyTextToClipboard(shareUrl);
      showToast('Product link copied');
      return;
    }
    if (action === 'select-color') {
      const pid = actionEl.dataset.productId;
      const idx = Number(actionEl.dataset.colorIdx || 0);
      state.activeColors[pid] = idx;
      updateCardColorSelection(pid, idx);
      return;
    }
    if (action === 'toggle-wishlist') {
      const pid = actionEl.dataset.productId;
      const res = toggleWishlist(pid);
      showToast(res.added ? 'Saved to Wishlist' : 'Removed from Wishlist');
      renderCatalog();
      renderWishlist();
      if (pdpState.productId === pid && overlayRegistry.get('quickview')?.isOpen) {
        renderQuickView();
      }
      return;
    }
    if (action === 'wishlist-add-all') {
      const res = addAllWishlistToCart();
      renderCart();
      renderCatalog();
      renderBundleSection();
      renderWishlist();
      if (res.addedCount > 0) {
        animateCartBadge();
        showToast(
          res.skippedCount > 0
            ? `Moved ${res.addedCount} item(s) to cart (${res.skippedCount} unavailable)`
            : `Moved ${res.addedCount} item(s) to cart`
        );
      } else {
        showToast('No available wishlist items to move', 'error');
      }
      return;
    }
    if (action === 'move-wishlist-to-cart') {
      const pid = actionEl.dataset.productId;
      const prod = getProductById(pid);
      if (!prod) return;
      const res = handleAddToCartAction(
        pid,
        prod.colors?.[0]?.name || 'Default',
        prod.options?.[0] || 'Standard',
        1
      );
      if (res.ok) {
        toggleWishlist(pid);
        renderCatalog();
        renderWishlist();
      }
      return;
    }
    if (action === 'add-to-cart') {
      handleAddToCartAction(
        actionEl.dataset.productId,
        actionEl.dataset.color,
        actionEl.dataset.option,
        1
      );
      return;
    }
    if (action === 'pdp-color') {
      pdpState.colorIdx = Number(actionEl.dataset.colorIdx || 0);
      renderQuickView();
      return;
    }
    if (action === 'pdp-option') {
      pdpState.optionIdx = Number(actionEl.dataset.optionIdx || 0);
      renderQuickView();
      return;
    }
    if (action === 'pdp-qty-dec') {
      pdpState.qty = Math.max(1, pdpState.qty - 1);
      pdpState.stockWarning = '';
      renderQuickView();
      return;
    }
    if (action === 'pdp-qty-inc') {
      const remaining = getRemainingStock(pdpState.productId);
      if (pdpState.qty >= remaining) {
        pdpState.stockWarning = `Maximum available stock (${remaining} remaining) reached.`;
      } else {
        pdpState.qty += 1;
        pdpState.stockWarning = '';
      }
      renderQuickView();
      return;
    }
    if (action === 'pdp-add') {
      const p = getProductById(pdpState.productId);
      if (!p) return;
      const color = p.colors?.[pdpState.colorIdx]?.name || 'Default';
      const option = p.options?.[pdpState.optionIdx] || 'Standard';
      const res = handleAddToCartAction(p.id, color, option, pdpState.qty);
      if (res.ok) {
        closeOverlay('quickview');
      } else {
        pdpState.stockWarning = res.reason || '';
        renderQuickView();
      }
      return;
    }
    if (action === 'pdp-wishlist') {
      const pid = pdpState.productId;
      const res = toggleWishlist(pid);
      showToast(res.added ? 'Saved to Wishlist' : 'Removed from Wishlist');
      renderCatalog();
      renderWishlist();
      renderQuickView();
      return;
    }
    if (action === 'pdp-buy-now') {
      const p = getProductById(pdpState.productId);
      if (!p) return;
      const color = p.colors?.[pdpState.colorIdx]?.name || 'Default';
      const option = p.options?.[pdpState.optionIdx] || 'Standard';
      const res = handleAddToCartAction(p.id, color, option, pdpState.qty, { silent: true });
      if (res.ok) {
        closeOverlay('quickview');
        openCheckout();
      } else {
        pdpState.stockWarning = res.reason || '';
        renderQuickView();
      }
      return;
    }
    if (action === 'close-cart') {
      closeOverlay('cart');
      return;
    }
    if (action === 'cart-qty-dec' || action === 'cart-qty-inc') {
      const delta = action === 'cart-qty-inc' ? 1 : -1;
      const res = updateCartQty(actionEl.dataset.cartKey, delta);
      if (!res.ok && res.reason) {
        showToast(res.reason, 'error');
      } else if (res.promoClearedReason) {
        lastPromoInlineMsg = res.promoClearedReason;
        showToast(res.promoClearedReason, 'error');
      } else {
        lastPromoInlineMsg = '';
      }
      renderCart();
      renderCatalog();
      renderBundleSection();
      return;
    }
    if (action === 'remove-cart-item') {
      const res = removeCartItem(actionEl.dataset.cartKey);
      if (res.promoClearedReason) {
        lastPromoInlineMsg = res.promoClearedReason;
        showToast(res.promoClearedReason, 'error');
      } else {
        lastPromoInlineMsg = '';
      }
      renderCart();
      renderCatalog();
      renderBundleSection();
      return;
    }
    if (action === 'save-for-later') {
      const res = moveCartItemToWishlist(actionEl.dataset.cartKey);
      if (res.ok) {
        showToast(
          res.product ? `Saved ${res.product.title} to Wishlist` : 'Saved for later'
        );
        if (res.promoClearedReason) {
          lastPromoInlineMsg = res.promoClearedReason;
          showToast(res.promoClearedReason, 'error');
        }
        renderCart();
        renderWishlist();
        renderCatalog();
        renderBundleSection();
      }
      return;
    }
    if (action === 'quick-promo') {
      const code = actionEl.dataset.code || '';
      const res = await applyPromoCode(code);
      if (!res.ok) {
        lastPromoInlineMsg = res.reason;
        renderCart();
        showToast(res.reason, 'error');
        return;
      }
      lastPromoInlineMsg = '';
      renderCart();
      showToast(`${res.promo.code} applied — ${res.promo.discount_percent}% off!`);
      return;
    }
    if (action === 'remove-promo') {
      removePromoCode();
      lastPromoInlineMsg = '';
      renderCart();
      showToast('Promo code removed');
      return;
    }
    if (action === 'proceed-to-checkout') {
      closeOverlay('cart');
      openCheckout();
      return;
    }
    if (action === 'clear-checkout-draft') {
      clearCheckoutDraft();
      renderCheckout();
      showToast('Cleared saved shipping details');
      return;
    }
    if (action === 'checkout-back-step1') {
      state.checkout.step = 1;
      renderCheckout();
      return;
    }
    if (action === 'select-payment-method') {
      state.checkout.paymentMethod = normalizePaymentMethod(actionEl.dataset.method, state.currency);
      renderCheckout();
      return;
    }
    if (action === 'copy-order-ref') {
      const orderNum = actionEl.dataset.orderNumber || '';
      await copyTextToClipboard(orderNum);
      showToast(`Copied order reference ${orderNum}`);
      return;
    }
    if (action === 'print-order') {
      if (lastRenderedOrderForPrint) {
        printOrderReceipt(lastRenderedOrderForPrint);
      }
      return;
    }
    if (action === 'close-checkout') {
      closeOverlay('checkout');
      return;
    }
    if (action === 'open-order-lookup') {
      openOrderLookup();
      return;
    }
    if (action === 'fill-lookup-order') {
      const orderNum = actionEl.dataset.orderNumber || '';
      const email = actionEl.dataset.email || '';
      const numInput = document.getElementById('lookup-order-number');
      const emailInput = document.getElementById('lookup-email');
      if (numInput) numInput.value = orderNum;
      if (emailInput) emailInput.value = email;
      await renderOrderLookupResult(orderNum, email);
      return;
    }
    if (action === 'track-placed-order') {
      const orderNum = actionEl.dataset.orderNumber || '';
      const email = actionEl.dataset.email || '';
      closeOverlay('checkout');
      openOrderLookup(orderNum, email);
      return;
    }
    if (action === 'open-legal') {
      openLegalModal(actionEl.dataset.legal);
    }
  });

  // Delegated keyboard activation on [role="button"][data-action] cards
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute('role') === 'button' && e.target.dataset.action) {
      e.preventDefault();
      e.target.click();
    }

    // [A6] '/' or Cmd/Ctrl+K focuses search ONLY when not typing inside form fields or overlays
    const isCmdK = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k';
    if (e.key === '/' || isCmdK) {
      const active = document.activeElement;
      const isInputFocused =
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable);
      if ((!isInputFocused || isCmdK) && openOverlayStack.length === 0) {
        e.preventDefault();
        const desktop = document.getElementById('desktop-search');
        const mobile = document.getElementById('mobile-search');
        if (desktop && desktop.offsetParent !== null) {
          desktop.focus();
        } else if (mobile) {
          mobile.focus();
        }
      }
    }

    if (e.key === 'Escape' && openOverlayStack.length > 0) {
      e.preventDefault();
      closeTopOverlay();
    }
  });

  // Delegated dynamic form submissions inside cart & checkout
  document.addEventListener('submit', async (e) => {
    if (e.target.id === 'cart-promo-form') {
      e.preventDefault();
      const input = document.getElementById('cart-promo-input');
      const submitBtn = e.target.querySelector('button[type="submit"]');
      const originalLabel = submitBtn ? submitBtn.textContent : '';

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Checking…';
      }

      let res;
      try {
        res = await applyPromoCode(input?.value || '');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalLabel;
        }
      }

      if (!res.ok) {
        lastPromoInlineMsg = res.reason;
        renderCart();
        showToast(res.reason, 'error');
        return;
      }
      lastPromoInlineMsg = '';
      renderCart();
      if (res.replacedCode) {
        showToast(`Replaced ${res.replacedCode} with ${res.promo.code} (${res.promo.discount_percent}% off)`);
      } else {
        showToast(`${res.promo.code} applied — ${res.promo.discount_percent}% off!`);
      }
      return;
    }

    if (e.target.id === 'checkout-shipping-form') {
      e.preventDefault();
      const name = (document.getElementById('chk-name')?.value || '').trim();
      const email = normalizeEmail(document.getElementById('chk-email')?.value || '');
      const phone = (document.getElementById('chk-phone')?.value || '').trim();
      const address = (document.getElementById('chk-address')?.value || '').trim();
      const city = (document.getElementById('chk-city')?.value || '').trim();
      const postal = (document.getElementById('chk-postal')?.value || '').trim();
      const country = (document.getElementById('chk-country')?.value || '').trim();
      const errEl = document.getElementById('chk-step1-err');

      const setFieldError = (field, msg) => {
        const el = document.getElementById(`chk-err-${field}`);
        if (!el) return;
        if (msg) {
          el.textContent = msg;
          el.classList.remove('hidden');
        } else {
          el.textContent = '';
          el.classList.add('hidden');
        }
      };

      const fieldErrors = {
        name: name ? '' : 'Full name is required.',
        email: isValidEmail(email) ? '' : 'Enter a valid email address.',
        phone: phone && !/^[+\d\s().-]{6,20}$/.test(phone) ? 'Enter a valid phone number or leave blank.' : '',
        country: country ? '' : 'Country is required.',
        address: address ? '' : 'Street address is required.',
        city: city ? '' : 'City is required.',
        postal: postal ? '' : 'Postal code is required.',
      };

      let firstInvalidId = null;
      for (const [field, msg] of Object.entries(fieldErrors)) {
        setFieldError(field, msg);
        if (msg && !firstInvalidId) firstInvalidId = `chk-${field}`;
      }

      if (firstInvalidId) {
        if (errEl) {
          errEl.textContent = 'Please review the highlighted shipping fields.';
          errEl.classList.remove('hidden');
        }
        document.getElementById(firstInvalidId)?.focus();
        return;
      }

      if (errEl) errEl.classList.add('hidden');
      state.checkout.form = { name, email, phone, address, city, postal, country };
      saveCheckoutDraft();
      state.checkout.step = 2;
      renderCheckout();
      return;
    }

    if (e.target.id === 'checkout-payment-form') {
      e.preventDefault();
      const errEl = document.getElementById('chk-step2-err');
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('hidden');
      }

      const submitBtn = e.target.querySelector('button[type="submit"]');
      const originalLabel = submitBtn ? submitBtn.textContent : '';

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Placing order…';
      }

      let res;
      try {
        res = await submitOrder();
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalLabel;
        }
      }

      if (!res.ok) {
        const msg = res.reason || 'Order could not be placed';
        if (errEl) {
          errEl.textContent = msg;
          errEl.classList.remove('hidden');
        }
        showToast(msg, 'error');
        await loadProducts();
        refreshPriceCeiling(false);
        renderCatalog();
        renderBundleSection();
        renderCart();
        return;
      }

      const handoff = await handlePaymentGatewayHandoff(res.order);
      state.checkout.lastOrder = {
        ...res.order,
        payment_handoff_notice: handoff?.notice || '',
      };

      await loadProducts();
      refreshPriceCeiling(false);
      renderCart();
      renderCatalog();
      renderBundleSection();
      renderNewArrivalCard();
      state.checkout.step = 3;
      renderCheckout();
      showToast(`Order ${res.order.order_number} created`);
    }
  });
}

// ===========================================================================
// Boot Sequence
// ===========================================================================
async function initApp() {
  const initialProductSlug = getInitialUrlProductSlug();
  applyTheme();
  initOverlays();
  bindGlobalEvents();
  bindImageFallbacks(document);
  syncFilterControlsUI();

  state.catalogLoading = true;
  renderDemoModeBanner();
  renderCatalog();  // renders skeletons immediately

  const [, prodRes] = await Promise.all([loadSiteConfig(), loadProducts()]);
  renderDemoModeBanner();
  refreshPriceCeiling(true);

  if (state.promo && isSupabaseConfigured) {
    const promoError = await syncStoredPromoWithServer();
    if (promoError) showToast(promoError, 'error');
  }

  state.catalogLoading = false;
  renderCategoryBento();
  renderCatalogCategoryPills();
  syncCurrencyUI();
  renderPriceSliderUI();
  startFlashTimer();

  if (Array.isArray(prodRes?.adjustments) && prodRes.adjustments.length > 0) {
    showToast(prodRes.adjustments[0]);
  }

  if (initialProductSlug) {
    const match = getActiveProducts().find(
      (p) => p.slug === initialProductSlug || p.id === initialProductSlug
    );
    if (match) {
      openQuickView(match.id);
    }
  }

  const debouncedRealtimeProductSync = debounce(async () => {
    await loadProducts();
    renderDemoModeBanner();
    refreshPriceCeiling(false);
    renderCategoryBento();
    renderCatalogCategoryPills();
    renderNewArrivalCard();
    renderPriceSliderUI();
    renderCatalog();
    renderBundleSection();
    renderRecentlyViewed();
    renderCart();
    renderWishlist();
    if (pdpState.productId && overlayRegistry.get('quickview')?.isOpen) {
      if (getProductById(pdpState.productId)) renderQuickView();
      else closeOverlay('quickview');
    }
    if (overlayRegistry.get('checkout')?.isOpen && state.checkout.step !== 3) {
      if (state.cart.length === 0) closeOverlay('checkout');
      else renderCheckout();
    }
  }, 500);

  const debouncedRealtimeConfigSync = debounce(async () => {
    await loadSiteConfig();
    syncCurrencyUI();
    startFlashTimer();
  }, 500);

  if (realtimeUnsubscribe) realtimeUnsubscribe();
  realtimeUnsubscribe = subscribeRealtimeUpdates({
    onProductsChange: debouncedRealtimeProductSync,
    onSiteConfigChange: debouncedRealtimeConfigSync,
  });
}

window.addEventListener('DOMContentLoaded', initApp);
