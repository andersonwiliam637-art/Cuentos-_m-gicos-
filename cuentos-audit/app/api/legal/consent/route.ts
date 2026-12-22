import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth/cognito';
import { hasCurrentGuardianConsent, recordGuardianConsent } from '@/lib/legal/consent';

export const runtime = 'nodejs';

const schema = z.object({
  termsAccepted: z.literal(true),
  privacyAcknowledged: z.literal(true),
  adultOver18: z.literal(true),
  parentOrLegalGuardian: z.literal(true),
  thirdPartyProcessingAcknowledged: z.literal(true),
}).strict();

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  try {
    return NextResponse.json({ accepted: await hasCurrentGuardianConsent(user.id) });
  } catch {
    return NextResponse.json({ error: 'No se pudo consultar la aceptación legal.' }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Debes confirmar mayoría de edad, autoridad parental, términos, privacidad y tratamiento por proveedores externos.' }, { status: 400 });
  }

  try {
    await recordGuardianConsent({
      userId: user.id,
      scope: 'child_profile',
      source: 'dashboard',
      userAgent: request.headers.get('user-agent'),
    });
    return NextResponse.json({ accepted: true });
  } catch (error) {
    console.error('guardian_consent_record_failed', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ error: 'No se pudo guardar la aceptación. No se agregó el perfil.' }, { status: 503 });
  }
}
