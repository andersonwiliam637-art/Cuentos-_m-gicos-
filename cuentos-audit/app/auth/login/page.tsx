'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { createClient } from '@/lib/supabase/client';
import { validateLoginCaptcha } from './actions';
import { TurnstileWidget } from '@/components/turnstile-widget';

type LoginStep = 'email' | 'code';

export default function LoginPage() {
  const [step, setStep] = useState<LoginStep>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  const siteKeyConfigured = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage('');
    setError(false);
    try {
      if (siteKeyConfigured && !turnstileToken) {
        setError(true);
        setMessage('Completa la verificación de seguridad.');
        return;
      }
      const captchaValid = await validateLoginCaptcha(turnstileToken);
      if (!captchaValid) {
        setError(true);
        setMessage('La verificación expiró o no fue válida. Inténtalo nuevamente.');
        setTurnstileToken('');
        return;
      }
      const client = createClient();
      const { error: authError } = await client.auth.signInWithOtp({ email });
      if (authError) {
        console.error('neon_login_otp_send_failed', { message: authError.message });
        setError(true);
        setMessage('No pudimos enviar el código. Revisa el correo e inténtalo de nuevo.');
        return;
      }
      setStep('code');
      setTurnstileToken('');
      setMessage('Te enviamos un código de acceso. Revisa tu correo y escríbelo aquí.');
    } catch (cause) {
      console.error('neon_login_request_failed', cause instanceof Error ? cause.name : 'unknown');
      setError(true);
      setMessage('No fue posible iniciar el acceso. Inténtalo nuevamente.');
    } finally {
      setPending(false);
    }
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage('');
    setError(false);
    try {
      const client = createClient();
      const { error: authError } = await client.auth.verifyOtp({
        email,
        token: code.trim(),
        type: 'email',
      });
      if (authError) {
        setError(true);
        setMessage('El código no es válido o ya expiró. Solicita uno nuevo.');
        return;
      }
      const { error: profileError } = await client.rpc('ensure_current_user_profile');
      if (profileError) {
        console.error('neon_profile_bootstrap_failed', { code: profileError.code });
        setError(true);
        setMessage('El acceso se verificó, pero no pudimos preparar tu espacio. Vuelve a intentarlo.');
        return;
      }
      window.location.assign('/dashboard');
    } catch (cause) {
      console.error('neon_login_verify_failed', cause instanceof Error ? cause.name : 'unknown');
      setError(true);
      setMessage('No fue posible verificar el código. Inténtalo de nuevo.');
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <Link href="/" className="brand-lockup">
          <span className="brand-mark">✦</span>
          <span><strong>Cuentos Mágicos</strong><small>UNIVERSO DE APRENDIZAJE</small></span>
        </Link>
        <div className="eyebrow">ESPACIO PARA ADULTOS</div>
        <h1>Tu familia tiene un mundo por descubrir.</h1>
        <p className="auth-intro">
          {step === 'email'
            ? 'Accede con tu correo electrónico. Te enviaremos un código de un solo uso; no necesitas recordar otra contraseña.'
            : `Escribe el código que enviamos a ${email}.`}
        </p>
        {step === 'email' ? (
          <form className="auth-form" onSubmit={sendCode}>
            <label className="field">Correo electrónico
              <input name="email" type="email" required maxLength={254} autoComplete="email"
                placeholder="tu@correo.com" value={email}
                onChange={(event) => setEmail(event.target.value)} />
            </label>
            <TurnstileWidget onToken={setTurnstileToken} />
            <button className="button button-primary button-large form-submit" type="submit"
              disabled={pending || (siteKeyConfigured && !turnstileToken)}>
              {pending ? 'Enviando código…' : 'Enviar código de acceso'} <span aria-hidden="true">→</span>
            </button>
          </form>
        ) : (
          <form className="auth-form" onSubmit={verifyCode}>
            <label className="field">Código de verificación
              <input name="otp" type="text" required minLength={6} maxLength={8}
                inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,8}"
                placeholder="123456" value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 8))} />
            </label>
            <button className="button button-primary button-large form-submit" type="submit"
              disabled={pending || code.length < 6}>
              {pending ? 'Verificando…' : 'Verificar y entrar'} <span aria-hidden="true">→</span>
            </button>
            <button className="auth-back" type="button"
              onClick={() => { setStep('email'); setCode(''); setMessage(''); setError(false); }}
              disabled={pending}>
              Usar otro correo
            </button>
          </form>
        )}
        {message && <p className="auth-message" role={error ? 'alert' : 'status'}>{message}</p>}
        <Link className="auth-back" href="/">← Volver a Cuentos Mágicos</Link>
      </section>
    </main>
  );
}
