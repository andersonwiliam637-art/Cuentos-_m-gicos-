import type { AppDatabaseClient } from '@/lib/backend/server';

/**
 * Quotas are defined by the database, never by browser-supplied arguments.
 * Authenticated users can invoke the exposed PostgreSQL RPC under RLS.
 */
export async function enforceUserRateLimit(
  db: AppDatabaseClient,
  bucket: 'story_generation' | 'illustration_generation' | 'activity_generation' | 'activity_attempt',
): Promise<boolean> {
  const { data, error } = await db.rpc('check_rate_limit', { p_bucket: bucket });

  if (error) {
    console.error('rate_limit_check_failed', { bucket, code: error.code });
    return false;
  }
  return data === true;
}
