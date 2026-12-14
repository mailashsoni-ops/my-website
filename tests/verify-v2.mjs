#!/usr/bin/env node
/**
 * KOVA v2 Security, Storage RLS & Migration Verification Suite (Zero Dependencies)
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_ANON_KEY=... ADMIN_EMAIL=... ADMIN_PASSWORD=... node tests/verify-v2.mjs
 *
 * Supports both sb_publishable_... keys and legacy anon JWT keys (Node 18+ native fetch).
 */

const REQUIRED = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'ADMIN_EMAIL', 'ADMIN_PASSWORD'];
const missing = REQUIRED.filter((k) => !process.env[k] || !process.env[k].trim());
if (missing.length > 0) {
  console.error(`Missing required environment variable(s): ${missing.join(', ')}`);
  console.error(
    'Usage: SUPABASE_URL=... SUPABASE_ANON_KEY=... ADMIN_EMAIL=... ADMIN_PASSWORD=... node tests/verify-v2.mjs'
  );
  process.exit(1);
}

const SUPABASE_URL = process.env.SUPABASE_URL.trim().replace(/\/+$/, '');
const ANON_KEY = process.env.SUPABASE_ANON_KEY.trim();
const ADMIN_EMAIL = process.env.ADMIN_EMAIL.trim();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

