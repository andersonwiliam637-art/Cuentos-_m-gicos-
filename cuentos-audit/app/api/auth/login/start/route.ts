import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { startEmailOtp, writeAuthCookies, getCurrentUser } from '@/lib/auth/cognito';
import { bootstrapCurrentProfile } from '@/lib/db/admin';
import { verifyTurnstileToken } from '@/lib/turnstile';
import { PRIVACY_VERSION, TERMS_VERSION } from '@/lib/legal/policies';

export const runtime = 'nodejs';

const consentSchema = z.object({
  termsAccepted: z.literal(true),
  privacyAcknowledged: z.literal(true),
  adultOver18: z.literal(true),
  parentOrLegalGuardian: z.literal(true),
  thirdPartyProcessingAcknowledged: z.literal(true),
}).strict();

const schema = z.object({
  email: z.string().trim().email().max(254),
  intent: z.enum(['login', 'register']).default('login'),
  turnstileToken: z.string().max(4096).optional(),
  consent: consentSchema.optional(),
}).strict();

const commonCookie = {
  httpOnly: true,
  secure: process.env.AUTH_COOKIE_SECURE === 'true' || (process.env.AUTH_COOKIE_SECURE === undefined && process.env.NODE_ENV === 'production'),
  sameSite: 'lax' as const,
  path: '/',
};

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Revisa el correo y las confirmaciones obligatorias.' }, { status: 400 });

  if (parsed.data.intent === 'register' && !parsed.data.consent) {
    return NextResponse.json({ error: 'Debes aceptar los términos, revisar el aviso de privacidad y confirmar que eres la persona adulta autorizada.' }, { status: 400 });
  }

  const captchaValid = await verifyTurnstileToken(parsed.data.turnstileToken ?? null);
  if (!captchaValid) return NextResponse.json({ error: 'La verificación de seguridad no fue válida.' }, { status: 403 });

  try {
    const result = await startEmailOtp(parsed.data.email, parsed.data.intent);
    if (result.kind === 'authenticated') {
      await writeAuthCookies(result.tokens);
      const user = await getCurrentUser();
      if (!user) throw new Error('COGNITO_SESSION_NOT_READY');
      await bootstrapCurrentProfile(user);
      return NextResponse.json({ ok: true, authenticated: true });
    }

    const store = await cookies();
    await store.set('cm_otp_email', parsed.data.email.trim().toLowerCase(), { ...commonCookie, maxAge: 600 });
    await store.set('cm_otp_kind', result.kind, { ...commonCookie, maxAge: 600 });
    await store.set('cm_otp_session', result.session, { ...commonCookie, maxAge: 600 });

    if (parsed.data.intent === 'register') {
      await store.set('cm_pending_consent', JSON.stringify({
        termsVersion: TERMS_VERSION,
        privacyVersion: PRIVACY_VERSION,
        acceptedAt: new Date().toISOString(),
      }), { ...commonCookie, maxAge: 1800 });
    } else {
      await store.set('cm_pending_consent', '', { ...commonCookie, maxAge: 0, expires: new Date(0) });
    }

    const message = parsed.data.intent === 'register'
      ? 'Enviamos un código para confirmar tu correo. Al validarlo, Cuentos Mágicos intentará activar tu primera sesión de forma segura.'
      : 'Enviamos un código de acceso. Revisa tu bandeja de entrada y spam.';
    return NextResponse.json({ ok: true, authenticated: false, message });
  } catch (error) {
    const errorName = error instanceof Error ? error.message : 'unknown';
    console.error('cognito_otp_start_failed', errorName);
    if (errorName === 'COGNITO_NOT_CONFIGURED') {
      return NextResponse.json({
        error: 'El servicio de correo y autenticación todavía no está conectado en este entorno. No se creó ninguna cuenta ni se envió código.',
        code: 'AUTH_PROVIDER_NOT_CONFIGURED',
      }, { status: 503 });
    }
    if (errorName === 'ACCOUNT_ALREADY_EXISTS') {
      return NextResponse.json({ error: 'Este correo ya tiene una cuenta. Usa la opción Ingresar.' }, { status: 409 });
    }
    if (errorName === 'ACCOUNT_NOT_FOUND') {
      return NextResponse.json({ error: 'No encontramos una cuenta con ese correo. Primero debes crearla.' }, { status: 404 });
    }
    return NextResponse.json({ error: 'No fue posible iniciar el proceso. Revisa el correo e inténtalo de nuevo.' }, { status: 503 });
  }
}
