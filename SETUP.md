# KOVA Storefront — Production Setup, Security & Deployment Guide

This guide walks through deploying KOVA's zero-build storefront (`index.html`), protected Admin Studio (`admin.html`), and Supabase backend (`supabase/*.sql`) on **GitHub Pages + Supabase**.

---

## Architecture & Security Model

- **Zero Build Step:** Native browser ES modules (`type="module"`) + Tailwind CSS CDN + pinned Supabase ESM CDN (`https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm`).
- **No Secrets in Client Code:** Only `SUPABASE_URL` and your public key (`sb_publishable_...` or legacy `anon` JWT) live in `js/config.js`.
  > **WARNING — NEVER COMMIT SECRETS:** Never place your Supabase `sb_secret_...` key, `service_role` key, database password, Stripe secret key (`sk_live_...`), or Razorpay key secret anywhere in this repository or client JS. All privileged writes and secrets belong strictly inside Postgres (`SECURITY DEFINER` RPCs) or Supabase Edge Function environment secrets.
- **Server-Validated Pricing & Stock:** Checkout calls `public.submit_order(...)`, which locks product rows (`FOR UPDATE`), computes line/promo/shipping/FX totals from Postgres tables, deducts stock atomically, and writes an immutable snapshot into `public.orders`.
- **Admin Authorization:** `admin.html` is intentionally public on GitHub Pages. Data access is enforced server-side by Supabase Auth JWTs, `public.is_admin()`, Postgres Row-Level Security (RLS), Storage bucket policies, and immutability triggers.

---

## Step 1: Create Your Supabase Project

