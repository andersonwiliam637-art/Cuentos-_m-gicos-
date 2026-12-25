import { NextResponse } from 'next/server';
import { getAdminSql } from '@/lib/db/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const required = [
    'DATABASE_URL',
    'DATABASE_SERVICE_URL',
    'COGNITO_USER_POOL_ID',
    'COGNITO_CLIENT_ID',
    'HF_TOKEN',
    'HF_TEXT_MODEL',
    'HF_TEXT_PROVIDER',
    'HF_IMAGE_MODEL',
    'HF_IMAGE_PROVIDER',
    'HF_MODERATION_MODEL',
    'STORY_ART_BUCKET',
  ];
  const placeholder = (value: string | undefined) =>
    !value?.trim() || /^(?:REPLACE_|ci-placeholder$|https:\/\/example\.invalid)/i.test(value.trim());

  const missing = required.filter((key) => placeholder(process.env[key]));
  if (process.env.TURNSTILE_ENFORCED === 'true') {
    for (const key of ['TURNSTILE_SECRET_KEY', 'TURNSTILE_SITE_KEY']) {
      if (placeholder(process.env[key])) missing.push(key);
    }
  }
  if (missing.length) {
    return NextResponse.json({ status: 'degraded', missing }, { status: 503 });
  }

  try {
    await getAdminSql().unsafe('select 1 as ready');
    return NextResponse.json({ status: 'ready', service: 'cuentos-magicos' });
  } catch (error) {
    console.error('readiness_database_check_failed', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ status: 'degraded', dependencies: ['database'] }, { status: 503 });
  }
}
