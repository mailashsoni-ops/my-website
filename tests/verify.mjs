#!/usr/bin/env node
/**
 * KOVA End-to-End Security & RPC Verification Suite (Zero Dependencies)
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_ANON_KEY=... ADMIN_EMAIL=... ADMIN_PASSWORD=... node tests/verify.mjs
 *
 * Uses native Node 18+ fetch only (ZERO npm packages).
 */

const REQUIRED_ENV = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'ADMIN_EMAIL', 'ADMIN_PASSWORD'];
const missing = REQUIRED_ENV.filter((k) => !process.env[k] || !process.env[k].trim());
if (missing.length > 0) {
  console.error(`Missing required environment variable(s): ${missing.join(', ')}`);
  console.error(
    'Usage: SUPABASE_URL=... SUPABASE_ANON_KEY=... ADMIN_EMAIL=... ADMIN_PASSWORD=... node tests/verify.mjs'
  );
  process.exit(1);
}

const SUPABASE_URL = process.env.SUPABASE_URL.trim().replace(/\/+$/, '');
const ANON_KEY = process.env.SUPABASE_ANON_KEY.trim();
const ADMIN_EMAIL = process.env.ADMIN_EMAIL.trim();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

const results = [];
let adminToken = '';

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

async function request(path, { method = 'GET', token = ANON_KEY, body = undefined, headers = {} } = {}) {
  const isPublishableKey = typeof token === 'string' && token.startsWith('sb_publishable_');
  const reqHeaders = {
    apikey: ANON_KEY,
    'Content-Type': 'application/json',
    ...headers,
  };
  if (!isPublishableKey && token) {
    reqHeaders.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
  }
  return { status: res.status, ok: res.ok, data: json };
}

