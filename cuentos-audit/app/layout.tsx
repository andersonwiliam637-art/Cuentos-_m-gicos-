import type { Metadata } from 'next';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/fraunces';
import './globals.css';
import { PwaInstall } from '@/components/pwa-install';

// CSP nonces are per-request; static prerendering emits scripts without the nonce
// and the browser blocks them under strict-dynamic. Render every route dynamically.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Cuentos Mágicos | Donde cada historia abre un mundo',
  description: 'Cuentos personalizados, actividades educativas y aventuras para aprender jugando en familia.',
  applicationName: 'Cuentos Mágicos',
  manifest: '/site.webmanifest',
  icons: {
    icon: [
      { url: '/icons/icon.svg', type: 'image/svg+xml' },
      { url: '/icons/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Cuentos Mágicos',
  },
  formatDetection: { telephone: false },
  robots: { index: true, follow: true },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <head><meta name="apple-mobile-web-app-capable" content="yes" /></head>
      <body>{children}<PwaInstall /></body>
    </html>
  );
}
