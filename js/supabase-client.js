/**
 * KOVA Supabase Client Initialization (Phase B)
 *
 * Zero-build native ES module import via pinned CDN ESM endpoint.
 * Falls back cleanly to Phase A local mock mode when config values are blank or invalid.
 */

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config.js';

function isValidSupabaseUrl(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('REPLACE_ME')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isValidAnonKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return Boolean(trimmed) && !trimmed.startsWith('REPLACE_ME');
}

export const isSupabaseConfigured =
  isValidSupabaseUrl(SUPABASE_URL) && isValidAnonKey(SUPABASE_ANON_KEY);

/**
 * Creates a Supabase client instance when configured.
 * Storefront uses persistSession: false; Admin panel enables session persistence.
 * @param {{ persistSession?: boolean }} [options]
 */
export function createSupabaseClient({ persistSession = false } = {}) {
  if (!isSupabaseConfigured) return null;
  try {
    return createClient(SUPABASE_URL.trim(), SUPABASE_ANON_KEY.trim(), {
      auth: persistSession
        ? {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
            storageKey: 'kova_admin_auth',
          }
        : { persistSession: false },
    });
  } catch (err) {
    console.error('[KOVA] Failed to initialize Supabase client:', err);
    return null;
  }
}

export const supabase = isSupabaseConfigured
  ? createSupabaseClient({ persistSession: false })
  : (console.warn('[KOVA] Supabase not configured — Demo Mode active'), null);
