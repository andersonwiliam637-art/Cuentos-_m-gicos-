import 'server-only';
import postgres from 'postgres';

type SqlClient = ReturnType<typeof postgres>;
let adminSql: SqlClient | undefined;

export function getAdminSql(): SqlClient {
  const connectionString = process.env.DATABASE_SERVICE_URL;
  if (!connectionString) throw new Error('DATABASE_SERVICE_URL_NOT_CONFIGURED');
  adminSql ??= postgres(connectionString, {
    max: 5,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
  });
  return adminSql;
}

export function getRows<T extends Record<string, unknown>>(result: unknown): T[] {
  return Array.isArray(result) ? result as T[] : [];
}

export async function ensureUserProfile(user: { id: string; email: string | null }) {
  if (!user.email) throw new Error('COGNITO_EMAIL_CLAIM_REQUIRED');
  const sql = getAdminSql();
  await sql.unsafe(
    'select public.ensure_profile_for_cognito($1::uuid,$2)',
    [user.id, user.email],
  );
}

export async function saveEducationalAnswerKey(input: {
  activityId: string;
  answerKey: string;
  explanation: string;
}) {
  const sql = getAdminSql();
  await sql.unsafe(
    'insert into public.educational_answer_keys(activity_id,answer_key,explanation) values ($1::uuid,$2,$3)',
    [input.activityId, input.answerKey, input.explanation],
  );
}

export async function deleteEducationalActivity(activityId: string, userId: string) {
  const sql = getAdminSql();
  await sql.unsafe(
    'delete from public.educational_activities where id=$1::uuid and user_id=$2::uuid',
    [activityId, userId],
  );
}


/**
 * Called once immediately after Cognito authenticates a user. Subsequent requests
 * rely on the verified JWT and RLS instead of performing an upsert on every API call.
 */
export async function bootstrapCurrentProfile(user: { id: string; email: string | null }) {
  await ensureUserProfile(user);
}