1. Sign in at [supabase.com](https://supabase.com) and create a new project.
2. Wait for the Postgres database and Auth service to finish provisioning.

---

## Step 2: Run the SQL Migrations (In Exact Order)

Open **Supabase Dashboard → SQL Editor → New Query** and execute these four files from `supabase/` in order:

1. **`supabase/schema.sql`** — Creates tables (`products`, `promo_codes`, `orders`, `subscribers`, `admin_users`, `site_config`), `public.is_admin()`, strict RLS policies, triggers (`enforce_order_immutability_and_stock_restore`), `public.lookup_order(...)`, the `product-images` Storage bucket + policies, and adds `products`, `site_config`, and `orders` to `supabase_realtime`.
2. **`supabase/seed.sql`** — Upserts the 13 initial KOVA products (`kv-el-01` .. `kv-bd-01`, including the `Work & Travel Kit` bundle) and promo codes (`KOVA15`, `SAVE20`). Safe to re-run without resetting live stock or promo usage counts.
3. **`supabase/submit_order.sql`** — Creates the atomic `public.submit_order(...)` checkout RPC.
4. **`supabase/validate_promo_code.sql`** — Creates the lock-free `public.validate_promo_code(...)` RPC.

---

## Step 3: Configure `js/config.js`

1. In Supabase Dashboard, go to **Project Settings → API Keys** (or **Data API**).
2. Copy your **Project URL** (`https://<project-ref>.supabase.co`, with no trailing slash) and your public client key (**Publishable key** `sb_publishable_...` on newer Supabase projects, or legacy **anon public** JWT key `eyJ...`). Both work identically with `@supabase/supabase-js@2.120.0` and `tests/verify.mjs`.
3. Open `js/config.js` and paste them into `SUPABASE_URL` and `SUPABASE_ANON_KEY`:

```js
export const SUPABASE_URL =
  typeof runtimeEnv?.SUPABASE_URL === 'string' && runtimeEnv.SUPABASE_URL.trim()
    ? runtimeEnv.SUPABASE_URL.trim()
    : 'https://YOUR-PROJECT-REF.supabase.co';
export const SUPABASE_ANON_KEY =
  typeof runtimeEnv?.SUPABASE_ANON_KEY === 'string' && runtimeEnv.SUPABASE_ANON_KEY.trim()
    ? runtimeEnv.SUPABASE_ANON_KEY.trim()
    : 'sb_publishable_OR_LEGACY_ANON_KEY';
```

> **BOLD REMINDER:** **NEVER paste your `sb_secret_...` or `service_role` key into `js/config.js` or commit it to Git.** Only the public `sb_publishable_...` / `anon` key belongs in client code.

If either value is left blank, the storefront automatically stays in **Demo Mode** and displays `"Demo Mode — Connect Supabase in js/config.js"`.

---

## Step 4: Create Your First Admin Account Safely

1. In Supabase Dashboard, go to **Authentication → Users → Add User → Create new user**.
2. Enter your admin email and strong password (check **Auto Confirm User**).
3. *(Recommended)* Go to **Authentication → Sign In / Providers → Email** (or **Auth Settings**) and disable **Allow new users to sign up** if you do not want public user self-registration on this project. Even if self-signup remains enabled, non-admins are blocked by `public.admin_users`, RLS, and `admin.js`.
4. Grant admin privileges in **SQL Editor**:

```sql
INSERT INTO public.admin_users (user_id)
SELECT id
FROM auth.users
WHERE email = 'your-email@example.com';
```

5. Verify in **Authentication → URL Configuration**:
   - Set **Site URL** to your live storefront URL (e.g., `https://mailashsoni-ops.github.io/my-website/`).
   - Add **Redirect URLs** for password recovery:
     - `https://mailashsoni-ops.github.io/my-website/admin.html`
     - `http://localhost:8000/admin.html` (if testing locally)

---

## Step 5: Verify Storage, Realtime & GitHub Pages Deployment

1. **Storage Bucket:**
   - Open **Storage → Buckets** and confirm `product-images` exists, is marked **Public**, has a **5 MB** file size limit, and allows `image/jpeg`, `image/png`, `image/webp`.
   - Upload an image from `admin.html → Products → + Add Product` and confirm it compresses to `.webp` and loads on `index.html`.
2. **Realtime:**
   - Open **Database → Replication / Publications** (or run `SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime';`) and verify `products`, `site_config`, and `orders` are present.
   - Open `index.html` and `admin.html` side by side; edit a product price/stock or `site_config.announcement` in Admin and confirm `index.html` updates within ~1 second without reloading (and new storefront orders appear live in Admin).
3. **GitHub Pages Deployment:**
   - Commit and push all files (zero `npm install`, zero build step).
   - In GitHub repository **Settings → Pages**, set **Source** to **Deploy from a branch** (`main`, `/ (root)`).
   - Visit `https://<username>.github.io/<repo>/` for the storefront and `https://<username>.github.io/<repo>/admin.html` for the Admin Studio.

---

## Step 6: Run Security & Integrity Verification (`tests/verify.mjs`)

Run the zero-dependency Node 18+ verification script against your live Supabase project (supports both `sb_publishable_...` and legacy `anon` JWT keys; requires Node 18+ for native `fetch`):

```bash
SUPABASE_URL="https://YOUR-PROJECT-REF.supabase.co" \
SUPABASE_ANON_KEY="YOUR_PUBLISHABLE_OR_ANON_KEY" \
ADMIN_EMAIL="your-admin@example.com" \
ADMIN_PASSWORD="your-admin-password" \
node tests/verify.mjs
```

Confirm every check prints `PASS` and the process exits with code `0`.

---

## Step 7: Connecting Stripe / Razorpay / PayPal Webhooks (Future Edge Function)

KOVA's checkout (`js/app.js` → `handlePaymentGatewayHandoff()`) intentionally collects **zero card numbers or CVV inputs** and marks newly created orders as `status = 'pending'`.

To enable live online payments later:

1. **Create a Checkout Session Edge Function** (e.g., `supabase/functions/create-payment-session/index.ts`):
   - Receive `{ order_number }` from `handlePaymentGatewayHandoff(order)` in `js/app.js`.
   - Look up `orders` on the server using `SUPABASE_SERVICE_ROLE_KEY` (stored as a Supabase Edge Function secret) and read the authoritative `total_usd` / `display_total` and `display_currency` from Postgres — **never trust amounts sent by the browser**.
   - Create a Stripe Checkout Session, PayPal Order, or Razorpay Order using gateway secret keys stored in Supabase Secrets (`supabase secrets set STRIPE_SECRET_KEY=...`).
   - Return only the hosted redirect URL (Stripe/PayPal) or public `order_id` + public `key_id` (Razorpay) to the client.
2. **Create a Payment Webhook Edge Function** (e.g., `supabase/functions/payment-webhook/index.ts`):
   - Verify the Stripe (`Stripe-Signature`) or Razorpay (`X-Razorpay-Signature`) HMAC signature using your webhook signing secret in Supabase Secrets.
   - On `checkout.session.completed` / `payment.captured`, update `public.orders`:
     ```sql
     UPDATE public.orders
     SET status = 'paid', payment_ref = <gateway_payment_id>
     WHERE order_number = <order_number> AND status = 'pending';
     ```
   - On expired/failed checkout sessions, update `status = 'cancelled'` so `enforce_order_immutability_and_stock_restore()` automatically restores reserved stock.

---

## Troubleshooting

- **RLS `403` / `42501` ("Access denied: not an admin account") on `admin.html`:**
  - Confirm the user's UUID exists in `public.admin_users`. Run:
    `INSERT INTO public.admin_users (user_id) SELECT id FROM auth.users WHERE email = 'your-email@example.com' ON CONFLICT DO NOTHING;`
- **RLS `401`/`403` on newsletter signup (`subscribers`):**
  - Ensure client calls `supabase.from('subscribers').insert({ email })` **without** `.select()`, because `anon` only has `INSERT` permission on `subscribers` (never `SELECT`).
- **Password Reset email link opens `index.html` or fails with redirect error:**
  - Add your exact `https://<domain>/.../admin.html` URL to **Supabase → Authentication → URL Configuration → Redirect URLs**.
- **Realtime updates not showing on storefront:**
  - Verify `supabase_realtime` publication includes `public.products`, `public.site_config`, and `public.orders`, and confirm `js/config.js` contains valid `SUPABASE_URL` and `SUPABASE_ANON_KEY` (no Demo Mode banner).
- **Order update throws `Order financial totals, items, and customer snapshots are immutable` or terminal status error:**
  - Expected security behavior from `trg_orders_immutability`. Only `status`, `payment_ref`, and `updated_at` may be modified on `public.orders`, and `cancelled` / `refunded` are terminal states.
