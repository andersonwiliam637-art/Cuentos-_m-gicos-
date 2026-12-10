'use server';

import { verifyTurnstileToken } from '@/lib/turnstile';

/**
 * Validates Turnstile on the server before the browser calls Neon Auth.
 * Session cookies are set by the same-origin /api/auth reverse proxy.
 */
export async function validateLoginCaptcha(token: string): Promise<boolean> {
  const formData = new FormData();
  formData.set('cf-turnstile-response', token);
  return verifyTurnstileToken(formData.get('cf-turnstile-response'));
}
