import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  // Email sign-in now uses one-time codes through Neon Auth.
  return NextResponse.redirect(new URL('/auth/login?error=legacy_callback', request.url));
}
