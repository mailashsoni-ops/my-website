/**
 * KOVA Admin Studio v2 Operations Suite
 *
 * Zero-dependency ES module extending js/admin.js with:
 *   - Server-accurate KPIs & status pill counts via get_admin_dashboard_metrics() + 14-day SVG Sparkline
 *   - Server-side Order Pagination (.range() + exact counts) & safe .or() search
 *   - OWASP CWE-1236 CSV exports (Orders, Products, Subscribers)
 *   - Shipment Tracking, private Admin Notes & Printable Packing Slip
 *   - Confirmation guard before irreversible cancelled/refunded transitions
 *   - Inline Quick Stock Steppers (-1/+1/+5) & Clone Product action
 *   - Audience & Restock Demand Tab + Live Announcement Preview
 */

import { ADMIN_PAGE_SIZE, SITE_CONFIG, TRACKING_CARRIERS } from './config.js';
import {
  createFocusTrap,
  escapeHtml,
  formatMoney,
  formatOrderDate,
  lockBodyScroll,
  safeNumber,
  unlockBodyScroll,
} from './utils.js';
import { downloadCsvFile, sanitizePostgrestSearch } from './features-v2.js';

export function initAdminV2(ctx) {
  const {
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
    commitOrderStatusChange,
  } = ctx;

  const v2 = {
    metrics: null,
    orderPage: 1,
    orderTotalCount: 0,
    subscribers: [],
    restockRequests: [],
    audienceSearch: '',
    pendingStatusConfirm: null,
  };

  const confirmModal = document.getElementById('confirm-order-status-modal');
  const confirmTrap = confirmModal ? createFocusTrap(confirmModal) : null;
  let confirmOpen = false;

  // -------------------------------------------------------------------------
  // 1. Server-Accurate KPIs, Status Pill Counts + 14-Day SVG Revenue Sparkline
  // -------------------------------------------------------------------------
  async function loadServerMetrics() {
    if (!adminClient || !state.isAdmin) return null;
    try {
      const { data, error } = await adminClient.rpc('get_admin_dashboard_metrics');
      if (error || !data) return null;
      v2.metrics = data;
      applyServerMetricsToUI();
      return data;
    } catch {
      return null;
    }
  }

  function syncOrderStatusPillCounts() {
    const m = v2.metrics;
    const container = document.getElementById('orders-status-pills');
    if (!m || !container) return;

    const countMap = {
      all: safeNumber(m.total_orders, 0),
      pending: safeNumber(m.pending_orders, 0),
      paid: safeNumber(m.paid_orders, 0),
      shipped: safeNumber(m.shipped_orders, 0),
      delivered: safeNumber(m.delivered_orders, 0),
      cancelled: safeNumber(m.cancelled_orders, 0),
      refunded: safeNumber(m.refunded_orders, 0),
    };

    container.querySelectorAll('[data-action="filter-order-status"]').forEach((btn) => {
      const status = btn.dataset.status;
      const badge = btn.querySelector('span');
      if (badge && status in countMap) {
        badge.textContent = String(countMap[status]);
      }
    });
  }

  function applyServerMetricsToUI() {
    const m = v2.metrics;
    if (!m) return false;

    const set = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };

    set('kpi-total-orders', String(safeNumber(m.total_orders, 0)));
    set('kpi-orders-sub', `${safeNumber(m.delivered_orders, 0)} delivered · AOV ${formatMoney(m.aov_usd, 'USD')}`);
    set('kpi-pending-orders', String(safeNumber(m.pending_orders, 0)));
    set('kpi-revenue-usd', formatMoney(m.revenue_usd, 'USD'));
    set('kpi-low-stock', String(safeNumber(m.low_stock_count, 0)));
    set('tab-count-orders', String(safeNumber(m.total_orders, 0)));
    set(
      'tab-count-audience',
      String(safeNumber(m.subscribers_count, 0) + safeNumber(m.restock_requests_count, 0))
    );

    syncOrderStatusPillCounts();
    renderRevenueSparkline(Array.isArray(m.daily_revenue_14d) ? m.daily_revenue_14d : []);
    return true;
  }

  function renderRevenueSparkline(series) {
    const host = document.getElementById('admin-analytics-strip');
    const svgHost = document.getElementById('admin-revenue-sparkline');
    const summaryEl = document.getElementById('admin-sparkline-summary');
    if (!host || !svgHost || series.length === 0) return;

    host.classList.remove('hidden');
    const maxRev = Math.max(1, ...series.map((d) => safeNumber(d.revenue_usd, 0)));
    const sum14d = series.reduce((s, d) => s + safeNumber(d.revenue_usd, 0), 0);
    const ord14d = series.reduce((s, d) => s + safeNumber(d.orders, 0), 0);

    if (summaryEl) {
      summaryEl.textContent = `14-Day Revenue: ${formatMoney(sum14d, 'USD')} (${ord14d} order${ord14d === 1 ? '' : 's'}) · ${safeNumber(v2.metrics?.subscribers_count, 0)} subscribers · ${safeNumber(v2.metrics?.restock_requests_count, 0)} restock alerts`;
    }

    const width = 420;
    const height = 68;
    const gap = 6;
    const barW = Math.floor((width - gap * (series.length - 1)) / series.length);

    const bars = series
      .map((d, i) => {
        const rev = safeNumber(d.revenue_usd, 0);
        const h = rev > 0 ? Math.max(6, Math.round((rev / maxRev) * (height - 10))) : 3;
        const x = i * (barW + gap);
        const y = height - h;
        const label = `${d.day}: ${formatMoney(rev, 'USD')} (${safeNumber(d.orders, 0)} orders)`;
        return `<rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="3" class="admin-sparkline-bar ${rev === 0 ? 'is-zero' : ''}"><title>${escapeHtml(label)}</title></rect>`;
      })
      .join('');

    svgHost.innerHTML = `<svg viewBox="0 0 ${width} ${height}" class="w-full h-16" role="img" aria-label="14-day revenue bar chart">${bars}</svg>`;
  }

  // -------------------------------------------------------------------------
  // 2. Server-Side Paginated Orders Query & Pagination Bar
  // -------------------------------------------------------------------------
  async function loadPaginatedOrders(page = v2.orderPage) {
    if (!adminClient || !state.isAdmin) return false;
    const safePage = Math.max(1, Math.floor(safeNumber(page, 1)));
    const from = (safePage - 1) * ADMIN_PAGE_SIZE;
    const to = from + ADMIN_PAGE_SIZE - 1;

    let query = adminClient
      .from('orders')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false });

    if (state.filters.orderStatus && state.filters.orderStatus !== 'all') {
      query = query.eq('status', state.filters.orderStatus);
    }

    const q = sanitizePostgrestSearch(state.filters.orderSearch);
    if (q) {
      query = query.or(`order_number.ilike.*${q}*,customer_email.ilike.*${q}*,customer_name.ilike.*${q}*`);
    }

    const { data, count, error } = await query.range(from, to);
    if (error) throw error;

    v2.orderPage = safePage;
    v2.orderTotalCount = safeNumber(count, Array.isArray(data) ? data.length : 0);
    state.orders = Array.isArray(data) ? data : [];
    renderOrdersPagination();
    return true;
  }

  function renderOrdersPagination() {
    const bar = document.getElementById('orders-pagination');
    if (!bar) return;
    const totalPages = Math.max(1, Math.ceil(v2.orderTotalCount / ADMIN_PAGE_SIZE));
    if (v2.orderTotalCount <= ADMIN_PAGE_SIZE) {
      bar.innerHTML = `<span class="text-[11px] font-mono text-obsidian/55 dark:text-white/55">Showing ${state.orders.length} of ${v2.orderTotalCount} orders</span>`;
      return;
    }

    bar.innerHTML = `
      <span class="text-[11px] font-mono text-obsidian/60 dark:text-white/60">
        Page ${v2.orderPage} of ${totalPages} (${v2.orderTotalCount} matching orders)
      </span>
      <div class="flex items-center gap-2">
        <button type="button" data-admin-v2="orders-prev" ${v2.orderPage <= 1 ? 'disabled' : ''} class="px-3 py-1 rounded-full text-xs font-semibold border border-black/12 dark:border-white/15 disabled:opacity-40">&larr; Prev</button>
        <button type="button" data-admin-v2="orders-next" ${v2.orderPage >= totalPages ? 'disabled' : ''} class="px-3 py-1 rounded-full text-xs font-semibold border border-black/12 dark:border-white/15 disabled:opacity-40">Next &rarr;</button>
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // 3. Audience (Subscribers) & Restock Demand Tab
  // -------------------------------------------------------------------------
  async function loadAudienceData() {
    if (!adminClient || !state.isAdmin) return;
    try {
      const [subsRes, restockRes] = await Promise.all([
        adminClient.from('subscribers').select('*').order('created_at', { ascending: false }).limit(500),
        adminClient.from('restock_requests').select('*').order('created_at', { ascending: false }).limit(500),
      ]);
      if (!subsRes.error && Array.isArray(subsRes.data)) v2.subscribers = subsRes.data;
      if (!restockRes.error && Array.isArray(restockRes.data)) v2.restockRequests = restockRes.data;
      renderAudiencePanel();
      const countEl = document.getElementById('tab-count-audience');
      if (countEl && !v2.metrics) {
        countEl.textContent = String(v2.subscribers.length + v2.restockRequests.length);
      }
    } catch (err) {
      console.warn('[KOVA Admin v2] Audience load warning:', err);
    }
  }

  function renderAudiencePanel() {
    const subsTbody = document.getElementById('subscribers-table-body');
    const restockBody = document.getElementById('restock-demand-body');
    const q = v2.audienceSearch.trim().toLowerCase();

    if (subsTbody) {
      const filtered = q
        ? v2.subscribers.filter((s) => String(s.email || '').toLowerCase().includes(q))
        : v2.subscribers;
      subsTbody.innerHTML =
        filtered.length === 0
          ? `<tr><td colspan="3" class="text-center py-8 text-xs text-obsidian/55 dark:text-white/55">No subscribers match.</td></tr>`
          : filtered
              .map(
                (s) => `
              <tr class="admin-row">
                <td class="font-mono text-xs font-semibold">${escapeHtml(s.email)}</td>
                <td class="text-xs text-obsidian/65 dark:text-white/65">${escapeHtml(formatOrderDate(s.created_at, 'USD'))}</td>
                <td class="text-right">
                  <button type="button" data-admin-v2="delete-subscriber" data-sub-id="${escapeHtml(s.id)}" class="px-3 py-1 rounded-full text-[11px] font-semibold text-red-600 dark:text-red-400 border border-red-500/20 hover:bg-red-500/10">Remove</button>
                </td>
              </tr>
            `
              )
              .join('');
    }

    if (restockBody) {
      const grouped = new Map();
      for (const req of v2.restockRequests) {
        if (!grouped.has(req.product_id)) grouped.set(req.product_id, []);
        grouped.get(req.product_id).push(req);
      }

      if (grouped.size === 0) {
        restockBody.innerHTML = `<p class="text-xs text-obsidian/55 dark:text-white/55 py-6 text-center">No customer restock alerts queued.</p>`;
        return;
      }

      restockBody.innerHTML = Array.from(grouped.entries())
        .map(([pid, reqs]) => {
          const prod = state.products.find((p) => p.id === pid);
          const title = prod?.title || pid;
          const stock = safeNumber(prod?.stock, 0);
          return `
            <div class="p-4 rounded-2xl bg-offwhite dark:bg-darkbg border border-black/8 dark:border-white/10 space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p class="font-bold text-xs">${escapeHtml(title)}</p>
                  <p class="font-mono text-[10px] text-obsidian/60 dark:text-white/60">
                    ${reqs.length} waiting · Current stock: <strong class="${stock === 0 ? 'text-red-600' : 'text-emerald-600'}">${stock}</strong>
                  </p>
                </div>
                <div class="flex items-center gap-1.5">
                  <button type="button" data-admin-v2="quick-stock" data-product-id="${escapeHtml(pid)}" data-delta="10" class="px-3 py-1 rounded-full bg-obsidian dark:bg-white text-white dark:text-obsidian text-[11px] font-semibold">Restock +10</button>
                  <button type="button" data-admin-v2="clear-restock" data-product-id="${escapeHtml(pid)}" class="px-3 py-1 rounded-full border border-black/15 dark:border-white/15 text-[11px] font-semibold hover:border-red-500 hover:text-red-600">Clear Queue</button>
                </div>
              </div>
              <div class="flex flex-wrap gap-1.5">
                ${reqs.map((r) => `<span class="px-2 py-0.5 rounded-full bg-white dark:bg-darkcard border border-black/8 dark:border-white/10 font-mono text-[10px]">${escapeHtml(r.email)}</span>`).join('')}
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  // -------------------------------------------------------------------------
  // 4. Decorate Products Table (Inline Stock Stepper & Clone Product)
  // -------------------------------------------------------------------------
  function decorateProductsTable() {
    const tbody = document.getElementById('products-table-body');
    if (!tbody) return;
    tbody.querySelectorAll('tr.admin-row').forEach((row) => {
      const editBtn = row.querySelector('[data-action="edit-product"]');
      if (!editBtn) return;
      const pid = editBtn.dataset.productId;
      const prod = state.products.find((p) => p.id === pid);
      if (!prod) return;

      const stockCell = row.children[4];
      if (stockCell && !stockCell.querySelector('.admin-stock-stepper')) {
        const stock = Math.max(0, Math.floor(safeNumber(prod.stock, 0)));
        stockCell.innerHTML = `
          <div class="admin-stock-stepper">
            <button type="button" class="admin-stock-step-btn" data-admin-v2="quick-stock" data-product-id="${escapeHtml(pid)}" data-delta="-1" aria-label="Decrease stock for ${escapeHtml(prod.title)}" ${stock <= 0 ? 'disabled' : ''}>−</button>
            <span class="px-1.5 font-mono text-[11px] font-bold ${stock === 0 ? 'text-red-600 dark:text-red-400' : stock <= 5 ? 'text-amber-700 dark:text-amber-300' : ''}">${stock}</span>
            <button type="button" class="admin-stock-step-btn" data-admin-v2="quick-stock" data-product-id="${escapeHtml(pid)}" data-delta="1" aria-label="Increase stock for ${escapeHtml(prod.title)}">+</button>
            <button type="button" class="admin-stock-step-btn" data-admin-v2="quick-stock" data-product-id="${escapeHtml(pid)}" data-delta="5" title="Add 5 units" aria-label="Add 5 stock for ${escapeHtml(prod.title)}">+5</button>
          </div>
        `;
      }

      if (!row.querySelector('[data-admin-v2="duplicate-product"]')) {
        const dupBtn = document.createElement('button');
        dupBtn.type = 'button';
        dupBtn.dataset.adminV2 = 'duplicate-product';
        dupBtn.dataset.productId = pid;
        dupBtn.textContent = 'Clone';
        dupBtn.className =
          'px-3 py-1 rounded-full text-[11px] font-semibold border border-black/12 dark:border-white/15 hover:border-vermilion hover:text-vermilion transition-colors';
        editBtn.insertAdjacentElement('afterend', dupBtn);
      }
    });
  }

  // -------------------------------------------------------------------------
  // 5. Decorate Expanded Orders (Tracking, Private Notes & Packing Slip)
  // -------------------------------------------------------------------------
  function decorateOrdersTable() {
    syncOrderStatusPillCounts();
    const tbody = document.getElementById('orders-table-body');
    if (!tbody) return;

    tbody.querySelectorAll('form[data-action="save-payment-ref"]').forEach((payForm) => {
      const orderId = payForm.dataset.orderId;
      const order = state.orders.find((o) => o.id === orderId);
      if (!order || payForm.parentElement?.querySelector('[data-admin-v2="order-fulfillment-form"]')) return;

      const wrap = document.createElement('div');
      wrap.className = 'space-y-3';
      wrap.innerHTML = `
        <form data-admin-v2="order-fulfillment-form" data-order-id="${escapeHtml(order.id)}" class="p-3.5 rounded-xl bg-white dark:bg-darkcard border border-black/8 dark:border-white/10 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <p class="font-mono text-[10px] uppercase tracking-widest font-bold text-obsidian/55 dark:text-white/55">Shipment Tracking &amp; Internal Notes</p>
            <button type="button" data-admin-v2="print-packing-slip" data-order-id="${escapeHtml(order.id)}" class="text-[11px] font-mono font-semibold text-vermilion hover:underline">Print Packing Slip</button>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select name="tracking_carrier" class="px-3 py-1.5 rounded-xl text-xs bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10">
              <option value="">Select Carrier…</option>
              ${TRACKING_CARRIERS.map((c) => `<option value="${escapeHtml(c)}" ${order.tracking_carrier === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
            </select>
            <input name="tracking_number" type="text" maxlength="100" value="${escapeHtml(order.tracking_number || '')}" placeholder="AWB / Tracking #" class="px-3 py-1.5 rounded-xl text-xs font-mono bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10" />
          </div>
          <textarea name="admin_notes" rows="2" maxlength="2000" placeholder="Private internal notes (never exposed to customers)…" class="w-full px-3 py-1.5 rounded-xl text-xs bg-offwhite dark:bg-darkbg border border-black/10 dark:border-white/10">${escapeHtml(order.admin_notes || '')}</textarea>
          <button type="submit" class="px-4 py-1.5 rounded-xl bg-vermilion text-white text-[11px] font-semibold hover:opacity-95">Save Tracking &amp; Notes</button>
        </form>
      `;
      payForm.insertAdjacentElement('afterend', wrap);
    });
  }

  function printPackingSlip(order) {
    const root = document.getElementById('admin-print-root');
    if (!root || !order) return;
    const addr = order.shipping_address || {};
    const items = Array.isArray(order.items_json) ? order.items_json : [];

    root.innerHTML = `
      <div style="max-width:700px;margin:0 auto;font-family:system-ui,sans-serif;line-height:1.5;">
        <div style="display:flex;justify-content:space-between;border-bottom:2px solid #111;padding-bottom:12px;margin-bottom:18px;">
          <div>
            <h1 style="font-size:22px;font-weight:800;margin:0;">KOVA<span style="color:#FF4D1C;">.</span> PACKING SLIP</h1>
            <p style="font-size:12px;color:#555;margin:2px 0 0;">Warehouse Fulfillment Checklist</p>
          </div>
          <div style="text-align:right;font-size:12px;font-family:monospace;">
            <div style="font-weight:700;font-size:14px;">${escapeHtml(order.order_number)}</div>
            <div>Date: ${escapeHtml(formatOrderDate(order.created_at, 'USD'))}</div>
            ${order.tracking_number ? `<div>${escapeHtml(order.tracking_carrier || 'Carrier')}: ${escapeHtml(order.tracking_number)}</div>` : ''}
          </div>
        </div>
        <div style="margin-bottom:18px;font-size:12px;padding:12px;border:1px solid #ddd;border-radius:8px;">
          <strong>SHIP TO:</strong><br/>
          ${escapeHtml(order.customer_name)}<br/>
          ${escapeHtml(addr.address || '')}<br/>
          ${escapeHtml(addr.city || '')} ${escapeHtml(addr.postal || '')}, ${escapeHtml(addr.country || '')}<br/>
          ${escapeHtml(order.customer_email)}${order.customer_phone ? ` · ${escapeHtml(order.customer_phone)}` : ''}
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:12px;">
          <thead>
            <tr style="border-bottom:1.5px solid #111;text-align:left;">
              <th style="padding:8px 0;">Packed</th>
              <th style="padding:8px 0;">SKU</th>
              <th style="padding:8px 0;">Item &amp; Variant</th>
              <th style="padding:8px 0;text-align:right;">Qty</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (i) => `
              <tr style="border-bottom:1px solid #e5e5e5;">
                <td style="padding:8px 0;font-size:15px;">☐</td>
                <td style="padding:8px 0;font-family:monospace;">${escapeHtml(i.sku || '')}</td>
                <td style="padding:8px 0;"><strong>${escapeHtml(i.title)}</strong><div style="font-size:11px;color:#555;">${escapeHtml(i.variant || 'Standard')}</div></td>
                <td style="padding:8px 0;text-align:right;font-family:monospace;font-weight:700;">${safeNumber(i.qty, 1)}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    document.body.classList.add('printing-packing-slip');
    const cleanup = () => {
      document.body.classList.remove('printing-packing-slip');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup, { once: true });
    if (typeof window.print === 'function') window.print();
    else cleanup();
  }

  // -------------------------------------------------------------------------
  // 6. Terminal Order Status Confirmation Guard
  // -------------------------------------------------------------------------
  function requestOrderStatusChange(orderId, nextStatus) {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order || order.status === nextStatus) return;

    if (nextStatus !== 'cancelled' && nextStatus !== 'refunded') {
      commitOrderStatusChange(orderId, nextStatus).then(() => loadServerMetrics());
      return;
    }

    v2.pendingStatusConfirm = { orderId, nextStatus, orderNumber: order.order_number };
    const titleEl = document.getElementById('confirm-order-status-title');
    const descEl = document.getElementById('confirm-order-status-desc');
    if (titleEl) titleEl.textContent = `Mark ${order.order_number} as ${nextStatus.toUpperCase()}?`;
    if (descEl) {
      descEl.textContent =
        nextStatus === 'cancelled'
          ? 'This status is permanent and cannot be reopened. Product stock and promo code usage will be automatically restored.'
          : 'This status is permanent and cannot be changed afterward. Ensure your payment gateway refund has been issued.';
    }

    if (confirmModal && !confirmOpen) {
      confirmOpen = true;
      lockBodyScroll();
      confirmModal.classList.remove('hidden');
      confirmModal.classList.add('flex');
      confirmModal.setAttribute('aria-hidden', 'false');
      confirmTrap?.activate();
    }
  }

  function closeStatusConfirm(revertTable = true) {
    if (!confirmModal || !confirmOpen) return;
    confirmOpen = false;
    v2.pendingStatusConfirm = null;
    confirmModal.classList.add('hidden');
    confirmModal.classList.remove('flex');
    confirmModal.setAttribute('aria-hidden', 'true');
    confirmTrap?.deactivate();
    unlockBodyScroll();
    if (revertTable) renderOrdersTable();
  }

  // -------------------------------------------------------------------------
  // 7. Live Announcement Preview in Site Config
  // -------------------------------------------------------------------------
  function updateAnnouncementPreview() {
    const previewEl = document.getElementById('cfg-announcement-preview');
    const annEl = document.getElementById('cfg-announcement');
    const threshEl = document.getElementById('cfg-free-ship');
    if (!previewEl || !annEl) return;

    const raw = annEl.value.trim();
    if (!raw) {
      previewEl.textContent = 'Announcement bar will be hidden on the storefront.';
      return;
    }
    const thresh = formatMoney(safeNumber(threshEl?.value, SITE_CONFIG.free_shipping_threshold_usd), 'USD');
    const parts = raw.split(/(\{THRESHOLD\}|\{CODE:[A-Z0-9_-]{2,32}\}|\buse\s+code\s+[A-Z0-9_-]{2,32}\b)/gi);
    previewEl.innerHTML = parts
      .map((part) => {
        if (/^\{THRESHOLD\}$/i.test(part)) {
          return `<span class="font-mono font-bold text-vermilion">${escapeHtml(thresh)}</span>`;
        }
        const tag = part.match(/^\{CODE:([A-Z0-9_-]{2,32})\}$/i);
        if (tag) return `<span class="font-mono font-bold underline decoration-vermilion">${escapeHtml(tag[1].toUpperCase())}</span>`;
        const phrase = part.match(/^(use\s+code\s+)([A-Z0-9_-]{2,32})$/i);
        if (phrase) return `${escapeHtml(phrase[1])}<span class="font-mono font-bold underline decoration-vermilion">${escapeHtml(phrase[2].toUpperCase())}</span>`;
        return escapeHtml(part);
      })
      .join('');
  }

  // -------------------------------------------------------------------------
  // 8. Event Wiring (CSV Exports, Inline Stock, Clone, Tracking, Cleanup)
  // -------------------------------------------------------------------------
  document.getElementById('cfg-announcement')?.addEventListener('input', updateAnnouncementPreview);
  document.getElementById('cfg-free-ship')?.addEventListener('input', updateAnnouncementPreview);
  document.getElementById('audience-search')?.addEventListener('input', (e) => {
    v2.audienceSearch = e.target.value;
    renderAudiencePanel();
  });

  document.getElementById('confirm-order-status-cancel')?.addEventListener('click', () => closeStatusConfirm(true));
  confirmModal?.addEventListener('click', (e) => {
    if (e.target === confirmModal) closeStatusConfirm(true);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && confirmOpen) {
      e.preventDefault();
      closeStatusConfirm(true);
    }
  });
  document.getElementById('confirm-order-status-ok')?.addEventListener('click', async () => {
    const pending = v2.pendingStatusConfirm;
    closeStatusConfirm(false);
    if (pending) {
      await commitOrderStatusChange(pending.orderId, pending.nextStatus);
      await loadServerMetrics();
    }
  });

  document.getElementById('export-products-csv-btn')?.addEventListener('click', () => {
    downloadCsvFile(
      `kova-products-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        { key: 'id', label: 'ID' },
        { key: 'sku', label: 'SKU' },
        { key: 'slug', label: 'Slug' },
        { key: 'title', label: 'Title' },
        { key: 'category', label: 'Category' },
        { key: 'price_usd', label: 'Price USD', numeric: true },
        { key: 'sale_price_usd', label: 'Sale Price USD', numeric: true },
        { key: 'on_sale', label: 'On Sale' },
        { key: 'stock', label: 'Stock', numeric: true },
        { key: 'active', label: 'Active' },
        { key: 'is_bundle', label: 'Bundle' },
      ],
      state.products
    );
    showToast(`Exported ${state.products.length} products (OWASP-sanitized CSV)`);
  });

  document.getElementById('export-orders-csv-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('export-orders-csv-btn');
    setButtonBusy(btn, true, 'Exporting…');
    try {
      const { data, error } = await adminClient
        .from('orders')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(5000);
      if (error) throw error;
      const rows = Array.isArray(data) ? data : state.orders;
      downloadCsvFile(
        `kova-orders-${new Date().toISOString().slice(0, 10)}.csv`,
        [
          { key: 'order_number', label: 'Order Number' },
          { key: 'created_at', label: 'Created At' },
          { key: 'status', label: 'Status' },
          { key: 'customer_name', label: 'Customer Name' },
          { key: 'customer_email', label: 'Customer Email' },
          { key: 'payment_method', label: 'Payment Method' },
          { key: 'subtotal_usd', label: 'Subtotal USD', numeric: true },
          { key: 'discount_usd', label: 'Discount USD', numeric: true },
          { key: 'shipping_usd', label: 'Shipping USD', numeric: true },
          { key: 'total_usd', label: 'Total USD', numeric: true },
          { key: 'display_currency', label: 'Display Currency' },
          { key: 'display_total', label: 'Display Total', numeric: true },
          { key: 'promo_code', label: 'Promo Code' },
          { key: 'tracking_carrier', label: 'Carrier' },
          { key: 'tracking_number', label: 'Tracking Number' },
          { key: 'payment_ref', label: 'Payment Ref' },
        ],
        rows
      );
      showToast(`Exported ${rows.length} orders (OWASP-sanitized CSV)`);
    } catch (err) {
      showToast(mapSupabaseError(err, 'Order export failed.'), 'error');
    } finally {
      setButtonBusy(btn, false);
    }
  });

  document.getElementById('export-subscribers-csv-btn')?.addEventListener('click', () => {
    downloadCsvFile(
      `kova-subscribers-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        { key: 'email', label: 'Email' },
        { key: 'created_at', label: 'Subscribed At' },
      ],
      v2.subscribers
    );
    showToast(`Exported ${v2.subscribers.length} subscribers`);
  });

  document.getElementById('cleanup-stale-orders-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('cleanup-stale-orders-btn');
    setButtonBusy(btn, true, 'Checking…');
    try {
      const { data, error } = await adminClient.rpc('cancel_stale_pending_orders', { p_older_than_minutes: 60 });
      if (error) throw error;
      const count = safeNumber(data?.cancelled_count, 0);
      await Promise.all([loadPaginatedOrders(1), loadAdminProducts(), loadServerMetrics()]);
      renderProductsTable();
      renderOrderStatusPills();
      renderOrdersTable();
      showToast(count > 0 ? `Cancelled ${count} stale unpaid order(s) & restored stock` : 'No stale unpaid online orders (>60m) found');
    } catch (err) {
      showToast(mapSupabaseError(err, 'Run supabase/migration_v2.sql to enable stale order cleanup.'), 'error');
    } finally {
      setButtonBusy(btn, false);
    }
  });

  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-admin-v2]');
    if (!el) return;
    const action = el.dataset.adminV2;

    if (action === 'orders-prev' && v2.orderPage > 1) {
      await loadPaginatedOrders(v2.orderPage - 1);
      renderOrdersTable();
      return;
    }
    if (action === 'orders-next') {
      await loadPaginatedOrders(v2.orderPage + 1);
      renderOrdersTable();
      return;
    }
    if (action === 'quick-stock') {
      const pid = el.dataset.productId;
      const delta = Math.trunc(safeNumber(el.dataset.delta, 0));
      const prod = state.products.find((p) => p.id === pid);
      if (!prod || !delta) return;
      const nextStock = Math.max(0, Math.floor(safeNumber(prod.stock, 0)) + delta);
      try {
        const { error } = await adminClient.from('products').update({ stock: nextStock }).eq('id', pid);
        if (error) throw error;
        await Promise.all([loadAdminProducts(), loadServerMetrics()]);
        renderProductsTable();
        renderAudiencePanel();
        showToast(`${prod.title}: stock set to ${nextStock}`);
      } catch (err) {
        showToast(mapSupabaseError(err, 'Stock update failed.'), 'error');
      }
      return;
    }
    if (action === 'duplicate-product') {
      const prod = state.products.find((p) => p.id === el.dataset.productId);
      if (!prod) return;
      openProductModal({
        ...prod,
        id: '',
        title: `${prod.title} (Copy)`,
        slug: `${prod.slug}-copy-${Date.now().toString().slice(-4)}`,
        sku: '',
      });
      document.getElementById('prod-edit-id').value = '';
      document.getElementById('product-modal-title').textContent = `Clone: ${prod.title}`;
      return;
    }
    if (action === 'print-packing-slip') {
      const order = state.orders.find((o) => o.id === el.dataset.orderId);
      if (order) printPackingSlip(order);
      return;
    }
    if (action === 'delete-subscriber') {
      const subId = el.dataset.subId;
      try {
        const { error } = await adminClient.from('subscribers').delete().eq('id', subId);
        if (error) throw error;
        await Promise.all([loadAudienceData(), loadServerMetrics()]);
        showToast('Subscriber removed');
      } catch (err) {
        showToast(mapSupabaseError(err, 'Failed to remove subscriber.'), 'error');
      }
      return;
    }
    if (action === 'clear-restock') {
      const pid = el.dataset.productId;
      try {
        const { error } = await adminClient.from('restock_requests').delete().eq('product_id', pid);
        if (error) throw error;
        await Promise.all([loadAudienceData(), loadServerMetrics()]);
        showToast('Restock alert queue cleared');
      } catch (err) {
        showToast(mapSupabaseError(err, 'Failed to clear restock queue.'), 'error');
      }
    }
  });

  document.addEventListener('submit', async (e) => {
    const form = e.target;
    if (form?.dataset?.adminV2 !== 'order-fulfillment-form') return;
    e.preventDefault();
    const orderId = form.dataset.orderId;
    const carrier = form.querySelector('[name="tracking_carrier"]')?.value?.trim() || null;
    const tracking = form.querySelector('[name="tracking_number"]')?.value?.trim() || null;
    const notes = form.querySelector('[name="admin_notes"]')?.value?.trim() || null;
    const btn = form.querySelector('button[type="submit"]');
    setButtonBusy(btn, true, 'Saving…');

    try {
      const { data, error } = await adminClient
        .from('orders')
        .update({ tracking_carrier: carrier, tracking_number: tracking, admin_notes: notes })
        .eq('id', orderId)
        .select('*')
        .single();
      if (error) throw error;
      const idx = state.orders.findIndex((o) => o.id === orderId);
      if (idx !== -1 && data) state.orders[idx] = data;
      renderOrdersTable();
      showToast('Tracking & internal notes saved');
    } catch (err) {
      showToast(mapSupabaseError(err, 'Run supabase/migration_v2.sql to save tracking & notes.'), 'error');
    } finally {
      setButtonBusy(btn, false);
    }
  });

  return {
    loadServerMetrics,
    applyServerMetricsToUI,
    syncOrderStatusPillCounts,
    loadPaginatedOrders,
    loadAudienceData,
    decorateProductsTable,
    decorateOrdersTable,
    requestOrderStatusChange,
    updateAnnouncementPreview,
    onTabSwitch(tabKey) {
      if (tabKey === 'audience') loadAudienceData();
      if (tabKey === 'config') updateAnnouncementPreview();
    },
    async onOrderFilterChanged() {
      await loadPaginatedOrders(1);
      renderOrderStatusPills();
      renderOrdersTable();
      renderTabCounts();
      applyServerMetricsToUI();
    },
  };
}