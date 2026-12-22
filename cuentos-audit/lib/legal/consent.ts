import 'server-only';
import { createHash } from 'node:crypto';
import { getAdminSql } from '@/lib/db/admin';
import { PRIVACY_VERSION, TERMS_VERSION, privacySections, termsSections } from '@/lib/legal/policies';

const termsHash = createHash('sha256').update(JSON.stringify({ version: TERMS_VERSION, sections: termsSections })).digest('hex');
const privacyHash = createHash('sha256').update(JSON.stringify({ version: PRIVACY_VERSION, sections: privacySections })).digest('hex');

export type ConsentScope = 'account_registration' | 'child_profile';

export async function recordGuardianConsent(input: {
  userId: string;
  scope: ConsentScope;
  source: 'registration' | 'dashboard';
  userAgent: string | null;
  acceptedAt?: Date;
}) {
  const sql = getAdminSql();
  await sql.unsafe(
    'insert into public.guardian_consent_events (user_id, consent_scope, terms_version, privacy_version, terms_sha256, privacy_sha256, adult_over_18, parent_or_legal_guardian, third_party_processing_acknowledged, source, user_agent, accepted_at) values ($1::uuid,$2,$3,$4,$5,$6,true,true,true,$7,$8,$9::timestamptz)',
    [input.userId, input.scope, TERMS_VERSION, PRIVACY_VERSION, termsHash, privacyHash, input.source, input.userAgent?.slice(0, 300) ?? null, input.acceptedAt ?? new Date()],
  );
}

export async function hasCurrentGuardianConsent(userId: string) {
  const sql = getAdminSql();
  const rows = await sql.unsafe(
    "select id from public.guardian_consent_events where user_id = $1::uuid and consent_scope = 'child_profile' and terms_version = $2 and privacy_version = $3 and adult_over_18 = true and parent_or_legal_guardian = true and third_party_processing_acknowledged = true order by accepted_at desc limit 1",
    [userId, TERMS_VERSION, PRIVACY_VERSION],
  );
  return Array.isArray(rows) && rows.length > 0;
}
