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
