import type { NeonClient } from '@/lib/neon/server';

/**
 * Quotas are enforced by PostgreSQL, never by browser-supplied arguments.
 * Authenticated users invoke the exposed Neon Data API RPC under RLS.
 */
export async function enforceUserRateLimit(
  client: NeonClient,
  bucket: 'story_generation' | 'illustration_generation' | 'activity_generation' | 'activity_attempt',
): Promise<boolean> {
  const { data, error } = await client.rpc('check_rate_limit', { p_bucket: bucket });

  if (error) {
    console.error('rate_limit_check_failed', { bucket, code: error.code });
    return false;
  }
  return data === true;
}
