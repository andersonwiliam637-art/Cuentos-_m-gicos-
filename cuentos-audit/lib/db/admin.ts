import 'server-only';
import { neon } from '@neondatabase/serverless';

type NeonSql = ReturnType<typeof neon>;
let cachedSql: NeonSql | undefined;

export function getAdminSql(): NeonSql {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL_NOT_CONFIGURED');
  cachedSql ??= neon(connectionString);
  return cachedSql;
}

/**
 * Normalize the default Neon SQL result and fullResults result into row arrays.
 * Keep raw privileged SQL access server-only; this helper does not expose it.
 */
export function getRows<T extends Record<string, unknown>>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];

  if (result && typeof result === 'object' && 'rows' in result) {
    const rows = (result as { rows?: unknown }).rows;
    if (Array.isArray(rows)) return rows as T[];
  }

  return [];
}
