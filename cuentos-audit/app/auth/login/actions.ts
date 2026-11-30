'use server';

import { createClient } from '@/lib/supabase/server';
import { verifyTurnstileToken } from '@/lib/turnstile';

export type LoginState = { status: 'idle' | 'error' | 'success'; message: string };

export async function requestLoginLink(_previous: LoginState, formData: FormData): Promise<LoginState> {
  if (!(await verifyTurnstileToken(formData.get('cf-turnstile-response')))) {
    return { status: 'error', message: 'Completa la verificación de seguridad e inténtalo nuevamente.' };
  }

  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { status: 'error', message: 'Escribe un correo electrónico válido.' };
  }

  const supabase = await createClient();
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://cuentos-magicos-staging.vercel.app').replace(/\/$/, '');
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: appUrl + '/auth/callback' },
  });
  if (error) {
    return { status: 'error', message: 'No pudimos enviar el enlace. Revisa el correo e inténtalo de nuevo.' };
  }
  return { status: 'success', message: 'Revisa tu correo: te enviamos un enlace seguro para entrar a tu espacio familiar.' };
}