let adminToken = '';
const results = [];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function runTest(name, fn) {
  try {
    await fn();
    results.push({ name, status: 'PASS' });
    console.log(`PASS  ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, status: 'FAIL', error: msg });
    console.error(`FAIL  ${name}\n      -> ${msg}`);
  }
}

async function req(urlPath, { method = 'GET', token = ANON_KEY, body, headers = {}, rawBody = false } = {}) {
  const isOpaqueKey = typeof token === 'string' && token.startsWith('sb_');
  const reqHeaders = { apikey: ANON_KEY, ...headers };
  if (!rawBody && !reqHeaders['Content-Type']) {
    reqHeaders['Content-Type'] = 'application/json';
  }
  if (!isOpaqueKey && token) {
    reqHeaders.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${SUPABASE_URL}${urlPath}`, {
    method,
    headers: reqHeaders,
    body: body === undefined ? undefined : rawBody ? body : JSON.stringify(body),
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { status: res.status, ok: res.ok, data };
}

function rpc(fnName, params = {}, token = ANON_KEY) {
  return req(`/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    token,
    body: params,
  });
}

// Sign in as admin and confirm admin_users membership
{
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });

  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d?.access_token) {
    console.error(`FAIL  Admin sign-in (${res.status}): ${d?.error_description || d?.msg || 'check credentials'}`);
    process.exit(1);
  }
  adminToken = d.access_token;

  const isAdminRes = await rpc('is_admin', {}, adminToken);
  if (!isAdminRes.ok || isAdminRes.data !== true) {
    console.error(`FAIL  Admin check failed (is_admin=${JSON.stringify(isAdminRes.data)})`);
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// 1. Storage RLS blocks anonymous uploads to product-images bucket
// ---------------------------------------------------------------------------
await runTest('1. Storage RLS blocks anonymous uploads to product-images bucket', async () => {
  const res = await req(`/storage/v1/object/product-images/products/anon-probe-${Date.now()}.webp`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/webp' },
    body: new Uint8Array([82, 73, 70, 70]),
    rawBody: true,
  });
  assert(
    !res.ok && [400, 401, 403].includes(res.status),
    `Expected 400/401/403 on anon Storage upload, got ${res.status} (${JSON.stringify(res.data)})`
  );
});

// ---------------------------------------------------------------------------
// 2. DB CHECK constraint rejects javascript: image_url on products
// ---------------------------------------------------------------------------
await runTest('2. DB CHECK constraint rejects javascript: image_url on products', async () => {
  const ts = Date.now();
  const res = await req('/rest/v1/products', {
    method: 'POST',
    token: adminToken,
    headers: { Prefer: 'return=minimal' },
    body: {
      id: `kv-xss-${ts}`,
      slug: `xss-probe-${ts}`,
      title: 'XSS Probe',
      category: 'Electronics',
      price_usd: 10.0,
      stock: 1,
      image_url: 'javascript:alert(1)',
    },
  });
  assert(
    !res.ok && res.data?.code === '23514',
    `Expected SQLSTATE 23514 CHECK violation, got ${res.status} (${JSON.stringify(res.data)})`
  );
});

// ---------------------------------------------------------------------------
// 3. Cancel restores stock + promo uses; lookup_order exposes tracking only
// ---------------------------------------------------------------------------
await runTest(
  '3. Cancel restores stock + promo uses; lookup_order exposes tracking and hides admin_notes',
  async () => {
    const ts = Date.now();
    const pid = `kv-v2-${ts}`;
    const code = `V2PR_${ts}`;
    const email = `v2-buyer-${ts}@example.com`;

    try {
      const prodRes = await req('/rest/v1/products', {
        method: 'POST',
        token: adminToken,
        headers: { Prefer: 'return=minimal' },
        body: {
          id: pid,
          slug: `v2-prod-${ts}`,
          sku: `KV-V2-${ts}`,
          title: `V2 Prod ${ts}`,
          category: 'Carry',
          price_usd: 50.0,
          stock: 4,
          active: true,
        },
      });
      assert(prodRes.ok, `Seed product failed: ${prodRes.status} ${JSON.stringify(prodRes.data)}`);

      const promoRes = await req('/rest/v1/promo_codes', {
        method: 'POST',
        token: adminToken,
        headers: { Prefer: 'return=minimal' },
        body: {
          code,
          discount_percent: 10,
          min_order_usd: 0,
          max_uses: 5,
          active: true,
        },
      });
      assert(promoRes.ok, `Seed promo failed: ${promoRes.status} ${JSON.stringify(promoRes.data)}`);

      const ord = await rpc('submit_order', {
        p_items: [{ product_id: pid, qty: 2, variant: 'Black / Standard' }],
        p_customer_name: 'V2 Tester',
        p_customer_email: email,
        p_customer_phone: null,
        p_shipping_address: {
          address: '12 Main St',
          city: 'Mumbai',
          postal: '400001',
          country: 'India',
        },
        p_payment_method: 'stripe',
        p_promo_code: code,
        p_display_currency: 'USD',
      });
      assert(ord.ok && ord.data?.order_number, `submit_order failed: ${ord.status} ${JSON.stringify(ord.data)}`);
      const orderNo = ord.data.order_number;

      const pUsed = await req(`/rest/v1/promo_codes?code=eq.${code}&select=current_uses`, {
        token: adminToken,
      });
      assert(
        pUsed.ok && pUsed.data?.[0]?.current_uses === 1,
        `Expected promo current_uses=1 after order, got ${JSON.stringify(pUsed.data)}`
      );

      const upd = await req(`/rest/v1/orders?order_number=eq.${orderNo}`, {
        method: 'PATCH',
        token: adminToken,
        headers: { Prefer: 'return=minimal' },
        body: {
          tracking_carrier: 'DHL Express',
          tracking_number: 'DHL-998877',
          admin_notes: 'SECRET_INTERNAL_NOTE',
        },
      });
      assert(upd.ok, `Tracking/notes update failed: ${upd.status} ${JSON.stringify(upd.data)}`);

      const lookup = await rpc('lookup_order', { p_order_number: orderNo, p_email: email });
      assert(
        lookup.ok &&
          lookup.data?.tracking_carrier === 'DHL Express' &&
          lookup.data?.tracking_number === 'DHL-998877',
        `Expected tracking_carrier & tracking_number in lookup_order, got ${JSON.stringify(lookup.data)}`
      );
      assert(
        !('admin_notes' in (lookup.data || {})),
        'SECURITY FAILURE: admin_notes was exposed in lookup_order!'
      );

      const cancel = await req(`/rest/v1/orders?order_number=eq.${orderNo}`, {
        method: 'PATCH',
        token: adminToken,
        headers: { Prefer: 'return=representation' },
        body: { status: 'cancelled' },
      });
      assert(
        cancel.ok && cancel.data?.[0]?.status === 'cancelled' && cancel.data?.[0]?.stock_restored === true,
        `Cancel failed: ${cancel.status} ${JSON.stringify(cancel.data)}`
      );

      const stockAfter = await req(`/rest/v1/products?id=eq.${pid}&select=stock`, { token: adminToken });
      assert(
        stockAfter.ok && stockAfter.data?.[0]?.stock === 4,
        `Expected product stock restored to 4, got ${JSON.stringify(stockAfter.data)}`
      );

      const pAfter = await req(`/rest/v1/promo_codes?code=eq.${code}&select=current_uses`, {
        token: adminToken,
      });
      assert(
        pAfter.ok && pAfter.data?.[0]?.current_uses === 0,
        `Expected promo current_uses restored to 0, got ${JSON.stringify(pAfter.data)}`
      );
    } finally {
      await req(`/rest/v1/products?id=eq.${pid}`, {
        method: 'PATCH',
        token: adminToken,
        headers: { Prefer: 'return=minimal' },
        body: { active: false, stock: 0 },
      });
      await req(`/rest/v1/promo_codes?code=eq.${code}`, {
        method: 'DELETE',
        token: adminToken,
        headers: { Prefer: 'return=minimal' },
      });
    }
  }
);

// ---------------------------------------------------------------------------
// 4. restock_requests: anon INSERT allowed, anon SELECT blocked, unique email
// ---------------------------------------------------------------------------
await runTest(
  '4. restock_requests allows anon INSERT, blocks anon SELECT, enforces unique (product_id, email)',
  async () => {
    const prodList = await req('/rest/v1/products?select=id&active=eq.true&limit=1');
    const targetPid = prodList.ok && prodList.data?.[0]?.id ? prodList.data[0].id : 'kv-hm-02';
    const email = `restock-${Date.now()}@example.com`;

    try {
      const ins1 = await req('/rest/v1/restock_requests', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: { product_id: targetPid, email },
      });
      assert(ins1.ok, `Anon restock insert failed: ${ins1.status} ${JSON.stringify(ins1.data)}`);

      const ins2 = await req('/rest/v1/restock_requests', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: { product_id: targetPid, email: email.toUpperCase() },
      });
      assert(
        !ins2.ok && ins2.data?.code === '23505',
        `Expected 23505 duplicate on case-insensitive email, got ${ins2.status} (${JSON.stringify(ins2.data)})`
      );

      const anonSel = await req('/rest/v1/restock_requests?select=*&limit=1');
      assert(
        !anonSel.ok && [401, 403].includes(anonSel.status),
        `Expected 401/403 on anon SELECT restock_requests, got ${anonSel.status}`
      );
    } finally {
      await req(
        `/rest/v1/restock_requests?product_id=eq.${encodeURIComponent(targetPid)}&email=eq.${encodeURIComponent(email)}`,
        {
          method: 'DELETE',
          token: adminToken,
          headers: { Prefer: 'return=minimal' },
        }
      );
    }
  }
);

// ---------------------------------------------------------------------------
// 5. get_admin_dashboard_metrics blocks anon and returns 14-day trend to admin
// ---------------------------------------------------------------------------
await runTest('5. get_admin_dashboard_metrics blocks anon and returns 14-day series to admin', async () => {
  const anonRes = await rpc('get_admin_dashboard_metrics');
  assert(
    !anonRes.ok && [401, 403, 404].includes(anonRes.status),
    `Expected anon blocked on get_admin_dashboard_metrics, got ${anonRes.status}`
  );

  const admRes = await rpc('get_admin_dashboard_metrics', {}, adminToken);
  assert(
    admRes.ok &&
      typeof admRes.data?.total_orders === 'number' &&
      Array.isArray(admRes.data?.daily_revenue_14d) &&
      admRes.data.daily_revenue_14d.length === 14,
    `Expected metrics payload with 14-day revenue array, got ${admRes.status} (${JSON.stringify(admRes.data)})`
  );
});

// ---------------------------------------------------------------------------
// 6. cancel_stale_pending_orders blocks anon and runs cleanly for admin
// ---------------------------------------------------------------------------
await runTest('6. cancel_stale_pending_orders blocks anon and runs cleanly for admin', async () => {
  const anonRes = await rpc('cancel_stale_pending_orders', { p_older_than_minutes: 60 });
  assert(
    !anonRes.ok && [401, 403, 404].includes(anonRes.status),
    `Expected anon blocked on cancel_stale_pending_orders, got ${anonRes.status}`
  );

  const admRes = await rpc('cancel_stale_pending_orders', { p_older_than_minutes: 10080 }, adminToken);
  assert(
    admRes.ok &&
      typeof admRes.data?.cancelled_count === 'number' &&
      Array.isArray(admRes.data?.order_numbers),
    `Unexpected cancel_stale_pending_orders response: ${admRes.status} (${JSON.stringify(admRes.data)})`
  );
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
const passed = results.filter((r) => r.status === 'PASS').length;
const failed = results.filter((r) => r.status === 'FAIL').length;
console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) {
  process.exit(1);
}