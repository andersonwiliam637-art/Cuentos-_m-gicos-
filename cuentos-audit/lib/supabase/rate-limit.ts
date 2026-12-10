import type { NeonSupabaseClient } from '@/lib/supabase/server';

/**
 * Quotas are defined by the database, never by browser-supplied arguments.
 * Authenticated users can invoke the exposed Neon Data API RPC under RLS.
 */
export async function enforceUserRateLimit(
  supabase: NeonSupabaseClient,
  bucket: 'story_generation' | 'illustration_generation' | 'activity_generation' | 'activity_attempt',
): Promise<boolean> {
  const { data, error } = await supabase.rpc('check_rate_limit', { p_bucket: bucket });

  if (error) {
    console.error('rate_limit_check_failed', { bucket, code: error.code });
    return false;
  }
  return data === true;
}
