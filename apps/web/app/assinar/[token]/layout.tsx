import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// The link is the signer's credential: the page is never indexed or archived and the browser sends no Referer (the address holds the token).
export const metadata: Metadata = {
  title: 'Assinatura eletrônica de documento',
  description: 'Leia o documento, confirme sua identidade e assine eletronicamente.',
  robots: { index: false, follow: false, nocache: true, noarchive: true, nosnippet: true, googleBot: { index: false, follow: false, noarchive: true, nosnippet: true } },
  referrer: 'no-referrer',
};

// The page keeps its black / gold / white identity whatever theme the host app uses: black frame here (dark + gold palette), white sheets inside (light + gold palette).
export default function SigningLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <div data-theme="dark" data-primary="gold" className="min-h-dvh bg-neutral-950 text-white">{children}</div>;
}
