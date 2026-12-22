'use client';

import Script from 'next/script';
import { useCallback, useEffect, useRef, useState } from 'react';

type TurnstileRenderOptions = {
  sitekey: string;
  callback: (token: string) => void;
  'expired-callback'?: () => void;
  'error-callback'?: () => void;
};

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
      remove: (widgetId: string) => void;
    };
  }
}

type Props = {
  onToken: (token: string) => void;
  onConfig: (config: { required: boolean; available: boolean }) => void;
};

export function TurnstileWidget({ onToken, onConfig }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [siteKey, setSiteKey] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/config', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('CONFIG_UNAVAILABLE');
        return response.json() as Promise<{ turnstileSiteKey?: string; turnstileEnforced?: boolean }>;
      })
      .then((config) => {
        if (!active) return;
        const key = config.turnstileSiteKey?.trim() ?? '';
        const required = config.turnstileEnforced === true;
        setSiteKey(key);
        onConfig({ required, available: Boolean(key) });
      })
      .catch(() => {
        if (active) onConfig({ required: true, available: false });
      });
    return () => { active = false; };
  }, [onConfig]);

  const renderWidget = useCallback(() => {
    if (!siteKey || !containerRef.current || !window.turnstile || widgetIdRef.current) return;
    widgetIdRef.current = window.turnstile.render(containerRef.current, {
      sitekey: siteKey,
      callback: onToken,
      'expired-callback': () => onToken(''),
      'error-callback': () => onToken(''),
    });
  }, [onToken, siteKey]);

  useEffect(() => {
    renderWidget();
    return () => {
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [renderWidget]);

  if (!siteKey) return null;

  return (
    <div className="turnstile-container" aria-label="Verificación de seguridad">
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        strategy="afterInteractive"
        onReady={renderWidget}
      />
      <div ref={containerRef} />
    </div>
  );
}
