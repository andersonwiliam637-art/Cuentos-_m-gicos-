'use client';

import Link from 'next/link';
import { useCallback, useState, type FormEvent } from 'react';
import { TurnstileWidget } from '@/components/turnstile-widget';

type LoginStep = 'email' | 'code';

export function LoginForm({ mode = 'login' }: { mode?: 'login' | 'register' }) {
  const [step, setStep] = useState<LoginStep>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileRequired, setTurnstileRequired] = useState(false);
  const [turnstileAvailable, setTurnstileAvailable] = useState(false);
  const [turnstileConfigLoaded, setTurnstileConfigLoaded] = useState(false);
  const handleTurnstileConfig = useCallback((config: { required: boolean; available: boolean }) => {
    setTurnstileRequired(config.required);
    setTurnstileAvailable(config.available);
    setTurnstileConfigLoaded(true);
  }, []);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false);
  const [adultOver18, setAdultOver18] = useState(false);
  const [parentOrLegalGuardian, setParentOrLegalGuardian] = useState(false);
  const [thirdPartyProcessingAcknowledged, setThirdPartyProcessingAcknowledged] = useState(false);

  const missingConsentLabels = [
    !termsAccepted ? 'aceptar los Términos y Condiciones' : null,
    !privacyAcknowledged ? 'revisar el Aviso de Privacidad' : null,
    !adultOver18 ? 'confirmar que eres mayor de 18 años' : null,
    !parentOrLegalGuardian ? 'confirmar tu autoridad para administrar los datos del menor' : null,
    !thirdPartyProcessingAcknowledged ? 'reconocer el procesamiento por proveedores externos' : null,
  ].filter((value): value is string => Boolean(value));

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    setError(false);

    if (mode === 'register' && missingConsentLabels.length > 0) {
      setError(true);
      setMessage('Antes de continuar, completa: ' + missingConsentLabels.join('; ') + '.');
      return;
    }

    setPending(true);
    try {
      if (turnstileRequired && (!turnstileAvailable || !turnstileToken)) {
        setError(true);
        setMessage('Completa la verificación de seguridad.');
        return;
      }

      const response = await fetch('/api/auth/login/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          intent: mode,
          turnstileToken,
          consent: mode === 'register' ? {
            termsAccepted,
            privacyAcknowledged,
            adultOver18,
            parentOrLegalGuardian,
            thirdPartyProcessingAcknowledged,
          } : undefined,
        }),
        credentials: 'same-origin',
      });
      const result = await response.json() as {
        ok?: boolean;
        authenticated?: boolean;
        message?: string;
        error?: string;
      };

      if (!response.ok || !result.ok) {
        setError(true);
        setMessage(result.error || 'No pudimos enviar el código. Inténtalo de nuevo.');
        setTurnstileToken('');
        return;
      }

      if (result.authenticated) {
        window.location.assign('/dashboard');
        return;
      }

      setStep('code');
      setTurnstileToken('');
      setMessage(result.message || 'Te enviamos un código de acceso. Revisa tu correo y escríbelo aquí.');
    } catch {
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
      const response = await fetch('/api/auth/login/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: code.trim() }),
        credentials: 'same-origin',
      });
      const result = await response.json() as { ok?: boolean; authenticated?: boolean; message?: string; error?: string };

      if (!response.ok || !result.ok) {
        setError(true);
        setMessage(result.error || 'El código no es válido o ya expiró. Solicita uno nuevo.');
        return;
      }

      if (!result.authenticated) {
        setMessage(result.message || 'Revisa tu correo para completar el acceso.');
        setCode('');
        return;
      }
      window.location.assign('/dashboard');
    } catch {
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
        <h1>{mode === 'register' ? 'Crea el espacio de tu familia.' : 'Tu familia tiene un mundo por descubrir.'}</h1>
        <p className="auth-intro">
          {step === 'email'
            ? (mode === 'register' ? 'Comienza con tu correo electrónico. Confirmaremos tu cuenta con un código de un solo uso.' : 'Accede con tu correo electrónico. Te enviaremos un código de un solo uso; no necesitas recordar otra contraseña.')
            : 'Escribe el código que enviamos a ' + email + '.'}
        </p>
        {step === 'email' ? (
          <form className="auth-form" onSubmit={sendCode}>
            {mode === 'register' && (
              <section className="registration-consent">
                <h2>Antes de crear tu cuenta</h2>
                <p>La cuenta la administra una persona adulta. Revisa qué datos se utilizan, cómo funcionan los proveedores de IA y cómo protegemos los perfiles infantiles.</p>
                <div className="registration-legal-links">
                  <Link href="/legal/terminos" target="_blank" rel="noopener noreferrer">Leer Términos y Condiciones</Link>
                  <Link href="/legal/privacidad" target="_blank" rel="noopener noreferrer">Leer Aviso de Privacidad</Link>
                </div>
                <label className="consent-check">
                  <input type="checkbox" checked={termsAccepted} onChange={event => setTermsAccepted(event.target.checked)} />
                  <span>He leído y acepto los Términos y Condiciones.</span>
                </label>
                <label className="consent-check">
                  <input type="checkbox" checked={privacyAcknowledged} onChange={event => setPrivacyAcknowledged(event.target.checked)} />
                  <span>He leído el Aviso de Privacidad y entiendo qué datos se tratarán.</span>
                </label>
                <label className="consent-check">
                  <input type="checkbox" checked={adultOver18} onChange={event => setAdultOver18(event.target.checked)} />
                  <span>Confirmo que soy mayor de 18 años.</span>
                </label>
                <label className="consent-check">
                  <input type="checkbox" checked={parentOrLegalGuardian} onChange={event => setParentOrLegalGuardian(event.target.checked)} />
                  <span>Confirmo que soy padre, madre, tutor legal o tengo autorización para administrar los datos del menor.</span>
                </label>
                <label className="consent-check">
                  <input type="checkbox" checked={thirdPartyProcessingAcknowledged} onChange={event => setThirdPartyProcessingAcknowledged(event.target.checked)} />
                  <span>Entiendo que proveedores externos pueden procesar los datos mínimos necesarios para autenticación, seguridad, alojamiento y funciones de IA, incluso fuera de Guatemala.</span>
                </label>
                <p className="registration-consent-note">No introduzcas nombres completos, fotografías, datos médicos, direcciones ni información de otros niños.</p>
              </section>
            )}
            <label className="field">Correo electrónico
              <input
                name="email"
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                placeholder="tu@correo.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <TurnstileWidget onToken={setTurnstileToken} onConfig={handleTurnstileConfig} />
            <button
              className="button button-primary button-large form-submit"
              type="submit"
              disabled={pending || !turnstileConfigLoaded || (turnstileRequired && (!turnstileAvailable || !turnstileToken))}
            >
              {pending ? 'Enviando código…' : (mode === 'register' ? 'Crear cuenta y enviar código' : 'Enviar código de acceso')} <span aria-hidden="true">→</span>
            </button>
            {mode === 'register' && missingConsentLabels.length > 0 && (
              <p className="form-helper" role="status">
                Marca las cinco confirmaciones para continuar. Te faltan {missingConsentLabels.length}.
              </p>
            )}
            {!turnstileConfigLoaded && (
              <p className="form-helper" role="status">Preparando la verificación de seguridad…</p>
            )}
            {turnstileConfigLoaded && turnstileRequired && !turnstileAvailable && (
              <p className="form-helper form-helper-error" role="alert">
                La verificación de seguridad no está disponible en este entorno. No se enviará ninguna solicitud.
              </p>
            )}
          </form>
        ) : (
          <form className="auth-form" onSubmit={verifyCode}>
            <label className="field">Código de verificación
              <input
                name="otp"
                type="text"
                required
                minLength={6}
                maxLength={8}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6,8}"
                placeholder="123456"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 8))}
              />
            </label>
            <button className="button button-primary button-large form-submit" type="submit" disabled={pending || code.length < 6}>
              {pending ? 'Verificando…' : 'Verificar y entrar'} <span aria-hidden="true">→</span>
            </button>
            <button
              className="auth-back"
              type="button"
              onClick={() => { setStep('email'); setCode(''); setMessage(''); setError(false); }}
              disabled={pending}
            >
              Usar otro correo
            </button>
          </form>
        )}
        {message && <p className="auth-message" role={error ? 'alert' : 'status'}>{message}</p>}
        {mode === 'register' ? (
          <p className="auth-switch">¿Ya tienes cuenta? <Link href="/auth/login">Ingresar</Link></p>
        ) : (
          <p className="auth-switch">¿Primera vez aquí? <Link href="/auth/register">Crear una cuenta</Link></p>
        )}
        {mode === 'login' && (
          <div className="auth-legal-links">
            <Link href="/legal/terminos">Términos</Link>
            <Link href="/legal/privacidad">Privacidad</Link>
          </div>
        )}
        <Link className="auth-back" href="/">← Volver a Cuentos Mágicos</Link>
      </section>
    </main>
  );
}
