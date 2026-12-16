// Zero-dependency helpers that keep @supabase/supabase-js (~210 KB) out of the
// initial anonymous page bundle while preserving identical behavior for every
// signed-in session, OAuth/OTP callback, and auth action.

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';

export function isSupabaseConfigured() {
  return Boolean(
    supabaseUrl &&
    !supabaseUrl.includes('placeholder') &&
    !supabaseUrl.includes('example.com')
  );
}

/**
 * Returns true if the current browser context has any sign of an existing or
 * incoming Supabase session (persisted sb-* auth token, cached user, or URL
 * auth callback query/hash params). Anonymous first-time visitors return false,
 * skipping the ~55 KiB gzipped @supabase/supabase-js download on initial load.
 */
export function hasPotentialSupabaseSession() {
  if (typeof window === 'undefined') return false;
  try {
    const search = window.location.search || '';
    if (search.includes('token_hash=') || search.includes('code=')) {
      return true;
    }
    const hash = window.location.hash || '';
    if (
      hash.includes('access_token=') ||
      hash.includes('refresh_token=') ||
      hash.includes('type=recovery') ||
      hash.includes('type=signup')
    ) {
      return true;
    }
    if (window.localStorage.getItem('dhanak_auth_user')) {
      return true;
    }
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith('sb-')) {
        return true;
      }
    }
  } catch {
    // If storage access is restricted, fall back to loading Supabase.
    return true;
  }
  return false;
}

let cachedClientPromise = null;

export function getSupabaseClient() {
  if (!cachedClientPromise) {
    cachedClientPromise = import('./supabaseClient').then((mod) => mod.supabase);
  }
  return cachedClientPromise;
}
