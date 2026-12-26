import { NextResponse } from 'next/server';
import { clearAuthCookies } from '@/lib/auth/cognito';

export async function POST() {
  await clearAuthCookies();
  return NextResponse.json({ ok: true });
}
