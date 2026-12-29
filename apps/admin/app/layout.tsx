import type { Metadata } from 'next';
import '../../web/app/palettes.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'RM Painel Admin',
  description: 'Administração central do ecossistema RM Restaurant SaaS',
};

// Every page carries a per-request CSP nonce issued by proxy.ts, so no page can be prerendered ahead of the request.
export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR" data-theme="dark" data-primary="gold" data-sidebar="black"><body>{children}</body></html>;
}
