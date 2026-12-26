import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// ALB/ECS liveness: this endpoint only reports whether the Node process can serve HTTP.
// External integrations and database readiness are checked separately.
export async function GET() {
  return NextResponse.json({ status: 'ok', service: 'cuentos-magicos' });
}
