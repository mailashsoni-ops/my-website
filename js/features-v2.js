/**
 * KOVA v2 Storefront Feature Pack & Shared Sanitization Utilities
 *
 * Includes:
 *   - Shared OWASP CWE-1236 CSV formula-injection sanitizer & exporter
 *   - PostgREST .or() search sanitizer & dynamic announcement promo parser
 *   - Product Comparison (up to 3 products side-by-side)
 *   - Back-in-Stock Notify modal (persists to public.restock_requests)
 *   - Live Header Search Autocomplete with keyboard navigation
 *   - Cross-tab localStorage synchronization
 */

import {
  bindImageFallbacks,
  copyTextToClipboard,
  createFocusTrap,
  debounce,
  escapeHtml,
  escapeRegExp,
  formatMoney,
  getEffectivePriceUsd,
  getSavingsPercent,
  getSavingsUsd,
  isValidEmail,
  lockBodyScroll,
  normalizeEmail,
  safeNumber,
  sanitizeHexColor,
  sanitizeImageUrl,
  unlockBodyScroll,
} from './utils.js';

// ===========================================================================
// Shared Pure Helpers (Used by Storefront & Admin v2)
// ===========================================================================
const CSV_FORMULA_PREFIX_RE = /^[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/;

/**
 * Escapes a single CSV cell per RFC 4180 + OWASP CWE-1236 formula-injection rules.
 * Neutralizes =, +, -, @, tab, CR, LF, full-width equivalents, and leading-space bypasses.
 */
export function csvEscapeCell(value, { isNumeric = false } = {}) {
  if (value === null || value === undefined) return '""';
  let text = String(value);
  if (!isNumeric) {
    const trimmedLeft = text.replace(/^ +/, '');
    if (CSV_FORMULA_PREFIX_RE.test(text) || CSV_FORMULA_PREFIX_RE.test(trimmedLeft)) {
      text = `'${text}`;
    }
  }
  return `"${text.replace(/"/g, '""')}"`;
}

/**
 * Generates and downloads an OWASP-sanitized UTF-8 CSV file (with Excel BOM).
 * @param {string} filename
 * @param {Array<{ key: string, label: string, numeric?: boolean }>} columns
 * @param {Array<Record<string, unknown>>} rows
 */
export function downloadCsvFile(filename, columns, rows) {
  const headerLine = columns.map((c) => csvEscapeCell(c.label)).join(',');
  const bodyLines = rows.map((row) =>
    columns
      .map((c) => csvEscapeCell(row[c.key], { isNumeric: Boolean(c.numeric) }))
      .join(',')
  );
  const csvContent = '\uFEFF' + [headerLine, ...bodyLines].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Strips PostgREST filter syntax delimiters from user search strings before .or() ilike queries.
 */
export function sanitizePostgrestSearch(rawQuery) {
  return String(rawQuery || '')
    .replace(/[(),*"\\%]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

/**
 * Extracts an advertised promo code from site_config.announcement ({CODE:...} or "use code ...").
 */
export function extractPromoCodeFromText(template) {
  if (!template) return null;
  const str = String(template);
  const tagMatch = str.match(/\{CODE:([A-Z0-9_-]{2,32})\}/i);
  if (tagMatch) return tagMatch[1].toUpperCase();
  const phraseMatch = str.match(/\buse\s+code\s+([A-Z0-9_-]{2,32})\b/i);
  if (phraseMatch) return phraseMatch[1].toUpperCase();
  return null;
}

/**
 * Formats bundle section heading without double-prefixing "The ".
 */
export function formatBundleHeading(title) {
  const clean = String(title || '').trim();
  if (!clean) return 'Curated Kit';
  return /^the\s+/i.test(clean) ? clean : `The ${clean}`;
}

// ===========================================================================
// Storefront v2 Controller
// ===========================================================================
export function initStorefrontV2(ctx) {
  const {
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
  } = ctx;

  const MAX_COMPARE = 3;
  let compareIds = readCompareStorage();
  let compareOpen = false;
  let restockOpen = false;
  let restockProductId = null;
  let acMatches = [];
  let acActiveIdx = -1;

  const compareModal = document.getElementById('compare-modal');
  const restockModal = document.getElementById('restock-modal');
  const compareTrap = compareModal ? createFocusTrap(compareModal) : null;
  const restockTrap = restockModal ? createFocusTrap(restockModal) : null;

  function readCompareStorage() {
    try {
      const raw = sessionStorage.getItem('kova_compare');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string').slice(0, MAX_COMPARE) : [];
    } catch {
      return [];
    }
  }

  function writeCompareStorage() {
    try {
      sessionStorage.setItem('kova_compare', JSON.stringify(compareIds));
    } catch {
      // Ignore storage quota restrictions
    }
  }

  function pruneCompareIds() {
    const activeSet = new Set(getActiveProducts().map((p) => p.id));
    compareIds = compareIds.filter((id) => activeSet.has(id)).slice(0, MAX_COMPARE);
    writeCompareStorage();
  }

  // -------------------------------------------------------------------------
  // 1. Compare Dock & Side-by-Side Comparison Modal
  // -------------------------------------------------------------------------
  function renderCompareBar() {
    pruneCompareIds();
    const bar = document.getElementById('compare-bar');
    const slots = document.getElementById('compare-bar-items');
    const openBtn = document.getElementById('compare-open-btn');
    if (!bar || !slots || !openBtn) return;

    if (compareIds.length === 0) {
      bar.classList.add('hidden');
      return;
    }

    bar.classList.remove('hidden');
    openBtn.textContent = `Compare (${compareIds.length}/${MAX_COMPARE})`;
    openBtn.disabled = compareIds.length < 2;

    slots.innerHTML = compareIds
      .map((id) => {
        const p = getProductById(id);
        if (!p) return '';
        const imgUrl = sanitizeImageUrl(p.image_url);
        return `
          <div class="inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-full bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/15">
            <img src="${escapeHtml(imgUrl)}" alt="" class="w-6 h-6 rounded-full object-cover img-fallback-bg" />
            <span class="text-[11px] font-semibold max-w-[110px] truncate">${escapeHtml(p.title)}</span>
            <button type="button" data-v2-action="toggle-compare" data-product-id="${escapeHtml(p.id)}" aria-label="Remove ${escapeHtml(p.title)} from comparison" class="text-xs opacity-60 hover:text-vermilion">&times;</button>
          </div>
        `;
      })
      .join('');
  }

  function openCompareModal() {
    pruneCompareIds();
    if (compareIds.length < 2) {
      showToast('Select at least 2 products to compare', 'error');
      return;
    }
    renderCompareModalBody();
    if (!compareModal || compareOpen) return;
    compareOpen = true;
    lockBodyScroll();
    compareModal.classList.remove('hidden');
    compareModal.classList.add('flex');
    compareModal.setAttribute('aria-hidden', 'false');
    compareTrap?.activate();
  }

  function closeCompareModal() {
    if (!compareModal || !compareOpen) return;
    compareOpen = false;
    compareModal.classList.add('hidden');
    compareModal.classList.remove('flex');
    compareModal.setAttribute('aria-hidden', 'true');
    compareTrap?.deactivate();
    unlockBodyScroll();
  }

  function renderCompareModalBody() {
    const body = document.getElementById('compare-modal-body');
    if (!body) return;
    const products = compareIds.map((id) => getProductById(id)).filter(Boolean);
    if (products.length === 0) {
      closeCompareModal();
      return;
    }

    const rate = state.siteConfig.usd_to_inr;
    const minPrice = Math.min(...products.map((p) => getEffectivePriceUsd(p)));

    body.innerHTML = `
      <div class="overflow-x-auto kova-scroll">
        <table class="w-full text-left border-collapse text-xs">
          <thead>
            <tr class="border-b border-black/10 dark:border-white/10">
              <th class="py-3 pr-4 font-mono text-[10px] uppercase tracking-wider text-obsidian/55 dark:text-white/55 w-32">Specification</th>
              ${products
                .map((p) => {
                  const imgUrl = sanitizeImageUrl(p.image_url);
                  return `
                    <th class="py-3 px-3 min-w-[190px] align-top">
                      <div class="relative aspect-[4/3] rounded-xl overflow-hidden img-fallback-bg mb-2.5 border border-black/8 dark:border-white/10">
                        <img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(p.title)}" data-fallback="true" data-fallback-label="${escapeHtml(p.title)}" class="w-full h-full object-cover" />
                        <button type="button" data-v2-action="toggle-compare" data-product-id="${escapeHtml(p.id)}" aria-label="Remove ${escapeHtml(p.title)}" class="absolute top-2 right-2 w-6 h-6 rounded-full bg-white/90 dark:bg-darkbg/90 text-xs font-bold shadow">&times;</button>
                      </div>
                      <p class="font-mono text-[10px] text-vermilion uppercase">${escapeHtml(p.category)}</p>
                      <p class="font-bold text-sm leading-snug mt-0.5">${escapeHtml(p.title)}</p>
                    </th>
                  `;
                })
                .join('')}
            </tr>
          </thead>
          <tbody class="divide-y divide-black/8 dark:divide-white/10">
            <tr>
              <td class="py-3 pr-4 font-semibold text-obsidian/65 dark:text-white/65">Price</td>
              ${products
                .map((p) => {
                  const eff = getEffectivePriceUsd(p);
                  const sav = getSavingsUsd(p);
                  const pct = getSavingsPercent(p);
                  const isBest = eff === minPrice && products.length > 1;
                  return `
                    <td class="py-3 px-3 font-mono ${isBest ? 'compare-best-price rounded-lg' : ''}">
                      <div class="font-bold text-sm">${escapeHtml(formatMoney(eff, state.currency, rate))}</div>
                      ${sav > 0 ? `<div class="text-[10px] line-through opacity-60">${escapeHtml(formatMoney(p.price_usd, state.currency, rate))} (-${pct}%)</div>` : ''}
                      ${isBest ? `<span class="inline-block mt-0.5 text-[9px] font-bold uppercase tracking-wider">Lowest Price</span>` : ''}
                    </td>
                  `;
                })
                .join('')}
            </tr>
            <tr>
              <td class="py-3 pr-4 font-semibold text-obsidian/65 dark:text-white/65">Rating</td>
              ${products
                .map(
                  (p) =>
                    `<td class="py-3 px-3 font-mono">★ ${Number(p.rating || 5).toFixed(1)} <span class="opacity-60">(${safeNumber(p.reviews, 0)})</span></td>`
                )
                .join('')}
            </tr>
            <tr>
              <td class="py-3 pr-4 font-semibold text-obsidian/65 dark:text-white/65">Availability</td>
              ${products
                .map((p) => {
                  const s = safeNumber(p.stock, 0);
                  const cls = s === 0 ? 'text-red-600 dark:text-red-400' : s <= 5 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400';
                  return `<td class="py-3 px-3 font-mono font-semibold ${cls}">${s === 0 ? 'Out of Stock' : s <= 5 ? `Low (${s} left)` : `In Stock (${s})`}</td>`;
                })
                .join('')}
            </tr>
            <tr>
              <td class="py-3 pr-4 font-semibold text-obsidian/65 dark:text-white/65">Colors</td>
              ${products
                .map((p) => {
                  const cols = Array.isArray(p.colors) ? p.colors : [];
                  return `
                    <td class="py-3 px-3">
                      <div class="flex flex-wrap gap-1.5">
                        ${cols
                          .map(
                            (c) =>
                              `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-offwhite dark:bg-darkbg border border-black/8 dark:border-white/10 text-[10px]"><span class="w-2.5 h-2.5 rounded-full border border-black/20" style="background:${sanitizeHexColor(c.hex)}"></span>${escapeHtml(c.name)}</span>`
                          )
                          .join('')}
                      </div>
                    </td>
                  `;
                })
                .join('')}
            </tr>
            <tr>
              <td class="py-3 pr-4 font-semibold text-obsidian/65 dark:text-white/65">Options</td>
              ${products
                .map((p) => `<td class="py-3 px-3">${escapeHtml((p.options || ['Standard']).join(', '))}</td>`)
                .join('')}
            </tr>
            <tr>
              <td class="py-3 pr-4 font-semibold text-obsidian/65 dark:text-white/65 align-top">Key Specs</td>
              ${products
                .map(
                  (p) => `
                    <td class="py-3 px-3 align-top">
                      <ul class="space-y-1">
                        ${(p.specs || []).map((sp) => `<li class="flex gap-1.5"><span class="text-vermilion font-bold">✓</span><span>${escapeHtml(sp)}</span></li>`).join('')}
                      </ul>
                    </td>
                  `
                )
                .join('')}
            </tr>
            <tr>
              <td class="py-3 pr-4 font-semibold text-obsidian/65 dark:text-white/65">Actions</td>
              ${products
                .map((p) => {
                  const isOut = safeNumber(p.stock, 0) <= 0;
                  const c0 = p.colors?.[0]?.name || 'Default';
                  const o0 = p.options?.[0] || 'Standard';
                  return `
                    <td class="py-3 px-3 space-y-1.5">
                      ${
                        isOut
                          ? `<button type="button" data-v2-action="open-restock" data-product-id="${escapeHtml(p.id)}" class="w-full py-2 rounded-xl border border-vermilion text-vermilion font-semibold hover:bg-vermilion hover:text-white transition-colors">Notify Me</button>`
                          : `<button type="button" data-v2-action="compare-add-cart" data-product-id="${escapeHtml(p.id)}" data-color="${escapeHtml(c0)}" data-option="${escapeHtml(o0)}" class="w-full py-2 rounded-xl bg-obsidian dark:bg-white text-white dark:text-obsidian font-semibold hover:bg-vermilion dark:hover:bg-vermilion dark:hover:text-white transition-colors">Add to Cart</button>`
                      }
                      <button type="button" data-v2-action="compare-inspect" data-product-id="${escapeHtml(p.id)}" class="w-full py-1.5 rounded-xl border border-black/12 dark:border-white/15 font-semibold hover:border-vermilion">Inspect Details</button>
                    </td>
                  `;
                })
                .join('')}
            </tr>
          </tbody>
        </table>
      </div>
    `;
    bindImageFallbacks(body);
  }

  function toggleCompare(productId) {
    const idx = compareIds.indexOf(productId);
    if (idx !== -1) {
      compareIds.splice(idx, 1);
      writeCompareStorage();
      renderCompareBar();
      decorateCatalog(document.getElementById('product-grid'));
      if (compareOpen) renderCompareModalBody();
      return;
    }
    if (compareIds.length >= MAX_COMPARE) {
      showToast(`Compare up to ${MAX_COMPARE} products at a time`, 'error');
      return;
    }
    compareIds.push(productId);
    writeCompareStorage();
    renderCompareBar();
    decorateCatalog(document.getElementById('product-grid'));
    const p = getProductById(productId);
    if (p) showToast(`Added ${p.title} to comparison (${compareIds.length}/${MAX_COMPARE})`);
  }

  // -------------------------------------------------------------------------
  // 2. Back-in-Stock Notify Modal (public.restock_requests)
  // -------------------------------------------------------------------------
  function openRestockModal(productId) {
    const prod = getProductById(productId);
    if (!prod || !restockModal) return;
    restockProductId = productId;

    const prodLabel = document.getElementById('restock-product-name');
    const emailInput = document.getElementById('restock-email');
    const errEl = document.getElementById('restock-error');
    if (prodLabel) prodLabel.textContent = `${prod.title}${prod.sku ? ` (${prod.sku})` : ''}`;
    if (emailInput && !emailInput.value && state.checkout?.form?.email) {
      emailInput.value = state.checkout.form.email;
    }
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }

    if (restockOpen) return;
    restockOpen = true;
    lockBodyScroll();
    restockModal.classList.remove('hidden');
    restockModal.classList.add('flex');
    restockModal.setAttribute('aria-hidden', 'false');
    restockTrap?.activate();
  }

  function closeRestockModal() {
    if (!restockModal || !restockOpen) return;
    restockOpen = false;
    restockModal.classList.add('hidden');
    restockModal.classList.remove('flex');
    restockModal.setAttribute('aria-hidden', 'true');
    restockTrap?.deactivate();
    unlockBodyScroll();
  }

  // -------------------------------------------------------------------------
  // 3. Decorate Catalog Cards & PDP (Compare Toggle + Restock CTA)
  // -------------------------------------------------------------------------
  function decorateCatalog(gridEl) {
    if (!gridEl) return;
    gridEl.querySelectorAll('[data-product-card]').forEach((card) => {
      const pid = card.getAttribute('data-product-card');
      const prod = getProductById(pid);
      if (!prod) return;

      let cmpBtn = card.querySelector('[data-v2-action="toggle-compare"]');
      const isCompared = compareIds.includes(pid);
      if (!cmpBtn) {
        const footerBox = card.querySelector('.grid.grid-cols-2.gap-2');
        if (footerBox) {
          cmpBtn = document.createElement('button');
          cmpBtn.type = 'button';
          cmpBtn.dataset.v2Action = 'toggle-compare';
          cmpBtn.dataset.productId = pid;
          footerBox.insertAdjacentElement('afterend', cmpBtn);
        }
      }
      if (cmpBtn) {
        cmpBtn.setAttribute('aria-pressed', isCompared ? 'true' : 'false');
        cmpBtn.textContent = isCompared ? '✓ Comparing' : '+ Compare';
        cmpBtn.className = `w-full mt-1.5 py-1.5 rounded-xl text-[11px] font-mono font-semibold border transition-colors ${
          isCompared
            ? 'border-vermilion bg-vermilion/10 text-vermilion'
            : 'border-black/10 dark:border-white/12 text-obsidian/65 dark:text-white/65 hover:border-vermilion hover:text-vermilion'
        }`;
      }

      // Upgrade disabled Out-of-Stock button to Back-in-Stock Notify CTA
      if (safeNumber(prod.stock, 0) === 0) {
        const addBtn = card.querySelector('[data-action="add-to-cart"]');
        if (addBtn) {
          addBtn.disabled = false;
          addBtn.removeAttribute('aria-disabled');
          addBtn.removeAttribute('data-action');
          addBtn.dataset.v2Action = 'open-restock';
          addBtn.dataset.productId = pid;
          addBtn.textContent = 'Notify Me';
          addBtn.className =
            'py-2 rounded-xl text-xs font-semibold border border-vermilion text-vermilion hover:bg-vermilion hover:text-white transition-colors';
        }
      }
    });
  }

  function decoratePdp(bodyEl, prod) {
    if (!bodyEl || !prod || safeNumber(prod.stock, 0) > 0) return;
    const buyBtn = bodyEl.querySelector('[data-action="pdp-buy-now"]');
    if (buyBtn) {
      buyBtn.disabled = false;
      buyBtn.removeAttribute('aria-disabled');
      buyBtn.removeAttribute('data-action');
      buyBtn.dataset.v2Action = 'open-restock';
      buyBtn.dataset.productId = prod.id;
      buyBtn.textContent = 'Notify Me When Back in Stock';
      buyBtn.className =
        'w-full py-3 rounded-full text-xs font-semibold border-2 border-vermilion text-vermilion hover:bg-vermilion hover:text-white transition-all';
    }
  }

  // -------------------------------------------------------------------------
  // 4. Live Desktop Search Autocomplete
  // -------------------------------------------------------------------------
  const desktopSearch = document.getElementById('desktop-search');
  const acBox = document.getElementById('search-autocomplete');

  function closeAutocomplete() {
    acMatches = [];
    acActiveIdx = -1;
    if (acBox) {
      acBox.innerHTML = '';
      acBox.classList.add('hidden');
    }
  }

  function renderAutocomplete(query) {
    if (!acBox) return;
    const clean = String(query || '').trim();
    if (clean.length < 2) {
      closeAutocomplete();
      return;
    }

    const re = new RegExp(escapeRegExp(clean), 'i');
    acMatches = getActiveProducts()
      .filter((p) => re.test(`${p.title} ${p.sku} ${p.category} ${p.badge || ''}`))
      .slice(0, 5);

    if (acMatches.length === 0) {
      acBox.innerHTML = `<div class="px-4 py-3 text-xs text-obsidian/55 dark:text-white/55">No instant matches for "${escapeHtml(clean)}"</div>`;
      acBox.classList.remove('hidden');
      return;
    }

    const rate = state.siteConfig.usd_to_inr;
    acActiveIdx = -1;
    acBox.innerHTML = acMatches
      .map((p, idx) => {
        const imgUrl = sanitizeImageUrl(p.image_url);
        const price = formatMoney(getEffectivePriceUsd(p), state.currency, rate);
        return `
          <button
            type="button"
            role="option"
            data-v2-action="ac-select"
            data-product-id="${escapeHtml(p.id)}"
            data-ac-idx="${idx}"
            class="ac-item w-full px-3.5 py-2.5 flex items-center gap-3 text-left border-b last:border-b-0 border-black/6 dark:border-white/8"
          >
            <img src="${escapeHtml(imgUrl)}" alt="" class="w-10 h-10 rounded-lg object-cover img-fallback-bg shrink-0" />
            <div class="flex-1 min-w-0">
              <p class="text-xs font-bold truncate">${escapeHtml(p.title)}</p>
              <p class="text-[10px] font-mono text-obsidian/55 dark:text-white/55">${escapeHtml(p.category)}${p.stock === 0 ? ' · Out of Stock' : ''}</p>
            </div>
            <span class="font-mono text-xs font-bold text-vermilion shrink-0">${escapeHtml(price)}</span>
          </button>
        `;
      })
      .join('');
    acBox.classList.remove('hidden');
  }

  if (desktopSearch && acBox) {
    const debouncedAc = debounce((val) => renderAutocomplete(val), 120);
    desktopSearch.addEventListener('input', (e) => debouncedAc(e.target.value));
    desktopSearch.addEventListener('focus', (e) => {
      if (e.target.value.trim().length >= 2) renderAutocomplete(e.target.value);
    });
    desktopSearch.addEventListener('keydown', (e) => {
      if (acBox.classList.contains('hidden') || acMatches.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        acActiveIdx = (acActiveIdx + 1) % acMatches.length;
        acBox.querySelectorAll('.ac-item').forEach((el, i) => el.classList.toggle('is-active', i === acActiveIdx));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        acActiveIdx = (acActiveIdx - 1 + acMatches.length) % acMatches.length;
        acBox.querySelectorAll('.ac-item').forEach((el, i) => el.classList.toggle('is-active', i === acActiveIdx));
      } else if (e.key === 'Enter' && acActiveIdx >= 0 && acMatches[acActiveIdx]) {
        e.preventDefault();
        const picked = acMatches[acActiveIdx];
        closeAutocomplete();
        openQuickView(picked.id);
      } else if (e.key === 'Escape') {
        closeAutocomplete();
      }
    });
  }

  // -------------------------------------------------------------------------
  // 5. Event Listeners & Cross-Tab Synchronization
  // -------------------------------------------------------------------------
  document.addEventListener('click', async (e) => {
    if (acBox && !acBox.classList.contains('hidden') && !e.target.closest('#search-autocomplete') && e.target !== desktopSearch) {
      closeAutocomplete();
    }

    const el = e.target.closest('[data-v2-action]');
    if (!el) return;
    const action = el.dataset.v2Action;

    if (action === 'toggle-compare') {
      toggleCompare(el.dataset.productId);
      return;
    }
    if (action === 'open-compare') {
      openCompareModal();
      return;
    }
    if (action === 'clear-compare') {
      compareIds = [];
      writeCompareStorage();
      renderCompareBar();
      decorateCatalog(document.getElementById('product-grid'));
      closeCompareModal();
      return;
    }
    if (action === 'close-compare') {
      closeCompareModal();
      return;
    }
    if (action === 'compare-add-cart') {
      const res = handleAddToCartAction(el.dataset.productId, el.dataset.color, el.dataset.option, 1);
      if (res?.ok) closeCompareModal();
      return;
    }
    if (action === 'compare-inspect') {
      const pid = el.dataset.productId;
      closeCompareModal();
      openQuickView(pid);
      return;
    }
    if (action === 'open-restock') {
      if (compareOpen) closeCompareModal();
      openRestockModal(el.dataset.productId);
      return;
    }
    if (action === 'close-restock') {
      closeRestockModal();
      return;
    }
    if (action === 'copy-tracking') {
      const num = el.dataset.tracking || '';
      if (num) {
        await copyTextToClipboard(num);
        showToast(`Copied tracking number: ${num}`);
      }
      return;
    }
    if (action === 'ac-select') {
      closeAutocomplete();
      openQuickView(el.dataset.productId);
    }
  });

  compareModal?.addEventListener('click', (e) => {
    if (e.target === compareModal) closeCompareModal();
  });
  restockModal?.addEventListener('click', (e) => {
    if (e.target === restockModal) closeRestockModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (restockOpen) {
        e.preventDefault();
        closeRestockModal();
      } else if (compareOpen) {
        e.preventDefault();
        closeCompareModal();
      }
    }
  });

  document.getElementById('restock-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const hp = document.getElementById('restock-hp');
    if (hp && hp.value.trim() !== '') {
      closeRestockModal();
      return;
    }
    const emailInput = document.getElementById('restock-email');
    const errEl = document.getElementById('restock-error');
    const submitBtn = document.getElementById('restock-submit-btn');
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
    const orig = submitBtn ? submitBtn.textContent : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving alert…';
    }
    let res;
    try {
      res = await submitRestockRequest(restockProductId, email);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = orig;
      }
    }

    if (!res?.ok) {
      if (errEl) {
        errEl.textContent = res?.reason || 'Could not save restock alert.';
        errEl.classList.remove('hidden');
      }
      return;
    }
    closeRestockModal();
    showToast(
      res.alreadyRequested
        ? 'You are already on the restock list for this item.'
        : 'Restock alert saved! We will notify you when back in stock.'
    );
  });

  // Cross-tab cart, wishlist, currency, and theme sync
  window.addEventListener('storage', (e) => {
    if (!e.key || !e.key.startsWith('kova_')) return;
    if (typeof syncStateFromStorageEvent === 'function') {
      const changed = syncStateFromStorageEvent(e.key);
      if (changed) {
        applyTheme();
        syncCurrencyUI();
      }
    }
  });

  renderCompareBar();

  return {
    decorateCatalog,
    decoratePdp,
    refreshCompare() {
      renderCompareBar();
      if (compareOpen) renderCompareModalBody();
    },
  };
}