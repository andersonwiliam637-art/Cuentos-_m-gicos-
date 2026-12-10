import { createClient as createNeonClient } from '@neon/neon-js/supabase';
import { cookies } from 'next/headers';

export type NeonSupabaseClient = ReturnType<typeof createNeonClient>;

function requiredEnv(name: string, value: string | undefined): string {
  if (!value) throw new Error(`MISSING_ENV:${name}`);
  return value;
}

/**
 * Server-side Supabase-compatible adapter backed by Neon Auth + Neon Data API.
 * The Neon Auth cookie is forwarded explicitly so API routes can validate the
 * current browser session without exposing database credentials.
 */
export async function createClient(): Promise<NeonSupabaseClient> {
  const cookieStore = await cookies();
  const cookieHeader = cookieStore
    .getAll()
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ');

  const client = createNeonClient({
    auth: {
      url: requiredEnv('NEON_AUTH_BASE_URL', process.env.NEON_AUTH_BASE_URL),
      fetchOptions: {
        headers: cookieHeader ? { Cookie: cookieHeader } : {},
      },
    },
    dataApi: {
      url: requiredEnv('NEON_DATA_API_URL', process.env.NEON_DATA_API_URL),
    },
  });

  const originalGetUser = client.auth.getUser.bind(client.auth);
  Object.defineProperty(client.auth, 'getUser', {
    configurable: true,
    value: async (...args: Parameters<typeof client.auth.getUser>) => {
      const result = await originalGetUser(...args);
      if (!result.error && result.data.user) {
        const { error } = await client.rpc('ensure_current_user_profile');
        if (error) {
          console.error('neon_profile_provision_failed', { code: error.code });
        }
      }
      return result;
    },
  });

  return client;
}
