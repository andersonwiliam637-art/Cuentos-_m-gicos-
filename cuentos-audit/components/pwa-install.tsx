'use client';

import { useEffect, useState } from 'react';

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

export function PwaInstall() {
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [showIosHelp, setShowIosHelp] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches
      || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setInstalled(standalone);
    const ua = window.navigator.userAgent;
    setIos(/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPromptEvent(null);
      setShowIosHelp(false);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (installed || (!ios && !promptEvent)) return null;

  async function install() {
    if (ios) {
      setShowIosHelp(true);
      return;
    }
    if (!promptEvent) return;
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === 'accepted') setInstalled(true);
    setPromptEvent(null);
  }

  return (
    <>
      <button className="pwa-install-button" type="button" onClick={install}>
        <span aria-hidden="true">✧</span> Instalar app
      </button>
      {showIosHelp && (
        <div className="pwa-install-backdrop" role="presentation" onClick={() => setShowIosHelp(false)}>
          <section className="pwa-install-dialog" role="dialog" aria-modal="true" aria-labelledby="pwa-install-title" onClick={(event) => event.stopPropagation()}>
            <button className="pwa-install-close" type="button" aria-label="Cerrar" onClick={() => setShowIosHelp(false)}>×</button>
            <div className="pwa-install-icon">✦</div>
            <h2 id="pwa-install-title">Lleva Cuentos Mágicos contigo</h2>
            <p>En Safari, instala la app en tu pantalla de inicio:</p>
            <ol>
              <li>Toca <strong>Compartir</strong> <span aria-label="compartir">↑</span> en la barra de Safari.</li>
              <li>Desplázate y elige <strong>Añadir a pantalla de inicio</strong>.</li>
              <li>Confirma con <strong>Añadir</strong>. Verás el icono de Cuentos Mágicos junto a tus apps.</li>
            </ol>
            <button className="button button-primary button-large form-submit" type="button" onClick={() => setShowIosHelp(false)}>Entendido</button>
          </section>
        </div>
      )}
    </>
  );
}
