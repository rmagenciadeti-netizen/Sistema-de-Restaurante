'use client';

import Link from '../nav-link';
import { permissionLabel } from '../../lib/access';
import { refreshShellProfile } from '../../lib/shell-profile';

// Shown instead of a screen the user's group does not allow (the page is not even mounted, so it never fires requests that would end in a 403).
export function AccessDenied({ permission }: { permission?: string | null }) {
  const label = permission ? permissionLabel(permission) : null;
  return <section role="alert" aria-labelledby="access-denied-title" className="rm-gold-card mx-auto mt-4 max-w-xl bg-neutral-950/90 p-2 text-white">
    <div className="rounded-xl bg-white p-6 text-center text-slate-900 sm:p-8">
      <span aria-hidden="true" className="mx-auto grid h-14 w-14 place-items-center rounded-full border border-brand-400 bg-neutral-950 text-2xl">🔒</span>
      <h2 id="access-denied-title" className="mt-4 text-lg font-bold">Acesso negado</h2>
      <p className="mt-2 text-sm text-slate-600">Seu perfil não tem permissão para abrir esta tela.</p>
      {label && <p className="mt-3 rounded-lg border border-brand-300 bg-brand-50 px-3 py-2 text-xs text-slate-700"><span className="font-semibold">Permissão necessária:</span> {label}</p>}
      <p className="mt-3 text-xs text-slate-500">Se você precisa deste acesso, peça a um administrador do restaurante para liberá-lo em Cadastros › Usuários e permissões.</p>
      <Link href="/dashboard" className="rm-btn rm-btn-gold mt-5 inline-block rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-neutral-950">Voltar ao início</Link>
    </div>
  </section>;
}

// The permissions could not be loaded (network or API trouble): nothing is opened on a guess; the user can try again.
export function AccessUnavailable() {
  return <section role="alert" className="rm-gold-card mx-auto mt-4 max-w-xl bg-neutral-950/90 p-2 text-white">
    <div className="rounded-xl bg-white p-6 text-center text-slate-900 sm:p-8">
      <span aria-hidden="true" className="text-3xl">⚠️</span>
      <h2 className="mt-3 text-lg font-bold">Não foi possível verificar suas permissões</h2>
      <p className="mt-2 text-sm text-slate-600">Confira a conexão e tente de novo. Por segurança, a tela só abre depois que as permissões forem confirmadas.</p>
      <button type="button" onClick={() => void refreshShellProfile()} className="rm-btn rm-btn-gold mt-5 rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-neutral-950">Tentar novamente</button>
    </div>
  </section>;
}
