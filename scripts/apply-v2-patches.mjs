#!/usr/bin/env node
/**
 * KOVA v2 Idempotent Patcher (Zero Dependencies, Node 18+)
 * Applies all verified bug fixes and wires js/features-v2.js & js/admin-v2.js
 * into existing index.html, admin.html, js/utils.js, js/store.js, js/app.js, js/admin.js.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function patchFile(relPath, steps) {
  const abs = path.join(ROOT, relPath);
  if (!fs.existsSync(abs)) {
    console.warn(`SKIP  ${relPath} (file not found in ${ROOT})`);
    return;
  }
  let src = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
  let applied = 0;

  for (const step of steps) {
    if (step.guard && src.includes(step.guard)) continue;
    if (step.append) {
      src = `${src.trimEnd()}\n\n${step.append}\n`;
      applied += 1;
      continue;
    }
    if (!src.includes(step.find)) {
      console.warn(`WARN  ${relPath}: anchor not matched for "${step.name}" (may already be customized)`);
      continue;
    }
    src = step.all ? src.split(step.find).join(step.replace) : src.replace(step.find, step.replace);
    applied += 1;
  }

  if (applied > 0) {
    fs.writeFileSync(abs, src, 'utf8');
    console.log(`PATCH ${relPath} (${applied} update${applied === 1 ? '' : 's'})`);
  } else {
    console.log(`OK    ${relPath} (already up to date)`);
  }
}

// 1. index.html
patchFile('index.html', [
  {
    name: 'v2 stylesheet link',
    guard: 'css/v2-enhancements.css',
    find: '<link rel="stylesheet" href="./css/styles.css" />',
    replace: '<link rel="stylesheet" href="./css/styles.css" />\n  <link rel="stylesheet" href="./css/v2-enhancements.css" />',
  },
  {
    name: 'desktop search autocomplete container',
    guard: 'id="search-autocomplete"',
    find: '<kbd aria-hidden="true" class="absolute right-3 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded bg-black/5 dark:bg-white/10 text-obsidian/50 dark:text-white/50">/</kbd>',
    replace:
      '<kbd aria-hidden="true" class="absolute right-3 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded bg-black/5 dark:bg-white/10 text-obsidian/50 dark:text-white/50">/</kbd>\n            <div id="search-autocomplete" role="listbox" aria-label="Instant product matches" class="hidden absolute left-0 right-0 top-full mt-2 z-50 rounded-2xl bg-white dark:bg-darkcard border border-black/10 dark:border-white/15 shadow-2xl overflow-hidden"></div>',
  },
  {
    name: 'multi-day flash timer box',
    guard: 'id="timer-days-box"',
    find: '<div class="grid grid-cols-3 gap-2 mt-3 font-mono text-center" aria-label="Flash sale countdown timer">\n                <div class="p-2.5 rounded-xl bg-offwhite dark:bg-darkbg border border-black/5 dark:border-white/5">\n                  <div id="timer-hours" class="text-lg font-bold">00</div>',
    replace:
      '<div id="flash-timer-grid" class="grid grid-cols-3 gap-2 mt-3 font-mono text-center" aria-label="Flash sale countdown timer">\n                <div id="timer-days-box" class="hidden p-2.5 rounded-xl bg-offwhite dark:bg-darkbg border border-black/5 dark:border-white/5">\n                  <div id="timer-days" class="text-lg font-bold">00</div>\n                  <div class="text-[10px] opacity-55 uppercase">Days</div>\n                </div>\n                <div class="p-2.5 rounded-xl bg-offwhite dark:bg-darkbg border border-black/5 dark:border-white/5">\n                  <div id="timer-hours" class="text-lg font-bold">00</div>',
  },
  {
    name: 'compare tray, compare modal, and restock modal',
    guard: 'id="compare-modal"',
    find: '<script type="module" src="./js/app.js"></script>',
    replace: `<!-- ==================== 17. V2 COMPARE DOCK, COMPARE MODAL & RESTOCK ALERT ==================== -->
  <div id="compare-bar" class="hidden fixed bottom-4 left-1/2 -translate-x-1/2 z-40 max-w-2xl w-[calc(100%-2rem)] rounded-2xl bg-white/95 dark:bg-darkcard/95 backdrop-blur-xl border border-black/12 dark:border-white/15 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
    <div id="compare-bar-items" class="flex flex-wrap items-center gap-1.5"></div>
    <div class="flex items-center gap-2 ml-auto">
      <button type="button" data-v2-action="clear-compare" class="text-[11px] font-semibold text-obsidian/55 dark:text-white/55 hover:text-vermilion">Clear</button>
      <button type="button" id="compare-open-btn" data-v2-action="open-compare" class="px-4 py-1.5 rounded-full bg-vermilion text-white text-xs font-semibold disabled:opacity-45">Compare</button>
    </div>
  </div>

  <div id="compare-modal" role="dialog" aria-modal="true" aria-hidden="true" aria-labelledby="compare-modal-title" class="fixed inset-0 z-50 hidden items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
    <div class="relative w-full max-w-5xl bg-white dark:bg-darkcard rounded-3xl overflow-hidden shadow-2xl border border-black/10 dark:border-white/10 max-h-[90vh] flex flex-col modal-panel-in">
      <div class="p-5 border-b border-black/8 dark:border-white/10 flex items-center justify-between">
        <div>
          <p class="font-mono text-[10px] uppercase tracking-widest text-vermilion font-bold">Side-by-Side Specs</p>
          <h2 id="compare-modal-title" class="font-bold text-lg">Product Comparison</h2>
        </div>
        <button type="button" data-v2-action="close-compare" aria-label="Close comparison" class="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10">✕</button>
      </div>
      <div id="compare-modal-body" class="p-5 overflow-y-auto kova-scroll"></div>
    </div>
  </div>

  <div id="restock-modal" role="dialog" aria-modal="true" aria-hidden="true" aria-labelledby="restock-modal-title" class="fixed inset-0 z-50 hidden items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
    <div class="relative w-full max-w-md bg-white dark:bg-darkcard rounded-3xl overflow-hidden shadow-2xl border border-black/10 dark:border-white/10 p-6 space-y-4 modal-panel-in">
      <div class="flex items-start justify-between gap-3">
        <div>
          <p class="font-mono text-[10px] uppercase tracking-widest text-vermilion font-bold">Back-in-Stock Alert</p>
          <h2 id="restock-modal-title" class="font-bold text-lg">Get Notified First</h2>
        </div>
        <button type="button" data-v2-action="close-restock" aria-label="Close restock dialog" class="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10">✕</button>
      </div>
      <p id="restock-product-name" class="px-3 py-2 rounded-xl bg-offwhite dark:bg-darkbg font-mono text-xs font-bold"></p>
      <form id="restock-form" novalidate class="space-y-3">
        <div>
          <label for="restock-email" class="block text-xs font-semibold mb-1">Your Email</label>
          <input id="restock-email" type="email" required autocomplete="email" placeholder="you@domain.com" class="w-full px-3.5 py-2.5 rounded-xl text-sm bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10" />
        </div>
        <input id="restock-hp" name="company" type="text" tabindex="-1" autocomplete="off" aria-hidden="true" class="hp-field" />
        <p id="restock-error" role="alert" class="hidden text-xs font-semibold text-red-600"></p>
        <button id="restock-submit-btn" type="submit" class="w-full py-3 rounded-full bg-vermilion text-white text-xs font-semibold hover:opacity-95">Notify Me When Available</button>
      </form>
    </div>
  </div>

  <script type="module" src="./js/app.js"></script>`,
  },
]);

// 2. admin.html
patchFile('admin.html', [
  {
    name: 'v2 stylesheet link',
    guard: 'css/v2-enhancements.css',
    find: '<link rel="stylesheet" href="./css/admin.css" />',
    replace: '<link rel="stylesheet" href="./css/admin.css" />\n  <link rel="stylesheet" href="./css/v2-enhancements.css" />',
  },
  {
    name: '14-day revenue sparkline strip',
    guard: 'id="admin-analytics-strip"',
    find: '      <!-- Workspace Tab Bar -->',
    replace: `      <!-- v2 Server-Computed 14-Day Revenue Sparkline -->
      <section id="admin-analytics-strip" aria-label="14-day revenue trend" class="hidden rounded-2xl bg-white dark:bg-darkcard border border-black/8 dark:border-white/10 p-5 shadow-sm">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div>
            <p class="font-mono text-[10px] uppercase tracking-widest text-vermilion font-bold">Server-Computed Trend (UTC)</p>
            <p id="admin-sparkline-summary" class="text-xs font-semibold mt-0.5"></p>
          </div>
          <span class="font-mono text-[10px] text-obsidian/50 dark:text-white/50">Hover bars for daily totals</span>
        </div>
        <div id="admin-revenue-sparkline"></div>
      </section>

      <!-- Workspace Tab Bar -->`,
  },
  {
    name: 'Audience & Restock Alerts tab button',
    guard: 'id="tab-audience"',
    find: `        <button type="button" role="tab" id="tab-config" data-tab="config" aria-selected="false" class="admin-tab-btn px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap bg-white dark:bg-darkcard border border-black/10 dark:border-white/10 text-obsidian/70 dark:text-white/70 hover:text-obsidian dark:hover:text-white transition-colors">
          Site Config
        </button>`,
    replace: `        <button type="button" role="tab" id="tab-config" data-tab="config" aria-selected="false" class="admin-tab-btn px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap bg-white dark:bg-darkcard border border-black/10 dark:border-white/10 text-obsidian/70 dark:text-white/70 hover:text-obsidian dark:hover:text-white transition-colors">
          Site Config
        </button>
        <button type="button" role="tab" id="tab-audience" data-tab="audience" aria-selected="false" class="admin-tab-btn px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap bg-white dark:bg-darkcard border border-black/10 dark:border-white/10 text-obsidian/70 dark:text-white/70 hover:text-obsidian dark:hover:text-white transition-colors">
          Audience &amp; Alerts <span id="tab-count-audience" class="ml-1 font-mono opacity-75">0</span>
        </button>`,
  },
  {
    name: 'Products CSV export button',
    guard: 'id="export-products-csv-btn"',
    find: '          <button\n            type="button"\n            id="add-product-btn"',
    replace: `          <div class="flex items-center gap-2 shrink-0">
            <button type="button" id="export-products-csv-btn" class="px-4 py-2.5 rounded-full border border-black/12 dark:border-white/15 bg-white dark:bg-darkcard text-xs font-semibold hover:border-vermilion transition-colors">Export CSV</button>
            <button\n              type="button"\n              id="add-product-btn"`,
  },
  {
    name: 'Close products action wrapper',
    guard: '<!-- end-products-btn-wrap -->',
    find: '            + Add Product\n          </button>',
    replace: '            + Add Product\n            </button>\n          </div><!-- end-products-btn-wrap -->',
  },
  {
    name: 'Orders CSV Export & Stale Order Cleanup buttons',
    guard: 'id="export-orders-csv-btn"',
    find: '            Order totals are server-computed and immutable; cancelling a pending/paid order restores stock.\n          </span>\n        </div>',
    replace: `            Order totals are server-computed and immutable; cancelling a pending/paid order restores stock &amp; promo uses.
          </span>
          <div class="flex items-center gap-2">
            <button type="button" id="cleanup-stale-orders-btn" class="px-3.5 py-1.5 rounded-full border border-black/12 dark:border-white/15 text-[11px] font-semibold hover:border-vermilion transition-colors">Clean Stale Unpaid (&gt;60m)</button>
            <button type="button" id="export-orders-csv-btn" class="px-3.5 py-1.5 rounded-full bg-obsidian dark:bg-white text-white dark:text-obsidian text-[11px] font-semibold hover:opacity-90">Export Orders CSV</button>
          </div>
        </div>`,
  },
  {
    name: 'Orders server-side pagination bar',
    guard: 'id="orders-pagination"',
    find: '      </section>\n\n      <!-- ==================== TAB 3: PROMO CODE MANAGER ([C6]) ==================== -->',
    replace: `        <div id="orders-pagination" class="flex flex-wrap items-center justify-between gap-2 px-1"></div>
      </section>

      <!-- ==================== TAB 3: PROMO CODE MANAGER ([C6]) ==================== -->`,
  },
  {
    name: 'Live announcement bar preview',
    guard: 'id="cfg-announcement-preview"',
    find: '                id="cfg-announcement"\n                type="text"\n                placeholder="Free Express Shipping over {THRESHOLD} | Use code KOVA15 for 15% off"\n                class="w-full px-3.5 py-2.5 rounded-xl text-sm bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10"\n              />',
    replace: `                id="cfg-announcement"
                type="text"
                placeholder="Free Express Shipping over {THRESHOLD} | Use code KOVA15 for 15% off"
                class="w-full px-3.5 py-2.5 rounded-xl text-sm bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10"
              />
              <div class="mt-2 rounded-xl bg-obsidian text-white px-3.5 py-2 text-xs text-center">
                <span class="font-mono text-[9px] uppercase tracking-widest opacity-55 mr-2">Live Preview:</span>
                <span id="cfg-announcement-preview"></span>
              </div>`,
  },
  {
    name: '5th Tab panel: Audience & Restock Alerts',
    guard: 'id="panel-audience"',
    find: '    </main>',
    replace: `      <!-- ==================== TAB 5: AUDIENCE & RESTOCK ALERTS (v2) ==================== -->
      <section id="panel-audience" role="tabpanel" aria-labelledby="tab-audience" class="hidden space-y-5">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div class="lg:col-span-7 rounded-2xl bg-white dark:bg-darkcard border border-black/8 dark:border-white/10 shadow-sm overflow-hidden">
            <div class="p-4 border-b border-black/8 dark:border-white/10 flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <h2 class="text-sm font-bold">Newsletter Subscribers</h2>
                <p class="text-[11px] text-obsidian/55 dark:text-white/55">Captured from KOVA Dispatch footer form.</p>
              </div>
              <div class="flex items-center gap-2">
                <input id="audience-search" type="search" placeholder="Filter email…" class="px-3 py-1.5 rounded-full text-xs bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10" />
                <button type="button" id="export-subscribers-csv-btn" class="px-3.5 py-1.5 rounded-full bg-obsidian dark:bg-white text-white dark:text-obsidian text-[11px] font-semibold">Export CSV</button>
              </div>
            </div>
            <div class="admin-table-wrap">
              <table class="admin-table">
                <thead><tr><th>Email</th><th>Subscribed</th><th class="text-right">Action</th></tr></thead>
                <tbody id="subscribers-table-body"><tr><td colspan="3" class="text-center py-8 text-xs opacity-60">Loading subscribers…</td></tr></tbody>
              </table>
            </div>
          </div>

          <div class="lg:col-span-5 rounded-2xl bg-white dark:bg-darkcard border border-black/8 dark:border-white/10 p-5 shadow-sm space-y-3">
            <div>
              <h2 class="text-sm font-bold">Back-in-Stock Demand Queue</h2>
              <p class="text-[11px] text-obsidian/55 dark:text-white/55">Shoppers waiting on out-of-stock SKUs.</p>
            </div>
            <div id="restock-demand-body" class="space-y-3"></div>
          </div>
        </div>
      </section>
    </main>`,
  },
  {
    name: 'Terminal Order Status confirmation modal & Packing Slip print root',
    guard: 'id="confirm-order-status-modal"',
    find: '<script type="module" src="./js/admin.js"></script>',
    replace: `  <div id="confirm-order-status-modal" role="dialog" aria-modal="true" aria-hidden="true" aria-labelledby="confirm-order-status-title" class="fixed inset-0 z-50 hidden items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
    <div class="relative w-full max-w-md bg-white dark:bg-darkcard rounded-3xl shadow-2xl border border-black/10 dark:border-white/10 p-6 space-y-4 modal-panel-in">
      <p class="font-mono text-[10px] uppercase tracking-widest text-red-600 dark:text-red-400 font-bold">Irreversible Terminal Transition</p>
      <h2 id="confirm-order-status-title" class="text-lg font-bold">Confirm Order Status</h2>
      <p id="confirm-order-status-desc" class="text-xs text-obsidian/75 dark:text-white/75 leading-relaxed"></p>
      <div class="flex items-center justify-end gap-2 pt-2">
        <button type="button" id="confirm-order-status-cancel" class="px-4 py-2 rounded-full text-xs font-semibold border border-black/15 dark:border-white/15">Keep Current</button>
        <button type="button" id="confirm-order-status-ok" class="px-5 py-2 rounded-full bg-red-600 text-white text-xs font-semibold hover:bg-red-700">Confirm Permanently</button>
      </div>
    </div>
  </div>
  <div id="admin-print-root" aria-hidden="true"></div>
  <script type="module" src="./js/admin.js"></script>`,
  },
]);

// 3. js/utils.js
patchFile('js/utils.js', [
  {
    name: 'calculateCartTotals regular catalog savings + totalSavingsUsd',
    guard: 'catalogSavingsUsd',
    find: '  const totalUsd = roundMoney(afterDiscountUsd + shippingUsd);',
    replace: `  const catalogSavingsUsd = roundMoney(
    items.reduce((sum, item) => {
      const unitEff = Math.max(0, safeNumber(item.effective_price_usd ?? item.price_usd, 0));
      const unitReg = Math.max(unitEff, safeNumber(item.regular_price_usd ?? item.price_usd, unitEff));
      const qty = Math.max(0, Math.floor(safeNumber(item.qty, 0)));
      return sum + (unitReg - unitEff) * qty;
    }, 0)
  );
  const totalSavingsUsd = roundMoney(catalogSavingsUsd + discountUsd);
  const totalUsd = roundMoney(afterDiscountUsd + shippingUsd);`,
  },
  {
    name: 'calculateCartTotals return savings fields',
    guard: 'totalSavingsUsd,',
    find: `    discountUsd,
    afterDiscountUsd,`,
    replace: `    discountUsd,
    catalogSavingsUsd,
    totalSavingsUsd,
    afterDiscountUsd,`,
  },
  {
    name: 'calculateCartTotals formatted savings fields',
    guard: 'catalogSavings:',
    find: '      discount: formatMoney(discountUsd, currency, rate),',
    replace: `      discount: formatMoney(discountUsd, currency, rate),
      catalogSavings: formatMoney(catalogSavingsUsd, currency, rate),
      totalSavings: formatMoney(totalSavingsUsd, currency, rate),`,
  },
  {
    name: 'getRemainingCountdown multi-day support',
    guard: 'daysStr:',
    find: `  const totalSeconds = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return {
    active: true,
    hours: String(hours).padStart(2, '0'),
    mins: String(mins).padStart(2, '0'),
    secs: String(secs).padStart(2, '0'),
  };`,
    replace: `  const totalSeconds = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return {
    active: true,
    days,
    daysStr: String(days).padStart(2, '0'),
    totalHours: Math.floor(totalSeconds / 3600),
    hours: String(hours).padStart(2, '0'),
    mins: String(mins).padStart(2, '0'),
    secs: String(secs).padStart(2, '0'),
  };`,
  },
]);

// 4. js/store.js
patchFile('js/store.js', [
  {
    name: 'store regular_price_usd on cart items',
    guard: 'regular_price_usd: roundMoney(prod.price_usd)',
    find: 'effective_price_usd: getEffectivePriceUsd(prod),',
    replace: 'regular_price_usd: roundMoney(prod.price_usd),\n        effective_price_usd: getEffectivePriceUsd(prod),',
    all: true,
  },
  {
    name: 'update regular_price_usd on existing cart item add',
    guard: 'existing.regular_price_usd =',
    find: 'existing.effective_price_usd = getEffectivePriceUsd(prod);',
    replace: 'existing.regular_price_usd = roundMoney(prod.price_usd);\n    existing.effective_price_usd = getEffectivePriceUsd(prod);',
  },
  {
    name: 'update regular_price_usd on cart qty change',
    guard: 'item.regular_price_usd =',
    find: 'item.effective_price_usd = getEffectivePriceUsd(prod);',
    replace: 'item.regular_price_usd = roundMoney(prod.price_usd);\n  item.effective_price_usd = getEffectivePriceUsd(prod);',
  },
  {
    name: 'append submitRestockRequest & cross-tab storage sync',
    guard: '/* KOVA_V2_STORE_EXPORTS */',
    append: `/* KOVA_V2_STORE_EXPORTS */
export async function submitRestockRequest(productId, rawEmail) {
  const email = normalizeEmail(rawEmail);
  const prod = getProductById(productId);
  if (!prod || prod.active === false) {
    return { ok: false, reason: 'Product is not available for restock alerts.' };
  }
  if (!isValidEmail(email)) {
    return { ok: false, reason: 'Please enter a valid email address.' };
  }
  if (!isSupabaseConfigured || !supabase) {
    const key = 'kova_demo_restock_requests';
    const existing = safeReadStorage(key, [], 'session');
    const dup = existing.some((r) => r.product_id === productId && r.email === email);
    if (!dup) {
      existing.push({ product_id: productId, email, created_at: new Date().toISOString() });
      safeWriteStorage(key, existing, 'session');
    }
    return { ok: true, alreadyRequested: dup, offline: true };
  }
  try {
    const { error } = await supabase.from('restock_requests').insert({ product_id: productId, email });
    if (error) {
      if (error.code === '23505') return { ok: true, alreadyRequested: true };
      return { ok: false, reason: 'Could not save restock alert. Run supabase/migration_v2.sql.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'Network error while saving restock alert.' };
  }
}

export function syncStateFromStorageEvent(storageKey) {
  if (storageKey === 'kova_theme') {
    const next = safeReadString('kova_theme', state.theme);
    if (next === 'dark' || next === 'light') {
      state.theme = next;
      return true;
    }
  }
  if (storageKey === 'kova_currency') {
    const next = safeReadString('kova_currency', state.currency);
    if (SUPPORTED_CURRENCIES.includes(next)) {
      state.currency = next;
      state.checkout.paymentMethod = normalizePaymentMethod(state.checkout.paymentMethod, next);
      return true;
    }
  }
  if (['kova_cart', 'kova_wishlist', 'kova_promo', 'kova_recently_viewed'].includes(storageKey)) {
    reconcileCatalogCollections({
      rawCart: safeReadStorage('kova_cart', state.cart),
      rawWishlist: safeReadStorage('kova_wishlist', state.wishlist),
      rawRecent: safeReadStorage('kova_recently_viewed', state.recentlyViewed),
      rawPromo: safeReadStorage('kova_promo', state.promo),
      persist: false,
    });
    return true;
  }
  return false;
}`,
  },
]);

