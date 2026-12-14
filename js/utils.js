/**
 * KOVA Shared Utilities
 *
 * [A3] Single-source currency math & formatting (NO currency math outside this file).
 * [A6] XSS escaping, regex-safe search, debounce, focus trap, scroll lock.
 */

import {
  FLAT_SHIPPING_USD,
  FREE_SHIPPING_THRESHOLD_USD,
  PAYMENT_METHODS_BY_CURRENCY,
  SITE_CONFIG,
  USD_TO_INR,
} from './config.js';

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

/**
 * Escapes HTML special characters to prevent XSS in template rendering.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"'`]/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

/**
 * Escapes RegExp metacharacters for safe case-insensitive search matching.
 * @param {string} str
 * @returns {string}
 */
export function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Sanitizes image URLs so only http(s) or relative local paths are accepted.
 * @param {unknown} url
 * @returns {string}
 */
export function sanitizeImageUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  if (/^(\.\/|images\/|assets\/)[a-zA-Z0-9._\-\/]+$/.test(trimmed)) {
    return trimmed;
  }
  return '';
}

/**
 * Sanitizes CSS color swatches to strict hex color literals (#RGB, #RRGGBB, #RRGGBBAA).
 * Prevents CSS style-attribute injection from untrusted catalog JSON.
 * @param {unknown} hex
 * @param {string} [fallback='#18181B']
 * @returns {string}
 */
export function sanitizeHexColor(hex, fallback = '#18181B') {
  if (typeof hex !== 'string') return fallback;
  const trimmed = hex.trim();
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed) ? trimmed : fallback;
}

/**
 * Safely copies plain text to clipboard with a legacy textarea fallback for restricted webviews.
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyTextToClipboard(text) {
  const value = String(text ?? '');
  if (!value) return false;
  try {
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to legacy execCommand fallback
  }

  try {
    if (!globalThis.document?.body) return false;
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

/**
 * Formats an ISO timestamp cleanly without throwing or returning "Invalid Date".
 * @param {string|null|undefined} isoString
 * @param {'USD'|'INR'} [currency='USD']
 * @returns {string}
 */
export function formatOrderDate(isoString, currency = 'USD') {
  if (!isoString) return 'Recently';
  const ts = Date.parse(isoString);
  if (!Number.isFinite(ts)) return 'Recently';
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  return new Date(ts).toLocaleDateString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Returns an estimated tracked dispatch window label for checkout display.
 * @param {string} country
 * @returns {string}
 */
export function computeDeliveryEstimate(country) {
  const clean = String(country || '').trim().toLowerCase();
  if (clean === 'india' || clean === 'united states' || clean === 'usa' || clean === 'us') {
    return 'Est. delivery in 2–4 business days';
  }
  return 'Est. international delivery in 4–7 business days';
}

/**
 * Delays function execution until `delayMs` has elapsed since the last call.
 * @template {(...args: any[]) => void} T
 * @param {T} fn
 * @param {number} [delayMs=200]
 * @returns {T & { cancel: () => void }}
 */
export function debounce(fn, delayMs = 200) {
  let timerId = null;
  const debounced = (...args) => {
    if (timerId !== null) clearTimeout(timerId);
    timerId = setTimeout(() => {
      timerId = null;
      fn(...args);
    }, delayMs);
  };
  debounced.cancel = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };
  return debounced;
}

/**
 * Returns a finite non-negative number or fallback.
 * @param {unknown} value
 * @param {number} [fallback=0]
 * @returns {number}
 */
export function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Rounds currency amounts strictly to 2 decimal places without NaN/Infinity.
 * @param {unknown} amount
 * @returns {number}
 */
