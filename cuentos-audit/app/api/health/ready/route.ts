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
    'HF_MODERATION_ENDPOINT_URL',
    'STORY_ART_BUCKET',
  ];
  const missing = required.filter((key) => !process.env[key]);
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