// 5. js/app.js
patchFile('js/app.js', [
  {
    name: 'import v2 helpers & store methods',
    guard: 'features-v2.js',
    find: "import { isSupabaseConfigured } from './supabase-client.js';",
    replace:
      "import { isSupabaseConfigured } from './supabase-client.js';\nimport { extractPromoCodeFromText, formatBundleHeading, initStorefrontV2 } from './features-v2.js';",
  },
  {
    name: 'import submitRestockRequest & syncStateFromStorageEvent',
    guard: 'submitRestockRequest',
    find: '  subscribeRealtimeUpdates,',
    replace: '  submitRestockRequest,\n  subscribeRealtimeUpdates,\n  syncStateFromStorageEvent,',
  },
  {
    name: 'declare storefrontV2 controller & debounced URL sync',
    guard: 'let storefrontV2 = null;',
    find: 'let lastRenderedCheckoutStep = null;',
    replace: 'let lastRenderedCheckoutStep = null;\nlet storefrontV2 = null;\nconst debouncedSyncUrlState = debounce(() => syncUrlState(), 250);',
  },
  {
    name: 'preserve container & child scrollTop inside preserveFocusWithin',
    guard: 'const prevScrollTop = containerEl.scrollTop;',
    find: '  const active = document.activeElement;',
    replace: '  const prevScrollTop = containerEl.scrollTop;\n  const scrollChild = containerEl.querySelector(\'.kova-scroll\');\n  const prevChildScrollTop = scrollChild ? scrollChild.scrollTop : 0;\n  const active = document.activeElement;',
  },
  {
    name: 'restore scrollTop after renderFn in preserveFocusWithin',
    guard: 'containerEl.scrollTop = prevScrollTop;',
    find: '  renderFn();\n\n  if (!descriptor) return;',
    replace: '  renderFn();\n  containerEl.scrollTop = prevScrollTop;\n  if (scrollChild) scrollChild.scrollTop = prevChildScrollTop;\n\n  if (!descriptor) return;',
  },
  {
    name: 'refresh compare modal prices when currency changes',
    guard: 'storefrontV2?.refreshCompare();',
    find: `  if (overlayRegistry.get('checkout')?.isOpen) {
    renderCheckout();
  }
}`,
    replace: `  if (overlayRegistry.get('checkout')?.isOpen) {
    renderCheckout();
  }
  storefrontV2?.refreshCompare();
}`,
  },
  {
    name: 'multi-day countdown rendering',
    guard: 'timer-days-box',
    find: `  const hEl = document.getElementById('timer-hours');
  const mEl = document.getElementById('timer-mins');
  const sEl = document.getElementById('timer-secs');
  if (hEl) hEl.textContent = remaining.hours;
  if (mEl) mEl.textContent = remaining.mins;
  if (sEl) sEl.textContent = remaining.secs;`,
    replace: `  const gridEl = document.getElementById('flash-timer-grid');
  const dBox = document.getElementById('timer-days-box');
  const dEl = document.getElementById('timer-days');
  const hEl = document.getElementById('timer-hours');
  const mEl = document.getElementById('timer-mins');
  const sEl = document.getElementById('timer-secs');
  const hasDays = safeNumber(remaining.days, 0) > 0;
  if (dBox) dBox.classList.toggle('hidden', !hasDays);
  if (gridEl) {
    gridEl.classList.toggle('grid-cols-4', hasDays);
    gridEl.classList.toggle('grid-cols-3', !hasDays);
  }
  if (dEl) dEl.textContent = remaining.daysStr || '00';
  if (hEl) hEl.textContent = remaining.hours;
  if (mEl) mEl.textContent = remaining.mins;
  if (sEl) sEl.textContent = remaining.secs;`,
  },
  {
    name: 'fix bundle double "The " prefix & allow kv-bd-01 description edits',
    guard: 'formatBundleHeading(bundle.title)',
    find: `  if (titleEl && bundle.title) titleEl.textContent = \`The \${bundle.title}\`;
  if (descEl && bundle.description && bundle.id !== 'kv-bd-01') {
    descEl.textContent = bundle.description;
  }`,
    replace: `  if (titleEl && bundle.title) titleEl.textContent = formatBundleHeading(bundle.title);
  if (descEl && bundle.description) {
    descEl.textContent = bundle.description;
  }`,
  },
  {
    name: 'decorate catalog cards with v2 compare & restock triggers',
    guard: 'storefrontV2?.decorateCatalog(grid);',
    find: '  bindImageFallbacks(grid);\n}\n\n// ===========================================================================\n// Featured Bundle Banner',
    replace: '  bindImageFallbacks(grid);\n  storefrontV2?.decorateCatalog(grid);\n}\n\n// ===========================================================================\n// Featured Bundle Banner',
  },
  {
    name: 'decorate PDP with v2 restock CTA',
    guard: 'storefrontV2?.decoratePdp(body, p);',
    find: '  bindImageFallbacks(body);\n}',
    replace: '  bindImageFallbacks(body);\n  storefrontV2?.decoratePdp(body, p);\n}',
  },
  {
    name: 'dynamic quick-apply promo from site_config in cart',
    guard: 'extractPromoCodeFromText(state.siteConfig.announcement)',
    find: `          <input
            id="cart-promo-input"
            type="text"
            placeholder="\${state.promo ? 'Replace with another code' : 'Promo: KOVA15 or SAVE20'}"
            class="flex-1 px-3 py-2 rounded-xl text-xs bg-white dark:bg-darkcard border border-black/10 dark:border-white/10 font-mono uppercase"
          />
          <button type="submit" class="px-4 py-2 rounded-xl bg-obsidian dark:bg-white text-white dark:text-obsidian text-xs font-semibold">
            \${state.promo ? 'Switch' : 'Apply'}
          </button>
        </form>
        \${
          !state.promo
            ? \`<div class="flex items-center gap-1.5 text-[10px] text-obsidian/60 dark:text-white/60">
                <span>Quick apply:</span>
                <button type="button" data-action="quick-promo" data-code="KOVA15" class="px-2 py-0.5 rounded-full bg-white dark:bg-darkcard border border-black/10 dark:border-white/15 font-mono font-semibold hover:border-vermilion hover:text-vermilion transition-colors">KOVA15 (15% off)</button>
              </div>\`
            : ''
        }`,
    replace: `          <input
            id="cart-promo-input"
            type="text"
            placeholder="\${state.promo ? 'Replace with another code' : (extractPromoCodeFromText(state.siteConfig.announcement) ? \`Promo code (e.g. \${extractPromoCodeFromText(state.siteConfig.announcement)})\` : 'Enter promo code')}"
            class="flex-1 px-3 py-2 rounded-xl text-xs bg-white dark:bg-darkcard border border-black/10 dark:border-white/10 font-mono uppercase"
          />
          <button type="submit" class="px-4 py-2 rounded-xl bg-obsidian dark:bg-white text-white dark:text-obsidian text-xs font-semibold">
            \${state.promo ? 'Switch' : 'Apply'}
          </button>
        </form>
        \${
          !state.promo && extractPromoCodeFromText(state.siteConfig.announcement)
            ? \`<div class="flex items-center gap-1.5 text-[10px] text-obsidian/60 dark:text-white/60">
                <span>Quick apply:</span>
                <button type="button" data-action="quick-promo" data-code="\${escapeHtml(extractPromoCodeFromText(state.siteConfig.announcement))}" class="px-2 py-0.5 rounded-full bg-white dark:bg-darkcard border border-black/10 dark:border-white/15 font-mono font-semibold hover:border-vermilion hover:text-vermilion transition-colors">\${escapeHtml(extractPromoCodeFromText(state.siteConfig.announcement))}</button>
              </div>\`
            : ''
        }`,
  },
  {
    name: 'render combined catalog + promo savings pill in cart footer',
    guard: 'totals.totalSavingsUsd > 0',
    find: `        <div class="flex justify-between text-sm font-bold pt-2 border-t border-black/10 dark:border-white/10">
          <span>Total</span>
          <span class="font-mono text-base">\${escapeHtml(totals.formatted.total)}</span>
        </div>`,
    replace: `        <div class="flex justify-between text-sm font-bold pt-2 border-t border-black/10 dark:border-white/10">
          <span>Total</span>
          <span class="font-mono text-base">\${escapeHtml(totals.formatted.total)}</span>
        </div>
        \${
          totals.totalSavingsUsd > 0
            ? \`<div class="px-3 py-1.5 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px] font-mono font-semibold text-center">You save \${escapeHtml(totals.formatted.totalSavings)} on this order</div>\`
            : ''
        }`,
  },
  {
    name: 'render tracking carrier & number in guest order lookup',
    guard: 'order.tracking_number',
    find: '${renderOrderTimeline(order.status)}',
    replace: `\${renderOrderTimeline(order.status)}
      \${
        order.tracking_number
          ? \`<div class="p-3 rounded-xl bg-white dark:bg-darkcard border border-black/8 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p class="font-mono text-[10px] uppercase tracking-wider opacity-60">Shipment Tracking (\${escapeHtml(order.tracking_carrier || 'Courier')})</p>
                <p class="font-mono text-xs font-bold select-all">\${escapeHtml(order.tracking_number)}</p>
              </div>
              <button type="button" data-v2-action="copy-tracking" data-tracking="\${escapeHtml(order.tracking_number)}" class="px-2.5 py-1 rounded-full bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/15 font-mono text-[10px] font-semibold hover:text-vermilion">Copy AWB</button>
            </div>\`
          : ''
      }`,
  },
  {
    name: 'debounce syncUrlState on price-slider input',
    guard: 'debouncedSyncUrlState();',
    find: `    renderCatalog();
    syncUrlState();
  });

  document.getElementById('sale-toggle')`,
    replace: `    renderCatalog();
    debouncedSyncUrlState();
  });

  document.getElementById('sale-toggle')`,
  },
  {
    name: 'initialize storefrontV2 inside initApp',
    guard: 'storefrontV2 = initStorefrontV2(',
    find: '  realtimeUnsubscribe = subscribeRealtimeUpdates({',
    replace: `  storefrontV2 = initStorefrontV2({
    state,
    getActiveProducts,
    getProductById,
    openQuickView,
    handleAddToCartAction,
    submitRestockRequest,
    syncStateFromStorageEvent,
    syncCurrencyUI,
    applyTheme,
    showToast,
  });
  storefrontV2.decorateCatalog(document.getElementById('product-grid'));

  realtimeUnsubscribe = subscribeRealtimeUpdates({`,
  },
]);

