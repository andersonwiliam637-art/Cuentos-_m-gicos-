import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { verifyEmailOtp, getCurrentUser, clearAuthCookies } from '@/lib/auth/cognito';
import { bootstrapCurrentProfile } from '@/lib/db/admin';
import { recordGuardianConsent } from '@/lib/legal/consent';
import { PRIVACY_VERSION, TERMS_VERSION } from '@/lib/legal/policies';

export const runtime = 'nodejs';

const schema = z.object({ code: z.string().trim().regex(/^[0-9]{6,8}$/) }).strict();

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Código inválido.' }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Escribe el código que enviamos a tu correo.' }, { status: 400 });

  const store = await cookies();
  const email = store.get('cm_otp_email')?.value;
  const kind = store.get('cm_otp_kind')?.value;
  const session = store.get('cm_otp_session')?.value ?? '';
  const pendingConsentRaw = store.get('cm_pending_consent')?.value;
  if (!email || (kind !== 'signup' && kind !== 'login')) {
    return NextResponse.json({ error: 'La solicitud expiró. Solicita un código nuevo.' }, { status: 409 });
  }
  if (kind === 'signup' && !pendingConsentRaw) {
    return NextResponse.json({ error: 'La aceptación de términos y privacidad expiró. Inicia el registro nuevamente.' }, { status: 409 });
  }

  type PendingConsent = { termsVersion: string; privacyVersion: string; acceptedAt: string };
  let pendingConsent: PendingConsent | null = null;
  if (pendingConsentRaw) {
    try {
      pendingConsent = JSON.parse(pendingConsentRaw) as PendingConsent;
    } catch {
      return NextResponse.json({ error: 'No pudimos validar la aceptación legal. Inicia el registro nuevamente.' }, { status: 409 });
    }
    if (pendingConsent?.termsVersion !== TERMS_VERSION || pendingConsent?.privacyVersion !== PRIVACY_VERSION || !Number.isFinite(Date.parse(pendingConsent.acceptedAt))) {
      return NextResponse.json({ error: 'Los documentos legales cambiaron. Debes iniciar el registro nuevamente.' }, { status: 409 });
    }
  }

  try {
    const result = await verifyEmailOtp({ email, code: parsed.data.code, session, kind });
    if (!result.authenticated) {
      await store.set('cm_otp_kind', 'login', {
        httpOnly: true,
        secure: process.env.AUTH_COOKIE_SECURE === 'true' || (process.env.AUTH_COOKIE_SECURE === undefined && process.env.NODE_ENV === 'production'),
        sameSite: 'lax',
        path: '/',
        maxAge: 600,
      });
      await store.set('cm_otp_session', result.nextChallengeSession, {
        httpOnly: true,
        secure: process.env.AUTH_COOKIE_SECURE === 'true' || (process.env.AUTH_COOKIE_SECURE === undefined && process.env.NODE_ENV === 'production'),
        sameSite: 'lax',
        path: '/',
        maxAge: 600,
      });
      return NextResponse.json({
        ok: true,
        authenticated: false,
        message: 'Correo confirmado. Necesitamos un código de acceso adicional para completar tu sesión; introdúcelo para abrir tu cuenta.',
      });
    }

    const user = await getCurrentUser();
    if (!user || !user.email_verified) throw new Error('COGNITO_SESSION_NOT_READY');
    await bootstrapCurrentProfile(user);

    if (pendingConsent) {
      try {
        await recordGuardianConsent({
          userId: user.id,
          scope: 'account_registration',
          source: 'registration',
          userAgent: request.headers.get('user-agent'),
          acceptedAt: new Date(pendingConsent.acceptedAt),
        });
      } catch {
        // Do not leave an authenticated session active when the registration
        // acceptance record could not be durably persisted.
        await clearAuthCookies();
        for (const name of ['cm_otp_email', 'cm_otp_kind', 'cm_otp_session', 'cm_pending_consent']) {
          await store.set(name, '', {
            httpOnly: true,
            secure: process.env.AUTH_COOKIE_SECURE === 'true' || (process.env.AUTH_COOKIE_SECURE === undefined && process.env.NODE_ENV === 'production'),
            sameSite: 'lax',
            path: '/',
            maxAge: 0,
            expires: new Date(0),
          });
        }
        return NextResponse.json({
          error: 'El correo fue verificado, pero no pudimos guardar la aceptación legal. No se habilitó la sesión; vuelve a intentarlo cuando el servicio esté disponible.',
          code: 'CONSENT_AUDIT_UNAVAILABLE',
        }, { status: 503 });
      }
    }

    for (const name of ['cm_otp_email', 'cm_otp_kind', 'cm_otp_session', 'cm_pending_consent']) {
      await store.set(name, '', {
        httpOnly: true,
        secure: process.env.AUTH_COOKIE_SECURE === 'true' || (process.env.AUTH_COOKIE_SECURE === undefined && process.env.NODE_ENV === 'production'),
        sameSite: 'lax',
        path: '/',
        maxAge: 0,
        expires: new Date(0),
      });
    }
    return NextResponse.json({ ok: true, authenticated: true });
  } catch (error) {
    console.error('cognito_otp_verify_failed', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ error: 'El código no es válido o ya expiró. Solicita uno nuevo.' }, { status: 401 });
  }
}
