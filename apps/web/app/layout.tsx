import type { ReactNode } from 'react';
import { headers } from 'next/headers';
import './palettes.css';
import './globals.css';
import { ThemeProvider } from '../components/theme-provider';
import { PwaRegister } from '../components/pwa-register';
import { RouteGuard } from '../components/route-guard';
import { themeBootScript } from '../lib/theme';

export const metadata = {
  title: 'RM Restaurant SaaS',
  description: 'ERP SaaS multiempresa para restaurantes',
  manifest: '/manifest.webmanifest',
  icons: { apple: '/icons/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'RM Restaurant', statusBarStyle: 'black-translucent' as const },
};
export const viewport = { themeColor: '#0b0a08', width: 'device-width', initialScale: 1 };
// Every page carries a per-request CSP nonce issued by proxy.ts, so no page can be prerendered ahead of the request.
export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="pt-BR" data-theme="dark" data-primary="gold" data-sidebar="black" suppressHydrationWarning>
      <head><script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeBootScript }} /></head>
      <body><ThemeProvider /><PwaRegister /><RouteGuard>{children}</RouteGuard></body>
    </html>
  );
}