// 6. js/admin.js
patchFile('js/admin.js', [
  {
    name: 'import initAdminV2',
    guard: 'admin-v2.js',
    find: "import { CATEGORIES, ORDER_STATUS_META, SITE_CONFIG, SUPABASE_URL } from './config.js';",
    replace: "import { CATEGORIES, ORDER_STATUS_META, SITE_CONFIG, SUPABASE_URL } from './config.js';\nimport { initAdminV2 } from './admin-v2.js';",
  },
  {
    name: 'declare adminV2 controller',
    guard: 'let adminV2 = null;',
    find: 'let adminRealtimeChannel = null;',
    replace: 'let adminRealtimeChannel = null;\nlet adminV2 = null;',
  },
  {
    name: 'sync server metrics on realtime orders update',
    guard: 'await adminV2?.loadServerMetrics();',
    find: `      await loadAdminOrders();
      renderKpis();`,
    replace: `      await loadAdminOrders();
      await adminV2?.loadServerMetrics();
      renderKpis();`,
  },
  {
    name: 'wire paginated loadAdminOrders',
    guard: 'if (adminV2) { await adminV2.loadPaginatedOrders(); return; }',
    find: 'async function loadAdminOrders() {\n  const { data, error } = await adminClient',
    replace: 'async function loadAdminOrders() {\n  if (adminV2) { await adminV2.loadPaginatedOrders(); return; }\n  const { data, error } = await adminClient',
  },
  {
    name: 'prefer server metrics inside renderKpis when available',
    guard: 'if (adminV2?.applyServerMetricsToUI?.()) return;',
    find: 'function renderKpis() {',
    replace: 'function renderKpis() {\n  if (adminV2?.applyServerMetricsToUI?.()) return;',
  },
  {
    name: 'refresh server metrics & audience in refreshAllAdminData',
    guard: 'adminV2?.loadServerMetrics()',
    find: '    renderAllSections();',
    replace: '    renderAllSections();\n    await Promise.all([adminV2?.loadServerMetrics(), adminV2?.loadAudienceData()]);',
  },
  {
    name: 'support 5th audience tab in switchTab',
    guard: "'audience'",
    find: "  ['products', 'orders', 'promos', 'config'].forEach((key) => {\n    document.getElementById(`panel-${key}`)?.classList.toggle('hidden', key !== tabKey);\n  });",
    replace: "  ['products', 'orders', 'promos', 'config', 'audience'].forEach((key) => {\n    document.getElementById(`panel-${key}`)?.classList.toggle('hidden', key !== tabKey);\n  });\n  adminV2?.onTabSwitch(tabKey);",
  },
  {
    name: 'decorate products table with inline stock stepper & clone',
    guard: 'adminV2?.decorateProductsTable();',
    find: '  bindImageFallbacks(tbody);\n}',
    replace: '  bindImageFallbacks(tbody);\n  adminV2?.decorateProductsTable();\n}',
  },
  {
    name: 'decorate expanded orders with tracking/notes/packing slip',
    guard: 'adminV2?.decorateOrdersTable();',
    find: "      return expanded ? mainRow + renderOrderDetailsRow(order) : mainRow;\n    })\n    .join('');\n}",
    replace: "      return expanded ? mainRow + renderOrderDetailsRow(order) : mainRow;\n    })\n    .join('');\n  adminV2?.decorateOrdersTable();\n}",
  },
  {
    name: 'update live announcement preview when populating site config',
    guard: 'adminV2?.updateAnnouncementPreview();',
    find: "  if (updatedEl) {\n    updatedEl.textContent = cfg.updated_at\n      ? `Last saved: ${formatDateTimeShort(cfg.updated_at)}`\n      : '';\n  }\n}",
    replace: "  if (updatedEl) {\n    updatedEl.textContent = cfg.updated_at\n      ? `Last saved: ${formatDateTimeShort(cfg.updated_at)}`\n      : '';\n  }\n  adminV2?.updateAnnouncementPreview();\n}",
  },
  {
    name: 'validate sale_price_usd explicitly when on_sale is unchecked',
    guard: 'Sale Price must be less than regular Price, or leave it blank.',
    find: `  } else if (saleRaw) {
    const parsedSale = roundMoney(safeNumber(saleRaw, NaN));
    if (Number.isFinite(parsedSale) && parsedSale >= 0 && parsedSale < priceUsd) {
      salePriceUsd = parsedSale;
    }
  }`,
    replace: `  } else if (saleRaw) {
    const parsedSale = roundMoney(safeNumber(saleRaw, NaN));
    if (!Number.isFinite(parsedSale) || parsedSale < 0 || parsedSale >= priceUsd) {
      setInlineAlert(errEl, 'Sale Price must be less than regular Price, or leave it blank.');
      return;
    }
    salePriceUsd = parsedSale;
  }`,
  },
  {
    name: 'KPI pending quick-jump loads server-filtered pending page',
    guard: 'if (adminV2) { adminV2.onOrderFilterChanged(); return; }',
    find: `  document.getElementById('kpi-pending-card')?.addEventListener('click', () => {
    state.filters.orderStatus = 'pending';
    switchTab('orders');
    renderOrderStatusPills();
    renderOrdersTable();
  });`,
    replace: `  document.getElementById('kpi-pending-card')?.addEventListener('click', () => {
    state.filters.orderStatus = 'pending';
    switchTab('orders');
    if (adminV2) { adminV2.onOrderFilterChanged(); return; }
    renderOrderStatusPills();
    renderOrdersTable();
  });`,
  },
  {
    name: 'trigger server-paginated query on order search',
    guard: 'if (adminV2) adminV2.onOrderFilterChanged();',
    find: `  const debouncedOrderSearch = debounce((val) => {
    state.filters.orderSearch = val;
    renderOrdersTable();
  }, 200);`,
    replace: `  const debouncedOrderSearch = debounce((val) => {
    state.filters.orderSearch = val;
    if (adminV2) adminV2.onOrderFilterChanged();
    else renderOrdersTable();
  }, 250);`,
  },
  {
    name: 'server-filtered status pill clicks',
    guard: "state.filters.orderStatus = actionEl.dataset.status || 'all';\n      if (adminV2)",
    find: `    if (action === 'filter-order-status') {
      state.filters.orderStatus = actionEl.dataset.status || 'all';
      renderOrderStatusPills();
      renderOrdersTable();
      return;
    }`,
    replace: `    if (action === 'filter-order-status') {
      state.filters.orderStatus = actionEl.dataset.status || 'all';
      if (adminV2) { adminV2.onOrderFilterChanged(); return; }
      renderOrderStatusPills();
      renderOrdersTable();
      return;
    }`,
  },
  {
    name: 'route terminal order status changes through confirmation modal',
    guard: 'adminV2.requestOrderStatusChange(',
    find: `    if (target?.dataset?.action === 'change-order-status') {
      handleOrderStatusChange(target.dataset.orderId, target.value);
    }`,
    replace: `    if (target?.dataset?.action === 'change-order-status') {
      if (adminV2) adminV2.requestOrderStatusChange(target.dataset.orderId, target.value);
      else handleOrderStatusChange(target.dataset.orderId, target.value);
    }`,
  },
  {
    name: 'initialize adminV2 in initAdminApp',
    guard: 'adminV2 = initAdminV2(',
    find: '  initModalTraps();\n  bindAdminEvents();',
    replace: `  initModalTraps();
  bindAdminEvents();
  adminV2 = initAdminV2({
    adminClient,
    state,
    showToast,
    mapSupabaseError,
    loadAdminProducts,
    renderProductsTable,
    renderOrdersTable,
    renderOrderStatusPills,
    renderTabCounts,
    openProductModal,
    setButtonBusy,
    commitOrderStatusChange: handleOrderStatusChange,
  });`,
  },
]);