async function rpc(fnName, params = {}, token = ANON_KEY) {
  return request(`/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    token,
    body: params,
  });
}

async function signInAdmin() {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });

  const data = await res.json().catch(() => ({}));
  assert(
    res.ok && data?.access_token,
    `Admin sign-in failed (${res.status}): ${data?.error_description || data?.msg || 'check ADMIN_EMAIL/ADMIN_PASSWORD'}`
  );
  adminToken = data.access_token;

  const isAdminRes = await rpc('is_admin', {}, adminToken);
  assert(
    isAdminRes.ok && isAdminRes.data === true,
    `Signed-in user is NOT in public.admin_users (is_admin=${JSON.stringify(isAdminRes.data)}). Run the INSERT INTO public.admin_users SQL from SETUP.md.`
  );
}

// ---------------------------------------------------------------------------
// 1. Anon CANNOT SELECT from orders, promo_codes, subscribers, or admin_users
// ---------------------------------------------------------------------------
await runTest('1. Anon cannot SELECT orders, promo_codes, subscribers, or admin_users', async () => {
  const restrictedTables = ['orders', 'promo_codes', 'subscribers', 'admin_users'];
  for (const table of restrictedTables) {
    const res = await request(`/rest/v1/${table}?select=*&limit=5`);
    assert(
      !res.ok && (res.status === 401 || res.status === 403),
      `Expected 401/403 selecting ${table} as anon, got ${res.status} (${JSON.stringify(res.data)})`
    );
  }

  // Positive control: anon CAN read active products and site_config
  const prodRes = await request('/rest/v1/products?select=id&limit=1');
  assert(prodRes.ok, `Expected anon SELECT on products to succeed, got ${prodRes.status}`);
  const cfgRes = await request('/rest/v1/site_config?select=id&id=eq.1');
  assert(cfgRes.ok && Array.isArray(cfgRes.data) && cfgRes.data.length === 1, 'Expected anon SELECT on site_config id=1 to succeed');
});

// ---------------------------------------------------------------------------
// 2. Anon CANNOT INSERT into admin_users, products, or orders directly
// ---------------------------------------------------------------------------
await runTest('2. Anon cannot INSERT directly into admin_users, products, or orders', async () => {
  const ts = Date.now();
  const attempts = [
    {
      table: 'admin_users',
      body: { user_id: '00000000-0000-0000-0000-000000000000' },
    },
    {
      table: 'products',
      body: {
        id: `kv-anon-${ts}`,
        slug: `anon-hack-${ts}`,
        title: 'Unauthorized Product',
        category: 'Electronics',
        price_usd: 1.0,
        stock: 1,
      },
    },
    {
      table: 'orders',
      body: {
        order_number: 'KOVA-20261214-9999',
        customer_name: 'Anon Attacker',
        customer_email: 'attacker@example.com',
        shipping_address: { address: '123 St', city: 'NYC', postal: '10001', country: 'US' },
        items_json: [{ product_id: 'kv-el-01', title: 'Test', qty: 1, unit_price_usd: 0.01, line_total_usd: 0.01 }],
        payment_method: 'stripe',
        subtotal_usd: 0.01,
        total_usd: 0.01,
        display_currency: 'USD',
        exchange_rate_snapshot: 1,
        display_total: 0.01,
      },
    },
  ];

  for (const attempt of attempts) {
    const res = await request(`/rest/v1/${attempt.table}`, {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: attempt.body,
    });
    assert(
      !res.ok && (res.status === 401 || res.status === 403),
      `Expected 401/403 inserting into ${attempt.table} as anon, got ${res.status} (${JSON.stringify(res.data)})`
    );
  }
});

// Authenticate admin for remaining setup/teardown and admin-only assertions
try {
  await signInAdmin();
} catch (err) {
  console.error(`FAIL  Admin setup authentication\n      -> ${err.message}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 3. validate_promo_code rejects inactive/expired codes and accepts valid ones
// ---------------------------------------------------------------------------
await runTest('3. validate_promo_code rejects inactive/expired codes and accepts valid ones', async () => {
  const ts = Date.now();
  const inactiveCode = `V_INACT_${ts}`;
  const expiredCode = `V_EXP_${ts}`;
  const validCode = `V_OK_${ts}`;

  try {
    // Seed temporary test promo codes as Admin
    const createPromos = await request('/rest/v1/promo_codes', {
      method: 'POST',
      token: adminToken,
      headers: { Prefer: 'return=minimal' },
      body: [
        {
          code: inactiveCode,
          discount_percent: 25,
          min_order_usd: 0,
          active: false,
          expires_at: '2099-01-01T00:00:00Z',
        },
        {
          code: expiredCode,
          discount_percent: 25,
          min_order_usd: 0,
          active: true,
          expires_at: '2020-01-01T00:00:00Z',
        },
        {
          code: validCode,
          discount_percent: 15,
          min_order_usd: 50,
          active: true,
          expires_at: '2099-01-01T00:00:00Z',
        },
      ],
    });
    assert(createPromos.ok, `Admin failed to seed test promos: ${createPromos.status} ${JSON.stringify(createPromos.data)}`);

    const resInactive = await rpc('validate_promo_code', { p_code: inactiveCode, p_subtotal_usd: 100 });
    assert(resInactive.ok && resInactive.data?.valid === false && resInactive.data?.reason === 'PROMO_INVALID', `Expected PROMO_INVALID, got ${JSON.stringify(resInactive.data)}`);

    const resExpired = await rpc('validate_promo_code', { p_code: expiredCode, p_subtotal_usd: 100 });
    assert(resExpired.ok && resExpired.data?.valid === false && resExpired.data?.reason === 'PROMO_EXPIRED', `Expected PROMO_EXPIRED, got ${JSON.stringify(resExpired.data)}`);

    const resTooLow = await rpc('validate_promo_code', { p_code: validCode, p_subtotal_usd: 20 });
    assert(resTooLow.ok && resTooLow.data?.valid === false && resTooLow.data?.reason === 'PROMO_MIN_ORDER', `Expected PROMO_MIN_ORDER, got ${JSON.stringify(resTooLow.data)}`);

    const resValid = await rpc('validate_promo_code', { p_code: validCode.toLowerCase(), p_subtotal_usd: 100 });
    assert(
      resValid.ok &&
        resValid.data?.valid === true &&
        resValid.data?.code === validCode &&
        Number(resValid.data?.discount_percent) === 15 &&
        Number(resValid.data?.discount_usd) === 15,
      `Expected valid promo response, got ${JSON.stringify(resValid.data)}`
    );
  } finally {
    await request(`/rest/v1/promo_codes?code=in.(${inactiveCode},${expiredCode},${validCode})`, {
      method: 'DELETE',
      token: adminToken,
      headers: { Prefer: 'return=minimal' },
    });
  }
});

// ---------------------------------------------------------------------------
// 4 & 5. submit_order atomic stock/pricing + Admin immutability & stock restore
// ---------------------------------------------------------------------------
await runTest('4 & 5. submit_order rejects qty>stock, computes totals, decrements stock; Admin reads/updates status & cannot mutate total/items', async () => {
  const ts = Date.now();
  const testProductId = `kv-verify-${ts}`;
  const testPromoCode = `V_ORD_${ts}`;
  const testEmail = `verify-order-${ts}@example.com`;
  let createdOrderNumber = null;

  try {
    // Fetch live site_config so assertions match current shipping/FX settings
    const cfgRes = await request('/rest/v1/site_config?select=*&id=eq.1');
    assert(cfgRes.ok && cfgRes.data?.[0], 'Could not read site_config');
    const cfg = cfgRes.data[0];
    const freeThreshold = Number(cfg.free_shipping_threshold_usd);
    const flatShipping = Number(cfg.flat_shipping_usd);

    // Seed isolated test product (price 50, sale 40, stock 3) and test promo (15% off)
    const prodInsert = await request('/rest/v1/products', {
      method: 'POST',
      token: adminToken,
      headers: { Prefer: 'return=minimal' },
      body: {
        id: testProductId,
        slug: `verify-product-${ts}`,
        sku: `KV-VER-${ts}`,
        title: `Verify Product ${ts}`,
        category: 'Electronics',
        price_usd: 50.0,
        sale_price_usd: 40.0,
        on_sale: true,
        stock: 3,
        active: true,
      },
    });
    assert(prodInsert.ok, `Admin failed to seed test product: ${prodInsert.status} ${JSON.stringify(prodInsert.data)}`);

    const promoInsert = await request('/rest/v1/promo_codes', {
      method: 'POST',
      token: adminToken,
      headers: { Prefer: 'return=minimal' },
      body: {
        code: testPromoCode,
        discount_percent: 15,
        min_order_usd: 0,
        active: true,
      },
    });
    assert(promoInsert.ok, `Admin failed to seed test order promo: ${promoInsert.status}`);

    // 4a: Reject qty > stock
    const basePayload = {
      p_items: [{ product_id: testProductId, qty: 5, variant: 'Black / Standard' }],
      p_customer_name: 'Verification Runner',
      p_customer_email: testEmail,
      p_customer_phone: null,
      p_shipping_address: {
        address: '100 Test Ave',
        city: 'Mumbai',
        postal: '400001',
        country: 'India',
      },
      p_payment_method: 'stripe',
      p_promo_code: testPromoCode,
      p_display_currency: 'USD',
    };

    const overStockRes = await rpc('submit_order', basePayload);
    assert(
      !overStockRes.ok && String(overStockRes.data?.hint || overStockRes.data?.message || '').includes('OUT_OF_STOCK'),
      `Expected OUT_OF_STOCK rejection for qty>stock, got ${overStockRes.status} ${JSON.stringify(overStockRes.data)}`
    );

    // 4b: Valid order (qty 2 * $40 = $80; 15% promo = $12; net = $68)
    const validRes = await rpc('submit_order', {
      ...basePayload,
      p_items: [{ product_id: testProductId, qty: 2, variant: 'Black / Standard' }],
    });
    assert(validRes.ok && validRes.data?.order_number, `submit_order failed: ${validRes.status} ${JSON.stringify(validRes.data)}`);

    createdOrderNumber = validRes.data.order_number;
    const expectedSubtotal = 80;
    const expectedDiscount = 12;
    const afterDiscount = 68;
    const expectedShipping = afterDiscount >= freeThreshold ? 0 : flatShipping;
    const expectedTotal = Math.round((afterDiscount + expectedShipping) * 100) / 100;

    assert(validRes.data.status === 'pending', `Expected status pending, got ${validRes.data.status}`);
    assert(Number(validRes.data.subtotal_usd) === expectedSubtotal, `Expected subtotal ${expectedSubtotal}, got ${validRes.data.subtotal_usd}`);
    assert(Number(validRes.data.discount_usd) === expectedDiscount, `Expected discount ${expectedDiscount}, got ${validRes.data.discount_usd}`);
    assert(Number(validRes.data.shipping_usd) === expectedShipping, `Expected shipping ${expectedShipping}, got ${validRes.data.shipping_usd}`);
    assert(Number(validRes.data.total_usd) === expectedTotal, `Expected total ${expectedTotal}, got ${validRes.data.total_usd}`);

    // 4c: Verify stock decremented from 3 -> 1
    const afterOrderProd = await request(`/rest/v1/products?select=stock&id=eq.${testProductId}`, { token: adminToken });
    assert(afterOrderProd.ok && afterOrderProd.data?.[0]?.stock === 1, `Expected stock=1 after order, got ${JSON.stringify(afterOrderProd.data)}`);

    // 4d: Verify lookup_order works only with matching email
    const lookupOk = await rpc('lookup_order', { p_order_number: createdOrderNumber, p_email: testEmail });
    assert(lookupOk.ok && lookupOk.data?.order_number === createdOrderNumber, 'Expected lookup_order to return matching order');
    const lookupWrong = await rpc('lookup_order', { p_order_number: createdOrderNumber, p_email: 'wrong@example.com' });
    assert(lookupWrong.ok && lookupWrong.data === null, 'Expected lookup_order to return null on email mismatch');

    // 5a: Admin CAN read order
    const adminReadOrder = await request(`/rest/v1/orders?order_number=eq.${createdOrderNumber}&select=*`, {
      token: adminToken,
    });
    assert(adminReadOrder.ok && adminReadOrder.data?.length === 1, `Admin could not read order: ${adminReadOrder.status}`);

    // 5b: Admin CANNOT mutate orders.total_usd or orders.items_json (trigger rejects with 42501)
    const mutateTotal = await request(`/rest/v1/orders?order_number=eq.${createdOrderNumber}`, {
      method: 'PATCH',
      token: adminToken,
      body: { total_usd: 0.01 },
    });
    assert(!mutateTotal.ok, `Expected trigger to reject total_usd mutation, got ${mutateTotal.status}`);

    const mutateItems = await request(`/rest/v1/orders?order_number=eq.${createdOrderNumber}`, {
      method: 'PATCH',
      token: adminToken,
      body: {
        items_json: [{ product_id: testProductId, title: 'Tampered', qty: 1, unit_price_usd: 1, line_total_usd: 1 }],
      },
    });
    assert(!mutateItems.ok, `Expected trigger to reject items_json mutation, got ${mutateItems.status}`);

    // 5c: Admin CAN update status to cancelled, which restores stock back to 3
    const cancelRes = await request(`/rest/v1/orders?order_number=eq.${createdOrderNumber}`, {
      method: 'PATCH',
      token: adminToken,
      headers: { Prefer: 'return=representation' },
      body: { status: 'cancelled' },
    });
    assert(
      cancelRes.ok && cancelRes.data?.[0]?.status === 'cancelled' && cancelRes.data?.[0]?.stock_restored === true,
      `Expected cancelled + stock_restored=true, got ${cancelRes.status} ${JSON.stringify(cancelRes.data)}`
    );

    const restoredProd = await request(`/rest/v1/products?select=stock&id=eq.${testProductId}`, { token: adminToken });
    assert(restoredProd.ok && restoredProd.data?.[0]?.stock === 3, `Expected stock restored to 3, got ${JSON.stringify(restoredProd.data)}`);

    // 5d: Terminal status guard rejects cancelled -> paid without reopening stock-restored order
    const reopenRes = await request(`/rest/v1/orders?order_number=eq.${createdOrderNumber}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'paid' },
    });
    assert(!reopenRes.ok, `Expected terminal status trigger to reject cancelled -> paid, got ${reopenRes.status}`);
  } finally {
    // Archive synthetic test product (hard DELETE is service_role-only in schema.sql) & delete test promo
    await request(`/rest/v1/products?id=eq.${testProductId}`, {
      method: 'PATCH',
      token: adminToken,
      headers: { Prefer: 'return=minimal' },
      body: { active: false, stock: 0 },
    });
    await request(`/rest/v1/promo_codes?code=eq.${testPromoCode}`, {
      method: 'DELETE',
      token: adminToken,
      headers: { Prefer: 'return=minimal' },
    });
  }
});

// ---------------------------------------------------------------------------
// 6. Duplicate subscriber insert returns Postgres 23505
// ---------------------------------------------------------------------------
await runTest('6. Duplicate subscriber insert returns SQLSTATE 23505', async () => {
  const ts = Date.now();
  const mixedEmail = `Verify.Sub+${ts}@Example.COM`;
  const lowerEmail = mixedEmail.toLowerCase();

  try {
    const first = await request('/rest/v1/subscribers', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: { email: mixedEmail },
    });
    assert(first.ok, `Expected first subscriber insert to succeed, got ${first.status} ${JSON.stringify(first.data)}`);

    const dup = await request('/rest/v1/subscribers', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: { email: lowerEmail },
    });
    assert(
      !dup.ok && dup.data?.code === '23505',
      `Expected 23505 on duplicate subscriber insert, got ${dup.status} ${JSON.stringify(dup.data)}`
    );
  } finally {
    await request(`/rest/v1/subscribers?email=eq.${encodeURIComponent(lowerEmail)}`, {
      method: 'DELETE',
      token: adminToken,
      headers: { Prefer: 'return=minimal' },
    });
  }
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