export function roundMoney(amount) {
  const n = safeNumber(amount, 0);
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * [A2][A3] Resolves the effective USD price for a product (sale price when active).
 * @param {object} product
 * @returns {number}
 */
export function getEffectivePriceUsd(product) {
  if (!product) return 0;
  const base = Math.max(0, safeNumber(product.price_usd, 0));
  const sale = product.sale_price_usd !== null && product.sale_price_usd !== undefined
    ? safeNumber(product.sale_price_usd, NaN)
    : NaN;
  if (product.on_sale && Number.isFinite(sale) && sale >= 0 && sale < base) {
    return roundMoney(sale);
  }
  return roundMoney(base);
}

/**
 * [A3] Computes USD savings when a product is on sale.
 * @param {object} product
 * @returns {number}
 */
export function getSavingsUsd(product) {
  if (!product || !product.on_sale) return 0;
  const base = Math.max(0, safeNumber(product.price_usd, 0));
  const eff = getEffectivePriceUsd(product);
  return eff < base ? roundMoney(base - eff) : 0;
}

/**
 * [A3] Computes discount percentage when a product is on sale.
 * @param {object} product
 * @returns {number}
 */
export function getSavingsPercent(product) {
  const base = Math.max(0, safeNumber(product?.price_usd, 0));
  const savings = getSavingsUsd(product);
  if (base <= 0 || savings <= 0) return 0;
  return Math.round((savings / base) * 100);
}

/**
 * [A2] Computes dynamic price slider ceiling: Math.ceil(max(effective_price_usd) / 50) * 50.
 * Returns disabled 0-500 range when catalog is empty.
 * @param {Array<object>} products
 * @returns {{ min: number, max: number, isEmpty: boolean }}
 */
export function computeDynamicPriceCeilingUsd(products) {
  if (!Array.isArray(products) || products.length === 0) {
    return { min: 0, max: 500, isEmpty: true };
  }
  const prices = products
    .filter((p) => p && p.active !== false)
    .map((p) => getEffectivePriceUsd(p))
    .filter((n) => Number.isFinite(n) && n >= 0);

  if (prices.length === 0) {
    return { min: 0, max: 500, isEmpty: true };
  }

  const maxEffective = Math.max(...prices);
  const ceiling = Math.max(50, Math.ceil(maxEffective / 50) * 50);
  return { min: 0, max: ceiling, isEmpty: false };
}

/**
 * [A3][A6] Resolves a valid FX rate from siteConfig or defaults.
 * @param {number} [rate]
 * @returns {number}
 */
export function resolveFxRate(rate) {
  const n = safeNumber(rate, USD_TO_INR);
  return n > 0 ? n : USD_TO_INR;
}

/**
 * [A3][A6] Converts a USD amount to the selected display currency cleanly.
 * Both USD and INR round strictly to 2 decimal places matching orders.display_total.
 * @param {number} amountUsd
 * @param {'USD'|'INR'} currency
 * @param {number} [rate]
 * @returns {number}
 */
export function convertUsdToDisplay(amountUsd, currency = 'USD', rate = USD_TO_INR) {
  const safeUsd = Math.max(0, safeNumber(amountUsd, 0));
  if (currency === 'INR') {
    return roundMoney(safeUsd * resolveFxRate(rate));
  }
  return roundMoney(safeUsd);
}

/**
 * [A3][B5] Computes exact 2dp display total matching server-side orders.display_total.
 * @param {number} amountUsd
 * @param {'USD'|'INR'} [currency='USD']
 * @param {number} [rate]
 * @returns {number}
 */
export function computeExactDisplayTotal(amountUsd, currency = 'USD', rate = USD_TO_INR) {
  return convertUsdToDisplay(amountUsd, currency, rate);
}

/**
 * [A3][A6] Formats a USD amount strictly in the active currency (2dp USD & 2dp INR).
 * @param {number} amountUsd
 * @param {'USD'|'INR'} [currency='USD']
 * @param {number} [rate]
 * @returns {string}
 */
export function formatMoney(amountUsd, currency = 'USD', rate = USD_TO_INR) {
  const converted = convertUsdToDisplay(amountUsd, currency, rate);
  return formatDisplayAmount(converted, currency);
}

/**
 * [A3][A6] Formats an already-converted currency number strictly to 2 decimal places.
 * @param {number} displayAmount
 * @param {'USD'|'INR'} [currency='USD']
 * @returns {string}
 */
export function formatDisplayAmount(displayAmount, currency = 'USD') {
  const safe = roundMoney(Math.max(0, safeNumber(displayAmount, 0)));
  if (currency === 'INR') {
    return `₹${safe.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `$${safe.toFixed(2)}`;
}

/**
 * [A3][A6] Computes authoritative cart & checkout totals using site config thresholds.
 * @param {object} params
 * @param {Array<{ price_usd?: number, effective_price_usd?: number, qty: number }>} params.items
 * @param {{ code: string, discount_percent: number, min_order_usd?: number }|null} params.promo
 * @param {'USD'|'INR'} params.currency
 * @param {object} [params.siteConfig]
 * @returns {object}
 */
export function calculateCartTotals({ items = [], promo = null, currency = 'USD', siteConfig = SITE_CONFIG }) {
  const rate = resolveFxRate(siteConfig?.usd_to_inr);
  const thresholdUsd = Math.max(0, safeNumber(siteConfig?.free_shipping_threshold_usd, FREE_SHIPPING_THRESHOLD_USD));
  const flatShippingUsd = Math.max(0, safeNumber(siteConfig?.flat_shipping_usd, FLAT_SHIPPING_USD));

  const subtotalUsd = roundMoney(
    items.reduce((sum, item) => {
      const unitUsd = Math.max(0, safeNumber(item.effective_price_usd ?? item.price_usd, 0));
      const qty = Math.max(0, Math.floor(safeNumber(item.qty, 0)));
      return sum + unitUsd * qty;
    }, 0)
  );

  let discountUsd = 0;
  let promoEligible = false;
  if (promo && promo.code) {
    const minOrder = Math.max(0, safeNumber(promo.min_order_usd, 0));
    const pct = Math.min(100, Math.max(0, safeNumber(promo.discount_percent, 0)));
    if (subtotalUsd > 0 && subtotalUsd >= minOrder && pct > 0) {
      discountUsd = roundMoney(subtotalUsd * (pct / 100));
      promoEligible = true;
    }
  }

  const afterDiscountUsd = roundMoney(Math.max(0, subtotalUsd - discountUsd));
  const shippingUsd = items.length === 0 || subtotalUsd === 0
    ? 0
    : (afterDiscountUsd >= thresholdUsd ? 0 : roundMoney(flatShippingUsd));

  const totalUsd = roundMoney(afterDiscountUsd + shippingUsd);
  const shippingRemainingUsd = thresholdUsd > 0
    ? roundMoney(Math.max(0, thresholdUsd - afterDiscountUsd))
    : 0;
  const shippingProgressPct = thresholdUsd > 0
    ? Math.min(100, Math.round((afterDiscountUsd / thresholdUsd) * 100))
    : 100;

  return {
    subtotalUsd,
    discountUsd,
    afterDiscountUsd,
    shippingUsd,
    totalUsd,
    promoEligible,
    thresholdUsd,
    shippingRemainingUsd,
    shippingProgressPct,
    formatted: {
      subtotal: formatMoney(subtotalUsd, currency, rate),
      discount: formatMoney(discountUsd, currency, rate),
      shipping: shippingUsd === 0 ? 'FREE' : formatMoney(shippingUsd, currency, rate),
      total: formatMoney(totalUsd, currency, rate),
      threshold: formatMoney(thresholdUsd, currency, rate),
      shippingRemaining: formatMoney(shippingRemainingUsd, currency, rate),
      flatShipping: formatMoney(flatShippingUsd, currency, rate),
    },
  };
}

/**
 * [A3] Computes line total formatted in active currency (keeps all currency math inside utils.js).
 * @param {number} unitUsd
 * @param {number} qty
 * @param {'USD'|'INR'} currency
 * @param {number} [rate]
 * @returns {string}
 */
export function formatLineTotal(unitUsd, qty, currency = 'USD', rate = USD_TO_INR) {
  const safeUnit = Math.max(0, safeNumber(unitUsd, 0));
  const safeQty = Math.max(0, Math.floor(safeNumber(qty, 0)));
  return formatMoney(roundMoney(safeUnit * safeQty), currency, rate);
}

/**
 * [A4] Returns valid payment methods for the given currency.
 * @param {'USD'|'INR'} currency
 */
export function getValidPaymentMethods(currency = 'USD') {
  return PAYMENT_METHODS_BY_CURRENCY[currency] || PAYMENT_METHODS_BY_CURRENCY.USD;
}

/**
 * [A4] Resets invalid payment method automatically when currency changes.
 * @param {string} currentMethod
 * @param {'USD'|'INR'} currency
 * @returns {string}
 */
export function normalizePaymentMethod(currentMethod, currency = 'USD') {
  const allowed = getValidPaymentMethods(currency);
  const exists = allowed.some((m) => m.id === currentMethod);
  return exists ? currentMethod : allowed[0].id;
}

/**
 * [A5] Computes remaining countdown from an ISO-8601 UTC string.
 * Returns active:false when null, invalid, or expired.
 * @param {string|null|undefined} saleEndsAtIso
 * @param {number} [nowMs=Date.now()]
 */
export function getRemainingCountdown(saleEndsAtIso, nowMs = Date.now()) {
  if (!saleEndsAtIso) {
    return { active: false, hours: '00', mins: '00', secs: '00' };
  }
  const targetMs = Date.parse(saleEndsAtIso);
  if (!Number.isFinite(targetMs)) {
    return { active: false, hours: '00', mins: '00', secs: '00' };
  }
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return { active: false, hours: '00', mins: '00', secs: '00' };
  }
  const totalSeconds = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return {
    active: true,
    hours: String(hours).padStart(2, '0'),
    mins: String(mins).padStart(2, '0'),
    secs: String(secs).padStart(2, '0'),
  };
}

/**
 * [A8] Normalizes and validates an email address.
 * @param {string} rawEmail
 * @returns {string}
 */
export function normalizeEmail(rawEmail) {
  return String(rawEmail || '').trim().toLowerCase();
}

/**
 * [A8] Validates email syntax cleanly.
 * @param {string} email
 * @returns {boolean}
 */
export function isValidEmail(email) {
  const normalized = normalizeEmail(email);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized);
}

/**
 * [A6] Body scroll-lock manager supporting nested overlays cleanly.
 */
let scrollLockDepth = 0;
export function lockBodyScroll() {
  scrollLockDepth += 1;
  document.body.classList.add('modal-open');
}

export function unlockBodyScroll() {
  scrollLockDepth = Math.max(0, scrollLockDepth - 1);
  if (scrollLockDepth === 0) {
    document.body.classList.remove('modal-open');
  }
}

export function resetBodyScrollLock() {
  scrollLockDepth = 0;
  document.body.classList.remove('modal-open');
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * [A6] Traps keyboard focus inside an open modal/drawer and restores previous focus on release.
 * @param {HTMLElement} containerEl
 * @returns {{ activate: () => void, deactivate: () => void }}
 */
export function createFocusTrap(containerEl) {
  let previouslyFocused = null;
  let isActive = false;

  function getFocusable() {
    if (!containerEl) return [];
    return Array.from(containerEl.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
      (el) =>
        !el.closest('.hidden, [hidden], [inert]') &&
        (el.offsetParent !== null || getComputedStyle(el).position === 'fixed')
    );
  }

  function handleKeydown(e) {
    if (!isActive || e.key !== 'Tab') return;
    const focusables = getFocusable();
    if (focusables.length === 0) {
      e.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || !containerEl.contains(document.activeElement)) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !containerEl.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  }

  return {
    activate() {
      if (!containerEl) return;
      if (!isActive) {
        previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        document.addEventListener('keydown', handleKeydown);
        isActive = true;
      }
      requestAnimationFrame(() => {
        if (!isActive) return;
        const focusables = getFocusable();
        if (focusables.length > 0) {
          focusables[0].focus();
        } else {
          containerEl.setAttribute('tabindex', '-1');
          containerEl.focus();
        }
      });
    },
    deactivate() {
      if (!isActive) return;
      document.removeEventListener('keydown', handleKeydown);
      isActive = false;
      if (previouslyFocused && typeof previouslyFocused.focus === 'function' && previouslyFocused.isConnected) {
        try {
          previouslyFocused.focus({ preventScroll: true });
        } catch {
          previouslyFocused.focus();
        }
      }
      previouslyFocused = null;
    },
  };
}

/**
 * [A7] Binds safe error handlers on product/category images without inline onerror strings.
 * Reveals a sleek fallback placeholder inside the parent `.img-fallback-bg` box.
 * @param {HTMLElement|Document} rootEl
 */
export function bindImageFallbacks(rootEl = document) {
  const images = rootEl.querySelectorAll('img[data-fallback="true"]');
  images.forEach((img) => {
    if (img.dataset.fallbackBound === '1') return;
    img.dataset.fallbackBound = '1';

    const showFallback = () => {
      img.classList.add('hidden');
      const parent = img.parentElement;
      if (!parent || parent.querySelector('.img-fallback-placeholder')) return;
      const label = document.createElement('div');
      label.className = 'img-fallback-placeholder';
      const icon = document.createElement('span');
      icon.textContent = 'KOVA.';
      icon.className = 'font-extrabold text-sm tracking-tighter';
      const sub = document.createElement('span');
      sub.textContent = img.getAttribute('data-fallback-label') || 'Image Unavailable';
      sub.className = 'text-[10px] opacity-75 px-3 text-center';
      label.append(icon, sub);
      parent.appendChild(label);
    };

    if (!img.getAttribute('src')) {
      showFallback();
      return;
    }

    img.addEventListener('error', showFallback, { once: true });
    if (img.complete && img.naturalWidth === 0) {
      showFallback();
    }
  });
}

/**
 * Compresses an uploaded image file to WebP using <canvas> (max width 1200px).
 * Returns the true encoded MIME type and matching file extension in case the browser
 * falls back from image/webp to image/png.
 * @param {File} file
 * @param {{ maxWidth?: number, quality?: number }} [options]
 * @returns {Promise<{ blob: Blob, mimeType: string, ext: string }>}
 */
export async function compressImageToWebP(file, { maxWidth = 1200, quality = 85 } = {}) {
  const safeQuality = Math.min(1, Math.max(0.5, safeNumber(quality, 85) / 100));
  const bitmap = await createImageBitmap(file);
  const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const extMap = {
    'image/webp': 'webp',
    'image/png': 'png',
    'image/jpeg': 'jpg',
  };

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Image compression failed'));
          return;
        }
        const mimeType = blob.type || 'image/webp';
        const ext = extMap[mimeType] || 'webp';
        resolve({ blob, mimeType, ext });
      },
      'image/webp',
      safeQuality
    );
  });
}
