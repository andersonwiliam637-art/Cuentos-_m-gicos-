'use client';

import Link from 'next/link';
import { useActionState, useState } from 'react';
import { requestLoginLink, type LoginState } from './actions';
import { TurnstileWidget } from '@/components/turnstile-widget';

const initialState: LoginState = { status: 'idle', message: '' };

export default function LoginPage() {
  const [state, action, pending] = useActionState(requestLoginLink, initialState);
  const [token, setToken] = useState('');
  const siteKeyConfigured = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <Link href="/" className="brand-lockup">
          <span className="brand-mark">✦</span>
          <span><strong>Cuentos Mágicos</strong><small>UNIVERSO DE APRENDIZAJE</small></span>
        </Link>
        <div className="eyebrow">ESPACIO PARA ADULTOS</div>
        <h1>Tu familia tiene un mundo por descubrir.</h1>
        <p className="auth-intro">Accede con tu correo electrónico. Te enviaremos un enlace seguro para entrar, sin necesidad de recordar otra contraseña.</p>
        <form className="auth-form" action={action}>
          <label className="field">Correo electrónico
            <input name="email" type="email" required maxLength={254} autoComplete="email" placeholder="tu@correo.com" />
          </label>
          <TurnstileWidget onToken={setToken} />
          <input type="hidden" name="cf-turnstile-response" value={token} />
          <button className="button button-primary button-large form-submit" type="submit" disabled={pending || (siteKeyConfigured && !token)}>
            {pending ? 'Enviando enlace…' : 'Enviar enlace de acceso'} <span aria-hidden="true">→</span>
          </button>
        </form>
        {state.message && <p className="auth-message" role={state.status === 'error' ? 'alert' : 'status'}>{state.message}</p>}
        <Link className="auth-back" href="/">← Volver a Cuentos Mágicos</Link>
      </section>
    </main>
  );
}
