import { NextResponse } from 'next/server';
import { getAdminSql } from '@/lib/db/admin';

export const dynamic = 'force-dynamic';

export async function GET() {
  const useHuggingFacePreview =
    process.env.VERCEL_ENV === 'preview' &&
    process.env.HF_STORY_TEST_ENABLED === 'true';

  const required = [
    'NEON_AUTH_BASE_URL',
    'NEON_DATA_API_URL',
    'NEXT_PUBLIC_NEON_DATA_API_URL',
    'DATABASE_URL',
    ...(useHuggingFacePreview ? ['HF_TOKEN', 'HF_SPACE_ID'] : ['OPENAI_API_KEY']),
  ];

  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    return NextResponse.json(
      {
        ok: false,
        service: 'cuentos-magicos',
        status: 'misconfigured',
        missingCount: missing.length,
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const sql = getAdminSql();
    await sql`select 1 as healthy`;
  } catch (error) {
    console.error('health_neon_database_check_failed', {
      name: error instanceof Error ? error.name : 'unknown',
    });
    return NextResponse.json(
      { ok: false, service: 'cuentos-magicos', status: 'database-unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      service: 'cuentos-magicos',
      status: 'ready',
      database: 'neon',
      storyProvider: useHuggingFacePreview ? 'huggingface-preview' : 'openai',
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
