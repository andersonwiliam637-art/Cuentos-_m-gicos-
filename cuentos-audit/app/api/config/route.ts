import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY ?? '',
    turnstileEnforced: process.env.TURNSTILE_ENFORCED === 'true',
  }, { headers: { 'Cache-Control': 'no-store' } });
}
