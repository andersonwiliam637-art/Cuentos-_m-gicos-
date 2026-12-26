import { createClient as createNeonClient } from '@neon/neon-js/supabase';

/**
 * Browser-side Neon client. Neon Auth stays same-origin through the app's
 * /api/auth proxy; the SDK adapter is provided by Neon.
 */
export function createClient() {
  if (typeof window === 'undefined') {
    throw new Error('BROWSER_NEON_CLIENT_USED_ON_SERVER');
  }
  const dataApiUrl = process.env.NEXT_PUBLIC_NEON_DATA_API_URL;
  if (!dataApiUrl) throw new Error('MISSING_ENV:NEXT_PUBLIC_NEON_DATA_API_URL');

  return createNeonClient({
    auth: {
      url: new URL('/api/auth', window.location.origin).toString(),
    },
    dataApi: { url: dataApiUrl },
  });
}
